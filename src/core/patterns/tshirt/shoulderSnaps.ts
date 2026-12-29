import {
  addPoints,
  distanceBetween,
  lerpPoints,
  normalizeVec,
  scalePoint,
  subPoints,
} from '../../geometry/math';
import type {
  CubicBezierSegment,
  InternalMarking,
  LineSegment,
  Notch,
  Point,
  Segment,
  SnapMarker,
} from '../../types';

/** Величина цельнокроеного захода (нахлёста) планки левого плеча вверх от линии плеча, мм (итоговое перекрытие 2×10 = 20 мм) */
export const LEFT_SHOULDER_PLACKET_OVERLAP_MM = 10;

/** Припуск на цельнокроеный подворот планки левого плеча внутрь, мм */
export const LEFT_SHOULDER_PLACKET_TURN_UNDER_MM = 15;

/** Диаметр детских трикотажных кнопок (рубашечных колечек/альфа), мм */
export const BABY_SNAP_DIAMETER_MM = 9;

/**
 * Зеркально отражает сегмент относительно вертикальной оси середины детали `X = 0`
 * и разворачивает направление обхода, чтобы при склейке правой и левой половин сохранялся
 * единый обход по часовой стрелке (`CW`).
 */
export function reflectAndReverseSegmentX(
  seg: Segment,
  newLabel?: string,
): Segment {
  if (seg.kind === 'line') {
    const line: LineSegment = {
      kind: 'line',
      p0: { x: -seg.p1.x, y: seg.p1.y },
      p1: { x: -seg.p0.x, y: seg.p0.y },
      edgeType: seg.edgeType,
      label: newLabel,
    };
    return line;
  }

  const cubic: CubicBezierSegment = {
    kind: 'cubic',
    p0: { x: -seg.p3.x, y: seg.p3.y },
    c1: { x: -seg.c2.x, y: seg.c2.y },
    c2: { x: -seg.c1.x, y: seg.c1.y },
    p3: { x: -seg.p0.x, y: seg.p0.y },
    edgeType: seg.edgeType,
    label: newLabel,
  };
  return cubic;
}

/**
 * Зеркально отражает надсечку относительно оси `X = 0` (для второй проймы на детали в разворот).
 */
export function mirrorNotchAcrossX(
  notch: Omit<Notch, 'cutPoint'>,
  newId: string,
  newLabel?: string,
): Omit<Notch, 'cutPoint'> {
  return {
    ...notch,
    id: newId,
    label: newLabel ?? notch.label,
    seamPoint: { x: -notch.seamPoint.x, y: notch.seamPoint.y },
    inwardNormal: { x: -notch.inwardNormal.x, y: notch.inwardNormal.y },
  };
}

export interface LeftShoulderPlacketBuild {
  /** Три сегмента цельнокроеного нахлёста левого плеча в порядке обхода по часовой стрелке (CW) */
  placketSegmentsCW: [LineSegment, LineSegment, LineSegment];
  /** Метки кнопок Ø9 мм с перекрестием строго на исходной линии левого плечевого шва */
  snapMarkers: SnapMarker[];
  /** Осевая линия середины детали и явные подписи ЛЕВОЕ ПЛЕЧО (ЗАСТЁЖКА) / ПРАВОЕ ПЛЕЧО (ШОВ) */
  internalMarkings: InternalMarking[];
}

/**
 * Строит геометрию цельнокроеной планки-нахлёста (10 мм + подворот 15 мм) и метки кнопок Ø9 мм
 * на анатомическом ЛЕВОМ плече ребёнка (при виде на деталь с лица):
 * - На Полочке (`pieceKind === 'front'`) левое плечо ребёнка находится СПРАВА от центра (`X > 0`);
 * - На Спинке (`pieceKind === 'back'`) левое плечо ребёнка находится СЛЕВА от центра (`X < 0`).
 */
