import {
  computeContourBoundingBox,
  segmentEndPoint,
  segmentEndTangent,
  segmentLength,
  segmentStartPoint,
  segmentStartTangent,
} from '../../geometry/bezier';
import { clamp, dotVec, normalizeVec, subPoints } from '../../geometry/math';
import {
  applyTransformToPoint,
  type RigidTransform2D,
  transformContour,
} from '../../geometry/transform';
import type {
  BoundingBox,
  Contour,
  Point,
  Segment,
  TshirtPatternBundle,
} from '../../types';

export interface TruingJunctionCheck {
  id: string;
  title: string;
  position: Point;
  /** Угол перехода между двумя сопрягаемыми кривыми (идеальная плавная линия = 180.0°) */
  angleDeg: number;
  deviationFrom180Deg: number;
  isSmooth: boolean;
}

export interface TruingAssemblyGroup {
  id: 'shoulder' | 'side';
  title: string;
  subtitle: string;
  backSeamContour: Contour;
  frontSeamContour: Contour;
  sharedSeamStart: Point;
  sharedSeamEnd: Point;
  seamDiffMm: number;
  junctions: TruingJunctionCheck[];
  boundingBox: BoundingBox;
}

export interface SeamTruingInspection {
  widthMm: number;
  heightMm: number;
  groups: [TruingAssemblyGroup, TruingAssemblyGroup];
  allSmooth: boolean;
}

function findSeg(contour: Contour, label: string): Segment {
  const found = contour.segments.find((s) => s.label === label);
  if (!found) throw new Error(`Missing segment ${label} during seam truing`);
  return found;
}

/**
 * Вычисляет угол (в градусах, 0..180) между двумя лучами, выходящими из общей точки сопряжения в разные стороны.
 * При идеально гладком переходе без «клюва» и излома лучи противоположны -> угол равен 180.0°.
 */
function angleBetweenOutgoingRaysDeg(rayA: Point, rayB: Point): number {
  const ua = normalizeVec(rayA);
  const ub = normalizeVec(rayB);
  const cosVal = clamp(dotVec(ua, ub), -1, 1);
  return (Math.acos(cosVal) * 180) / Math.PI;
}

/**
 * Строит отражающе-совмещающее 2D-преобразование (reflectX + поворот + перенос),
 * которое укладывает деталь Полочки по другую сторону шва от Спинки,
 * совмещая точки `frontStart -> targetStart` и `frontEnd -> targetEnd`.
 */
function buildReflectedSeamAlignment(
  frontStart: Point,
  frontEnd: Point,
  targetStart: Point,
  targetEnd: Point,
): RigidTransform2D {
  const reflStart: Point = { x: -frontStart.x, y: frontStart.y };
  const reflEnd: Point = { x: -frontEnd.x, y: frontEnd.y };

  const vRefl = subPoints(reflEnd, reflStart);
  const vTarget = subPoints(targetEnd, targetStart);

  const angleRefl = Math.atan2(vRefl.y, vRefl.x);
  const angleTarget = Math.atan2(vTarget.y, vTarget.x);
  const theta = angleTarget - angleRefl;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);

  const rotStart = {
    x: reflStart.x * cos - reflStart.y * sin,
    y: reflStart.x * sin + reflStart.y * cos,
  };

  return {
    reflectX: true,
    cos,
    sin,
    tx: targetStart.x - rotStart.x,
    ty: targetStart.y - rotStart.y,
  };
}

