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
  pointOnSegmentAtArcDistance,
  segmentEndPoint,
  segmentLength,
  segmentStartPoint,
} from '../../geometry/bezier';
import { applySegmentOverride } from '../../geometry/curveOverrides';
import { splitSegmentBetween } from '../../geometry/measureTools';
import {
  addPoints,
  clamp,
  normalizeVec,
  scalePoint,
  subPoints,
} from '../../geometry/math';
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
  const neckShape = fit.necklineShape ?? 'crew';
  const isBoat = neckShape === 'boat';
  const isVNeck = neckShape === 'v_neck';

  const effectiveBackDepth = isBoat
    ? Math.min(fit.backNeckDepth, 22)
    : fit.backNeckDepth;
  const targetFrontDepth = isBoat
    ? Math.min(fit.frontNeckDepth, 58)
    : fit.frontNeckDepth;

  const rawFrontNeckDepth = clamp(
    targetFrontDepth,
    Math.max(20, effectiveBackDepth + 12),
    shared.armscyeDepthMm * 0.85,
  );
  const cfNeckY = clamp(
    hps.y + rawFrontNeckDepth,
    hps.y + 24,
    shared.armscyeDepthMm * 0.92,
  );
  const effectiveFrontNeckDrop = Math.max(20, cfNeckY - hps.y);

  const bustDartMm = clamp(fit.bustDartDepthMm ?? 0, 0, 60);
  const hasBustDart = bustDartMm >= 4;
  const baseSideVec = subPoints(shared.hemSide, shared.armSide);
  const baseSideUnit = normalizeVec(baseSideVec);
  // При наличии нагрудной вытачки из бокового шва опускаем низ полочки на величину раствора вытачки,
  // чтобы после стачивания вытачки длина бокового шва полочки совпала со спинкой с точностью 0.00 мм!
  const dartDropShift = hasBustDart
    ? scalePoint(baseSideUnit, bustDartMm)
    : { x: 0, y: 0 };

  const frontHemSide: Point = addPoints(shared.hemSide, dartDropShift);
  const cfNeck: Point = { x: 0, y: cfNeckY };
  const cfHemY = shared.garmentLengthMm + shared.frontHemDropMm + dartDropShift.y;
  const cfHem: Point = { x: 0, y: cfHemY };

  // 1. Горловина переда (CF_neck -> HPS): круглая (90°), лодочка (широкая 90°) или V-образная (анатомический мысик)
  const neckC1: Point = isVNeck
    ? {
        x: hps.x * 0.35,
        y: cfNeckY - effectiveFrontNeckDrop * 0.32,
      }
    : {
        x: hps.x * (isBoat ? 0.68 : 0.55),
        y: cfNeckY,
      };
  const neckHandle2Len = isVNeck
    ? Math.min(effectiveFrontNeckDrop * 0.28, hps.x * 0.25)
    : Math.min(effectiveFrontNeckDrop * 0.56, hps.x * 0.62);
  const neckC2: Point = addPoints(hps, scalePoint(shared.shoulderDownPerp, neckHandle2Len));

  const neckSegment: CubicBezierSegment = applySegmentOverride(
    {
      kind: 'cubic',
      p0: cfNeck,
      c1: neckC1,
      c2: neckC2,
      p3: { ...hps },
      edgeType: 'seam',
      label: 'front-neck',
    },
    fit.curveOverrides,
  );

  // 2. Плечевой шов (длина строго равна плечевому шву спинки)
  const shoulderSegment: LineSegment = {
    kind: 'line',
    p0: { ...hps },
    p1: { ...sp },
    edgeType: 'seam',
    label: 'front-shoulder',
  };

  // 3. Пройма переда (SP -> Arm_side): глубже выгнута внутрь относительно спинки,
  // сохраняя 90° к плечу в SP и 90° к боковому шву в Arm_side
  const armscyeSegment: CubicBezierSegment = computeBaseFrontArmscye(
    measurements,
    fit,
    shared,
  );

  // 4. Боковой шов (идентичен спинке -> строгое равенство длин даже при ручной правке Безье или нагрудной вытачке)
  const rawSideSegment = buildBodySideSeamSegment(shared, 'front-side');
  const baseSideSegment: Segment =
    rawSideSegment.kind === 'cubic'
      ? applySegmentOverride(rawSideSegment, fit.curveOverrides)
      : rawSideSegment;

  const internalPaths: InternalMarking[] = [];
  let sideContourSegments: Segment[] = [baseSideSegment];
  let primarySideSegment: Segment = baseSideSegment;
  let sewnSideLengthMm = segmentLength(baseSideSegment);
  let dartNotchPoints: Array<{ pt: Point; normal: Point; id: string; label: string }> = [];

  if (hasBustDart) {
    // Размещаем раствор нагрудной вытачки на 62 мм ниже подмышки с небольшим выступом «домика» наружу (+4 мм).
    // Точно разрезаем базовый сегмент бокового шва (прямую или S-кривую Безье приталенного силуэта)
    // и сдвигаем нижнюю часть на dartDropShift, чтобы суммарная длина бокового шва после стачивания
    // вытачки и углы 90° у подмышки и низа сохранялись идеально во всех 3 силуэтах!
    const upperOffsetMm = clamp(62, 25, segmentLength(baseSideSegment) * 0.45);
    const splitSample = pointOnSegmentAtArcDistance(baseSideSegment, upperOffsetMm);
    const rawUpper = splitSegmentBetween(baseSideSegment, 0, splitSample.t);
    const rawLower = splitSegmentBetween(baseSideSegment, splitSample.t, 1);

    if (rawUpper && rawLower) {
      const upperLeg: Segment = { ...rawUpper, label: 'front-side-upper' };
      const shiftedLower: Segment =
        rawLower.kind === 'line'
          ? {
              ...rawLower,
              p0: addPoints(rawLower.p0, dartDropShift),
              p1: addPoints(rawLower.p1, dartDropShift),
              label: 'front-side',
            }
          : {
              ...rawLower,
              p0: addPoints(rawLower.p0, dartDropShift),
              c1: addPoints(rawLower.c1, dartDropShift),
              c2: addPoints(rawLower.c2, dartDropShift),
              p3: addPoints(rawLower.p3, dartDropShift),
              label: 'front-side',
            };

      const dartTopPt = segmentEndPoint(upperLeg);
      const dartBotPt = segmentStartPoint(shiftedLower);
      const dartSpanDir = normalizeVec(subPoints(dartBotPt, dartTopPt));
      const sideOutward = normalizeVec({ x: dartSpanDir.y, y: -dartSpanDir.x });
      const sideInward = { x: -sideOutward.x, y: -sideOutward.y };
      const dartMidPt = addPoints(
        addPoints(dartTopPt, scalePoint(dartDropShift, 0.5)),
        scalePoint(sideOutward, 4),
      );
      const bustApex: Point = {
        x: Math.round(clamp(shared.halfBodyWidthMm * 0.34, 85, 130)),
        y: Math.round(dartTopPt.y + bustDartMm * 0.35),
      };

      const roofTop: LineSegment = {
        kind: 'line',
        p0: dartTopPt,
        p1: dartMidPt,
        edgeType: 'seam',
        label: 'front-dart-roof-1',
      };
      const roofBot: LineSegment = {
        kind: 'line',
        p0: dartMidPt,
        p1: dartBotPt,
        edgeType: 'seam',
        label: 'front-dart-roof-2',
      };

      sideContourSegments = [upperLeg, roofTop, roofBot, shiftedLower];
      primarySideSegment = shiftedLower;
      sewnSideLengthMm = segmentLength(upperLeg) + segmentLength(shiftedLower);

      dartNotchPoints = [
        {
          pt: dartTopPt,
          normal: sideInward,
          id: 'front-dart-top',
          label: 'Вытачка верх',
        },
        {
          pt: dartBotPt,
          normal: sideInward,
          id: 'front-dart-bot',
          label: 'Вытачка низ',
        },
      ];

      internalPaths.push({
        id: 'front-bust-dart',
        dashed: false,
        label: `Вытачка ${bustDartMm} мм`,
        labelPos: {
          x: (bustApex.x + dartTopPt.x) * 0.5,
          y: bustApex.y - 6,
        },
        contour: {
          closed: false,
          segments: [
            {
              kind: 'line',
              p0: dartTopPt,
              p1: bustApex,
              edgeType: 'seam',
            },
            {
              kind: 'line',
              p0: bustApex,
              p1: dartBotPt,
              edgeType: 'seam',
            },
          ],
        },
      });
    }
  }

  // 5. Низ полочки (Hem_side -> CF_hem): 90° к боковому шву и 90° к сгибу
  const totalHemDrop = cfHemY - frontHemSide.y;
  const rawHemSegment: Segment =
    Math.abs(totalHemDrop) <= 1e-6 &&
    shared.hemSideLiftMm <= 0.2 &&
    Math.abs(shared.hemStartTangent.y) <= 1e-3
      ? {
          kind: 'line',
          p0: { ...frontHemSide },
          p1: cfHem,
          edgeType: 'hem',
          label: 'front-hem',
        }
      : {
          kind: 'cubic',
          p0: { ...frontHemSide },
          c1: addPoints(
            frontHemSide,
            scalePoint(shared.hemStartTangent, shared.bottomHalfBodyWidthMm * 0.42),
          ),
          c2: { x: shared.bottomHalfBodyWidthMm * 0.42, y: cfHemY },
          p3: cfHem,
          edgeType: 'hem',
          label: 'front-hem',
        };
  const hemSegment: Segment =
    rawHemSegment.kind === 'cubic'
      ? applySegmentOverride(rawHemSegment, fit.curveOverrides)
      : rawHemSegment;

  // 6. Центр переда — сгиб (CF_hem -> CF_neck, припуск = 0 мм), полный разворот под кнопки ИЛИ американская пройма со сгибом
  const hasLeftShoulderSnaps = fit.shoulderConstruction === 'left_shoulder_snaps';
  const isEnvelopeNeck = fit.shoulderConstruction === 'envelope';
  const foldSegment: LineSegment = {
    kind: 'line',
    p0: cfHem,
    p1: cfNeck,
    edgeType: 'fold',
    label: 'front-fold',
  };

  const placketBuild = hasLeftShoulderSnaps
    ? buildLeftShoulderPlacket({
        pieceKind: 'front',
        hpsPos: hps,
        spPos: sp,
        centerNeckY: cfNeckY,
        centerHemY: cfHemY,
      })
    : null;

  const envelopeBuild = isEnvelopeNeck
    ? buildEnvelopeShoulderExtension({
        pieceKind: 'front',
        centerNeckY: cfNeckY,
        ownHps: hps,
        ownSp: sp,
        ownBaseArmscye: armscyeSegment,
        mateHps: shared.backHps,
        mateSp: shared.backSp,
        mateBaseArmscye: computeBaseBackArmscye(measurements, fit, shared),
        fit,
      })
    : null;

  if (placketBuild) {
    internalPaths.push(...placketBuild.internalMarkings);
  }
  if (envelopeBuild) {
    internalPaths.push(...envelopeBuild.internalMarkings);
  }

  const effectiveNeckSegment = envelopeBuild
    ? envelopeBuild.envelopeNeckSegment
    : neckSegment;

  const mirroredSideSegments: Segment[] = [...sideContourSegments]
    .reverse()
    .map((seg, idx) =>
      reflectAndReverseSegmentX(
        seg,
        idx === 0 && sideContourSegments.length === 1
          ? 'front-side-mirror'
          : `front-side-mirror-${idx}`,
      ),
    );

  const seamContour: Contour =
    hasLeftShoulderSnaps && placketBuild
      ? {
          closed: true,
          segments: [
            neckSegment,
            ...placketBuild.placketSegmentsCW,
            armscyeSegment,
            ...sideContourSegments,
            hemSegment,
            reflectAndReverseSegmentX(hemSegment, 'front-hem-mirror'),
            ...mirroredSideSegments,
            reflectAndReverseSegmentX(armscyeSegment, 'front-armscye-mirror'),
            reflectAndReverseSegmentX(shoulderSegment, 'front-shoulder'),
            reflectAndReverseSegmentX(neckSegment, 'front-neck-mirror'),
          ],
        }
      : isEnvelopeNeck && envelopeBuild
        ? {
            closed: true,
            segments: [
              envelopeBuild.envelopeNeckSegment,
              envelopeBuild.armscyeOverlapSegment,
              armscyeSegment,
              ...sideContourSegments,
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
              ...sideContourSegments,
              hemSegment,
              foldSegment,
            ],
          };

  const cutContour = buildOffsetContour(seamContour, {
    seamAllowance: fit.seamAllowance,
    hemAllowance: fit.hemAllowance,
    placketAllowance: LEFT_SHOULDER_PLACKET_TURN_UNDER_MM,
  });

  // Ответная одиночная надсечка на пройме полочки: 80 мм от Arm_side (масштабируется для малышей)
  const armscyeLen = cubicLength(armscyeSegment);
  const notchDist =
    armscyeLen < 160
      ? Math.round(armscyeLen * 0.38)
      : Math.min(80, armscyeLen * 0.65);
  const sample = pointOnChainFromEnd([armscyeSegment], notchDist);

  const rawFrontArmNotch: Omit<Notch, 'cutPoint'> = {
    id: 'front-armscye-1',
    seamPoint: sample.point,
    inwardNormal: sample.inwardNormal,
    lengthMm: 5,
    arcDistanceMm: notchDist,
    label: 'Перед 1',
  };

  const notches: Notch[] = [
    projectNotchToCutContour(rawFrontArmNotch, cutContour, fit.seamAllowance),
  ];

  if (hasLeftShoulderSnaps) {
    notches.push(
      projectNotchToCutContour(
        mirrorNotchAcrossX(rawFrontArmNotch, 'front-armscye-right-1', 'Перед П1'),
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

  for (const dn of dartNotchPoints) {
    const rawDn: Omit<Notch, 'cutPoint'> = {
      id: dn.id,
      seamPoint: dn.pt,
      inwardNormal: dn.normal,
      lengthMm: 5.5,
      label: dn.label,
    };
    notches.push(
      projectNotchToCutContour(rawDn, cutContour, fit.seamAllowance),
    );
    if (hasLeftShoulderSnaps) {
      notches.push(
        projectNotchToCutContour(
          mirrorNotchAcrossX(rawDn, `${dn.id}-right`),
          cutContour,
          fit.seamAllowance,
        ),
      );
    }
  }

  // Опциональный боковой разрез внизу полочки
  const sideSlitMm = clamp(fit.sideSlitHeightMm ?? 0, 0, 160);
  if (sideSlitMm >= 10) {
    const slitSample = pointOnChainFromEnd([primarySideSegment], sideSlitMm);
    const rawSlitNotch: Omit<Notch, 'cutPoint'> = {
      id: 'front-side-slit',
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
          mirrorNotchAcrossX(rawSlitNotch, 'front-side-slit-right'),
          cutContour,
          fit.seamAllowance,
        ),
      );
    }
    internalPaths.push({
      id: 'front-slit-facing',
      dashed: true,
      label: `Разрез ${sideSlitMm}`,
      labelPos: {
        x: slitSample.point.x - 24,
        y: (slitSample.point.y + frontHemSide.y) * 0.5,
      },
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: { x: slitSample.point.x - 12, y: slitSample.point.y },
            p1: { x: frontHemSide.x - 12, y: frontHemSide.y },
            edgeType: 'seam',
          },
        ],
      },
    });
  }

  const isCompactTorso = shared.garmentLengthMm < 450;
  const grainX = hasLeftShoulderSnaps
    ? -Math.round(shared.halfBodyWidthMm * 0.48)
    : shared.halfBodyWidthMm * 0.28;
  const grainTopY = isCompactTorso
    ? Math.round(shared.armscyeDepthMm + 16)
    : Math.max(cfNeckY + 95, shared.armscyeDepthMm * 0.78);
  const grainBottomY = isCompactTorso
    ? Math.round(cfHemY - 22)
    : Math.max(grainTopY + 140, shared.garmentLengthMm - 110);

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
    foldLine: hasLeftShoulderSnaps
      ? undefined
      : {
          start: { x: 0, y: cfNeckY + (isCompactTorso ? 20 : 45) },
          end: { x: 0, y: cfHemY - (isCompactTorso ? 20 : 45) },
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
              shared.armscyeDepthMm + (cfHemY - shared.armscyeDepthMm) * 0.35,
            )
          : shared.armscyeDepthMm + 115,
      },
      title: hasLeftShoulderSnaps
        ? 'Полочка (в разворот)'
        : isEnvelopeNeck
          ? 'Полочка (амер. пройма)'
          : 'Полочка (1/2 со сгибом)',
      size: sizeLabel,
      cutQuantity: hasLeftShoulderSnaps
        ? 'Кроить: 1 дет. (в разворот, левое плечо — с застёжкой)'
        : isEnvelopeNeck
          ? 'Кроить: 1 дет. со сгибом (нахлёст сверху)'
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
    sideSegment: primarySideSegment,
    hemSegment,
    neckLengthMm: cubicLength(effectiveNeckSegment),
    shoulderLengthMm: segmentLength(shoulderSegment),
    armscyeLengthMm: armscyeLen,
    sideLengthMm: sewnSideLengthMm,
  };
}
