import { Bezier } from 'bezier-js';
import type {
  BoundingBox,
  Contour,
  CubicBezierSegment,
  Point,
  Segment,
} from '../types';
import {
  clamp,
  computePointsBoundingBox,
  distanceBetween,
  inwardNormalCW,
  lerpPoints,
  normalizeVec,
  outwardNormalCW,
  subPoints,
} from './math';

export function toBezierInstance(seg: CubicBezierSegment): Bezier {
  return new Bezier(seg.p0, seg.c1, seg.c2, seg.p3);
}

export function cubicLength(seg: CubicBezierSegment): number {
  return toBezierInstance(seg).length();
}

export function segmentLength(seg: Segment): number {
  if (seg.kind === 'line') {
    return distanceBetween(seg.p0, seg.p1);
  }
  return cubicLength(seg);
}

export function segmentsChainLength(segments: Segment[]): number {
  let sum = 0;
  for (const seg of segments) {
    sum += segmentLength(seg);
  }
  return sum;
}

export function contourLength(contour: Contour): number {
  return segmentsChainLength(contour.segments);
}

export function segmentStartPoint(seg: Segment): Point {
  return seg.p0;
}

export function segmentEndPoint(seg: Segment): Point {
  return seg.kind === 'line' ? seg.p1 : seg.p3;
}

export function cubicPointAt(seg: CubicBezierSegment, t: number): Point {
  const pt = toBezierInstance(seg).get(clamp(t, 0, 1));
  return { x: pt.x, y: pt.y };
}

export function cubicTangentAt(seg: CubicBezierSegment, t: number): Point {
  const b = toBezierInstance(seg);
  const clamped = clamp(t, 0, 1);
  const d = b.derivative(clamped);
  const len = Math.hypot(d.x, d.y);
  if (len > 1e-9) {
    return { x: d.x / len, y: d.y / len };
  }
  // Резерв при вырожденном контрольном рычаге на самом конце
  const fallbackT = clamped < 0.5 ? Math.min(1, clamped + 1e-4) : Math.max(0, clamped - 1e-4);
  const d2 = b.derivative(fallbackT);
  return normalizeVec({ x: d2.x, y: d2.y });
}

export function segmentStartTangent(seg: Segment): Point {
  if (seg.kind === 'line') {
    return normalizeVec(subPoints(seg.p1, seg.p0));
  }
  return cubicTangentAt(seg, 0);
}

export function segmentEndTangent(seg: Segment): Point {
  if (seg.kind === 'line') {
    return normalizeVec(subPoints(seg.p1, seg.p0));
  }
  return cubicTangentAt(seg, 1);
}

export interface ArcSamplePoint {
  point: Point;
  tangent: Point;
  outwardNormal: Point;
  inwardNormal: Point;
  t: number;
}

/**
 * Находит точку на одном сегменте (прямая или кривая Безье), расположенную
 * на заданном расстоянии по дуге `targetDistMm` от начала `p0`.
 */
export function pointOnSegmentAtArcDistance(
  seg: Segment,
  targetDistMm: number,
): ArcSamplePoint {
  const totalLen = segmentLength(seg);
  const clampedDist = clamp(targetDistMm, 0, totalLen);

  if (seg.kind === 'line') {
    const t = totalLen > 1e-9 ? clampedDist / totalLen : 0;
    const tangent = segmentStartTangent(seg);
    return {
      point: lerpPoints(seg.p0, seg.p1, t),
      tangent,
      outwardNormal: outwardNormalCW(tangent),
      inwardNormal: inwardNormalCW(tangent),
      t,
    };
  }

  if (clampedDist <= 1e-7) {
    const tangent = cubicTangentAt(seg, 0);
    return {
      point: { ...seg.p0 },
      tangent,
      outwardNormal: outwardNormalCW(tangent),
      inwardNormal: inwardNormalCW(tangent),
      t: 0,
    };
  }
  if (clampedDist >= totalLen - 1e-7) {
    const tangent = cubicTangentAt(seg, 1);
    return {
      point: { ...seg.p3 },
      tangent,
      outwardNormal: outwardNormalCW(tangent),
      inwardNormal: inwardNormalCW(tangent),
      t: 1,
    };
  }

  // Бинарный поиск параметра t по точной длине подкривой bezier.split(0, mid)
  const bezier = toBezierInstance(seg);
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 32; iter += 1) {
    const mid = (lo + hi) * 0.5;
    const leftLen = bezier.split(mid).left.length();
    if (leftLen < clampedDist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const t = (lo + hi) * 0.5;
  const pt = bezier.get(t);
  const tangent = cubicTangentAt(seg, t);
  return {
    point: { x: pt.x, y: pt.y },
    tangent,
    outwardNormal: outwardNormalCW(tangent),
    inwardNormal: inwardNormalCW(tangent),
    t,
  };
}

/**
 * Находит точку на цепочке сегментов на расстоянии `distanceFromStartMm` от начала цепочки.
 */
export function pointOnChainFromStart(
  segments: Segment[],
  distanceFromStartMm: number,
): ArcSamplePoint {
  if (segments.length === 0) {
    throw new Error('Цепочка сегментов пуста');
  }
  let remaining = Math.max(0, distanceFromStartMm);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const len = segmentLength(seg);
    if (remaining <= len || i === segments.length - 1) {
      return pointOnSegmentAtArcDistance(seg, Math.min(remaining, len));
    }
    remaining -= len;
  }
  return pointOnSegmentAtArcDistance(segments[segments.length - 1], segmentLength(segments[segments.length - 1]));
}

