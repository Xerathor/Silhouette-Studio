import type { TshirtFitOptions, TshirtMeasurements } from '../../types';
import { clamp } from '../../geometry/math';

/**
 * Набор классических мерок портного школы 90-х (ЕМКО ЦОТШЛ), все значения в сантиметрах (см).
 */
export interface TsotshlMeasurementsCm {
  sg3: number;   // СгIII — полуобхват груди третий (см)
  st: number;    // Ст — полуобхват талии / живота (см)
  sb: number;    // Сб — полуобхват бедер (см)
  ssh: number;   // Сш — полуобхват шеи (см)
  shp: number;   // Шп — ширина (длина) одного плечевого ската (см)
  dts2: number;  // ДтсII — длина спинки до талии от ВТП (см)
  vpk: number;   // Впк — высота плеча косая от центра талии спинки до края плеча (см)
  dtp2: number;  // ДтпII — длина переда до талии от ВТП (см)
  op: number;    // Оп — обхват плеча / верхней части руки (полный, см)
  di: number;    // Ди — длина изделия от ВТП (см)
  dr: number;    // Др — длина рукава (см)
  vprz?: number; // Впрз — высота проймы сзади от ВТП (см, опционально)
  shs?: number;  // Шс — половина ширины спины между углами подмышек (см, опционально)
  shg2?: number; // ШгII — половина ширины груди между углами подмышек (см, опционально)
  oz?: number;   // Оз — обхват запястья для длинного рукава с манжетой (см, опционально)
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Классическая полуширина базового ростка ЦОТШЛ в см (Сш / 3 + 1.5 см),
 * относительно которой строятся засечки дуг Шп и Впк.
 */
function baseTsotshlNeckHalfCm(sshCm: number): number {
  return sshCm / 3 + 1.5;
}

/**
 * Геометрическое пересечение двух окружностей ЦОТШЛ (в см):
 * - Окружность 1 из точки ВТП (w0, 0) радиуса R1 = Шп;
 * - Окружность 2 из точки пересечения позвоночника и линии талии (0, ДтсII) радиуса R2 = Впк.
 */
export function solveTsotshlShoulderArcs(
  sshCm: number,
  shpCm: number,
  dts2Cm: number,
  vpkCm: number,
): { shoulderWidthMm: number; shoulderSlopeMm: number; exactIntersection: boolean } {
  const w0 = baseTsotshlNeckHalfCm(sshCm);
  const x0 = w0;
  const y0 = 0;
  const r0 = Math.max(3.5, shpCm);

  const x1 = 0;
  const y1 = Math.max(14, dts2Cm);
  const r1 = Math.max(14, vpkCm);

  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.hypot(dx, dy);

  if (d > 1e-4 && d < r0 + r1 && d > Math.abs(r0 - r1)) {
    const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r0 * r0 - a * a));
    const xm = x0 + (a * dx) / d;
    const ym = y0 + (a * dy) / d;

    const cand1 = { x: xm + (h * dy) / d, y: ym - (h * dx) / d };
    const cand2 = { x: xm - (h * dy) / d, y: ym + (h * dx) / d };
    const chosen = cand1.x >= cand2.x ? cand1 : cand2;

    if (chosen.y >= 0.4 && chosen.y <= 9.0) {
      return {
        shoulderWidthMm: clamp(Math.round(chosen.x * 20), 160, 680),
        shoulderSlopeMm: clamp(Math.round(chosen.y * 10), 5, 85),
        exactIntersection: true,
      };
    }
  }

  return {
    shoulderWidthMm: clamp(Math.round(2 * (w0 + r0 * 0.96) * 10), 160, 680),
    shoulderSlopeMm: shpCm < 8 ? 14 : 45,
    exactIntersection: false,
  };
}

/**
 * Переводит стандартные САПР-мерки (мм) в мерки школы 90-х ЦОТШЛ (см)
 * с точным обратным вычислением Шп и Впк по координатам плеча.
 */
