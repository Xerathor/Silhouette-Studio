import type {
  CubicBezierSegment,
  CurveOverrides,
  Point,
  RotationDeg,
  SegmentHandleOverride,
} from '../types';
import {
  addPoints,
  clamp,
  distanceBetween,
  dotVec,
  normalizeVec,
  scalePoint,
  subPoints,
} from './math';

/**
 * Единый ключ для хранения пользовательских правок кривой Безье.
 * Боковые швы спинки и полочки связываются общим ключом `body-side`,
 * чтобы при ручной правке приталенного силуэта длины боковых швов оставались строго равны.
 */
export function normalizeOverrideKey(segmentLabel?: string): string | null {
  if (!segmentLabel) return null;
  if (segmentLabel === 'back-side' || segmentLabel === 'front-side') {
    return 'body-side';
  }
  return segmentLabel;
}

/**
 * Применяет пользовательские смещения рычагов C1/C2 (относительно узлов P0 и P3)
 * к базовому параметрическому сегменту Безье.
 */
export function applySegmentOverride(
  baseSeg: CubicBezierSegment,
  overrides?: CurveOverrides,
): CubicBezierSegment {
  if (!overrides) return baseSeg;
  const key = normalizeOverrideKey(baseSeg.label);
  if (!key) return baseSeg;
  const ov = overrides[key];
  if (!ov) return baseSeg;

  return {
    ...baseSeg,
    c1: ov.c1Vec ? addPoints(baseSeg.p0, ov.c1Vec) : baseSeg.c1,
    c2: ov.c2Vec ? addPoints(baseSeg.p3, ov.c2Vec) : baseSeg.c2,
  };
}

/**
 * Переводит мировой вектор смещения мыши обратно в локальную систему координат
 * неповёрнутой детали (компенсируя поворот 0°/90°/180°/270° в режиме Auto-Nesting).
 */
export function inverseRotateVector(vec: Point, rotationDeg: RotationDeg = 0): Point {
  if (rotationDeg === 90) {
    return { x: vec.y, y: -vec.x };
  }
  if (rotationDeg === 180) {
    return { x: -vec.x, y: -vec.y };
  }
  if (rotationDeg === 270) {
    return { x: -vec.y, y: vec.x };
  }
  return { x: vec.x, y: vec.y };
}

export interface ConstrainHandleOptions {
  /** Мягкий магнитный захват к лучу 90° в пределах заданного угла (в градусах, например 7°) в свободном режиме */
  magneticSnapDeg?: number;
}

/**
 * Вычисляет новый локальный вектор рычага (c1 - p0 или c2 - p3) при перетаскивании мышью:
 * - При `freeAngle = false`: строго проецирует рычаг на базовый луч 90° (или G1-касательную оката);
 * - При `freeAngle = true`: разрешает свободное движение в 2D без зажатия клавиш,
 *   опционально примагничивая к лучу 90°, если курсор подошел к нему ближе `magneticSnapDeg`.
 */
export function computeConstrainedHandleVec(
  rawVecLocal: Point,
  baseSeg: CubicBezierSegment,
  handle: 'c1' | 'c2',
  freeAngle: boolean,
  options?: ConstrainHandleOptions,
): Point {
  const chordLen = Math.max(20, distanceBetween(baseSeg.p0, baseSeg.p3));
  const minLen = 6;
  const maxLen = Math.max(90, chordLen * 0.95);

  const baseVec =
    handle === 'c1'
      ? subPoints(baseSeg.c1, baseSeg.p0)
      : subPoints(baseSeg.c2, baseSeg.p3);
  const baseLen = Math.hypot(baseVec.x, baseVec.y);
  const hasBaseRay = baseLen > 1e-4;
  const unitRay = hasBaseRay ? normalizeVec(baseVec) : { x: 1, y: 0 };

  if (!freeAngle && hasBaseRay) {
    const projLen = clamp(dotVec(rawVecLocal, unitRay), minLen, maxLen);
    return {
      x: Math.round(unitRay.x * projLen * 100) / 100,
      y: Math.round(unitRay.y * projLen * 100) / 100,
    };
  }

  const rawLen = Math.hypot(rawVecLocal.x, rawVecLocal.y);
  if (rawLen < 1e-4) {
    return {
      x: Math.round(unitRay.x * minLen * 100) / 100,
      y: Math.round(unitRay.y * minLen * 100) / 100,
    };
  }

  // Проверяем мягкий магнит к лучу 90°, если включен magneticSnapDeg
  if (hasBaseRay && options?.magneticSnapDeg && options.magneticSnapDeg > 0) {
    const cosAngle = clamp(dotVec(rawVecLocal, unitRay) / rawLen, -1, 1);
    const angleDeg = (Math.acos(cosAngle) * 180) / Math.PI;
    if (angleDeg <= options.magneticSnapDeg) {
      const projLen = clamp(dotVec(rawVecLocal, unitRay), minLen, maxLen);
      return {
        x: Math.round(unitRay.x * projLen * 100) / 100,
        y: Math.round(unitRay.y * projLen * 100) / 100,
      };
    }
  }

  const clampedLen = clamp(rawLen, minLen, maxLen);
  const scaled = scalePoint(rawVecLocal, clampedLen / rawLen);
  return {
    x: Math.round(scaled.x * 100) / 100,
    y: Math.round(scaled.y * 100) / 100,
  };
}

export function countActiveCurveOverrides(overrides?: CurveOverrides): number {
  if (!overrides) return 0;
  let count = 0;
  for (const ov of Object.values(overrides)) {
    if (ov?.c1Vec) count += 1;
    if (ov?.c2Vec) count += 1;
  }
  return count;
}

function isFinitePoint(v: unknown): v is Point {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.x === 'number' &&
    Number.isFinite(p.x) &&
    typeof p.y === 'number' &&
    Number.isFinite(p.y)
  );
}

/**
 * Безопасная валидация словаря правок кривых Безье при чтении из localStorage / JSON / URL.
 */
export function sanitizeCurveOverrides(raw: unknown): CurveOverrides | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const cleaned: CurveOverrides = {};
  let hasAny = false;

  for (const [key, val] of Object.entries(src)) {
    if (!val || typeof val !== 'object') continue;
    const rec = val as Record<string, unknown>;
    const entry: SegmentHandleOverride = {};
    if (isFinitePoint(rec.c1Vec)) {
      entry.c1Vec = {
        x: clamp(rec.c1Vec.x, -400, 400),
        y: clamp(rec.c1Vec.y, -400, 400),
      };
    }
    if (isFinitePoint(rec.c2Vec)) {
      entry.c2Vec = {
        x: clamp(rec.c2Vec.x, -400, 400),
        y: clamp(rec.c2Vec.y, -400, 400),
      };
    }
    if (entry.c1Vec || entry.c2Vec) {
      cleaned[key] = entry;
      hasAny = true;
    }
  }

  return hasAny ? cleaned : undefined;
}
