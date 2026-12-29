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
  pointOnChainFromEnd,
  pointOnChainFromStart,
  segmentsChainLength,
} from '../../geometry/bezier';
import { applySegmentOverride } from '../../geometry/curveOverrides';
import {
  addPoints,
  clamp,
  distanceBetween,
  normalizeVec,
  scalePoint,
  subPoints,
} from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';

export interface SleeveCapCurves {
  frontUpper: CubicBezierSegment;
  frontLower: CubicBezierSegment;
  backLower: CubicBezierSegment;
  backUpper: CubicBezierSegment;
  underarmFront: Point;
  underarmBack: Point;
  hemFront: Point;
  hemBack: Point;
  capTop: Point;
  capLengthMm: number;
}

export interface DraftSleeveResult {
  piece: PatternPiece;
  capHeightMm: number;
  capLengthMm: number;
  capTargetMm: number;
  capEaseActualPercent: number;
  bicepWidthMm: number;
  solverIterations: number;
  curves: SleeveCapCurves;
}

/**
 * Строит геометрию S-образного оката рукава (2 сопряженные кубические кривые Безье на передней
 * ветви и 2 на задней ветви) для заданной высоты оката `capHeightMm`.
 */
function buildSleeveCapForHeight(
  halfBicepMm: number,
  capHeightMm: number,
  effectiveSleeveLengthMm: number,
  taperPerSideMm: number,
): SleeveCapCurves {
  const capTop: Point = { x: 0, y: 0 };
  const underarmFront: Point = { x: halfBicepMm, y: capHeightMm };
  const underarmBack: Point = { x: -halfBicepMm, y: capHeightMm };
  const hemFront: Point = {
    x: halfBicepMm - taperPerSideMm,
    y: effectiveSleeveLengthMm,
  };
  const hemBack: Point = {
    x: -(halfBicepMm - taperPerSideMm),
    y: effectiveSleeveLengthMm,
  };

  const underarmSpanY = Math.max(30, effectiveSleeveLengthMm - capHeightMm);

  // Касательные в точках подмышки строго перпендикулярны нижним швам рукава (90°)
  const tangentUnderarmFront = normalizeVec({
    x: underarmSpanY,
    y: taperPerSideMm,
  });
  const tangentUnderarmBack = normalizeVec({
    x: underarmSpanY,
    y: -taperPerSideMm,
  });

  // --- Передняя ветвь оката: Cap_top (0,0) -> M_front -> Underarm_front (+R, H) ---
  // В нижней трети передняя ветвь глубже вогнута (повторяя форму проймы переда)
  const midFront: Point = {
    x: halfBicepMm * 0.5,
    y: capHeightMm * 0.49,
  };
  const tangentMidFront = normalizeVec({
    x: halfBicepMm * 0.72,
    y: capHeightMm * 1.16,
  });

  const distTopToMidFront = distanceBetween(capTop, midFront);
  const distMidToUnderFront = distanceBetween(midFront, underarmFront);

  const frontUpper: CubicBezierSegment = {
    kind: 'cubic',
    p0: capTop,
    c1: { x: halfBicepMm * 0.23, y: 0 }, // Строго горизонтальная касательная (90° к долевой)
    c2: subPoints(midFront, scalePoint(tangentMidFront, distTopToMidFront * 0.34)),
    p3: midFront,
    edgeType: 'seam',
    label: 'sleeve-cap-front-upper',
  };

  const frontLower: CubicBezierSegment = {
    kind: 'cubic',
    p0: midFront,
    c1: addPoints(midFront, scalePoint(tangentMidFront, distMidToUnderFront * 0.38)),
    c2: subPoints(underarmFront, scalePoint(tangentUnderarmFront, halfBicepMm * 0.26)),
    p3: underarmFront,
    edgeType: 'seam',
    label: 'sleeve-cap-front-lower',
  };

  // --- Задняя ветвь оката (обход по часовой стрелке): Underarm_back (-R, H) -> M_back -> Cap_top (0,0) ---
  const midBack: Point = {
    x: -halfBicepMm * 0.52,
    y: capHeightMm * 0.45,
  };
  // Направление движения от Underarm_back вверх-вправо к Cap_top: dx > 0, dy < 0
  const tangentMidBack = normalizeVec({
    x: halfBicepMm * 0.76,
    y: -capHeightMm * 1.08,
  });

  const distUnderToMidBack = distanceBetween(underarmBack, midBack);
  const distMidToTopBack = distanceBetween(midBack, capTop);

  const backLower: CubicBezierSegment = {
    kind: 'cubic',
    p0: underarmBack,
    c1: addPoints(underarmBack, scalePoint(tangentUnderarmBack, halfBicepMm * 0.22)),
    c2: subPoints(midBack, scalePoint(tangentMidBack, distUnderToMidBack * 0.31)),
    p3: midBack,
    edgeType: 'seam',
    label: 'sleeve-cap-back-lower',
  };

  const backUpper: CubicBezierSegment = {
    kind: 'cubic',
    p0: midBack,
    c1: addPoints(midBack, scalePoint(tangentMidBack, distMidToTopBack * 0.34)),
    c2: { x: -halfBicepMm * 0.24, y: 0 }, // Строго горизонтальная касательная в Cap_top (90° к долевой)
    p3: capTop,
    edgeType: 'seam',
    label: 'sleeve-cap-back-upper',
  };

  const capLengthMm = segmentsChainLength([
    frontUpper,
    frontLower,
    backLower,
    backUpper,
  ]);

  return {
    frontUpper,
    frontLower,
    backLower,
    backUpper,
    underarmFront,
    underarmBack,
    hemFront,
    hemBack,
    capTop,
    capLengthMm,
  };
}

