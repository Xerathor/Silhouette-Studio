import {
  areaD,
  FillRule,
  intersectD,
  isPositiveD,
  type PathD,
  type PathsD,
  reversePathD,
  simplifyPathD,
  trimCollinearD,
  unionD,
} from 'clipper2-ts';
import type {
  Contour,
  EdgeType,
  LineSegment,
  Notch,
  Point,
  Segment,
} from '../types';
import { sampleSegmentPoints, segmentEndPoint } from './bezier';
import {
  addPoints,
  crossVec,
  distanceBetween,
  dotVec,
  intersectInfiniteLines,
  intersectRayWithSegment,
  normalizeVec,
  scalePoint,
  signedPolygonArea,
  subPoints,
} from './math';

export interface OffsetOptions {
  seamAllowance: number;
  hemAllowance: number;
  placketAllowance?: number;
  sampleStepMm?: number;
  miterLimitRatio?: number;
}

interface DirectedChord {
  a: Point;
  b: Point;
  dir: Point;
  outwardNormal: Point;
  allowance: number;
  edgeType: EdgeType;
}

const CLIPPER_PRECISION = 4;

function allowanceForEdge(edgeType: EdgeType, options: OffsetOptions): number {
  if (edgeType === 'fold' || edgeType === 'binding') return 0;
  if (edgeType === 'hem') return Math.max(0, options.hemAllowance);
  if (edgeType === 'placket') {
    if (options.seamAllowance <= 1e-6 && options.hemAllowance <= 1e-6) return 0;
    return Math.max(0, options.placketAllowance ?? 15);
  }
  return Math.max(0, options.seamAllowance);
}

function toPositiveClipperPath(pts: Point[]): PathD | null {
  const deduped: Point[] = [];
  for (const p of pts) {
    if (
      deduped.length === 0 ||
      distanceBetween(deduped[deduped.length - 1], p) > 1e-5
    ) {
      deduped.push({ x: p.x, y: p.y });
    }
  }
  if (
    deduped.length > 1 &&
    distanceBetween(deduped[0], deduped[deduped.length - 1]) <= 1e-5
  ) {
    deduped.pop();
  }
  if (deduped.length < 3) return null;

  const path: PathD = deduped.map((p) => ({ x: p.x, y: p.y }));
  if (Math.abs(areaD(path)) < 1e-7) return null;

  return isPositiveD(path) ? path : reversePathD(path);
}

function reflectPointAcrossLine(pt: Point, lineOrigin: Point, lineUnitDir: Point): Point {
  const v = subPoints(pt, lineOrigin);
  const projScalar = dotVec(v, lineUnitDir);
  return {
    x: lineOrigin.x + 2 * projScalar * lineUnitDir.x - v.x,
    y: lineOrigin.y + 2 * projScalar * lineUnitDir.y - v.y,
  };
}

function cloneContour(contour: Contour): Contour {
  return {
    closed: contour.closed,
    segments: contour.segments.map((seg) =>
      seg.kind === 'line'
        ? { ...seg, p0: { ...seg.p0 }, p1: { ...seg.p1 } }
        : {
            ...seg,
            p0: { ...seg.p0 },
            c1: { ...seg.c1 },
            c2: { ...seg.c2 },
            p3: { ...seg.p3 },
          },
    ),
  };
}

/**
 * Строит внешний контур припусков на швы (`cutContour`) без самопересечений и петель:
 * - для ребер `'fold'` припуск строго равен 0 мм;
 * - для ребер `'seam'` припуск равен `seamAllowance`;
 * - для ребер `'hem'` припуск равен `hemAllowance`.
 */
