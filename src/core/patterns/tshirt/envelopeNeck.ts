import {
  computeContourBoundingBox,
  cubicLength,
  pointOnSegmentAtArcDistance,
  segmentStartTangent,
} from '../../geometry/bezier';
import { applySegmentOverride } from '../../geometry/curveOverrides';
import { splitSegmentBetween } from '../../geometry/measureTools';
import {
  addPoints,
  clamp,
  distanceBetween,
  dotVec,
  normalizeVec,
  scalePoint,
  subPoints,
} from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import type {
  Contour,
  CubicBezierSegment,
  EnvelopeNeckFinish,
  InternalMarking,
  Notch,
  PatternPiece,
  Point,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../../types';
import type { BodySharedParams } from './shared';

export const DEFAULT_ENVELOPE_OVERLAP_MM = 18;
export const DEFAULT_ENVELOPE_BINDING_WIDTH_MM = 32;

/**
 * Отражает точку `pt` из локальной системы исходного плеча (`srcN -> srcP`)
 * через линию плеча на ответную деталь (`dstN -> dstP`).
 * Сохраняет точные евклидовы длины и кривизну (определитель матрицы -1, изометрия).
 */
export function reflectPointAcrossShoulderLine(
  pt: Point,
  srcN: Point,
  srcP: Point,
  dstN: Point,
  dstP: Point,
): Point {
  const uSrc = normalizeVec(subPoints(srcP, srcN));
  const nSrc: Point = { x: -uSrc.y, y: uSrc.x }; // перпендикуляр вниз (внутрь стана)

  const uDst = normalizeVec(subPoints(dstP, dstN));
  const nDst: Point = { x: -uDst.y, y: uDst.x };

  const rel = subPoints(pt, srcN);
  const xi = dotVec(rel, uSrc);
  const eta = dotVec(rel, nSrc);

  // Отражение по другую сторону от линии плеча: eta -> -eta
  return addPoints(
    dstN,
    addPoints(scalePoint(uDst, xi), scalePoint(nDst, -eta)),
  );
}

/**
 * Вычисляет базовую (немодифицированную) кубическую кривую проймы Спинки (P_b -> A_b).
 */
export function computeBaseBackArmscye(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  shared: BodySharedParams,
): CubicBezierSegment {
  const hps = shared.backHps;
  const sp = shared.backSp;
  const isChildScale = shared.halfBodyWidthMm < 200;
  const deltaY = Math.max(isChildScale ? 40 : 80, shared.armSide.y - sp.y);
  const deltaX = Math.max(isChildScale ? 10 : 15, shared.armSide.x - sp.x);

  const maxSafeL1 = (0.82 * deltaY) / Math.max(0.25, shared.shoulderDownPerp.y);
  const armL1 = Math.min((isChildScale ? 0.28 : 0.52) * deltaY, maxSafeL1);
  let armL2 = isChildScale
    ? clamp(0.45 * deltaX + 6, 8, Math.max(12, shared.armSide.x - 20))
    : clamp(0.62 * deltaX + 26, 28, shared.armSide.x - 35);

  const armC1: Point = addPoints(sp, scalePoint(shared.shoulderDownPerp, armL1));

  if (measurements.backHalfWidth !== undefined && measurements.backHalfWidth > 0) {
    const targetMidX = clamp(
      measurements.backHalfWidth + fit.chestEase * 0.12,
      hps.x + 45,
      shared.armSide.x - 8,
    );
    const tx = Math.max(0.2, shared.armscyeEndTangent.x);
    const baseMidX = 0.125 * sp.x + 0.375 * armC1.x + 0.5 * shared.armSide.x;
    const solvedL2 = (baseMidX - targetMidX) / (0.375 * tx);
    armL2 = clamp(solvedL2, 20, shared.armSide.x - 30);
  }

  const armC2: Point = subPoints(
    shared.armSide,
    scalePoint(shared.armscyeEndTangent, armL2),
  );

  return applySegmentOverride(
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
}

/**
 * Вычисляет базовую (немодифицированную) кубическую кривую проймы Полочки (P_f -> A_f).
 */
export function computeBaseFrontArmscye(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  shared: BodySharedParams,
): CubicBezierSegment {
  const hps = shared.frontHps;
  const sp = shared.frontSp;
  const isChildScale = shared.halfBodyWidthMm < 200;
  const deltaY = Math.max(isChildScale ? 40 : 80, shared.armSide.y - sp.y);
  const deltaX = Math.max(isChildScale ? 10 : 15, shared.armSide.x - sp.x);

  const maxSafeL1 = (0.86 * deltaY) / Math.max(0.25, shared.shoulderDownPerp.y);
  const armL1 = Math.min((isChildScale ? 0.33 : 0.64) * deltaY, maxSafeL1);
  let armL2 = isChildScale
    ? clamp(0.5 * deltaX + 8.5, 10, Math.max(14, shared.armSide.x - 20))
    : clamp(0.62 * deltaX + 50, 42, shared.armSide.x - 35);

  const armC1: Point = addPoints(sp, scalePoint(shared.shoulderDownPerp, armL1));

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

  return applySegmentOverride(
    {
      kind: 'cubic',
      p0: { ...sp },
      c1: armC1,
      c2: armC2,
      p3: { ...shared.armSide },
      edgeType: 'seam',
      label: 'front-armscye',
    },
    fit.curveOverrides,
  );
}

export interface EnvelopeCapBuild {
  /** Плавная кривая горловины от центра (0, centerNeckY) до расширенной точки проймы E */
  envelopeNeckSegment: CubicBezierSegment;
  /** Изометрически отраженный участок ответной проймы E -> P длиной overlapArmhole */
  armscyeOverlapSegment: CubicBezierSegment;
  /** Конечная точка горловины на продолженной пройме (E_f или E_b) */
  endPointE: Point;
  /** Две обязательные надсечки нахлёста по пройме (в точке P и на overlapArmhole ниже P) */
  rawOverlapNotches: Array<Omit<Notch, 'cutPoint'>>;
  /** Вспомогательная пунктирная линия базового плеча N -> P и подписи надсечек */
  internalMarkings: InternalMarking[];
}

/**
 * Строит геометрию узла «Американская пройма (нахлёст)» для половинки Полочки или Спинки со сгибом:
 * 1) Изометрически отражает верхний участок ответной проймы (длиной overlapArmhole) через линию плеча;
 * 2) Строит единую плавную кривую Безье горловины (90° к сгибу и 90° к продолженной пройме в точке E);
 * 3) Формирует надсечки «ПЛЕЧО / СОВМЕЩЕНИЕ» и «Край спинки» / «Край полочки» + пунктир базового плеча.
 */
export function buildEnvelopeShoulderExtension(params: {
  pieceKind: 'front' | 'back';
  centerNeckY: number;
  ownHps: Point;
  ownSp: Point;
  ownBaseArmscye: CubicBezierSegment;
  mateHps: Point;
  mateSp: Point;
  mateBaseArmscye: CubicBezierSegment;
  fit: TshirtFitOptions;
}): EnvelopeCapBuild {
  const {
    pieceKind,
    centerNeckY,
    ownHps,
    ownSp,
    ownBaseArmscye,
    mateHps,
    mateSp,
    mateBaseArmscye,
    fit,
  } = params;

  const overlapMm = clamp(
    fit.envelopeOverlapMm ?? DEFAULT_ENVELOPE_OVERLAP_MM,
    12,
    Math.min(40, cubicLength(mateBaseArmscye) * 0.45),
  );
  const neckFinish: EnvelopeNeckFinish = fit.envelopeNeckFinish ?? 'binding';

  // 1. Вырезаем верхний участок ответной проймы длиной ровно overlapMm от P_mate
  const mateSample = pointOnSegmentAtArcDistance(mateBaseArmscye, overlapMm);
  const mateTopRaw = splitSegmentBetween(mateBaseArmscye, 0, mateSample.t);
  if (!mateTopRaw || mateTopRaw.kind !== 'cubic') {
    throw new Error('Failed to split mating armscye for envelope shoulder extension');
  }

  // 2. Отражаем через линию плеча (mateHps->mateSp => ownHps->ownSp) и разворачиваем обход E -> P (CW)
  const endPointE = reflectPointAcrossShoulderLine(
    mateTopRaw.p3,
    mateHps,
    mateSp,
    ownHps,
    ownSp,
  );
  const reflC1 = reflectPointAcrossShoulderLine(
    mateTopRaw.c2,
    mateHps,
    mateSp,
    ownHps,
    ownSp,
  );
  const reflC2 = reflectPointAcrossShoulderLine(
    mateTopRaw.c1,
    mateHps,
    mateSp,
    ownHps,
    ownSp,
  );
  const reflP = reflectPointAcrossShoulderLine(
    mateTopRaw.p0,
    mateHps,
    mateSp,
    ownHps,
    ownSp,
  );

  const armscyeOverlapSegment: CubicBezierSegment = {
    kind: 'cubic',
    p0: endPointE,
    c1: reflC1,
    c2: reflC2,
    p3: reflP, // строго совпадает с ownSp
    edgeType: 'seam',
    label: `${pieceKind}-armscye-overlap`,
  };

  // 3. Строим плавную кривую горловины от (0, centerNeckY) до точки E:
  // - у сгиба строго горизонтальная касательная (90° к оси сгиба X = 0);
  // - в точке E подходит под 90° (внутри окна 85°..95°) к продолженной пройме E -> P;
  // - плавно огибает базовое плечо сверху без заужения у шеи и без провисания ниже N -> P.
  const armStartTan = segmentStartTangent(armscyeOverlapSegment);
  let neckEndDir = normalizeVec({ x: armStartTan.y, y: -armStartTan.x });
  if (neckEndDir.x < 0) {
    neckEndDir = { x: -neckEndDir.x, y: -neckEndDir.y };
  }

  const shoulderSpan = distanceBetween(ownHps, endPointE);
  const handle1Len = ownHps.x * 0.58;
  const handle2Len = clamp(shoulderSpan * 0.72, 16, endPointE.x * 0.52);

  const neckP0: Point = { x: 0, y: centerNeckY };
  const neckC1: Point = { x: handle1Len, y: centerNeckY };
  const neckC2: Point = subPoints(endPointE, scalePoint(neckEndDir, handle2Len));

  const envelopeNeckSegment: CubicBezierSegment = applySegmentOverride(
    {
      kind: 'cubic',
      p0: neckP0,
      c1: neckC1,
      c2: neckC2,
      p3: { ...endPointE },
      edgeType: neckFinish === 'binding' ? 'binding' : 'seam',
      label: `${pieceKind}-neck`,
    },
    fit.curveOverrides,
  );

  // 4. Надсечки зоны нахлёста по пройме:
  // - в базовой плечевой точке P («ПЛЕЧО / СОВМЕЩЕНИЕ»)
  // - ниже P на расстоянии overlapMm по собственной пройме («Край спинки» / «Край полочки»)
  const pSample = pointOnSegmentAtArcDistance(ownBaseArmscye, 0);
  const lowerEdgeSample = pointOnSegmentAtArcDistance(ownBaseArmscye, overlapMm);
  const lowerEdgeLabel =
    pieceKind === 'front' ? 'Край спинки' : 'Край полочки';

  const rawOverlapNotches: Array<Omit<Notch, 'cutPoint'>> = [
    {
      id: `${pieceKind}-envelope-shoulder`,
      seamPoint: { ...ownSp },
      inwardNormal: pSample.inwardNormal,
      lengthMm: 5.5,
      arcDistanceMm: cubicLength(ownBaseArmscye),
      label: 'ПЛЕЧО / СОВМЕЩЕНИЕ',
    },
    {
      id:
        pieceKind === 'front'
          ? 'front-envelope-back-edge'
          : 'back-envelope-front-edge',
      seamPoint: lowerEdgeSample.point,
      inwardNormal: lowerEdgeSample.inwardNormal,
      lengthMm: 5.5,
      arcDistanceMm: Math.max(0, cubicLength(ownBaseArmscye) - overlapMm),
      label: lowerEdgeLabel,
    },
  ];

  // 5. Пунктирная вспомогательная линия исходного плеча N -> P и читаемые подписи надсечек внутри детали
  const midBaseShoulder = {
    x: (ownHps.x + ownSp.x) * 0.5,
    y: (ownHps.y + ownSp.y) * 0.5,
  };
  const internalMarkings: InternalMarking[] = [
    {
      id: `${pieceKind}-base-shoulder-ref`,
      dashed: true,
      label: 'ПЛЕЧО / СОВМЕЩЕНИЕ',
      fontSizeMm: 4.3,
      labelPos: {
        x: Math.max(24, midBaseShoulder.x - 4),
        y: midBaseShoulder.y + 6.5,
      },
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: { ...ownHps },
            p1: { ...ownSp },
            edgeType: 'seam',
          },
        ],
      },
    },
    {
      id: `${pieceKind}-overlap-lower-note`,
      dashed: true,
      label: lowerEdgeLabel,
      fontSizeMm: 4.2,
      labelPos: addPoints(
        lowerEdgeSample.point,
        scalePoint(lowerEdgeSample.inwardNormal, 15),
      ),
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: addPoints(
              lowerEdgeSample.point,
              scalePoint(lowerEdgeSample.inwardNormal, 4),
            ),
            p1: addPoints(
              lowerEdgeSample.point,
              scalePoint(lowerEdgeSample.inwardNormal, 8.5),
            ),
            edgeType: 'seam',
          },
        ],
      },
    },
  ];

  return {
    envelopeNeckSegment,
    armscyeOverlapSegment,
    endPointE,
    rawOverlapNotches,
    internalMarkings,
  };
}