/**
 * Бинарный солвер высоты оката рукава H_cap (Раздел 4.4 ТЗ):
 * подбирает H_cap так, чтобы фактическая длина дуги оката равнялась L_capTarget с точностью <= 0.1 мм.
 */
export function solveSleeveCapHeight(params: {
  halfBicepMm: number;
  capTargetMm: number;
  sleeveLengthMm: number;
  taperPerSideMm: number;
}): {
  capHeightMm: number;
  curves: SleeveCapCurves;
  iterations: number;
} {
  const evalAt = (h: number) => {
    const minUnderarmMm = params.halfBicepMm >= 120 ? 45 : 18;
    const effLen = Math.max(params.sleeveLengthMm, h + minUnderarmMm);
    return buildSleeveCapForHeight(
      params.halfBicepMm,
      h,
      effLen,
      params.taperPerSideMm,
    );
  };

  // Базовый диапазон по ТЗ: [80 мм, 220 мм], с адаптивным расширением при экстремальных мерках
  let lo = 80;
  let hi = 220;

  let loCurves = evalAt(lo);
  if (loCurves.capLengthMm > params.capTargetMm) {
    lo = 25;
    loCurves = evalAt(lo);
  }

  let hiCurves = evalAt(hi);
  if (hiCurves.capLengthMm < params.capTargetMm) {
    hi = 340;
    hiCurves = evalAt(hi);
  }

  if (params.capTargetMm <= loCurves.capLengthMm) {
    return { capHeightMm: lo, curves: loCurves, iterations: 1 };
  }
  if (params.capTargetMm >= hiCurves.capLengthMm) {
    return { capHeightMm: hi, curves: hiCurves, iterations: 1 };
  }

  let bestH = (lo + hi) * 0.5;
  let bestCurves = evalAt(bestH);
  let iterations = 0;

  for (let iter = 0; iter < 30; iter += 1) {
    iterations = iter + 1;
    bestH = (lo + hi) * 0.5;
    bestCurves = evalAt(bestH);
    const diff = bestCurves.capLengthMm - params.capTargetMm;

    if (Math.abs(diff) <= 0.05) {
      break;
    }
    if (diff < 0) {
      lo = bestH;
    } else {
      hi = bestH;
    }
  }

  return {
    capHeightMm: bestH,
    curves: bestCurves,
    iterations,
  };
}

/**
 * Строит деталь 3: Втачной короткий рукав (целая развернутая деталь, ось симметрии X = 0), Раздел 4.4 ТЗ.
 */
