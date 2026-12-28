import type {
  Contour,
  CubicBezierSegment,
  InternalMarking,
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
import { applySegmentOverride } from '../../geometry/curveOverrides';
import { addPoints, clamp, scalePoint, subPoints } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import { buildBodySideSeamSegment, type BodySharedParams } from './shared';

export interface DraftBackResult {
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
 * Строит деталь 1: Спинка (половина со сгибом по оси X = 0), Раздел 4.2 ТЗ + Этап 5.
 */
export function draftBack(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  shared: BodySharedParams,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftBackResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const hps = shared.backHps;
  const sp = shared.backSp;
  const isBoat = fit.necklineShape === 'boat';

  const rawBackNeckDepth = clamp(
    isBoat ? Math.min(fit.backNeckDepth, 22) : fit.backNeckDepth,
    8,
    shared.armscyeDepthMm * 0.45,
  );
  // При смещении плеча вперед (hps.y < 0) росток на сгибе поднимается синхронно, сохраняя глубину выреза
  const cbNeckY = Math.max(4, hps.y + rawBackNeckDepth);
  const effectiveBackNeckDrop = Math.max(8, cbNeckY - hps.y);

  const cbNeck: Point = { x: 0, y: cbNeckY };
  const cbHem: Point = { x: 0, y: shared.garmentLengthMm };

  // 1. Горловина спинки (CB_neck -> HPS): 90° к сгибу и 90° к плечу в точке HPS
  const neckC1: Point = {
    x: hps.x * (isBoat ? 0.68 : 0.55),
    y: cbNeckY,
  };
  const neckHandle2Len = Math.min(effectiveBackNeckDrop * 0.68, hps.x * 0.38);
  const neckC2: Point = addPoints(hps, scalePoint(shared.shoulderDownPerp, neckHandle2Len));

  const neckSegment: CubicBezierSegment = applySegmentOverride(
    {
      kind: 'cubic',
      p0: cbNeck,
      c1: neckC1,
      c2: neckC2,
      p3: { ...hps },
      edgeType: 'seam',
      label: 'back-neck',
    },
    fit.curveOverrides,
  );

  // 2. Плечевой шов (HPS -> SP)
  const shoulderSegment: LineSegment = {
    kind: 'line',
    p0: { ...hps },
    p1: { ...sp },
    edgeType: 'seam',
    label: 'back-shoulder',
  };

  // 3. Пройма спинки (SP -> Arm_side): 90° к плечу в SP и 90° к боковому шву в Arm_side
  const deltaY = Math.max(80, shared.armSide.y - sp.y);
  const deltaX = Math.max(15, shared.armSide.x - sp.x);

  const maxSafeL1 = (0.82 * deltaY) / Math.max(0.25, shared.shoulderDownPerp.y);
  const armL1 = Math.min(0.52 * deltaY, maxSafeL1);
  let armL2 = clamp(0.62 * deltaX + 26, 28, shared.armSide.x - 35);

  const armC1: Point = addPoints(sp, scalePoint(shared.shoulderDownPerp, armL1));

  // Прямой учет мерки Шс (1/2 ширины спины ЦОТШЛ), если она явно задана портным:
  // подбираем длину нижнего рычага armL2 вдоль касательной 90°, чтобы в средней трети (t=0.5)
  // ширина спинки проходила через целевую координату (Шс + 1/4 прибавки к груди).
  if (measurements.backHalfWidth !== undefined && measurements.backHalfWidth > 0) {
    const targetMidX = clamp(
      measurements.backHalfWidth + fit.chestEase * 0.12,
      hps.x + 45,
      shared.armSide.x - 8,
    );
    // Из формулы кубической кривой Безье при t = 0.5:
    // B_x(0.5) = 0.125*sp.x + 0.375*armC1.x + 0.375*(armSide.x - armL2*tx) + 0.125*armSide.x
    const tx = Math.max(0.2, shared.armscyeEndTangent.x);
    const baseMidX = 0.125 * sp.x + 0.375 * armC1.x + 0.5 * shared.armSide.x;
    const solvedL2 = (baseMidX - targetMidX) / (0.375 * tx);
    armL2 = clamp(solvedL2, 20, shared.armSide.x - 30);
  }

  const armC2: Point = subPoints(
    shared.armSide,
    scalePoint(shared.armscyeEndTangent, armL2),
  );

  const armscyeSegment: CubicBezierSegment = applySegmentOverride(
    {
      kind: 'cubic',
      p0: { ...sp },
      c1: armC1,
      c2: armC2,
      p3: { ...shared.armSide },
      edgeType: 'seam',
      label: 'back-armscye',
    },
    fit.curveOverrides,
  );

  // 4. Боковой шов (Arm_side -> Hem_side)
  const rawSideSegment = buildBodySideSeamSegment(shared, 'back-side');
  const sideSegment: Segment =
    rawSideSegment.kind === 'cubic'
      ? applySegmentOverride(rawSideSegment, fit.curveOverrides)
      : rawSideSegment;

  // 5. Низ спинки (Hem_side -> CB_hem):
  // прямая для строго вертикального бокового шва; плавная лекальная дуга 90° при наклоне/изгибе бока
  const rawHemSegment: Segment =
    shared.hemSideLiftMm <= 0.2 && Math.abs(shared.hemStartTangent.y) <= 1e-3
      ? {
          kind: 'line',
          p0: { ...shared.hemSide },
          p1: cbHem,
          edgeType: 'hem',
          label: 'back-hem',
        }
      : {
          kind: 'cubic',
          p0: { ...shared.hemSide },
          c1: addPoints(
            shared.hemSide,
            scalePoint(shared.hemStartTangent, shared.bottomHalfBodyWidthMm * 0.38),
          ),
          c2: { x: shared.bottomHalfBodyWidthMm * 0.42, y: shared.garmentLengthMm },
          p3: cbHem,
          edgeType: 'hem',
          label: 'back-hem',
        };
  const hemSegment: Segment =
    rawHemSegment.kind === 'cubic'
      ? applySegmentOverride(rawHemSegment, fit.curveOverrides)
      : rawHemSegment;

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

  // Опциональный боковой разрез внизу (Этап 8.3)
  const sideSlitMm = clamp(fit.sideSlitHeightMm ?? 0, 0, 160);
  const internalPaths: InternalMarking[] = [];
  if (sideSlitMm >= 10) {
    const slitSample = pointOnChainFromEnd([sideSegment], sideSlitMm);
    notches.push(
      projectNotchToCutContour(
        {
          id: 'back-side-slit',
          seamPoint: slitSample.point,
          inwardNormal: slitSample.inwardNormal,
          lengthMm: 6,
          arcDistanceMm: sideSlitMm,
          label: `Разрез ${sideSlitMm} мм`,
        },
        cutContour,
        fit.seamAllowance,
      ),
    );
    internalPaths.push({
      id: 'back-slit-facing',
      dashed: true,
      label: `Разрез ${sideSlitMm}`,
      labelPos: {
        x: slitSample.point.x - 24,
        y: (slitSample.point.y + shared.hemSide.y) * 0.5,
      },
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: { x: slitSample.point.x - 12, y: slitSample.point.y },
            p1: { x: shared.hemSide.x - 12, y: shared.hemSide.y },
            edgeType: 'seam',
          },
        ],
      },
    });
  }

  const grainX = shared.halfBodyWidthMm * 0.28;
  const grainTopY = Math.max(cbNeckY + 110, shared.armscyeDepthMm * 0.75);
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
      start: { x: 0, y: cbNeckY + 45 },
      end: { x: 0, y: shared.garmentLengthMm - 45 },
      inwardNormal: { x: 1, y: 0 },
      label: 'СГИБ ТКАНИ (ПРИПУСК 0 ММ)',
    },
    internalPaths: internalPaths.length > 0 ? internalPaths : undefined,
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
    hemSegment,
    neckLengthMm: cubicLength(neckSegment),
    shoulderLengthMm: segmentLength(shoulderSegment),
    armscyeLengthMm: armscyeLen,
    sideLengthMm: segmentLength(sideSegment),
  };
}
