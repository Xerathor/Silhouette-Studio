import type {
  Point,
  Segment,
  SilhouetteMode,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../../types';
import { addPoints, clamp, normalizeVec, scalePoint, subPoints } from '../../geometry/math';

export interface BodySharedParams {
  silhouetteMode: SilhouetteMode;
  shoulderShiftForwardMm: number;
  /** Полуширина детали (1/4 обхвата) на уровне глубины проймы */
  halfBodyWidthMm: number;
  /** Полуширина детали (1/4 обхвата) по линии низа */
  bottomHalfBodyWidthMm: number;
  /** Полуширина детали на уровне талии (для приталенного силуэта) */
  waistHalfBodyWidthMm: number;
  /** Максимальный полный обхват изделия */
  fullGarmentWidthMm: number;
  chestGarmentWidthMm: number;
  hemGarmentWidthMm: number;
  neckHalfWidthMm: number;
  shoulderHalfWidthMm: number;
  shoulderSlopeMm: number;
  armscyeDepthMm: number;
  garmentLengthMm: number;
  frontHemDropMm: number;
  /** Подъем боковой точки низа при расклешении А-силуэта (против провисания боков) */
  hemSideLiftMm: number;
  hps: Point;
  sp: Point;
  backHps: Point;
  backSp: Point;
  frontHps: Point;
  frontSp: Point;
  armSide: Point;
  hemSide: Point;
  shoulderDir: Point;
  /** Перпендикуляр к линии плеча (HPS -> SP), направленный вниз-влево (внутрь стана). */
  shoulderDownPerp: Point;
  /** Единичный вектор касательной проймы в точке Arm_side (перпендикулярно боковому шву, 90°). */
  armscyeEndTangent: Point;
  /** Единичный вектор касательной линии низа в точке Hem_side (перпендикулярно боковому шву, 90°). */
  hemStartTangent: Point;
  warnings: string[];
}

/**
 * Строит сегмент бокового шва (идентичный для Спинки и Полочки) с учетом выбранного силуэта.
 */
export function buildBodySideSeamSegment(
  shared: BodySharedParams,
  label: string,
): Segment {
  if (shared.silhouetteMode === 'fitted') {
    const spanY = shared.hemSide.y - shared.armSide.y;
    const waistY = shared.armSide.y + spanY * 0.38;
    // Плавная S-дуга с вертикальными касательными в Arm_side и Hem_side (сохраняет 90° с проймой и низом)
    const c1X = shared.waistHalfBodyWidthMm;
    const c2X =
      shared.waistHalfBodyWidthMm * 0.35 + shared.bottomHalfBodyWidthMm * 0.65;
    return {
      kind: 'cubic',
      p0: { ...shared.armSide },
      c1: { x: c1X, y: waistY },
      c2: { x: c2X, y: shared.armSide.y + spanY * 0.74 },
      p3: { ...shared.hemSide },
      edgeType: 'seam',
      label,
    };
  }

  return {
    kind: 'line',
    p0: { ...shared.armSide },
    p1: { ...shared.hemSide },
    edgeType: 'seam',
    label,
  };
}

/**
 * Вычисляет общие опорные параметры и ключевые точки сопряжения Спинки и Полочки (Раздел 4.1 ТЗ + Этап 5).
 */
export function computeBodySharedParams(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
): BodySharedParams {
  const warnings: string[] = [];
  const silhouetteMode: SilhouetteMode = fit.silhouetteMode ?? 'straight';
  const shoulderShiftForwardMm = clamp(fit.shoulderShiftForward ?? 0, -15, 25);

  const chestFull = measurements.chest + fit.chestEase;
  const waistFull = measurements.waist + fit.bellyEase;
  const hipFull = measurements.hip + fit.bellyEase;
  const maxFull = Math.max(chestFull, waistFull, hipFull);

  let halfBodyWidthMm: number;
  let bottomHalfBodyWidthMm: number;
  let waistHalfBodyWidthMm: number;

  if (silhouetteMode === 'a_line') {
    halfBodyWidthMm = chestFull / 4;
    bottomHalfBodyWidthMm = Math.max(halfBodyWidthMm, waistFull / 4, hipFull / 4);
    waistHalfBodyWidthMm = (halfBodyWidthMm + bottomHalfBodyWidthMm) * 0.5;
  } else if (silhouetteMode === 'fitted') {
    halfBodyWidthMm = chestFull / 4;
    bottomHalfBodyWidthMm = Math.max(halfBodyWidthMm * 0.96, hipFull / 4, waistFull / 4);
    const minSafeWaist = Math.min(halfBodyWidthMm, bottomHalfBodyWidthMm) - 28;
    const maxSafeWaist = Math.max(halfBodyWidthMm, bottomHalfBodyWidthMm);
    waistHalfBodyWidthMm = clamp(waistFull / 4, minSafeWaist, maxSafeWaist);
  } else {
    halfBodyWidthMm = maxFull / 4;
    bottomHalfBodyWidthMm = maxFull / 4;
    waistHalfBodyWidthMm = maxFull / 4;
  }

  // 2. Половина ширины горловины (с учетом фасона горловины: круглая / V-вырез / лодочка)
  let neckHalfWidthMm = measurements.neck / 6 + fit.neckWidthExtra;
  if (fit.necklineShape === 'boat') {
    neckHalfWidthMm = Math.max(neckHalfWidthMm, measurements.shoulderWidth * 0.31);
  }

  // 3. Половина ширины плеч + адаптивная защита от аномалий (сохраняет 25/35 мм для взрослых >= 200 мм и масштабируется для детей)
  const minArmscyeStepX =
    halfBodyWidthMm >= 200 ? 25 : Math.max(12, Math.round(halfBodyWidthMm * 0.14));
  let shoulderHalfWidthMm = measurements.shoulderWidth / 2;
  if (shoulderHalfWidthMm > halfBodyWidthMm - minArmscyeStepX) {
    warnings.push(
      `Полуширина плеч (${shoulderHalfWidthMm.toFixed(1)} мм) превышает безопасный предел для ширины стана под проймой (${(halfBodyWidthMm - minArmscyeStepX).toFixed(1)} мм) и была ограничена.`,
    );
    const minNeckShoulderSpan = halfBodyWidthMm >= 200 ? 40 : 22;
    shoulderHalfWidthMm = Math.max(
      neckHalfWidthMm + minNeckShoulderSpan,
      halfBodyWidthMm - minArmscyeStepX,
    );
    if (halfBodyWidthMm < shoulderHalfWidthMm + minArmscyeStepX) {
      halfBodyWidthMm = shoulderHalfWidthMm + minArmscyeStepX;
      if (bottomHalfBodyWidthMm < halfBodyWidthMm && silhouetteMode === 'a_line') {
        bottomHalfBodyWidthMm = halfBodyWidthMm;
      }
    }
  }

  const minShoulderProjX = shoulderHalfWidthMm >= 160 ? 35 : 22;
  if (neckHalfWidthMm > shoulderHalfWidthMm - minShoulderProjX) {
    warnings.push(
      'Ширина горловины слишком велика относительно ширины плеч и была скорректирована.',
    );
    const minNeckFloor = shoulderHalfWidthMm >= 160 ? 40 : 24;
    neckHalfWidthMm = Math.max(minNeckFloor, shoulderHalfWidthMm - minShoulderProjX);
  }

  // 4. Глубина проймы от уровня ВТП вниз (адаптивно для детских и взрослых размеров)
  const isChildScale = halfBodyWidthMm < 200;
  let armscyeDepthMm: number;
  if (measurements.armscyeDepth !== undefined && measurements.armscyeDepth > 0) {
    armscyeDepthMm = isChildScale
      ? clamp(
          measurements.armscyeDepth,
          80,
          Math.max(120, measurements.garmentLength - 60),
        )
      : clamp(
          measurements.armscyeDepth,
          160,
          Math.max(200, measurements.garmentLength - 100),
        );
  } else {
    armscyeDepthMm = isChildScale
      ? clamp((measurements.bicep + fit.bicepEase) / 2 + 18, 85, 200)
      : clamp((measurements.bicep + fit.bicepEase) / 2 + 25, 220, 290);
  }

  const minSlopeFloor = isChildScale ? 5 : 10;
  const maxSlopeMargin = isChildScale ? 45 : 80;
  const shoulderSlopeMm = clamp(
    measurements.shoulderSlope,
    minSlopeFloor,
    Math.max(25, armscyeDepthMm - maxSlopeMargin),
  );

  // Физическая защита совместимости проймы и обхвата бицепса
  const minBicepFloor = isChildScale ? 130 : 240;
  const bicepFullWidthMm = Math.max(minBicepFloor, measurements.bicep + fit.bicepEase);
  const deltaX = Math.max(isChildScale ? 10 : 15, halfBodyWidthMm - shoulderHalfWidthMm);
  const easeFactor = 1 + clamp(fit.sleeveCapEasePercent, 0, 4) / 100;
  const minCapEst = bicepFullWidthMm >= 240 ? 60 : bicepFullWidthMm * 0.22;
  const minSpanY = bicepFullWidthMm >= 240 ? 100 : 55;
  const minHalfArmscyeChord =
    Math.hypot(bicepFullWidthMm / 2, minCapEst) / (1.05 * easeFactor);
  const minDeltaY = Math.sqrt(
    Math.max(
      minSpanY * minSpanY,
      minHalfArmscyeChord * minHalfArmscyeChord - deltaX * deltaX,
    ),
  );
  const minPhysicalArmscyeDepth = shoulderSlopeMm + minDeltaY;

  if (armscyeDepthMm < minPhysicalArmscyeDepth) {
    warnings.push(
      `Глубина проймы увеличена с ${armscyeDepthMm.toFixed(1)} до ${minPhysicalArmscyeDepth.toFixed(1)} мм для свободного сопряжения с бицепсом (${bicepFullWidthMm.toFixed(0)} мм).`,
    );
    armscyeDepthMm = minPhysicalArmscyeDepth;
  }

  const minUnderArmTorso = isChildScale ? 70 : 120;
  const garmentLengthMm = Math.max(
    measurements.garmentLength,
    armscyeDepthMm + minUnderArmTorso,
  );
  const frontHemDropMm = Math.max(0, fit.frontHemDrop);

  const hps: Point = { x: neckHalfWidthMm, y: 0 };
  const sp: Point = { x: shoulderHalfWidthMm, y: shoulderSlopeMm };
  const shoulderDir = normalizeVec(subPoints(sp, hps));
  const shoulderDownPerp: Point = {
    x: -shoulderDir.y,
    y: shoulderDir.x,
  };

  // Параллельный перенос плечевого шва на сутулость / развернутые вперед плечи:
  // при s > 0 спинка удлиняется вверх, полочка укорачивается на ту же величину (длины плеч строго равны!)
  const shiftVec = scalePoint(shoulderDownPerp, shoulderShiftForwardMm);
  const backHps = subPoints(hps, shiftVec);
  const backSp = subPoints(sp, shiftVec);
  const frontHps = addPoints(hps, shiftVec);
  const frontSp = addPoints(sp, shiftVec);

  const armSide: Point = { x: halfBodyWidthMm, y: armscyeDepthMm };
  const rawSideSpanY = Math.max(80, garmentLengthMm - armscyeDepthMm);
  const flareX =
    silhouetteMode === 'a_line' ? Math.max(0, bottomHalfBodyWidthMm - halfBodyWidthMm) : 0;
  // Компенсация длины наклонного бокового шва при расклешении А-силуэта (убирает провисание углов по бокам)
  const hemSideLiftMm =
    flareX > 1 ? Math.min(22, (flareX * flareX) / (2 * rawSideSpanY)) : 0;

  const hemSide: Point = {
    x: bottomHalfBodyWidthMm,
    y: garmentLengthMm - hemSideLiftMm,
  };

  let armscyeEndTangent: Point = { x: 1, y: 0 };
  let hemStartTangent: Point = { x: -1, y: 0 };

  if (silhouetteMode === 'a_line' && flareX > 0.5) {
    const sideDir = normalizeVec(subPoints(hemSide, armSide));
    // Касательная проймы в Arm_side перпендикулярна наклонному боковому шву (90°)
    armscyeEndTangent = normalizeVec({ x: sideDir.y, y: -sideDir.x });
    // Касательная низа в Hem_side перпендикулярна наклонному боковому шву (90°)
    hemStartTangent = normalizeVec({ x: -sideDir.y, y: sideDir.x });
  } else if (silhouetteMode === 'fitted') {
    const spanY = hemSide.y - armSide.y;
    const waistY = armSide.y + spanY * 0.38;
    const c1: Point = { x: waistHalfBodyWidthMm, y: waistY };
    const c2: Point = {
      x: waistHalfBodyWidthMm * 0.35 + bottomHalfBodyWidthMm * 0.65,
      y: armSide.y + spanY * 0.74,
    };
    const startDir = normalizeVec(subPoints(c1, armSide));
    const endDir = normalizeVec(subPoints(hemSide, c2));
    armscyeEndTangent = normalizeVec({ x: startDir.y, y: -startDir.x });
    hemStartTangent = normalizeVec({ x: -endDir.y, y: endDir.x });
  }

  const chestGarmentWidthMm = halfBodyWidthMm * 4;
  const hemGarmentWidthMm = bottomHalfBodyWidthMm * 4;
  const fullGarmentWidthMm = Math.max(chestGarmentWidthMm, hemGarmentWidthMm);

  return {
    silhouetteMode,
    shoulderShiftForwardMm,
    halfBodyWidthMm,
    bottomHalfBodyWidthMm,
    waistHalfBodyWidthMm,
    fullGarmentWidthMm,
    chestGarmentWidthMm,
    hemGarmentWidthMm,
    neckHalfWidthMm,
    shoulderHalfWidthMm,
    shoulderSlopeMm,
    armscyeDepthMm,
    garmentLengthMm,
    frontHemDropMm,
    hemSideLiftMm,
    hps,
    sp,
    backHps,
    backSp,
    frontHps,
    frontSp,
    armSide,
    hemSide,
    shoulderDir,
    shoulderDownPerp,
    armscyeEndTangent,
    hemStartTangent,
    warnings,
  };
}