export function draftSleeve(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  armscyeInfo: {
    armscyeBackMm: number;
    armscyeFrontMm: number;
    frontNotchArcDistMm: number;
    backNotch1ArcDistMm: number;
    backNotch2ArcDistMm: number;
  },
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftSleeveResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const armscyeTotalMm = armscyeInfo.armscyeBackMm + armscyeInfo.armscyeFrontMm;
  const easePercent = clamp(fit.sleeveCapEasePercent, 0, 4);
  const capTargetMm = armscyeTotalMm * (1 + easePercent / 100);

  const rawBicepFull = measurements.bicep + fit.bicepEase;
  const isChildSleeve = rawBicepFull < 240;
  const bicepWidthMm = Math.max(isChildSleeve ? 130 : 240, rawBicepFull);
  const halfBicepMm = bicepWidthMm / 2;

  const sleeveStyle = fit.sleeveStyle ?? 'short';
  const wristMm = clamp(
    measurements.wrist ?? (isChildSleeve ? 110 : 190),
    isChildSleeve ? 85 : 130,
    320,
  );

  let targetSleeveLengthMm = measurements.sleeveLength;
  let taperPerSideMm = isChildSleeve
    ? targetSleeveLengthMm >= 160
      ? clamp(bicepWidthMm * 0.1, 12, 22)
      : clamp(bicepWidthMm * 0.035, 5, 12)
    : clamp(bicepWidthMm * 0.025, 10, 15);

  if (sleeveStyle === 'three_quarter') {
    targetSleeveLengthMm =
      measurements.sleeveLength >= 380
        ? measurements.sleeveLength
        : Math.round(clamp(measurements.garmentLength * 0.56, 410, 490));
    const forearmFullMm = clamp(
      wristMm * 1.35 + fit.bicepEase * 0.65,
      220,
      bicepWidthMm - 20,
    );
    taperPerSideMm = Math.max(10, (bicepWidthMm - forearmFullMm) * 0.5);
  } else if (sleeveStyle === 'long_cuff') {
    const cuffH = clamp(fit.cuffFinishedHeight ?? 55, 25, 110);
    const fullLongArmMm =
      measurements.sleeveLength >= 500
        ? measurements.sleeveLength
        : Math.round(clamp(measurements.garmentLength * 0.78, 570, 660));
    targetSleeveLengthMm = Math.max(260, fullLongArmMm - cuffH);
    const cuffJoinFullMm = clamp(wristMm + 44, 180, bicepWidthMm - 24);
    taperPerSideMm = Math.max(12, (bicepWidthMm - cuffJoinFullMm) * 0.5);
  }

  const solved = solveSleeveCapHeight({
    halfBicepMm,
    capTargetMm,
    sleeveLengthMm: targetSleeveLengthMm,
    taperPerSideMm,
  });

  const { capHeightMm } = solved;
  const frontUpper = applySegmentOverride(solved.curves.frontUpper, fit.curveOverrides);
  const frontLower = applySegmentOverride(solved.curves.frontLower, fit.curveOverrides);
  const backLower = applySegmentOverride(solved.curves.backLower, fit.curveOverrides);
  const backUpper = applySegmentOverride(solved.curves.backUpper, fit.curveOverrides);
  const curves: SleeveCapCurves = {
    ...solved.curves,
    frontUpper,
    frontLower,
    backLower,
    backUpper,
    capLengthMm: segmentsChainLength([frontUpper, frontLower, backLower, backUpper]),
  };

  const frontUnderarmSegment: LineSegment = {
    kind: 'line',
    p0: { ...curves.underarmFront },
    p1: { ...curves.hemFront },
    edgeType: 'seam',
    label: 'sleeve-underarm-front',
  };

  const hemSegment: LineSegment = {
    kind: 'line',
    p0: { ...curves.hemFront },
    p1: { ...curves.hemBack },
    edgeType: sleeveStyle === 'long_cuff' ? 'seam' : 'hem',
    label: 'sleeve-hem',
  };

  const backUnderarmSegment: LineSegment = {
    kind: 'line',
    p0: { ...curves.hemBack },
    p1: { ...curves.underarmBack },
    edgeType: 'seam',
    label: 'sleeve-underarm-back',
  };

  const seamContour: Contour = {
    closed: true,
    segments: [
      curves.frontUpper,
      curves.frontLower,
      frontUnderarmSegment,
      hemSegment,
      backUnderarmSegment,
      curves.backLower,
      curves.backUpper,
    ],
  };

  const cutContour = buildOffsetContour(seamContour, {
    seamAllowance: fit.seamAllowance,
    hemAllowance: fit.hemAllowance,
  });

  // Обязательные 4 надсечки на окате рукава (1 вершина, 1 перед, 2 зад):
  const frontBranch = [curves.frontUpper, curves.frontLower]; // начало Cap_top, конец Underarm_front
  const backBranch = [curves.backLower, curves.backUpper];   // начало Underarm_back, конец Cap_top

  const frontSample = pointOnChainFromEnd(frontBranch, armscyeInfo.frontNotchArcDistMm);
  const backSample1 = pointOnChainFromStart(backBranch, armscyeInfo.backNotch1ArcDistMm);
  const backSample2 = pointOnChainFromStart(backBranch, armscyeInfo.backNotch2ArcDistMm);

  const notches: Notch[] = [
    projectNotchToCutContour(
      {
        id: 'sleeve-apex',
        seamPoint: { ...curves.capTop },
        inwardNormal: { x: 0, y: 1 },
        lengthMm: 5,
        arcDistanceMm: 0,
        label: 'Плечевой шов',
      },
      cutContour,
      fit.seamAllowance,
    ),
    projectNotchToCutContour(
      {
        id: 'sleeve-front-1',
        seamPoint: frontSample.point,
        inwardNormal: frontSample.inwardNormal,
        lengthMm: 5,
        arcDistanceMm: armscyeInfo.frontNotchArcDistMm,
        label: 'Перед',
      },
      cutContour,
      fit.seamAllowance,
    ),
    projectNotchToCutContour(
      {
        id: 'sleeve-back-1',
        seamPoint: backSample1.point,
        inwardNormal: backSample1.inwardNormal,
        lengthMm: 5,
        arcDistanceMm: armscyeInfo.backNotch1ArcDistMm,
        label: 'Спинка 1',
      },
      cutContour,
      fit.seamAllowance,
    ),
    projectNotchToCutContour(
      {
        id: 'sleeve-back-2',
        seamPoint: backSample2.point,
        inwardNormal: backSample2.inwardNormal,
        lengthMm: 5,
        arcDistanceMm: armscyeInfo.backNotch2ArcDistMm,
        label: 'Спинка 2',
      },
      cutContour,
      fit.seamAllowance,
    ),
  ];

  const effectiveBottomY = curves.hemFront.y;
  const capEaseActualPercent =
    armscyeTotalMm > 1e-6
      ? ((curves.capLengthMm - armscyeTotalMm) / armscyeTotalMm) * 100
      : 0;

  const piece: PatternPiece = {
    id: 'sleeve',
    name: 'Рукав',
    origin: { x: 0, y: 0 },
    seamContour,
    cutContour,
    notches,
    grainline: {
      start: {
        x: effectiveBottomY < 130 ? -Math.round(halfBicepMm * 0.42) : 0,
        y:
          effectiveBottomY < 130
            ? Math.max(18, Math.round(capHeightMm * 0.42))
            : Math.max(24, capHeightMm * 0.22),
      },
      end: {
        x: effectiveBottomY < 130 ? -Math.round(halfBicepMm * 0.42) : 0,
        y:
          effectiveBottomY < 130
            ? Math.max(34, Math.round(effectiveBottomY - 10))
            : Math.max(64, effectiveBottomY - 24),
      },
      label: 'ДОЛЕВАЯ',
    },
    label: {
      position: {
        x: 22,
        y: capHeightMm + Math.max(20, (effectiveBottomY - capHeightMm) * 0.28),
      },
      title:
        sleeveStyle === 'long_cuff'
          ? 'Длинный рукав (под манжету)'
          : sleeveStyle === 'three_quarter'
            ? 'Втачной рукав 3/4'
            : 'Втачной рукав',
      size: sizeLabel,
      cutQuantity: 'Кроить: 2 дет. зеркально',
      allowanceInfo:
        sleeveStyle === 'long_cuff'
          ? `Припуски: все срезы ${fit.seamAllowance} мм (низ под манжету)`
          : `Припуски: швы ${fit.seamAllowance} мм, низ ${fit.hemAllowance} мм`,
      generatedDate,
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };

  return {
    piece,
    capHeightMm,
    capLengthMm: curves.capLengthMm,
    capTargetMm,
    capEaseActualPercent,
    bicepWidthMm,
    solverIterations: solved.iterations,
    curves,
  };
}
