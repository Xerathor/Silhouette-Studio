import {
  pointOnChainFromStart,
  segmentEndPoint,
  segmentLength,
  segmentsChainLength,
  segmentStartPoint,
  toBezierInstance,
} from './bezier';
import { addPoints, clamp, distanceBetween, lerpPoints, subPoints } from './math';
import type {
  Contour,
  CubicBezierSegment,
  LineSegment,
  PatternPiece,
  Point,
  Segment,
} from '../types';

export interface SnapPoint {
  point: Point;
  kind: 'vertex' | 'notch' | 'midpoint';
  label: string;
  pieceId?: string;
}

export interface RulerMeasurement {
  id: string;
  start: Point;
  end: Point;
  midpoint: Point;
  startLabel?: string;
  endLabel?: string;
  distanceMm: number;
  dxMm: number;
  dyMm: number;
  angleDeg: number;
}

export interface ContourHit {
  pieceId: string;
  contourKind: 'seam' | 'cut';
  segmentIndex: number;
  segmentLabel?: string;
  t: number;
  localPoint: Point;
  worldPoint: Point;
  distanceToCursorMm: number;
  singleSegmentLengthMm: number;
}

export interface CurvimeterArcMeasurement {
  id: string;
  pieceId: string;
  contourKind: 'seam' | 'cut';
  startWorld: Point;
  endWorld: Point;
  midWorld: Point;
  arcLengthMm: number;
  worldSegments: Segment[];
  label: string;
}

const SEGMENT_NAMES_RU: Record<string, string> = {
  'back-neck': 'Росток спинки',
  'front-neck': 'Горловина переда',
  'back-shoulder': 'Плечо спинки',
  'front-shoulder': 'Плечо полочки',
  'back-armscye': 'Пройма спинки',
  'front-armscye': 'Пройма переда',
  'back-side': 'Боковой шов спинки',
  'front-side': 'Боковой шов полочки',
  'back-hem': 'Низ спинки',
  'front-hem': 'Низ полочки',
  'back-fold': 'Сгиб спинки',
  'front-fold': 'Сгиб полочки',
  'sleeve-cap-front-upper': 'Окат рукава (перед верх)',
  'sleeve-cap-front-lower': 'Окат рукава (перед низ)',
  'sleeve-cap-back-lower': 'Окат рукава (спинка низ)',
  'sleeve-cap-back-upper': 'Окат рукава (спинка верх)',
  'sleeve-underarm-front': 'Шов рукава (перед)',
  'sleeve-underarm-back': 'Шов рукава (спинка)',
  'sleeve-hem': 'Низ рукава',
  'neckband-top': 'Бейка (верхний срез)',
  'neckband-bottom': 'Бейка (срез втачивания)',
  'neckband-left': 'Бейка (левый торец)',
  'neckband-right': 'Бейка (правый торец)',
};

export function humanizeSegmentLabel(label?: string): string {
  if (!label) return 'Участок контура';
  return SEGMENT_NAMES_RU[label] ?? label;
}

/**
 * Собирает характерные опорные точки всех деталей в мировых координатах (узлы швов, углы реза, надсечки)
 * для точной магнитной привязки линейки и курвиметра.
 */
export function collectPieceSnapPoints(
  pieces: PatternPiece[],
  includeSeamAllowance: boolean,
): SnapPoint[] {
  const snaps: SnapPoint[] = [];

  for (const piece of pieces) {
    const ox = piece.origin.x;
    const oy = piece.origin.y;

    // 1. Надсечки (наивысший приоритет для портного)
    for (const notch of piece.notches) {
      snaps.push({
        point: { x: ox + notch.seamPoint.x, y: oy + notch.seamPoint.y },
        kind: 'notch',
        label: notch.label ? `Надсечка: ${notch.label}` : 'Надсечка (шов)',
        pieceId: piece.id,
      });
      if (includeSeamAllowance && notch.cutPoint) {
        snaps.push({
          point: { x: ox + notch.cutPoint.x, y: oy + notch.cutPoint.y },
          kind: 'notch',
          label: notch.label ? `Надсечка реза: ${notch.label}` : 'Надсечка (рез)',
          pieceId: piece.id,
        });
      }
    }

    // 2. Узлы контура шва
    for (const seg of piece.seamContour.segments) {
      snaps.push({
        point: { x: ox + seg.p0.x, y: oy + seg.p0.y },
        kind: 'vertex',
        label: `${piece.name}: узел шва`,
        pieceId: piece.id,
      });
      if (seg.kind === 'line') {
        const mid = lerpPoints(seg.p0, seg.p1, 0.5);
        snaps.push({
          point: { x: ox + mid.x, y: oy + mid.y },
          kind: 'midpoint',
          label: `${piece.name}: середина`,
          pieceId: piece.id,
        });
      }
    }

    // 3.5. Центры кнопок (если есть застёжка на плече)
    if (piece.snapMarkers) {
      for (const sm of piece.snapMarkers) {
        snaps.push({
          point: { x: ox + sm.center.x, y: oy + sm.center.y },
          kind: 'notch',
          label: sm.label ? `${piece.name}: ${sm.label}` : `${piece.name}: кнопка`,
          pieceId: piece.id,
        });
      }
    }

    // 4. Узлы контура припуска реза
    if (includeSeamAllowance) {
      for (const seg of piece.cutContour.segments) {
        snaps.push({
          point: { x: ox + seg.p0.x, y: oy + seg.p0.y },
          kind: 'vertex',
          label: `${piece.name}: угол реза`,
          pieceId: piece.id,
        });
      }
    }
  }

  return snaps;
}