export function measurementsMmToTsotshlCm(
  m: TshirtMeasurements,
  fit: Pick<TshirtFitOptions, 'frontHemDrop'>,
  prevHint?: Partial<Pick<TsotshlMeasurementsCm, 'dts2'>>,
): TsotshlMeasurementsCm {
  const ssh = round1(m.neck / 20);
  const w0 = baseTsotshlNeckHalfCm(ssh);
  const spXCm = m.shoulderWidth / 20;
  const spYCm = m.shoulderSlope / 10;

  const dts2 = prevHint?.dts2 ?? round1(clamp((m.garmentLength / 10) * 0.55, 15, 52));
  const shp = round1(Math.hypot(spXCm - w0, spYCm));
  const vpk = round1(Math.hypot(spXCm, dts2 - spYCm));
  const dtp2 = round1(dts2 + (fit.frontHemDrop * 2) / 10);

  return {
    sg3: round1(m.chest / 20),
    st: round1(m.waist / 20),
    sb: round1(m.hip / 20),
    ssh,
    shp,
    dts2,
    vpk,
    dtp2,
    op: round1(m.bicep / 10),
    di: round1(m.garmentLength / 10),
    dr: round1(m.sleeveLength / 10),
    vprz: m.armscyeDepth !== undefined ? round1(m.armscyeDepth / 10) : undefined,
    shs: m.backHalfWidth !== undefined ? round1(m.backHalfWidth / 10) : undefined,
    shg2: m.chestHalfWidth !== undefined ? round1(m.chestHalfWidth / 10) : undefined,
    oz: m.wrist !== undefined ? round1(m.wrist / 10) : undefined,
  };
}

/**
 * Переводит мерки школы 90-х ЦОТШЛ (см) обратно в миллиметровые САПР-мерки ядра.
 */
export function tsotshlCmToMeasurementsMm(
  cm: TsotshlMeasurementsCm,
): {
  measurements: TshirtMeasurements;
  recommendedFrontHemDropMm: number;
  exactShoulderArc: boolean;
} {
  const shoulder = solveTsotshlShoulderArcs(cm.ssh, cm.shp, cm.dts2, cm.vpk);
  const recommendedFrontHemDropMm = clamp(
    Math.round(Math.max(0, (cm.dtp2 - cm.dts2) * 5)),
    0,
    45,
  );

  const measurements: TshirtMeasurements = {
    chest: clamp(Math.round(cm.sg3 * 20), 350, 1700),
    waist: clamp(Math.round(cm.st * 20), 350, 1750),
    hip: clamp(Math.round(cm.sb * 20), 350, 1750),
    neck: clamp(Math.round(cm.ssh * 20), 180, 600),
    shoulderWidth: shoulder.shoulderWidthMm,
    shoulderSlope: shoulder.shoulderSlopeMm,
    garmentLength: clamp(Math.round(cm.di * 10), 220, 1050),
    bicep: clamp(Math.round(cm.op * 10), 110, 600),
    sleeveLength: clamp(Math.round(cm.dr * 10), 60, 720),
    armscyeDepth:
      cm.vprz !== undefined && cm.vprz > 0
        ? clamp(Math.round(cm.vprz * 10), 80, 340)
        : undefined,
    backHalfWidth:
      cm.shs !== undefined && cm.shs > 0
        ? clamp(Math.round(cm.shs * 10), 75, 360)
        : undefined,
    chestHalfWidth:
      cm.shg2 !== undefined && cm.shg2 > 0
        ? clamp(Math.round(cm.shg2 * 10), 70, 350)
        : undefined,
    wrist:
      cm.oz !== undefined && cm.oz > 0
        ? clamp(Math.round(cm.oz * 10), 85, 320)
        : undefined,
  };

  return {
    measurements,
    recommendedFrontHemDropMm,
    exactShoulderArc: shoulder.exactIntersection,
  };
}