/**
 * Генерирует 2 отдельные открытые детали обработки горловины для режима «Американская пройма»:
 * 1) Окантовка / бейка полочки (id: 'neckband') с надсечкой «СЕРЕДИНА ПЕРЕДА»;
 * 2) Окантовка / бейка спинки (id: 'neckband-back') с надсечкой «СЕРЕДИНА СПИНКИ».
 * Длина каждой полосы в крое: L_full * k_растяжения + 20 мм (по 10 мм запаса с каждого края).
 */
export function draftEnvelopeNeckPieces(
  neckInfo: {
    neckFrontHalfMm: number;
    neckBackHalfMm: number;
  },
  fit: TshirtFitOptions,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): {
  frontPiece: PatternPiece;
  backPiece: PatternPiece;
  frontFullNeckMm: number;
  backFullNeckMm: number;
  openNeckPassMm: number;
  frontCutLengthMm: number;
  backCutLengthMm: number;
} {
  const sizeLabel = options.sizeLabel ?? 'Ребёнок 62 см';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);
  const stretchFactor = clamp(fit.neckbandStretchFactor, 0.65, 0.98);
  const neckFinish: EnvelopeNeckFinish = fit.envelopeNeckFinish ?? 'binding';
  const bindingCutWidthMm = clamp(
    fit.envelopeBindingWidthMm ?? DEFAULT_ENVELOPE_BINDING_WIDTH_MM,
    26,
    40,
  );
  const finishedNeckbandW = clamp(fit.neckbandFinishedWidth, 8, 60);

  const frontFullNeckMm = 2 * neckInfo.neckFrontHalfMm;
  const backFullNeckMm = 2 * neckInfo.neckBackHalfMm;
  const openNeckPassMm = frontFullNeckMm + backFullNeckMm;

  const buildStripPiece = (spec: {
    id: 'neckband' | 'neckband-back';
    partTitle: string;
    fullSeamMm: number;
    notchId: string;
    notchLabel: string;
  }): { piece: PatternPiece; cutLengthMm: number } => {
    const cutLengthMm =
      Math.round((spec.fullSeamMm * stretchFactor + 20) * 10) / 10;

    let seamW: number;
    let seamH: number;
    let seamContour: Contour;
    let cutContour: Contour;
    let allowanceInfo: string;

    if (neckFinish === 'binding') {
      // Полоса окантовки (в 3–4 сложения) сразу строится в габарит кроя без внешнего припуска (0 мм)
      seamW = cutLengthMm;
      seamH = bindingCutWidthMm;
      seamContour = {
        closed: true,
        segments: [
          {
            kind: 'line',
            p0: { x: 0, y: 0 },
            p1: { x: seamW, y: 0 },
            edgeType: 'binding',
            label: `${spec.id}-top`,
          },
          {
            kind: 'line',
            p0: { x: seamW, y: 0 },
            p1: { x: seamW, y: seamH },
            edgeType: 'binding',
            label: `${spec.id}-right`,
          },
          {
            kind: 'line',
            p0: { x: seamW, y: seamH },
            p1: { x: 0, y: seamH },
            edgeType: 'binding',
            label: `${spec.id}-bottom`,
          },
          {
            kind: 'line',
            p0: { x: 0, y: seamH },
            p1: { x: 0, y: 0 },
            edgeType: 'binding',
            label: `${spec.id}-left`,
          },
        ],
      };
      cutContour = buildOffsetContour(seamContour, {
        seamAllowance: 0,
        hemAllowance: 0,
      });
      allowanceInfo = `В крое ${cutLengthMm.toFixed(0)}×${seamH} мм (запас +20 мм, К=${stretchFactor})`;
    } else {
      // Притачная бейка вдвое на оверлоке: ширина в крое = 2*ширина_бейки + 2*припуск, длина в крое = L*k + 20
      const sa = Math.max(0, fit.seamAllowance);
      seamW = Math.max(40, Math.round((cutLengthMm - 2 * sa) * 10) / 10);
      seamH = 2 * finishedNeckbandW;
      seamContour = {
        closed: true,
        segments: [
          {
            kind: 'line',
            p0: { x: 0, y: 0 },
            p1: { x: seamW, y: 0 },
            edgeType: 'seam',
            label: `${spec.id}-top`,
          },
          {
            kind: 'line',
            p0: { x: seamW, y: 0 },
            p1: { x: seamW, y: seamH },
            edgeType: 'seam',
            label: `${spec.id}-right`,
          },
          {
            kind: 'line',
            p0: { x: seamW, y: seamH },
            p1: { x: 0, y: seamH },
            edgeType: 'seam',
            label: `${spec.id}-bottom`,
          },
          {
            kind: 'line',
            p0: { x: 0, y: seamH },
            p1: { x: 0, y: 0 },
            edgeType: 'seam',
            label: `${spec.id}-left`,
          },
        ],
      };
      cutContour = buildOffsetContour(seamContour, {
        seamAllowance: sa,
        hemAllowance: sa,
      });
      allowanceInfo = `Припуск ${sa} мм (в крое ${cutLengthMm.toFixed(0)}×${seamH + 2 * sa} мм)`;
    }

    const notch = projectNotchToCutContour(
      {
        id: spec.notchId,
        seamPoint: { x: seamW * 0.5, y: seamH },
        inwardNormal: { x: 0, y: -1 },
        lengthMm: 5,
        arcDistanceMm: seamW * 0.5,
        label: spec.notchLabel,
      },
      cutContour,
      neckFinish === 'binding' ? 0 : fit.seamAllowance,
    );

    const prefixWord = neckFinish === 'binding' ? 'Окантовка' : 'Бейка';
    // Разносим стрелку ДОЛЕВАЯ к самому правому краю полосы (93% длины), чтобы текстовый блок в левых 75% никогда с ней не пересекался
    const grainX = Math.max(seamW - 12, seamW * 0.92);

    const piece: PatternPiece = {
      id: spec.id,
      name: `${prefixWord} ${spec.partTitle}`,
      origin: { x: 0, y: 0 },
      seamContour,
      cutContour,
      notches: [notch],
      grainline: {
        start: { x: grainX, y: 5 },
        end: { x: grainX, y: Math.max(12, seamH - 5) },
        label: 'ДОЛЕВАЯ',
      },
      label: {
        position: { x: 10, y: Math.max(10, seamH * 0.34) },
        title: `${prefixWord} ${spec.partTitle} (${cutLengthMm.toFixed(0)} мм)`,
        size: sizeLabel,
        cutQuantity: 'Кроить: 1 дет.',
        allowanceInfo,
        generatedDate,
      },
      boundingBox: computeContourBoundingBox(seamContour),
      cutBoundingBox: computeContourBoundingBox(cutContour),
    };

    return { piece, cutLengthMm };
  };

  const frontBuilt = buildStripPiece({
    id: 'neckband',
    partTitle: 'полочки',
    fullSeamMm: frontFullNeckMm,
    notchId: 'neckband-front-cf',
    notchLabel: 'СЕРЕДИНА ПЕРЕДА',
  });

  const backBuilt = buildStripPiece({
    id: 'neckband-back',
    partTitle: 'спинки',
    fullSeamMm: backFullNeckMm,
    notchId: 'neckband-back-cb',
    notchLabel: 'СЕРЕДИНА СПИНКИ',
  });

  return {
    frontPiece: frontBuilt.piece,
    backPiece: backBuilt.piece,
    frontFullNeckMm,
    backFullNeckMm,
    openNeckPassMm,
    frontCutLengthMm: frontBuilt.cutLengthMm,
    backCutLengthMm: backBuilt.cutLengthMm,
  };
}