/**
 * Собирает опорные узлы для режима виртуальной проверки швов (Truing).
 */
export function collectContoursSnapPoints(
  contours: Array<{ contour: Contour; name: string }>,
): SnapPoint[] {
  const snaps: SnapPoint[] = [];
  for (const { contour, name } of contours) {
    for (const seg of contour.segments) {
      snaps.push({
        point: { ...seg.p0 },
        kind: 'vertex',
        label: `${name}: узел`,
      });
    }
  }
  return snaps;
}

export function findNearestSnapPoint(
  cursorWorld: Point,
  snaps: SnapPoint[],
  radiusMm: number,
): SnapPoint | null {
  let best: SnapPoint | null = null;
  let bestScore = radiusMm;

  for (const s of snaps) {
    const d = distanceBetween(cursorWorld, s.point);
    if (d <= radiusMm) {
      // Легкий приоритет надсечкам и узлам перед серединами отрезков
      const effectiveDist = s.kind === 'midpoint' ? d + 1.5 : d;
      if (effectiveDist < bestScore) {
        bestScore = effectiveDist;
        best = s;
      }
    }
  }

  return best;
}

export function buildRulerMeasurement(
  start: Point,
  end: Point,
  id = `ruler-${Date.now()}`,
  startLabel?: string,
  endLabel?: string,
): RulerMeasurement {
  const dxMm = end.x - start.x;
  const dyMm = end.y - start.y;
  const distanceMm = Math.hypot(dxMm, dyMm);
  const angleDeg = (Math.atan2(dyMm, dxMm) * 180) / Math.PI;
  return {
    id,
    start: { ...start },
    end: { ...end },
    midpoint: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    startLabel,
    endLabel,
    distanceMm,
    dxMm,
    dyMm,
    angleDeg,
  };
}

function projectOntoSingleSegment(
  localPt: Point,
  seg: Segment,
): { t: number; point: Point; distMm: number } {
  if (seg.kind === 'line') {
    const dx = seg.p1.x - seg.p0.x;
    const dy = seg.p1.y - seg.p0.y;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq > 1e-12
        ? clamp(((localPt.x - seg.p0.x) * dx + (localPt.y - seg.p0.y) * dy) / lenSq, 0, 1)
        : 0;
    const point = lerpPoints(seg.p0, seg.p1, t);
    return { t, point, distMm: distanceBetween(localPt, point) };
  }

  const b = toBezierInstance(seg);
  const proj = b.project(localPt);
  const point = { x: proj.x, y: proj.y };
  return {
    t: clamp(proj.t ?? 0, 0, 1),
    point,
    distMm: distanceBetween(localPt, point),
  };
}

/**
 * Находит ближайшую точку на контуре шва (или реза) любой детали к позиции курсора `cursorWorld`.
 */