export function buildLeftShoulderPlacket(params: {
  pieceKind: 'front' | 'back';
  /** Точка основания шеи (ВТП) в правой полуплоскости `X > 0` */
  hpsPos: Point;
  /** Плечевая точка (SP) в правой полуплоскости `X > 0` */
  spPos: Point;
  centerNeckY: number;
  centerHemY: number;
}): LeftShoulderPlacketBuild {
  const { pieceKind, hpsPos, spPos, centerNeckY, centerHemY } = params;
  const isFront = pieceKind === 'front';

  // На полочке левое плечо — в X > 0; на спинке с лица левое плечо — в X < 0
  const leftHps: Point = isFront ? { ...hpsPos } : { x: -hpsPos.x, y: hpsPos.y };
  const leftSp: Point = isFront ? { ...spPos } : { x: -spPos.x, y: spPos.y };

  const rightHps: Point = isFront ? { x: -hpsPos.x, y: hpsPos.y } : { ...hpsPos };
  const rightSp: Point = isFront ? { x: -spPos.x, y: spPos.y } : { ...spPos };

  const shoulderLen = distanceBetween(leftHps, leftSp);
  const uLeft = normalizeVec(subPoints(leftSp, leftHps));

  // Перпендикуляр ВВЕРХ (наружу от стана) к линии левого плеча:
  // - для X > 0 (uLeft.x > 0, uLeft.y > 0): (+uLeft.y, -uLeft.x) -> вверх-вправо
  // - для X < 0 (uLeft.x < 0, uLeft.y > 0): (-uLeft.y, +uLeft.x) -> вверх-влево
  const nUp: Point = isFront
    ? { x: uLeft.y, y: -uLeft.x }
    : { x: -uLeft.y, y: uLeft.x };
  const nInward: Point = { x: -nUp.x, y: -nUp.y };

  const placketNeck = addPoints(
    leftHps,
    scalePoint(nUp, LEFT_SHOULDER_PLACKET_OVERLAP_MM),
  );
  const placketArm = addPoints(
    leftSp,
    scalePoint(nUp, LEFT_SHOULDER_PLACKET_OVERLAP_MM),
  );

  const placketSegmentsCW: [LineSegment, LineSegment, LineSegment] = isFront
    ? [
        {
          kind: 'line',
          p0: leftHps,
          p1: placketNeck,
          edgeType: 'seam',
          label: 'front-placket-neck',
        },
        {
          kind: 'line',
          p0: placketNeck,
          p1: placketArm,
          edgeType: 'placket',
          label: 'front-left-placket-fold',
        },
        {
          kind: 'line',
          p0: placketArm,
          p1: leftSp,
          edgeType: 'seam',
          label: 'front-placket-arm',
        },
      ]
    : [
        {
          kind: 'line',
          p0: leftSp,
          p1: placketArm,
          edgeType: 'seam',
          label: 'back-placket-arm',
        },
        {
          kind: 'line',
          p0: placketArm,
          p1: placketNeck,
          edgeType: 'placket',
          label: 'back-left-placket-fold',
        },
        {
          kind: 'line',
          p0: placketNeck,
          p1: leftHps,
          edgeType: 'seam',
          label: 'back-placket-neck',
        },
      ];

  // Метки кнопок Ø9 мм строго вдоль исходной линии плечевого шва:
  // 12 мм от горловины и 12 мм от проймы (если плечо < 35 мм — 1 кнопка по центру)
  const snapDistancesMm =
    shoulderLen >= 35
      ? [12, Math.max(12, shoulderLen - 12)]
      : [shoulderLen * 0.5];

  const snapMarkers: SnapMarker[] = snapDistancesMm.map((distMm, idx) => ({
    id: `${pieceKind}-snap-${idx + 1}`,
    center: addPoints(leftHps, scalePoint(uLeft, distMm)),
    diameterMm: BABY_SNAP_DIAMETER_MM,
    distanceFromNeckMm: Math.round(distMm * 100) / 100,
    distanceFromShoulderLineMm: 0,
    label: `Кнопка ${idx + 1} (Ø9 мм)`,
  }));

  const leftMid = lerpPoints(leftHps, leftSp, 0.5);
  const rightMid = lerpPoints(rightHps, rightSp, 0.5);
  const uRight = normalizeVec(subPoints(rightSp, rightHps));
  const nRightInward: Point = isFront
    ? { x: uRight.y, y: -uRight.x } // для X < 0 (uRight.x < 0, uRight.y > 0) вниз-вправо? Проверим: uRight=(-0.94, 0.33) -> (0.33, 0.94) = вниз!
    : { x: -uRight.y, y: uRight.x }; // для X > 0 (uRight.x > 0, uRight.y > 0) -> (-0.33, 0.94) = вниз!

  const leftLabelAnchor = addPoints(leftMid, scalePoint(nInward, 22));
  const rightLabelAnchor = addPoints(rightMid, scalePoint(nRightInward, 22));

  const internalMarkings: InternalMarking[] = [
    // 1. Осевая штрихпунктирная линия СЕРЕДИНА ДЕТАЛИ взамен маркера сгиба (подпись у низа вдоль оси, без наложения на бирку)
    {
      id: `${pieceKind}-centerline`,
      dashed: true,
      label: 'СЕРЕДИНА ДЕТАЛИ',
      fontSizeMm: 5.4,
      alignWithContour: true,
      labelPos: {
        x: -3.2,
        y: Math.round(centerNeckY + (centerHemY - centerNeckY) * 0.78),
      },
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: { x: 0, y: centerNeckY + 8 },
            p1: { x: 0, y: Math.max(centerNeckY + 24, centerHemY - 12) },
            edgeType: 'seam',
          },
        ],
      },
    },
    // 2. Исходная линия левого плечевого шва (ось установки кнопок) + компактная подпись внутри стана
    {
      id: `${pieceKind}-left-shoulder-line`,
      dashed: true,
      label: 'ЛЕВОЕ ПЛЕЧО (ЗАСТЁЖКА)',
      fontSizeMm: 4.8,
      labelPos: {
        x: leftLabelAnchor.x * 0.72,
        y: leftLabelAnchor.y + 3,
      },
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: leftHps,
            p1: leftSp,
            edgeType: 'seam',
          },
        ],
      },
    },
    // 3. Явная компактная подпись ПРАВОЕ ПЛЕЧО (ШОВ) у стачного правого плеча внутри стана
    {
      id: `${pieceKind}-right-shoulder-note`,
      dashed: true,
      label: 'ПРАВОЕ ПЛЕЧО (ШОВ)',
      fontSizeMm: 4.8,
      labelPos: {
        x: rightLabelAnchor.x * 0.74,
        y: rightLabelAnchor.y + 3,
      },
      contour: {
        closed: false,
        segments: [
          {
            kind: 'line',
            p0: addPoints(lerpPoints(rightHps, rightSp, 0.25), scalePoint(nRightInward, 7)),
            p1: addPoints(lerpPoints(rightHps, rightSp, 0.75), scalePoint(nRightInward, 7)),
            edgeType: 'seam',
          },
        ],
      },
    },
  ];

  return {
    placketSegmentsCW,
    snapMarkers,
    internalMarkings,
  };
}
