import type {
  Contour,
  CubicBezierSegment,
  LineSegment,
  Notch,
  PatternPiece,
  Point,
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

export interface DraftBackResult {
  piece: PatternPiece;
  neckSegment: CubicBezierSegment;
  shoulderSegment: LineSegment;
  armscyeSegment: CubicBezierSegment;
  sideSegment: LineSegment;
  neckLengthMm: number;
  shoulderLengthMm: number;
  armscyeLengthMm: number;
  sideLengthMm: number;
}

/**
 * Строит деталь 1: Спинка (половина со сгибом по оси X = 0), Раздел 4.2 ТЗ.
 */
export function draftBack(
  _measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  shared: BodySharedParams,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftBackResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const backNeckDepth = clamp(fit.backNeckDepth, 10, shared.armscyeDepthMm * 0.45);
  const cbNeck: Point = { x: 0, y: backNeckDepth };
  const cbHem: Point = { x: 0, y: shared.garmentLengthMm };

  // 1. Горловина спинки (CB_neck -> HPS): 90 градусов к сгибу и 90 градусов к плечу в точке HPS
  const neckC1: Point = {
    x: shared.neckHalfWidthMm * 0.55,
    y: backNeckDepth,
  };
  const neckHandle2Len = Math.min(backNeckDepth * 0.68, shared.neckHalfWidthMm * 0.38);
  const neckC2: Point = addPoints(
    shared.hps,
    scalePoint(shared.shoulderDownPerp, neckHandle2Len),
  );

  const neckSegment: CubicBezierSegment = {
    kind: 'cubic',
    p0: cbNeck,
    c1: neckC1,
    c2: neckC2,
    p3: { ...shared.hps },
    edgeType: 'seam',
    label: 'back-neck',
  };

  // 2. Плечевой шов (HPS -> SP)
  const shoulderSegment: LineSegment = {
    kind: 'line',
    p0: { ...shared.hps },
    p1: { ...shared.sp },
    edgeType: 'seam',
    label: 'back-shoulder',
  };

  // 3. Пройма спинки (SP -> Arm_side):
  // - В точке SP касательная строго перпендикулярна плечевому шву (90°)
  // - В точке Arm_side касательная строго горизонтальна (90° к вертикальному боковому шву)
  const deltaY = shared.armscyeDepthMm - shared.shoulderSlopeMm;
  const deltaX = shared.halfBodyWidthMm - shared.shoulderHalfWidthMm;

  const maxSafeL1 = (0.82 * deltaY) / Math.max(0.25, shared.shoulderDownPerp.y);
  const armL1 = Math.min(0.52 * deltaY, maxSafeL1);
  const armL2 = clamp(0.62 * deltaX + 26, 28, shared.halfBodyWidthMm - 35);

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
    label: 'back-armscye',
  };

  // 4. Боковой шов (Arm_side -> Hem_side)
  const sideSegment: LineSegment = {
    kind: 'line',
    p0: { ...shared.armSide },
    p1: { ...shared.hemSide },
    edgeType: 'seam',
    label: 'back-side',
  };

  // 5. Низ спинки (Hem_side -> CB_hem)
  const hemSegment: LineSegment = {
    kind: 'line',
    p0: { ...shared.hemSide },
    p1: cbHem,
    edgeType: 'hem',
    label: 'back-hem',
  };

  // 6. Центр спинки — сгиб (CB_hem -> CB_neck, припуск = 0 мм)
  const foldSegment: LineSegment = {
    kind: 'line',
    p0: cbHem,
    p1: cbNeck,
    edgeType: 'fold',
    label: 'back-fold',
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

  // Парные надсечки на пройме спинки: на расстоянии 80 мм и 90 мм (шаг 10 мм) от Arm_side
  const armscyeLen = cubicLength(armscyeSegment);
  const notch1Dist = Math.min(80, armscyeLen * 0.65);
  const notch2Dist = Math.min(notch1Dist + 10, armscyeLen * 0.75);

  const sample1 = pointOnChainFromEnd([armscyeSegment], notch1Dist);
  const sample2 = pointOnChainFromEnd([armscyeSegment], notch2Dist);

  const notches: Notch[] = [
    projectNotchToCutContour(
      {
        id: 'back-armscye-1',
        seamPoint: sample1.point,
        inwardNormal: sample1.inwardNormal,
        lengthMm: 5,
        arcDistanceMm: notch1Dist,
        label: 'Спинка 1',
      },
      cutContour,
      fit.seamAllowance,
    ),
    projectNotchToCutContour(
      {
        id: 'back-armscye-2',
        seamPoint: sample2.point,
        inwardNormal: sample2.inwardNormal,
        lengthMm: 5,
        arcDistanceMm: notch2Dist,
        label: 'Спинка 2',
      },
      cutContour,
      fit.seamAllowance,
    ),
  ];

  const grainX = shared.halfBodyWidthMm * 0.28;
  const grainTopY = Math.max(backNeckDepth + 110, shared.armscyeDepthMm * 0.75);
  const grainBottomY = Math.max(grainTopY + 140, shared.garmentLengthMm - 110);

  const piece: PatternPiece = {
    id: 'back',
    name: 'Спинка',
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
      start: { x: 0, y: backNeckDepth + 45 },
      end: { x: 0, y: shared.garmentLengthMm - 45 },
      inwardNormal: { x: 1, y: 0 },
      label: 'СГИБ ТКАНИ (ПРИПУСК 0 ММ)',
    },
    label: {
      position: {
        x: shared.halfBodyWidthMm * 0.36,
        y: shared.armscyeDepthMm + 115,
      },
      title: 'Спинка (1/2 со сгибом)',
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
    neckLengthMm: cubicLength(neckSegment),
    shoulderLengthMm: segmentLength(shoulderSegment),
    armscyeLengthMm: armscyeLen,
    sideLengthMm: segmentLength(sideSegment),
  };
}