function unionBoxes(a: BoundingBox, b: BoundingBox): BoundingBox {
  const minX = Math.min(a.minX, b.minX);
  const minY = Math.min(a.minY, b.minY);
  const maxX = Math.max(a.maxX, b.maxX);
  const maxY = Math.max(a.maxY, b.maxY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function translateContour(contour: Contour, dx: number, dy: number): Contour {
  return transformContour(contour, { cos: 1, sin: 0, tx: dx, ty: dy });
}

/**
 * Формирует виртуальный стол проверки сопряжения швов («Проверка на угол» / Seam Truing):
 * 1) Совмещение по плечевому шву (проверка плавности 180° горловины в ВТП и открытой проймы в точке SP);
 * 2) Совмещение по боковому шву (проверка плавности 180° подмышки и линии низа без провисания/клюва).
 */
export function buildSeamTruingInspection(
  bundle: TshirtPatternBundle,
): SeamTruingInspection {
  const back = bundle.pieces.find((p) => p.id === 'back');
  const front = bundle.pieces.find((p) => p.id === 'front');
  if (!back || !front) {
    throw new Error('Seam truing requires both Back and Front pieces');
  }

  // --- УЗЕЛ 1: Плечевой шов (Спинка + отраженная Полочка по линии HPS -> SP) ---
  const backShoulder = findSeg(back.seamContour, 'back-shoulder');
  const frontShoulder = findSeg(front.seamContour, 'front-shoulder');

  const shoulderAlign = buildReflectedSeamAlignment(
    segmentStartPoint(frontShoulder),
    segmentEndPoint(frontShoulder),
    segmentStartPoint(backShoulder),
    segmentEndPoint(backShoulder),
  );

  const rawFrontOnShoulder = transformContour(front.seamContour, shoulderAlign);
  const rawShoulderBox = unionBoxes(
    computeContourBoundingBox(back.seamContour),
    computeContourBoundingBox(rawFrontOnShoulder),
  );

  const padMm = 36;
  const sShiftX = padMm - rawShoulderBox.minX;
  const sShiftY = padMm - rawShoulderBox.minY;

  const shoulderBackContour = translateContour(back.seamContour, sShiftX, sShiftY);
  const shoulderFrontContour = translateContour(rawFrontOnShoulder, sShiftX, sShiftY);

  const sBackNeck = findSeg(shoulderBackContour, 'back-neck');
  const sFrontNeck = findSeg(shoulderFrontContour, 'front-neck');
  const sBackArm = findSeg(shoulderBackContour, 'back-armscye');
  const sFrontArm = findSeg(shoulderFrontContour, 'front-armscye');
  const sBackSh = findSeg(shoulderBackContour, 'back-shoulder');

  // В точке HPS обе дуги горловины заканчиваются (p3 = HPS), поэтому лучи вдоль кривых ОТ точки HPS = -endTangent
  const neckAngleDeg = angleBetweenOutgoingRaysDeg(
    { x: -segmentEndTangent(sBackNeck).x, y: -segmentEndTangent(sBackNeck).y },
    { x: -segmentEndTangent(sFrontNeck).x, y: -segmentEndTangent(sFrontNeck).y },
  );

  // В точке SP обе дуги проймы начинаются (p0 = SP), поэтому лучи вдоль кривых ОТ точки SP = +startTangent
  const spAngleDeg = angleBetweenOutgoingRaysDeg(
    segmentStartTangent(sBackArm),
    segmentStartTangent(sFrontArm),
  );

  const shoulderBox = unionBoxes(
    computeContourBoundingBox(shoulderBackContour),
    computeContourBoundingBox(shoulderFrontContour),
  );

  const shoulderGroup: TruingAssemblyGroup = {
    id: 'shoulder',
    title: '1. Сопряжение по плечевому шву',
    subtitle: 'Открытая пройма под рукав и переход ростка в горловину',
    backSeamContour: shoulderBackContour,
    frontSeamContour: shoulderFrontContour,
    sharedSeamStart: segmentStartPoint(sBackSh),
    sharedSeamEnd: segmentEndPoint(sBackSh),
    seamDiffMm: Math.abs(segmentLength(backShoulder) - segmentLength(frontShoulder)),
    junctions: [
      {
        id: 'hps-neck',
        title: 'ВТП (горловина)',
        position: segmentStartPoint(sBackSh),
        angleDeg: neckAngleDeg,
        deviationFrom180Deg: Math.abs(180 - neckAngleDeg),
        isSmooth: Math.abs(180 - neckAngleDeg) <= 3.0,
      },
      {
        id: 'sp-armscye',
        title: 'Плечо SP (пройма)',
        position: segmentEndPoint(sBackSh),
        angleDeg: spAngleDeg,
        deviationFrom180Deg: Math.abs(180 - spAngleDeg),
        isSmooth: Math.abs(180 - spAngleDeg) <= 3.0,
      },
    ],
    boundingBox: shoulderBox,
  };

  // --- УЗЕЛ 2: Боковой шов (Спинка + отраженная Полочка по линии Arm_side -> Hem_side) ---
  const backSide = findSeg(back.seamContour, 'back-side');
  const frontSide = findSeg(front.seamContour, 'front-side');
  const frontSideUpper = front.seamContour.segments.find(
    (s) => s.label === 'front-side-upper',
  );
  const frontTopSideSeg = frontSideUpper ?? frontSide;

  const sideAlign = buildReflectedSeamAlignment(
    segmentStartPoint(frontTopSideSeg),
    segmentEndPoint(frontSide),
    segmentStartPoint(backSide),
    segmentEndPoint(backSide),
  );

  const rawFrontOnSide = transformContour(front.seamContour, sideAlign);
  const rawSideBox = unionBoxes(
    computeContourBoundingBox(back.seamContour),
    computeContourBoundingBox(rawFrontOnSide),
  );

  const gapBetweenGroupsMm = 110;
  // Выравниваем оба узла по верхнему краю с комфортным отступом вправо
  const sideShiftX = shoulderBox.maxX + gapBetweenGroupsMm - rawSideBox.minX;
  const sideShiftY =
    padMm + Math.max(0, (shoulderBox.height - rawSideBox.height) * 0.35) - rawSideBox.minY;

  const sideBackContour = translateContour(back.seamContour, sideShiftX, sideShiftY);
  const sideFrontContour = translateContour(rawFrontOnSide, sideShiftX, sideShiftY);

  // В точке Arm_side проверяем угол переката по верхнему касательному направлению бокового шва
  const backSideStartPt = segmentStartPoint(backSide);
  const backSideStartDir = segmentStartTangent(backSide);
  const frontSideStartPt = segmentStartPoint(frontTopSideSeg);
  const frontSideStartDir = segmentStartTangent(frontTopSideSeg);

  const underarmLocalAlign = buildReflectedSeamAlignment(
    frontSideStartPt,
    {
      x: frontSideStartPt.x + frontSideStartDir.x * 100,
      y: frontSideStartPt.y + frontSideStartDir.y * 100,
    },
    backSideStartPt,
    {
      x: backSideStartPt.x + backSideStartDir.x * 100,
      y: backSideStartPt.y + backSideStartDir.y * 100,
    },
  );
  const localFrontArm = findSeg(
    transformContour(front.seamContour, underarmLocalAlign),
    'front-armscye',
  );
  const origBackArm = findSeg(back.seamContour, 'back-armscye');
  const underarmAngleDeg = angleBetweenOutgoingRaysDeg(
    { x: -segmentEndTangent(origBackArm).x, y: -segmentEndTangent(origBackArm).y },
    { x: -segmentEndTangent(localFrontArm).x, y: -segmentEndTangent(localFrontArm).y },
  );

  // В точке Hem_side проверяем угол переката по нижнему касательному направлению бокового шва
  const backSideEndPt = segmentEndPoint(backSide);
  const backSideEndDir = segmentEndTangent(backSide);
  const frontSideEndPt = segmentEndPoint(frontSide);
  const frontSideEndDir = segmentEndTangent(frontSide);

  const hemLocalAlign = buildReflectedSeamAlignment(
    frontSideEndPt,
    {
      x: frontSideEndPt.x + frontSideEndDir.x * 100,
      y: frontSideEndPt.y + frontSideEndDir.y * 100,
    },
    backSideEndPt,
    {
      x: backSideEndPt.x + backSideEndDir.x * 100,
      y: backSideEndPt.y + backSideEndDir.y * 100,
    },
  );
  const localFrontHem = findSeg(
    transformContour(front.seamContour, hemLocalAlign),
    'front-hem',
  );
  const origBackHem = findSeg(back.seamContour, 'back-hem');
  const hemAngleDeg = angleBetweenOutgoingRaysDeg(
    segmentStartTangent(origBackHem),
    segmentStartTangent(localFrontHem),
  );

  const bBackSide = findSeg(sideBackContour, 'back-side');

  const sideBox = unionBoxes(
    computeContourBoundingBox(sideBackContour),
    computeContourBoundingBox(sideFrontContour),
  );

  const sewnFrontSideLen =
    (frontSideUpper ? segmentLength(frontSideUpper) : 0) + segmentLength(frontSide);

  const sideGroup: TruingAssemblyGroup = {
    id: 'side',
    title: '2. Сопряжение по боковому шву',
    subtitle: 'Дно проймы (подмышка) и плавность линии низа без клюва',
    backSeamContour: sideBackContour,
    frontSeamContour: sideFrontContour,
    sharedSeamStart: applyTransformToPoint(segmentStartPoint(bBackSide), {
      cos: 1,
      sin: 0,
      tx: 0,
      ty: 0,
    }),
    sharedSeamEnd: segmentEndPoint(bBackSide),
    seamDiffMm: Math.abs(segmentLength(backSide) - sewnFrontSideLen),
    junctions: [
      {
        id: 'underarm',
        title: 'Подмышка',
        position: segmentStartPoint(bBackSide),
        angleDeg: underarmAngleDeg,
        deviationFrom180Deg: Math.abs(180 - underarmAngleDeg),
        isSmooth: Math.abs(180 - underarmAngleDeg) <= 3.0,
      },
      {
        id: 'hem-side',
        title: 'Линия низа',
        position: segmentEndPoint(bBackSide),
        angleDeg: hemAngleDeg,
        deviationFrom180Deg: Math.abs(180 - hemAngleDeg),
        isSmooth: Math.abs(180 - hemAngleDeg) <= 3.0,
      },
    ],
    boundingBox: sideBox,
  };

  const allJunctions = [...shoulderGroup.junctions, ...sideGroup.junctions];

  return {
    widthMm: sideBox.maxX + padMm,
    heightMm: Math.max(shoulderBox.maxY, sideBox.maxY) + padMm,
    groups: [shoulderGroup, sideGroup],
    allSmooth:
      allJunctions.every((j) => j.isSmooth) &&
      shoulderGroup.seamDiffMm <= 0.5 &&
      sideGroup.seamDiffMm <= 0.5,
  };
}
