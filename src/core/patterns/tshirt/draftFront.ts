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
import { addPoints, clamp, scalePoint } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import type { BodySharedParams } from './shared';

export interface DraftFrontResult {
  piece: PatternPiece;
  neckSegment: CubicBezierSegment;
  shoulderSegment: LineSegment;
  armscyeSegment: CubicBezierSegment;
  sideSegment: LineSegment;
  hemSegment: Segment;
  neckLengthMm: number;
  shoulderLengthMm: number;
  armscyeLengthMm: number;
  sideLengthMm: number;
}

/**
 * Строит деталь 2: Полочка (половина со сгибом по оси X = 0), Раздел 4.3 ТЗ.
 */
export function draftFront(
  _measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  shared: BodySharedParams,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftFrontResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const frontNeckDepth = clamp(
    fit.frontNeckDepth,
    Math.max(25, fit.backNeckDepth + 15),
    shared.armscyeDepthMm * 0.85,
  );

  const cfNeck: Point = { x: 0, y: frontNeckDepth };
  const cfHemY = shared.garmentLengthMm + shared.frontHemDropMm;
  const cfHem: Point = { x: 0, y: cfHemY };

  // 1. Горловина переда (CF_neck -> HPS): 90° к сгибу и 90° к плечевому шву в точке HPS
  const neckC1: Point = {
    x: shared.neckHalfWidthMm * 0.55,
    y: frontNeckDepth,
  };
  const neckHandle2Len = Math.min(frontNeckDepth * 0.56, shared.neckHalfWidthMm * 0.62);
  const neckC2: Point = addPoints(
    shared.hps,
    scalePoint(shared.shoulderDownPerp, neckHandle2Len),
  );

  const neckSegment: CubicBezierSegment = {
    kind: 'cubic',
    p0: cfNeck,
    c1: neckC1,
    c2: neckC2,
    p3: { ...shared.hps },
    edgeType: 'seam',
    label: 'front-neck',
  };

  // 2. Плечевой шов (идентичен спинке)
  const shoulderSegment: LineSegment = {
    kind: 'line',
    p0: { ...shared.hps },
    p1: { ...shared.sp },
    edgeType: 'seam',
    label: 'front-shoulder',
  };

  // 3. Пройма переда (SP -> Arm_side):
  // глубже выгнута внутрь на ~12-14 мм в средней трети по сравнению со спинкой,
  // сохраняя 90° к плечу в SP и горизонтальную касательную в Arm_side
  const deltaY = shared.armscyeDepthMm - shared.shoulderSlopeMm;
  const deltaX = shared.halfBodyWidthMm - shared.shoulderHalfWidthMm;

  const maxSafeL1 = (0.86 * deltaY) / Math.max(0.25, shared.shoulderDownPerp.y);
  const armL1 = Math.min(0.64 * deltaY, maxSafeL1);
  const armL2 = clamp(0.62 * deltaX + 50, 42, shared.halfBodyWidthMm - 35);

  const armC1: Point = addPoints(shared.sp, scalePoint(shared.shoulderDownPerp, armL1));
  const armC2: Point = {
    x: shared.halfBodyWidthMm - armL2,
    y: shared.armscyeDepthMm,
  };

  const armscyeSegment: CubicBezierSegment = {
    kind: 'cubic',
    p0: { ...shared.sp },
    c1: armC1,
    c2: armC2,
    p3: { ...shared.armSide },
    edgeType: 'seam',
    label: 'front-armscye',
  };

  // 4. Боковой шов (длина строго равна боковому шву спинки)
  const sideSegment: LineSegment = {
    kind: 'line',
    p0: { ...shared.armSide },
    p1: { ...shared.hemSide },
    edgeType: 'seam',
    label: 'front-side',
  };

  // 5. Низ полочки (Hem_side -> CF_hem):
  // прямая при frontHemDrop === 0, иначе плавная кубическая кривая с углами 90° у бокового шва и сгиба
  const hemSegment: Segment =
    shared.frontHemDropMm <= 1e-6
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
          c1: { x: shared.halfBodyWidthMm * 0.58, y: shared.garmentLengthMm },
          c2: { x: shared.halfBodyWidthMm * 0.42, y: cfHemY },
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
  const grainTopY = Math.max(frontNeckDepth + 95, shared.armscyeDepthMm * 0.78);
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
      start: { x: 0, y: frontNeckDepth + 45 },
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
