import type { Point, TshirtFitOptions, TshirtMeasurements } from '../../types';
import { clamp, normalizeVec, subPoints } from '../../geometry/math';

export interface BodySharedParams {
  halfBodyWidthMm: number;
  fullGarmentWidthMm: number;
  neckHalfWidthMm: number;
  shoulderHalfWidthMm: number;
  shoulderSlopeMm: number;
  armscyeDepthMm: number;
  garmentLengthMm: number;
  frontHemDropMm: number;
  hps: Point;
  sp: Point;
  armSide: Point;
  hemSide: Point;
  shoulderDir: Point;
  /** Перпендикуляр к линии плеча (HPS -> SP), направленный вниз-влево (внутрь стана). */
  shoulderDownPerp: Point;
  warnings: string[];
}

/**
 * Вычисляет общие опорные параметры и ключевые точки сопряжения Спинки и Полочки (Раздел 4.1 ТЗ).
 */
export function computeBodySharedParams(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
): BodySharedParams {
  const warnings: string[] = [];

  // 1. Полуобхват ширины стана (1/4 полного обхвата готового изделия) с учетом живота и бедер для XXXL
  const fullGarmentWidthMm = Math.max(
    measurements.chest + fit.chestEase,
    measurements.waist + fit.bellyEase,
    measurements.hip + fit.bellyEase,
  );
  const halfBodyWidthMm = fullGarmentWidthMm / 4;

  // 2. Половина ширины горловины
  let neckHalfWidthMm = measurements.neck / 6 + fit.neckWidthExtra;

  // 3. Половина ширины плеч + защита от аномалий
  let shoulderHalfWidthMm = measurements.shoulderWidth / 2;
  if (shoulderHalfWidthMm > halfBodyWidthMm - 25) {
    warnings.push(
      `Полуширина плеч (${shoulderHalfWidthMm.toFixed(1)} мм) превышает безопасный предел для ширины стана (${(halfBodyWidthMm - 25).toFixed(1)} мм) и была ограничена.`,
    );
    shoulderHalfWidthMm = Math.max(neckHalfWidthMm + 40, halfBodyWidthMm - 25);
  }

  if (neckHalfWidthMm > shoulderHalfWidthMm - 35) {
    warnings.push(
      'Ширина горловины слишком велика относительно ширины плеч и была скорректирована.',
    );
    neckHalfWidthMm = Math.max(40, shoulderHalfWidthMm - 35);
  }

  // 4. Глубина проймы от уровня ВТП вниз
  let armscyeDepthMm: number;
  if (measurements.armscyeDepth !== undefined && measurements.armscyeDepth > 0) {
    armscyeDepthMm = clamp(
      measurements.armscyeDepth,
      160,
      Math.max(200, measurements.garmentLength - 100),
    );
  } else {
    armscyeDepthMm = clamp((measurements.bicep + fit.bicepEase) / 2 + 25, 220, 290);
  }

  const shoulderSlopeMm = clamp(measurements.shoulderSlope, 10, armscyeDepthMm - 80);

  // Физическая защита совместимости проймы и обхвата бицепса:
  // периметр проймы обязан вмещать рукав ширины (bicep + bicepEase) с минимальной высотой оката >= 55 мм
  const bicepFullWidthMm = Math.max(240, measurements.bicep + fit.bicepEase);
  const deltaX = Math.max(15, halfBodyWidthMm - shoulderHalfWidthMm);
  const easeFactor = 1 + clamp(fit.sleeveCapEasePercent, 0, 4) / 100;
  const minHalfArmscyeChord = Math.hypot(bicepFullWidthMm / 2, 60) / (1.05 * easeFactor);
  const minDeltaY = Math.sqrt(
    Math.max(100 * 100, minHalfArmscyeChord * minHalfArmscyeChord - deltaX * deltaX),
  );
  const minPhysicalArmscyeDepth = shoulderSlopeMm + minDeltaY;

  if (armscyeDepthMm < minPhysicalArmscyeDepth) {
    warnings.push(
      `Глубина проймы увеличена с ${armscyeDepthMm.toFixed(1)} до ${minPhysicalArmscyeDepth.toFixed(1)} мм для свободного сопряжения с бицепсом (${bicepFullWidthMm.toFixed(0)} мм).`,
    );
    armscyeDepthMm = minPhysicalArmscyeDepth;
  }

  const garmentLengthMm = Math.max(measurements.garmentLength, armscyeDepthMm + 120);
  const frontHemDropMm = Math.max(0, fit.frontHemDrop);

  const hps: Point = { x: neckHalfWidthMm, y: 0 };
  const sp: Point = { x: shoulderHalfWidthMm, y: shoulderSlopeMm };
  const armSide: Point = { x: halfBodyWidthMm, y: armscyeDepthMm };
  const hemSide: Point = { x: halfBodyWidthMm, y: garmentLengthMm };

  const shoulderDir = normalizeVec(subPoints(sp, hps));
  // Для вектора плеча (ux > 0, uy > 0) перпендикуляр вниз-влево равен (-uy, ux)
  const shoulderDownPerp: Point = {
    x: -shoulderDir.y,
    y: shoulderDir.x,
  };

  return {
    halfBodyWidthMm,
    fullGarmentWidthMm,
    neckHalfWidthMm,
    shoulderHalfWidthMm,
    shoulderSlopeMm,
    armscyeDepthMm,
    garmentLengthMm,
    frontHemDropMm,
    hps,
    sp,
    armSide,
    hemSide,
    shoulderDir,
    shoulderDownPerp,
    warnings,
  };
}