export function buildOffsetContour(
  seamContour: Contour,
  options: OffsetOptions,
): Contour {
  if (!seamContour.closed || seamContour.segments.length === 0) {
    return cloneContour(seamContour);
  }

  const maxAllowance = Math.max(options.seamAllowance, options.hemAllowance);
  if (maxAllowance <= 1e-6) {
    return cloneContour(seamContour);
  }

  const sampleStepMm = options.sampleStepMm ?? 0.5;
  const miterLimitRatio = options.miterLimitRatio ?? 4.0;

  // 1. Дискретизируем сегменты контура в последовательные хорды
  const rawChords: Array<{ a: Point; b: Point; edgeType: EdgeType }> = [];
  const baseVertices: Point[] = [];

  for (const seg of seamContour.segments) {
    const pts = sampleSegmentPoints(seg, sampleStepMm);
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      if (distanceBetween(a, b) > 1e-6) {
        rawChords.push({ a, b, edgeType: seg.edgeType });
        baseVertices.push(a);
      }
    }
  }

  if (rawChords.length < 3) {
    return cloneContour(seamContour);
  }

  // В экранных координатах (X вправо, Y вниз) площадь > 0 означает обход по часовой стрелке
  const area = signedPolygonArea(baseVertices);
  const orientSign = area >= 0 ? 1 : -1;

  const chords: DirectedChord[] = rawChords.map((c) => {
    const dir = normalizeVec(subPoints(c.b, c.a));
    const outwardNormal =
      orientSign > 0
        ? normalizeVec({ x: dir.y, y: -dir.x })
        : normalizeVec({ x: -dir.y, y: dir.x });
    return {
      a: c.a,
      b: c.b,
      dir,
      outwardNormal,
      allowance: allowanceForEdge(c.edgeType, options),
      edgeType: c.edgeType,
    };
  });

  // 2. Формируем набор простых выпуклых фигур: базовый контур + полосы отступа + угловые клинья
  const piecesToUnion: PathsD = [];
  const basePoly = toPositiveClipperPath(baseVertices);
  if (basePoly) {
    piecesToUnion.push(basePoly);
  }

  for (const chord of chords) {
    if (chord.allowance <= 1e-6) continue;
    const shift = scalePoint(chord.outwardNormal, chord.allowance);
    const aOut = addPoints(chord.a, shift);
    const bOut = addPoints(chord.b, shift);
    const strip = toPositiveClipperPath([chord.a, chord.b, bOut, aOut]);
    if (strip) {
      piecesToUnion.push(strip);
    }
  }

  // Угловые клинья на выпуклых поворотах (miter, bevel или зеркальный уступ подгибки низа 'hem')
  const acuteHemClipPlanes: PathD[] = [];
  const n = chords.length;
  for (let i = 0; i < n; i += 1) {
    const c1 = chords[i];
    const c2 = chords[(i + 1) % n];
    const maxCornerAllowance = Math.max(c1.allowance, c2.allowance);
    if (maxCornerAllowance <= 1e-6) continue;

    // Выпуклый поворот наружу: orientSign * cross(dir1, dir2) > 0
    const turn = orientSign * crossVec(c1.dir, c2.dir);
    if (turn <= 1e-7) continue;

    const corner = c1.b;
    const o1 = addPoints(corner, scalePoint(c1.outwardNormal, c1.allowance));
    const o2 = addPoints(corner, scalePoint(c2.outwardNormal, c2.allowance));

    // Проверка стыка шва ('seam') и подгибки низа ('hem') для зеркального расклешения подгибки:
    // когда боковой/нижний шов подходит к линии подгибки не под 90° (например, зауженный рукав),
    // припуск подгибки отражается зеркально относительно линии сгиба низа, чтобы при подвороте края сошлись 1:1.
    const isSeamToHem = c1.edgeType === 'seam' && c2.edgeType === 'hem';
    const isHemToSeam = c1.edgeType === 'hem' && c2.edgeType === 'seam';
    if ((isSeamToHem || isHemToSeam) && c1.allowance > 1e-4 && c2.allowance > 1e-4) {
      const seamChord = isSeamToHem ? c1 : c2;
      const hemChord = isSeamToHem ? c2 : c1;
      const cosDot = dotVec(c1.dir, c2.dir);

      // Заметное отклонение угла от 90° (более ~0.6°)
      if (Math.abs(cosDot) > 0.01) {
        const seamOffsetOrigin = addPoints(
          corner,
          scalePoint(seamChord.outwardNormal, seamChord.allowance),
        );
        const foldCrossK = intersectInfiniteLines(
          seamOffsetOrigin,
          seamChord.dir,
          corner,
          hemChord.dir,
        );
        const insideHemOrigin = addPoints(
          corner,
          scalePoint(hemChord.outwardNormal, -hemChord.allowance),
        );
        const insideSeamPt = intersectInfiniteLines(
          seamOffsetOrigin,
          seamChord.dir,
          insideHemOrigin,
          hemChord.dir,
        );

        if (foldCrossK && insideSeamPt) {
          const mirrorPt = reflectPointAcrossLine(insideSeamPt, corner, hemChord.dir);
          const hemOffsetCorner = addPoints(
            corner,
            scalePoint(hemChord.outwardNormal, hemChord.allowance),
          );

          if (cosDot > 0.01) {
            // Заужение к низу (тупой внутренний угол, как у рукава): расширяем подгибку зеркальным уступом наружу
            const mirrorWedge = isSeamToHem
              ? toPositiveClipperPath([corner, foldCrossK, mirrorPt, hemOffsetCorner])
              : toPositiveClipperPath([corner, hemOffsetCorner, mirrorPt, foldCrossK]);
            if (mirrorWedge) {
              piecesToUnion.push(mirrorWedge);
              continue;
            }
          } else if (cosDot < -0.01) {
            // Расширение к низу (острый угол у низа): подрезаем излишек припуска зеркально внутрь
            const cutDir = normalizeVec(subPoints(mirrorPt, foldCrossK));
            if (Math.hypot(cutDir.x, cutDir.y) > 1e-6) {
              // Направляем нормаль внутрь детали
              const toCorner = subPoints(corner, foldCrossK);
              const candidateInward = normalizeVec({ x: -cutDir.y, y: cutDir.x });
              const inward =
                dotVec(candidateInward, toCorner) >= 0
                  ? candidateInward
                  : scalePoint(candidateInward, -1);
              const ext = 20_000;
              const pA = addPoints(foldCrossK, scalePoint(cutDir, -ext));
              const pB = addPoints(foldCrossK, scalePoint(cutDir, ext));
              const pC = addPoints(pB, scalePoint(inward, ext));
              const pD = addPoints(pA, scalePoint(inward, ext));
              const clipPoly = toPositiveClipperPath([pA, pB, pC, pD]);
              if (clipPoly) {
                acuteHemClipPlanes.push(clipPoly);
              }
            }
          }
        }
      }
    }

    const miter = intersectInfiniteLines(o1, c1.dir, o2, c2.dir);
    const miterLimit = miterLimitRatio * Math.hypot(c1.allowance, c2.allowance);

    let usedMiter = false;
    if (miter) {
      const forward1 = dotVec(subPoints(miter, o1), c1.dir);
      const backward2 = dotVec(subPoints(o2, miter), c2.dir);
      const miterDist = distanceBetween(corner, miter);

      if (forward1 >= -1e-3 && backward2 >= -1e-3 && miterDist <= miterLimit) {
        const wedge = toPositiveClipperPath([corner, o1, miter, o2]);
        if (wedge) {
          piecesToUnion.push(wedge);
          usedMiter = true;
        }
      }
    }

    if (!usedMiter) {
      const bevel = toPositiveClipperPath([corner, o1, o2]);
      if (bevel) {
        piecesToUnion.push(bevel);
      }
    }
  }

  // 3. Булево объединение через Clipper2 гарантирует 0 самопересечений и 0 петель
  let merged = unionD(piecesToUnion, FillRule.NonZero, CLIPPER_PRECISION);

  for (const clipPoly of acuteHemClipPlanes) {
    merged = intersectD(merged, [clipPoly], FillRule.NonZero, CLIPPER_PRECISION);
  }

  // 4. Если у детали есть ребра сгиба ('fold'), жестко отсекаем полуплоскостью сгиба (припуск = 0 мм)
  const foldSegments = seamContour.segments.filter((s) => s.edgeType === 'fold');
  for (const foldSeg of foldSegments) {
    const f0 = foldSeg.p0;
    const f1 = segmentEndPoint(foldSeg);
    const fDir = normalizeVec(subPoints(f1, f0));
    if (Math.hypot(fDir.x, fDir.y) < 1e-6) continue;

    // Внутренняя нормаль указывает внутрь детали
    const inward =
      orientSign > 0
        ? normalizeVec({ x: -fDir.y, y: fDir.x })
        : normalizeVec({ x: fDir.y, y: -fDir.x });

    const extent = 20_000;
    const pA = addPoints(f0, scalePoint(fDir, -extent));
    const pB = addPoints(f0, scalePoint(fDir, extent));
    const pC = addPoints(pB, scalePoint(inward, extent));
    const pD = addPoints(pA, scalePoint(inward, extent));
    const halfPlane = toPositiveClipperPath([pA, pB, pC, pD]);
    if (halfPlane) {
      merged = intersectD(merged, [halfPlane], FillRule.NonZero, CLIPPER_PRECISION);
    }
  }

  if (merged.length === 0) {
    return cloneContour(seamContour);
  }

  // Выбираем внешний контур с максимальной площадью
  let outerPath = merged[0];
  let bestAbsArea = Math.abs(areaD(outerPath));
  for (let i = 1; i < merged.length; i += 1) {
    const a = Math.abs(areaD(merged[i]));
    if (a > bestAbsArea) {
      bestAbsArea = a;
      outerPath = merged[i];
    }
  }

  // Удаляем коллинеарные промежуточные точки на прямых участках и микроскопический шум
  let cleanedPath = trimCollinearD(outerPath, CLIPPER_PRECISION, false);
  if (cleanedPath.length > 8) {
    const simplified = simplifyPathD(cleanedPath, 0.02, true);
    if (simplified.length >= 4) {
      cleanedPath = trimCollinearD(simplified, CLIPPER_PRECISION, false);
    }
  }

  let finalPoints: Point[] = cleanedPath.map((p) => ({ x: p.x, y: p.y }));

  // Нормализуем направление обхода так же, как у исходного контура (по часовой стрелке, area > 0)
  if ((signedPolygonArea(finalPoints) >= 0 ? 1 : -1) !== orientSign) {
    finalPoints = finalPoints.reverse();
  }

  // Привязываем точки на оси вертикального сгиба X = 0 к точному 0.0
  const hasVerticalZeroFold = foldSegments.some((s) => {
    const end = segmentEndPoint(s);
    return Math.abs(s.p0.x) < 1e-4 && Math.abs(end.x) < 1e-4;
  });

  if (hasVerticalZeroFold) {
    finalPoints = finalPoints.map((pt) =>
      Math.abs(pt.x) < 1e-2 ? { x: 0, y: pt.y } : pt,
    );
  }

  // Собираем сегменты внешнего контура с сохранением маркировки 'fold' на ребрах сгиба
  const resultSegments: LineSegment[] = [];
  for (let i = 0; i < finalPoints.length; i += 1) {
    const p0 = finalPoints[i];
    const p1 = finalPoints[(i + 1) % finalPoints.length];
    if (distanceBetween(p0, p1) <= 1e-5) continue;

    let edgeType: EdgeType = 'seam';
    if (hasVerticalZeroFold && Math.abs(p0.x) < 1e-4 && Math.abs(p1.x) < 1e-4) {
      edgeType = 'fold';
    } else {
      // Проверяем совпадение с произвольным ребром 'fold'
      const onFold = foldSegments.some((fs) => {
        const fe = segmentEndPoint(fs);
        const fDir = normalizeVec(subPoints(fe, fs.p0));
        const d0 = Math.abs(crossVec(subPoints(p0, fs.p0), fDir));
        const d1 = Math.abs(crossVec(subPoints(p1, fs.p0), fDir));
        return d0 < 1e-2 && d1 < 1e-2;
      });
      if (onFold) edgeType = 'fold';
    }

    resultSegments.push({
      kind: 'line',
      p0: { ...p0 },
      p1: { ...p1 },
      edgeType,
    });
  }

  // Схлопываем соседние коллинеарные сегменты с одинаковым edgeType (особенно вдоль ребра 'fold')
  const mergedSegments: LineSegment[] = [];
  for (const seg of resultSegments) {
    if (mergedSegments.length === 0) {
      mergedSegments.push(seg);
      continue;
    }
    const prev = mergedSegments[mergedSegments.length - 1];
    const dPrev = normalizeVec(subPoints(prev.p1, prev.p0));
    const dCur = normalizeVec(subPoints(seg.p1, seg.p0));
    if (
      prev.edgeType === seg.edgeType &&
      Math.abs(crossVec(dPrev, dCur)) < 1e-5 &&
      dotVec(dPrev, dCur) > 0.9999
    ) {
      prev.p1 = { ...seg.p1 };
    } else {
      mergedSegments.push(seg);
    }
  }

  if (mergedSegments.length >= 2) {
    const first = mergedSegments[0];
    const last = mergedSegments[mergedSegments.length - 1];
    const dLast = normalizeVec(subPoints(last.p1, last.p0));
    const dFirst = normalizeVec(subPoints(first.p1, first.p0));
    if (
      first.edgeType === last.edgeType &&
      Math.abs(crossVec(dLast, dFirst)) < 1e-5 &&
      dotVec(dLast, dFirst) > 0.9999
    ) {
      first.p0 = { ...last.p0 };
      mergedSegments.pop();
    }
  }

  return {
    closed: true,
    segments: mergedSegments,
  };
}