export function findNearestContourHit(
  cursorWorld: Point,
  pieces: PatternPiece[],
  options: { maxDistMm?: number; includeCutContour?: boolean } = {},
): ContourHit | null {
  const maxDistMm = options.maxDistMm ?? 18;
  const includeCut = options.includeCutContour ?? false;

  let bestHit: ContourHit | null = null;
  let bestEffectiveDist = maxDistMm;

  for (const piece of pieces) {
    const box = includeCut ? piece.cutBoundingBox : piece.boundingBox;
    const minWX = piece.origin.x + Math.min(piece.boundingBox.minX, box.minX) - maxDistMm;
    const minWY = piece.origin.y + Math.min(piece.boundingBox.minY, box.minY) - maxDistMm;
    const maxWX = piece.origin.x + Math.max(piece.boundingBox.maxX, box.maxX) + maxDistMm;
    const maxWY = piece.origin.y + Math.max(piece.boundingBox.maxY, box.maxY) + maxDistMm;

    if (
      cursorWorld.x < minWX ||
      cursorWorld.x > maxWX ||
      cursorWorld.y < minWY ||
      cursorWorld.y > maxWY
    ) {
      continue;
    }

    const localCursor = subPoints(cursorWorld, piece.origin);
    const candidates: Array<{ kind: 'seam' | 'cut'; contour: Contour; penalty: number }> = [
      { kind: 'seam', contour: piece.seamContour, penalty: 0 },
    ];
    if (includeCut) {
      // Небольшой приоритет линии шва при равном расстоянии, так как портной чаще меряет длину шва втачивания
      candidates.push({ kind: 'cut', contour: piece.cutContour, penalty: 1.0 });
    }

    for (const cand of candidates) {
      for (let idx = 0; idx < cand.contour.segments.length; idx += 1) {
        const seg = cand.contour.segments[idx];
        const proj = projectOntoSingleSegment(localCursor, seg);
        const effDist = proj.distMm + cand.penalty;
        if (proj.distMm <= maxDistMm && effDist < bestEffectiveDist) {
          bestEffectiveDist = effDist;
          bestHit = {
            pieceId: piece.id,
            contourKind: cand.kind,
            segmentIndex: idx,
            segmentLabel: seg.label,
            t: proj.t,
            localPoint: proj.point,
            worldPoint: addPoints(piece.origin, proj.point),
            distanceToCursorMm: proj.distMm,
            singleSegmentLengthMm: segmentLength(seg),
          };
        }
      }
    }
  }

  return bestHit;
}

/**
 * Вырезает точный под-сегмент прямой или кубической кривой Безье между параметрами `tStart` и `tEnd`
 * (поддерживает как прямое направление `tStart <= tEnd`, так и обратное `tStart > tEnd`).
 */
export function splitSegmentBetween(
  seg: Segment,
  tStart: number,
  tEnd: number,
): Segment | null {
  const a = clamp(tStart, 0, 1);
  const b = clamp(tEnd, 0, 1);
  if (Math.abs(b - a) <= 1e-6) return null;

  if (seg.kind === 'line') {
    const line: LineSegment = {
      kind: 'line',
      p0: lerpPoints(seg.p0, seg.p1, a),
      p1: lerpPoints(seg.p0, seg.p1, b),
      edgeType: seg.edgeType,
      label: seg.label,
    };
    return line;
  }

  const forward = a < b;
  const tMin = Math.min(a, b);
  const tMax = Math.max(a, b);
  const sub = toBezierInstance(seg).split(tMin, tMax);
  const pts = sub.points;
  const p0 = { x: pts[0].x, y: pts[0].y };
  const c1 = { x: pts[1].x, y: pts[1].y };
  const c2 = { x: pts[2].x, y: pts[2].y };
  const p3 = { x: pts[3].x, y: pts[3].y };

  const cubic: CubicBezierSegment = forward
    ? {
        kind: 'cubic',
        p0,
        c1,
        c2,
        p3,
        edgeType: seg.edgeType,
        label: seg.label,
      }
    : {
        kind: 'cubic',
        p0: p3,
        c1: c2,
        c2: c1,
        p3: p0,
        edgeType: seg.edgeType,
        label: seg.label,
      };
  return cubic;
}

function shiftSegmentOrigin(seg: Segment, origin: Point): Segment {
  if (seg.kind === 'line') {
    return {
      ...seg,
      p0: addPoints(origin, seg.p0),
      p1: addPoints(origin, seg.p1),
    };
  }
  return {
    ...seg,
    p0: addPoints(origin, seg.p0),
    c1: addPoints(origin, seg.c1),
    c2: addPoints(origin, seg.c2),
    p3: addPoints(origin, seg.p3),
  };
}

/**
 * Строит замер полного одиночного сегмента контура (например, по двойному клику в режиме Курвиметра).
 */
