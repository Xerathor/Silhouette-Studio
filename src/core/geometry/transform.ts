import { computeContourBoundingBox } from './bezier';
import type {
  Contour,
  FoldLine,
  Grainline,
  Notch,
  PatternPiece,
  Point,
  RotationDeg,
  Segment,
} from '../types';

export interface RigidTransform2D {
  /** Сначала отражение по X: x' = reflectX ? -x : x */
  reflectX?: boolean;
  /** Затем поворот на угол cos/sin против часовой стрелки в экранных координатах (ось Y вниз) */
  cos: number;
  sin: number;
  /** Затем параллельный перенос */
  tx: number;
  ty: number;
}

export function applyTransformToPoint(pt: Point, tr: RigidTransform2D): Point {
  const rx = tr.reflectX ? -pt.x : pt.x;
  const ry = pt.y;
  return {
    x: rx * tr.cos - ry * tr.sin + tr.tx,
    y: rx * tr.sin + ry * tr.cos + tr.ty,
  };
}

export function applyTransformToVector(vec: Point, tr: RigidTransform2D): Point {
  const rx = tr.reflectX ? -vec.x : vec.x;
  const ry = vec.y;
  return {
    x: rx * tr.cos - ry * tr.sin,
    y: rx * tr.sin + ry * tr.cos,
  };
}

export function transformSegment(seg: Segment, tr: RigidTransform2D): Segment {
  if (seg.kind === 'line') {
    return {
      ...seg,
      p0: applyTransformToPoint(seg.p0, tr),
      p1: applyTransformToPoint(seg.p1, tr),
    };
  }
  return {
    ...seg,
    p0: applyTransformToPoint(seg.p0, tr),
    c1: applyTransformToPoint(seg.c1, tr),
    c2: applyTransformToPoint(seg.c2, tr),
    p3: applyTransformToPoint(seg.p3, tr),
  };
}

export function transformContour(contour: Contour, tr: RigidTransform2D): Contour {
  return {
    closed: contour.closed,
    segments: contour.segments.map((seg) => transformSegment(seg, tr)),
  };
}

/**
 * Поворачивает деталь лекала на 0 / 90 / 180 / 270 градусов по часовой стрелке
 * в экранных координатах (X вправо, Y вниз) и нормализует локальные координаты так,
 * чтобы верхний левый угол контура детали оставался вблизи (0, 0).
 */
export function rotatePatternPiece(
  piece: PatternPiece,
  angleDeg: RotationDeg,
): PatternPiece {
  if (angleDeg === 0) {
    return {
      ...piece,
      rotationDeg: piece.rotationDeg ?? 0,
    };
  }

  let cos = 1;
  let sin = 0;
  if (angleDeg === 90) {
    cos = 0;
    sin = 1;
  } else if (angleDeg === 180) {
    cos = -1;
    sin = 0;
  } else if (angleDeg === 270) {
    cos = 0;
    sin = -1;
  }

  const rawTr: RigidTransform2D = { cos, sin, tx: 0, ty: 0 };
  const rotSeam = transformContour(piece.seamContour, rawTr);
  const rawSeamBox = computeContourBoundingBox(rotSeam);

  // Нормализуем локальные координаты так, чтобы minX/minY контура шва совпали с (0, 0)
  const shiftX = -rawSeamBox.minX;
  const shiftY = -rawSeamBox.minY;
  const finalTr: RigidTransform2D = { cos, sin, tx: shiftX, ty: shiftY };

  const seamContour = transformContour(piece.seamContour, finalTr);
  const cutContour = transformContour(piece.cutContour, finalTr);

  const notches: Notch[] = piece.notches.map((n) => ({
    ...n,
    seamPoint: applyTransformToPoint(n.seamPoint, finalTr),
    cutPoint: n.cutPoint ? applyTransformToPoint(n.cutPoint, finalTr) : undefined,
    inwardNormal: applyTransformToVector(n.inwardNormal, finalTr),
  }));

  const grainline: Grainline = {
    ...piece.grainline,
    start: applyTransformToPoint(piece.grainline.start, finalTr),
    end: applyTransformToPoint(piece.grainline.end, finalTr),
  };

  let foldLine: FoldLine | undefined;
  if (piece.foldLine) {
    foldLine = {
      ...piece.foldLine,
      start: applyTransformToPoint(piece.foldLine.start, finalTr),
      end: applyTransformToPoint(piece.foldLine.end, finalTr),
      inwardNormal: applyTransformToVector(piece.foldLine.inwardNormal, finalTr),
    };
  }

  const prevRot = piece.rotationDeg ?? 0;
  const nextRot = ((prevRot + angleDeg) % 360) as RotationDeg;

  const internalPaths = piece.internalPaths?.map((mk) => ({
    ...mk,
    contour: transformContour(mk.contour, finalTr),
    labelPos: mk.labelPos ? applyTransformToPoint(mk.labelPos, finalTr) : undefined,
  }));

  const snapMarkers = piece.snapMarkers?.map((sm) => ({
    ...sm,
    center: applyTransformToPoint(sm.center, finalTr),
  }));

  return {
    ...piece,
    rotationDeg: nextRot,
    seamContour,
    cutContour,
    notches,
    grainline,
    foldLine,
    internalPaths,
    snapMarkers,
    label: {
      ...piece.label,
      position: applyTransformToPoint(piece.label.position, finalTr),
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };
}