/**
 * Проецирует надсечку с линии стачивания (`seamPoint`) наружу вдоль внешней нормали
 * на построенный контур реза (`cutContour`), чтобы риска длиной 5 мм начиналась точно на крае припуска.
 */
export function projectNotchToCutContour(
  notch: Omit<Notch, 'cutPoint'>,
  cutContour: Contour,
  fallbackAllowanceMm: number,
): Notch {
  const outwardDir = normalizeVec({
    x: -notch.inwardNormal.x,
    y: -notch.inwardNormal.y,
  });

  if (fallbackAllowanceMm <= 1e-6) {
    return {
      ...notch,
      cutPoint: { ...notch.seamPoint },
    };
  }

  let bestPoint: Point | null = null;
  let bestRayT = Infinity;

  for (const seg of cutContour.segments as Segment[]) {
    if (seg.kind !== 'line') continue;
    const hit = intersectRayWithSegment(notch.seamPoint, outwardDir, seg.p0, seg.p1);
    if (hit && hit.rayT >= -1e-4 && hit.rayT < bestRayT && hit.rayT <= fallbackAllowanceMm * 2.5) {
      bestRayT = hit.rayT;
      bestPoint = hit.point;
    }
  }

  return {
    ...notch,
    cutPoint: bestPoint ?? addPoints(notch.seamPoint, scalePoint(outwardDir, fallbackAllowanceMm)),
  };
}