export function buildFullSegmentMeasurement(
  piece: PatternPiece,
  contourKind: 'seam' | 'cut',
  segmentIndex: number,
  id = `curv-seg-${Date.now()}`,
): CurvimeterArcMeasurement {
  const contour = contourKind === 'cut' ? piece.cutContour : piece.seamContour;
  const seg = contour.segments[segmentIndex];
  const worldSeg = shiftSegmentOrigin(seg, piece.origin);
  const arcLengthMm = segmentLength(worldSeg);
  const midWorld =
    arcLengthMm > 1e-4
      ? pointOnChainFromStart([worldSeg], arcLengthMm * 0.5).point
      : segmentStartPoint(worldSeg);

  return {
    id,
    pieceId: piece.id,
    contourKind,
    startWorld: segmentStartPoint(worldSeg),
    endWorld: segmentEndPoint(worldSeg),
    midWorld,
    arcLengthMm,
    worldSegments: [worldSeg],
    label: humanizeSegmentLabel(seg.label),
  };
}

/**
 * Измеряет точную длину участка дуги вдоль контура детали между двумя кликами `hitA` и `hitB`
 * (автоматически выбирая кратчайшую дугу обхода по замкнутому контуру, включая переход через стыки сегментов).
 */
export function measureContourSubArc(
  piece: PatternPiece,
  contourKind: 'seam' | 'cut',
  hitA: Pick<ContourHit, 'segmentIndex' | 't'>,
  hitB: Pick<ContourHit, 'segmentIndex' | 't'>,
  id = `curv-arc-${Date.now()}`,
): CurvimeterArcMeasurement {
  const contour = contourKind === 'cut' ? piece.cutContour : piece.seamContour;
  const segs = contour.segments;
  const n = segs.length;

  // Строим путь вперед (по порядку обхода контура от A к B)
  const buildForwardChain = (
    startIdx: number,
    startT: number,
    endIdx: number,
    endT: number,
  ): Segment[] => {
    if (startIdx === endIdx && endT >= startT) {
      const s = splitSegmentBetween(segs[startIdx], startT, endT);
      return s ? [s] : [];
    }
    const chain: Segment[] = [];
    const first = splitSegmentBetween(segs[startIdx], startT, 1);
    if (first) chain.push(first);

    let curr = (startIdx + 1) % n;
    let guard = 0;
    while (curr !== endIdx && guard < n + 1) {
      chain.push(segs[curr]);
      curr = (curr + 1) % n;
      guard += 1;
    }

    const last = splitSegmentBetween(segs[endIdx], 0, endT);
    if (last) chain.push(last);
    return chain;
  };

  // Путь 1: от A к B по часовой стрелке; Путь 2: от B к A по часовой стрелке (и разворот обратно A -> B)
  const forwardAB = buildForwardChain(
    hitA.segmentIndex,
    hitA.t,
    hitB.segmentIndex,
    hitB.t,
  );
  const forwardBA = buildForwardChain(
    hitB.segmentIndex,
    hitB.t,
    hitA.segmentIndex,
    hitA.t,
  );

  const lenAB = segmentsChainLength(forwardAB);
  const lenBA = segmentsChainLength(forwardBA);

  let chosenLocal: Segment[];
  if (!contour.closed) {
    chosenLocal =
      hitA.segmentIndex < hitB.segmentIndex ||
      (hitA.segmentIndex === hitB.segmentIndex && hitA.t <= hitB.t)
        ? forwardAB
        : forwardBA
            .slice()
            .reverse()
            .map((s) => splitSegmentBetween(s, 1, 0)!)
            .filter(Boolean);
  } else if (lenAB <= lenBA) {
    chosenLocal = forwardAB;
  } else {
    chosenLocal = forwardBA
      .slice()
      .reverse()
      .map((s) => splitSegmentBetween(s, 1, 0)!)
      .filter(Boolean);
  }

  const worldSegments = chosenLocal.map((s) => shiftSegmentOrigin(s, piece.origin));
  const arcLengthMm = segmentsChainLength(worldSegments);

  const startWorld =
    worldSegments.length > 0
      ? segmentStartPoint(worldSegments[0])
      : addPoints(piece.origin, segmentStartPoint(segs[hitA.segmentIndex]));
  const endWorld =
    worldSegments.length > 0
      ? segmentEndPoint(worldSegments[worldSegments.length - 1])
      : startWorld;
  const midWorld =
    arcLengthMm > 1e-4 && worldSegments.length > 0
      ? pointOnChainFromStart(worldSegments, arcLengthMm * 0.5).point
      : lerpPoints(startWorld, endWorld, 0.5);

  const label =
    hitA.segmentIndex === hitB.segmentIndex
      ? humanizeSegmentLabel(segs[hitA.segmentIndex].label)
      : `${piece.name} (дуга)`;

  return {
    id,
    pieceId: piece.id,
    contourKind,
    startWorld,
    endWorld,
    midWorld,
    arcLengthMm,
    worldSegments,
    label,
  };
}