/**
 * Находит точку на цепочке сегментов на расстоянии `distanceFromEndMm` от КОНЦА цепочки
 * (например, 80 мм от точки подмышки `Arm_side` или `Underarm`).
 */
export function pointOnChainFromEnd(
  segments: Segment[],
  distanceFromEndMm: number,
): ArcSamplePoint {
  const total = segmentsChainLength(segments);
  return pointOnChainFromStart(segments, Math.max(0, total - distanceFromEndMm));
}

/**
 * Измеряет точную длину дуги по цепочке сегментов от точки `targetPoint` (лежащей на цепочке) до конца цепочки.
 */
export function measureArcDistanceToChainEnd(
  segments: Segment[],
  targetPoint: Point,
): number {
  let bestSegmentIdx = 0;
  let bestT = 0;
  let bestDist = Infinity;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.kind === 'line') {
      const dx = seg.p1.x - seg.p0.x;
      const dy = seg.p1.y - seg.p0.y;
      const lenSq = dx * dx + dy * dy;
      const t =
        lenSq > 1e-12
          ? clamp(((targetPoint.x - seg.p0.x) * dx + (targetPoint.y - seg.p0.y) * dy) / lenSq, 0, 1)
          : 0;
      const proj = lerpPoints(seg.p0, seg.p1, t);
      const d = distanceBetween(proj, targetPoint);
      if (d < bestDist) {
        bestDist = d;
        bestSegmentIdx = i;
        bestT = t;
      }
    } else {
      const b = toBezierInstance(seg);
      const proj = b.project(targetPoint);
      const d = distanceBetween({ x: proj.x, y: proj.y }, targetPoint);
      if (d < bestDist) {
        bestDist = d;
        bestSegmentIdx = i;
        bestT = proj.t ?? 0;
      }
    }
  }

  let arcToEnd = 0;
  const matchedSeg = segments[bestSegmentIdx];
  if (matchedSeg.kind === 'line') {
    arcToEnd += segmentLength(matchedSeg) * (1 - bestT);
  } else {
    if (bestT <= 1e-7) {
      arcToEnd += cubicLength(matchedSeg);
    } else if (bestT < 1 - 1e-7) {
      arcToEnd += toBezierInstance(matchedSeg).split(bestT).right.length();
    }
  }

  for (let j = bestSegmentIdx + 1; j < segments.length; j += 1) {
    arcToEnd += segmentLength(segments[j]);
  }
  return arcToEnd;
}

/**
 * Дискретизирует один сегмент в полилинию с шагом не более `maxStepMm` (по умолчанию 0.5 мм).
 * Включает и `p0`, и конечную точку.
 */
export function sampleSegmentPoints(seg: Segment, maxStepMm = 0.5): Point[] {
  if (seg.kind === 'line') {
    return [{ ...seg.p0 }, { ...seg.p1 }];
  }

  const approxLen = cubicLength(seg);
  const steps = Math.max(8, Math.ceil(approxLen / Math.max(0.1, maxStepMm)));
  const lut = toBezierInstance(seg).getLUT(steps);
  return lut.map((pt) => ({ x: pt.x, y: pt.y }));
}

/**
 * Дискретизирует весь замкнутый контур в массив последовательных вершин (без дублирования замыкающей точки).
 */
export function sampleContourVertices(contour: Contour, maxStepMm = 0.5): Point[] {
  const vertices: Point[] = [];
  for (const seg of contour.segments) {
    const pts = sampleSegmentPoints(seg, maxStepMm);
    // Добавляем все точки кроме последней (она совпадет с первой точкой следующего сегмента)
    for (let i = 0; i < pts.length - 1; i += 1) {
      if (
        vertices.length === 0 ||
        distanceBetween(vertices[vertices.length - 1], pts[i]) > 1e-6
      ) {
        vertices.push(pts[i]);
      }
    }
  }

  if (!contour.closed && contour.segments.length > 0) {
    const lastEnd = segmentEndPoint(contour.segments[contour.segments.length - 1]);
    vertices.push({ ...lastEnd });
  }

  return vertices;
}

export function computeContourBoundingBox(contour: Contour): BoundingBox {
  const pts: Point[] = [];
  for (const seg of contour.segments) {
    if (seg.kind === 'line') {
      pts.push(seg.p0, seg.p1);
    } else {
      const bbox = toBezierInstance(seg).bbox();
      pts.push(
        { x: bbox.x.min, y: bbox.y.min },
        { x: bbox.x.max, y: bbox.y.max },
      );
    }
  }
  return computePointsBoundingBox(pts);
}
