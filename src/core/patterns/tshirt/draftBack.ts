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
import { addPoints, clamp, scalePoint } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import {
  buildEnvelopeShoulderExtension,
  computeBaseBackArmscye,
  computeBaseFrontArmscye,
} from './envelopeNeck';
import { buildBodySideSeamSegment, type BodySharedParams } from './shared';
import {
  buildLeftShoulderPlacket,
  LEFT_SHOULDER_PLACKET_TURN_UNDER_MM,
  mirrorNotchAcrossX,
  reflectAndReverseSegmentX,
} from './shoulderSnaps';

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
  const armscyeSegment: CubicBezierSegment = computeBaseBackArmscye(
    measurements,
    fit,
    shared,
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

  // 6. Центр спинки — сгиб (CB_hem -> CB_neck, припуск = 0 мм), полный разворот под кнопки ИЛИ американская пройма со сгибом
  const hasLeftShoulderSnaps = fit.shoulderConstruction === 'left_shoulder_snaps';
  const isEnvelopeNeck = fit.shoulderConstruction === 'envelope';
  const foldSegment: LineSegment = {
    kind: 'line',
    p0: cbHem,
    p1: cbNeck,
    edgeType: 'fold',
    label: 'back-fold',
  };

  const placketBuild = hasLeftShoulderSnaps
    ? buildLeftShoulderPlacket({
        pieceKind: 'back',
        hpsPos: hps,
        spPos: sp,
        centerNeckY: cbNeckY,
        centerHemY: shared.garmentLengthMm,
      })
    : null;

  const envelopeBuild = isEnvelopeNeck
    ? buildEnvelopeShoulderExtension({
        pieceKind: 'back',
        centerNeckY: cbNeckY,
        ownHps: hps,
        ownSp: sp,
        ownBaseArmscye: armscyeSegment,
        mateHps: shared.frontHps,
        mateSp: shared.frontSp,
        mateBaseArmscye: computeBaseFrontArmscye(measurements, fit, shared),
        fit,
      })
    : null;

  const effectiveNeckSegment = envelopeBuild
    ? envelopeBuild.envelopeNeckSegment
    : neckSegment;

  const seamContour: Contour =
    hasLeftShoulderSnaps && placketBuild
      ? {
          closed: true,
          segments: [
            neckSegment,
            shoulderSegment,
            armscyeSegment,
            sideSegment,
            hemSegment,
            reflectAndReverseSegmentX(hemSegment, 'back-hem-mirror'),
            reflectAndReverseSegmentX(sideSegment, 'back-side-mirror'),
            reflectAndReverseSegmentX(armscyeSegment, 'back-armscye-mirror'),
            ...placketBuild.placketSegmentsCW,
            reflectAndReverseSegmentX(neckSegment, 'back-neck-mirror'),
          ],
        }
      : isEnvelopeNeck && envelopeBuild
        ? {
            closed: true,
            segments: [
              envelopeBuild.envelopeNeckSegment,
              envelopeBuild.armscyeOverlapSegment,
              armscyeSegment,
              sideSegment,
              hemSegment,
              foldSegment,
            ],
          }
        : {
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
    placketAllowance: LEFT_SHOULDER_PLACKET_TURN_UNDER_MM,
  });

  // Парные надсечки на пройме спинки: на расстоянии 80 мм и 90 мм (шаг 10 мм) от Arm_side (масштабируются для малышей)
  const armscyeLen = cubicLength(armscyeSegment);
  const notch1Dist =
    armscyeLen < 160
      ? Math.round(armscyeLen * 0.38)
      : Math.min(80, armscyeLen * 0.65);
  const notchStep = armscyeLen < 160 ? 7 : 10;
  const notch2Dist = Math.min(notch1Dist + notchStep, armscyeLen * 0.75);

  const sample1 = pointOnChainFromEnd([armscyeSegment], notch1Dist);
  const sample2 = pointOnChainFromEnd([armscyeSegment], notch2Dist);

  const rawNotch1: Omit<Notch, 'cutPoint'> = {
    id: 'back-armscye-1',
    seamPoint: sample1.point,
    inwardNormal: sample1.inwardNormal,
    lengthMm: 5,
    arcDistanceMm: notch1Dist,
    label: 'Спинка 1',
  };
  const rawNotch2: Omit<Notch, 'cutPoint'> = {
    id: 'back-armscye-2',
    seamPoint: sample2.point,
    inwardNormal: sample2.inwardNormal,
    lengthMm: 5,
    arcDistanceMm: notch2Dist,
    label: 'Спинка 2',
  };

  const notches: Notch[] = [
    projectNotchToCutContour(rawNotch1, cutContour, fit.seamAllowance),
    projectNotchToCutContour(rawNotch2, cutContour, fit.seamAllowance),
  ];

  if (hasLeftShoulderSnaps) {
    notches.push(
      projectNotchToCutContour(
        mirrorNotchAcrossX(rawNotch1, 'back-armscye-left-1', 'Спинка Л1'),
        cutContour,
        fit.seamAllowance,
      ),
      projectNotchToCutContour(
        mirrorNotchAcrossX(rawNotch2, 'back-armscye-left-2', 'Спинка Л2'),
        cutContour,
        fit.seamAllowance,
      ),
    );
  }

  if (envelopeBuild) {
    for (const rn of envelopeBuild.rawOverlapNotches) {
      notches.push(projectNotchToCutContour(rn, cutContour, fit.seamAllowance));
    }
  }

  // Опциональный боковой разрез внизу (Этап 8.3)
  const sideSlitMm = clamp(fit.sideSlitHeightMm ?? 0, 0, 160);
  const internalPaths: InternalMarking[] = placketBuild
    ? [...placketBuild.internalMarkings]
    : envelopeBuild
      ? [...envelopeBuild.internalMarkings]
      : [];
  if (sideSlitMm >= 10) {
    const slitSample = pointOnChainFromEnd([sideSegment], sideSlitMm);
    const rawSlitNotch: Omit<Notch, 'cutPoint'> = {
      id: 'back-side-slit',
      seamPoint: slitSample.point,
      inwardNormal: slitSample.inwardNormal,
      lengthMm: 6,
      arcDistanceMm: sideSlitMm,
      label: `Разрез ${sideSlitMm} мм`,
    };
    notches.push(
      projectNotchToCutContour(rawSlitNotch, cutContour, fit.seamAllowance),
    );
    if (hasLeftShoulderSnaps) {
      notches.push(
        projectNotchToCutContour(
          mirrorNotchAcrossX(rawSlitNotch, 'back-side-slit-left'),
          cutContour,
          fit.seamAllowance,
        ),
      );
    }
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

  const isCompactTorso = shared.garmentLengthMm < 450;
  // В режиме разворота разносим стрелку ДОЛЕВАЯ в левую половину (-0.48 полуширины), чтобы она не пересекалась ни с осью СЕРЕДИНА ДЕТАЛИ, ни с биркой
  const grainX = hasLeftShoulderSnaps
    ? -Math.round(shared.halfBodyWidthMm * 0.48)
    : shared.halfBodyWidthMm * 0.28;
  const grainTopY = isCompactTorso
    ? Math.round(shared.armscyeDepthMm + 16)
    : Math.max(cbNeckY + 110, shared.armscyeDepthMm * 0.75);
  const grainBottomY = isCompactTorso
    ? Math.round(shared.garmentLengthMm - 22)
    : Math.max(grainTopY + 140, shared.garmentLengthMm - 110);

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
    foldLine: hasLeftShoulderSnaps
      ? undefined
      : {
          start: { x: 0, y: cbNeckY + (isCompactTorso ? 22 : 45) },
          end: { x: 0, y: shared.garmentLengthMm - (isCompactTorso ? 22 : 45) },
          inwardNormal: { x: 1, y: 0 },
          label: 'СГИБ ТКАНИ (ПРИПУСК 0 ММ)',
        },
    internalPaths: internalPaths.length > 0 ? internalPaths : undefined,
    snapMarkers: placketBuild?.snapMarkers,
    label: {
      position: {
        x: hasLeftShoulderSnaps ? 0 : shared.halfBodyWidthMm * 0.36,
        y: isCompactTorso
          ? Math.round(
              shared.armscyeDepthMm +
                (shared.garmentLengthMm - shared.armscyeDepthMm) * 0.35,
            )
          : shared.armscyeDepthMm + 115,
      },
      title: hasLeftShoulderSnaps
        ? 'Спинка (в разворот)'
        : isEnvelopeNeck
          ? 'Спинка (амер. пройма)'
          : 'Спинка (1/2 со сгибом)',
      size: sizeLabel,
      cutQuantity: hasLeftShoulderSnaps
        ? 'Кроить: 1 дет. (в разворот, левое плечо — с застёжкой)'
        : isEnvelopeNeck
          ? 'Кроить: 1 дет. со сгибом (нахлёст снизу)'
          : 'Кроить: 1 дет. со сгибом',
      allowanceInfo: hasLeftShoulderSnaps
        ? `Припуски: швы ${fit.seamAllowance} мм, низ ${fit.hemAllowance} мм, планка ${LEFT_SHOULDER_PLACKET_TURN_UNDER_MM} мм`
        : isEnvelopeNeck
          ? `Припуски: швы ${fit.seamAllowance} мм, низ ${fit.hemAllowance} мм, горловина ${(fit.envelopeNeckFinish ?? 'binding') === 'binding' ? '0 мм (окантовка)' : `${fit.seamAllowance} мм`}`
          : `Припуски: швы ${fit.seamAllowance} мм, низ ${fit.hemAllowance} мм, сгиб 0 мм`,
      generatedDate,
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };

  return {
    piece,
    neckSegment: effectiveNeckSegment,
    shoulderSegment,
    armscyeSegment,
    sideSegment,
    hemSegment,
    neckLengthMm: cubicLength(effectiveNeckSegment),
    shoulderLengthMm: segmentLength(shoulderSegment),
    armscyeLengthMm: armscyeLen,
    sideLengthMm: segmentLength(sideSegment),
  };
}
