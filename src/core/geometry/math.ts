import type { BoundingBox, Point } from '../types';

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function addPoints(a: Point, b: Point): Point {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function subPoints(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scalePoint(p: Point, factor: number): Point {
  return { x: p.x * factor, y: p.y * factor };
}

export function lerpPoints(a: Point, b: Point, t: number): Point {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

export function vecLength(v: Point): number {
  return Math.hypot(v.x, v.y);
}

export function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function normalizeVec(v: Point): Point {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-12) return { x: 0, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

export function dotVec(a: Point, b: Point): number {
  return a.x * b.x + a.y * b.y;
}

export function crossVec(a: Point, b: Point): number {
  return a.x * b.y - a.y * b.x;
}

/**
 * Единичная внешняя нормаль к направленному ребру `v` для контура, обходимого
 * по часовой стрелке в экранной системе координат (X вправо, Y вниз).
 */
export function outwardNormalCW(edgeDir: Point): Point {
  return normalizeVec({ x: edgeDir.y, y: -edgeDir.x });
}

/**
 * Единичная внутренняя нормаль к направленному ребру `v` для контура по часовой стрелке.
 */
export function inwardNormalCW(edgeDir: Point): Point {
  return normalizeVec({ x: -edgeDir.y, y: edgeDir.x });
}

/**
 * Неориентированный угол между двумя векторами в градусах [0..180].
 */
export function angleBetweenVectorsDeg(a: Point, b: Point): number {
  const na = normalizeVec(a);
  const nb = normalizeVec(b);
  const lenProd = vecLength(na) * vecLength(nb);
  if (lenProd < 1e-12) return 0;
  const cosTheta = clamp(dotVec(na, nb), -1, 1);
  return Math.acos(cosTheta) * RAD_TO_DEG;
}

/**
 * Острый/прямой угол пересечения двух прямых с направляющими `a` и `b` в градусах [0..90].
 */
export function lineAngleBetweenDeg(a: Point, b: Point): number {
  const angle = angleBetweenVectorsDeg(a, b);
  return angle > 90 ? 180 - angle : angle;
}

/**
 * Пересечение двух бесконечных прямых (p1 + t*d1) и (p2 + u*d2).
 * Возвращает null, если прямые почти параллельны.
 */
export function intersectInfiniteLines(
  p1: Point,
  d1: Point,
  p2: Point,
  d2: Point,
): Point | null {
  const denom = crossVec(d1, d2);
  if (Math.abs(denom) < 1e-9) {
    return null;
  }
  const diff = subPoints(p2, p1);
  const t = crossVec(diff, d2) / denom;
  return {
    x: p1.x + d1.x * t,
    y: p1.y + d1.y * t,
  };
}

/**
 * Пересечение луча `origin + t * dir` (t >= 0) с отрезком `[a, b]`.
 */
export function intersectRayWithSegment(
  origin: Point,
  dir: Point,
  a: Point,
  b: Point,
): { point: Point; rayT: number } | null {
  const seg = subPoints(b, a);
  const denom = crossVec(dir, seg);
  if (Math.abs(denom) < 1e-10) return null;

  const diff = subPoints(a, origin);
  const rayT = crossVec(diff, seg) / denom;
  const segU = crossVec(diff, dir) / denom;

  if (rayT >= -1e-6 && segU >= -1e-6 && segU <= 1 + 1e-6) {
    return {
      point: {
        x: origin.x + dir.x * rayT,
        y: origin.y + dir.y * rayT,
      },
      rayT,
    };
  }
  return null;
}

/**
 * Знаковая площадь простого многоугольника (формула шнурования Гаусса).
 * В системе (X вправо, Y вниз): > 0 соответствует обходу по часовой стрелке.
 */
export function signedPolygonArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const cur = points[i];
    const next = points[(i + 1) % points.length];
    sum += cur.x * next.y - next.x * cur.y;
  }
  return sum * 0.5;
}

export function computePointsBoundingBox(points: Point[]): BoundingBox {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function orient2d(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegmentProjection(a: Point, b: Point, p: Point, eps: number): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

/**
 * Проверяет строгое пересечение двух несмежных отрезков `[a1, a2]` и `[b1, b2]`.
 */
export function segmentsIntersectNonAdjacent(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
  eps = 1e-6,
): boolean {
  // Быстрый тест по ограничивающим прямоугольникам
  if (
    Math.max(a1.x, a2.x) < Math.min(b1.x, b2.x) - eps ||
    Math.max(b1.x, b2.x) < Math.min(a1.x, a2.x) - eps ||
    Math.max(a1.y, a2.y) < Math.min(b1.y, b2.y) - eps ||
    Math.max(b1.y, b2.y) < Math.min(a1.y, a2.y) - eps
  ) {
    return false;
  }

  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);

  if (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  ) {
    return true;
  }

  if (Math.abs(o1) <= eps && onSegmentProjection(a1, a2, b1, eps)) return true;
  if (Math.abs(o2) <= eps && onSegmentProjection(a1, a2, b2, eps)) return true;
  if (Math.abs(o3) <= eps && onSegmentProjection(b1, b2, a1, eps)) return true;
  if (Math.abs(o4) <= eps && onSegmentProjection(b1, b2, a2, eps)) return true;

  return false;
}

/**
 * Проверяет замкнутый контур (заданный списком последовательных вершин без дублирования первой в конце)
 * на наличие самопересечений.
 */
export function hasPolygonSelfIntersections(vertices: Point[], eps = 1e-5): boolean {
  // Удаляем подряд идущие почти совпадающие вершины
  const cleaned: Point[] = [];
  for (const pt of vertices) {
    if (cleaned.length === 0 || distanceBetween(cleaned[cleaned.length - 1], pt) > eps) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length > 1 && distanceBetween(cleaned[0], cleaned[cleaned.length - 1]) <= eps) {
    cleaned.pop();
  }

  const n = cleaned.length;
  if (n < 4) return false;

  for (let i = 0; i < n; i += 1) {
    const a1 = cleaned[i];
    const a2 = cleaned[(i + 1) % n];

    for (let j = i + 2; j < n; j += 1) {
      // Пропускаем соседние ребра (первое и последнее ребро в замкнутом цикле смежны)
      if (i === 0 && j === n - 1) continue;

      const b1 = cleaned[j];
      const b2 = cleaned[(j + 1) % n];
      if (segmentsIntersectNonAdjacent(a1, a2, b1, b2, eps)) {
        return true;
      }
    }
  }

  return false;
}

export function isValidPoint(p: Point): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y);
}
