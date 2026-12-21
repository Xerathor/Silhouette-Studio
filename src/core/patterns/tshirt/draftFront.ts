import type {
  Contour,
  CubicBezierSegment,
  LineSegment,
  Notch,
  PatternPiece,
  Point,
  Segment,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../../types';
import {
  computeContourBoundingBox,
  cubicLength,
  pointOnChainFromEnd,
  segmentLength,
} from '../../geometry/bezier';
import { addPoints, clamp, scalePoint, subPoints } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import { buildBodySideSeamSegment, type BodySharedParams } from './shared';

export interface DraftFrontResult {
  piece: PatternPiece;
  neckSegment: CubicBezierSegment;
  shoulderSegment: LineSegment;
  armscyeSegment: CubicBezierSegment;
  sideSegment: Segment;
  hemSegment: Segment;
  neckLengthMm: number;
  shoulderLengthMm: number;
  armscyeLengthMm: number;
  sideLengthMm: number;
}

/**
 * Строит деталь 2: Полочка (половина со сгибом по оси X = 0), Раздел 4.3 ТЗ + Этап 5.
 */
export function draftFront(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  shared: BodySharedParams,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftFrontResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const hps = shared.frontHps;
  const sp = shared.frontSp;

  const rawFrontNeckDepth = clamp(
    fit.frontNeckDepth,
    Math.max(25, fit.backNeckDepth + 15),
    shared.armscyeDepthMm * 0.85,
  );
  const cfNeckY = clamp(
    hps.y + rawFrontNeckDepth,
    hps.y + 30,
    shared.armscyeDepthMm * 0.92,
  );
  const effectiveFrontNeckDrop = Math.max(25, cfNeckY - hps.y);

  const cfNeck: Point = { x: 0, y: cfNeckY };
  const cfHemY = shared.garmentLengthMm + shared.frontHemDropMm;
  const cfHem: Point = { x: 0, y: cfHemY };

  // 1. Горловина переда (CF_neck -> HPS): 90° к сгибу и 90° к плечевому шву в точке HPS
  const neckC1: Point = {
    x: hps.x * 0.55,
    y: cfNeckY,
  };
  const neckHandle2Len = Math.min(effectiveFrontNeckDrop * 0.56, hps.x * 0.62);
  const neckC2: Point = addPoints(hps, scalePoint(shared.shoulderDownPerp, neckHandle2Len));

  const neckSegment: CubicBezierSegment = {
    kind: 'cubic',
    p0: cfNeck,
    c1: neckC1,
    c2: neckC2,
    p3: { ...hps },
    edgeType: 'seam',
    label: 'front-neck',
  };

  // 2. Плечевой шов (длина строго равна плечевому шву спинки)
  const shoulderSegment: LineSegment = {
    kind: 'line',
    p0: { ...hps },
    p1: { ...sp },
    edgeType: 'seam',
    label: 'front-shoulder',
  };

  // 3. Пройма переда (SP -> Arm_side): глубже выгнута внутрь на ~12-14 мм относительно спинки,
  // сохраняя 90° к плечу в SP и 90° к боковому шву в Arm_side
  const deltaY = Math.max(80, shared.armSide.y - sp.y);
  const deltaX = Math.max(15, shared.armSide.x - sp.x);

  const maxSafeL1 = (0.86 * deltaY) / Math.max(0.25, shared.shoulderDownPerp.y);
  const armL1 = Math.min(0.64 * deltaY, maxSafeL1);
  let armL2 = clamp(0.62 * deltaX + 50, 42, shared.armSide.x - 35);

  const armC1: Point = addPoints(sp, scalePoint(shared.shoulderDownPerp, armL1));

  // Прямой учет мерки ШгII (1/2 ширины груди между углами подмышек), если она явно задана:
  if (measurements.chestHalfWidth !== undefined && measurements.chestHalfWidth > 0) {
    const targetMidX = clamp(
      measurements.chestHalfWidth + fit.chestEase * 0.1,
      hps.x + 40,
      shared.armSide.x - 10,
    );
    const tx = Math.max(0.2, shared.armscyeEndTangent.x);
    const baseMidX = 0.125 * sp.x + 0.375 * armC1.x + 0.5 * shared.armSide.x;
    const solvedL2 = (baseMidX - targetMidX) / (0.375 * tx);
    armL2 = clamp(solvedL2, 24, shared.armSide.x - 30);
  }

  const armC2: Point = subPoints(
    shared.armSide,
    scalePoint(shared.armscyeEndTangent, armL2),
  );

  const armscyeSegment: CubicBezierSegment = {
    kind: 'cubic',
    p0: { ...sp },
    c1: armC1,
    c2: armC2,
    p3: { ...shared.armSide },
    edgeType: 'seam',
    label: 'front-armscye',
  };

  // 4. Боковой шов (идентичен спинке -> строгое равенство длин)
  const sideSegment = buildBodySideSeamSegment(shared, 'front-side');

  // 5. Низ полочки (Hem_side -> CF_hem): 90° к боковому шву и 90° к сгибу
  const totalHemDrop = cfHemY - shared.hemSide.y;
  const hemSegment: Segment =
    Math.abs(totalHemDrop) <= 1e-6 && shared.hemSideLiftMm <= 0.2
      ? {
          kind: 'line',
          p0: { ...shared.hemSide },
          p1: cfHem,
          edgeType: 'hem',
          label: 'front-hem',
        }
      : {
          kind: 'cubic',
          p0: { ...shared.hemSide },
          c1: addPoints(
            shared.hemSide,
            scalePoint(shared.hemStartTangent, shared.bottomHalfBodyWidthMm * 0.42),
          ),
          c2: { x: shared.bottomHalfBodyWidthMm * 0.42, y: cfHemY },
          p3: cfHem,
          edgeType: 'hem',
          label: 'front-hem',
        };

  // 6. Центр переда — сгиб (CF_hem -> CF_neck, припуск = 0 мм)
  const foldSegment: LineSegment = {
    kind: 'line',
    p0: cfHem,
    p1: cfNeck,
    edgeType: 'fold',
    label: 'front-fold',
  };

  const seamContour: Contour = {
    closed: true,
    segments: [
      neckSegment,
      shoulderSegment,
      armscyeSegment,
      sideSegment,
      hemSegment,
      foldSegment,
    ],
  };

  const cutContour = buildOffsetContour(seamContour, {
    seamAllowance: fit.seamAllowance,
    hemAllowance: fit.hemAllowance,
  });

  // Ответная одиночная надсечка на пройме полочки: на расстоянии 80 мм от Arm_side
  const armscyeLen = cubicLength(armscyeSegment);
  const notchDist = Math.min(80, armscyeLen * 0.65);
  const sample = pointOnChainFromEnd([armscyeSegment], notchDist);

  const notches: Notch[] = [
    projectNotchToCutContour(
      {
        id: 'front-armscye-1',
        seamPoint: sample.point,
        inwardNormal: sample.inwardNormal,
        lengthMm: 5,
        arcDistanceMm: notchDist,
        label: 'Перед 1',
      },
      cutContour,
      fit.seamAllowance,
    ),
  ];

  const grainX = shared.halfBodyWidthMm * 0.28;
  const grainTopY = Math.max(cfNeckY + 95, shared.armscyeDepthMm * 0.78);
  const grainBottomY = Math.max(grainTopY + 140, shared.garmentLengthMm - 110);

  const piece: PatternPiece = {
    id: 'front',
    name: 'Полочка',
    origin: { x: 0, y: 0 },
    seamContour,
    cutContour,
    notches,
    grainline: {
      start: { x: grainX, y: grainTopY },
      end: { x: grainX, y: grainBottomY },
      label: 'ДОЛЕВАЯ',
    },
    foldLine: {
      start: { x: 0, y: cfNeckY + 45 },
      end: { x: 0, y: cfHemY - 45 },
      inwardNormal: { x: 1, y: 0 },
      label: 'СГИБ ТКАНИ (ПРИПУСК 0 ММ)',
    },
    label: {
      position: {
        x: shared.halfBodyWidthMm * 0.36,
        y: shared.armscyeDepthMm + 115,
      },
      title: 'Полочка (1/2 со сгибом)',
      size: sizeLabel,
      cutQuantity: 'Кроить: 1 дет. со сгибом',
      allowanceInfo: `Припуски: швы ${fit.seamAllowance} мм, низ ${fit.hemAllowance} мм, сгиб 0 мм`,
      generatedDate,
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };

  return {
    piece,
    neckSegment,
    shoulderSegment,
    armscyeSegment,
    sideSegment,
    hemSegment,
    neckLengthMm: cubicLength(neckSegment),
    shoulderLengthMm: segmentLength(shoulderSegment),
    armscyeLengthMm: armscyeLen,
    sideLengthMm: segmentLength(sideSegment),
  };
}
