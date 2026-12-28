import { computeContourBoundingBox } from '../../geometry/bezier';
import { clamp } from '../../geometry/math';
import { buildOffsetContour } from '../../geometry/offset';
import type {
  Contour,
  InternalMarking,
  PatternPiece,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../../types';

export interface DraftPocketResult {
  piece: PatternPiece;
  widthMm: number;
  heightMm: number;
  frontPlacementMarking: InternalMarking;
}

/**
 * Строит классический пятиугольный накладной нагрудный карман (с мысиком снизу
 * и цельнокроеной подгибкой входа 25 мм сверху) + контур разметки места притачивания на Полочке.
 */
export function draftPocket(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  armscyeDepthMm: number,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftPocketResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  // Адаптивный размер кармана под габарит груди (110..135 мм ширина, 125..150 мм высота)
  const widthMm = Math.round(clamp(measurements.chest * 0.095, 110, 135));
  const heightMm = Math.round(widthMm * 1.14);
  const sideWallMm = Math.round(heightMm - 18);

  // Контур готового кармана по часовой стрелке: верхний вход ('hem') -> правый бок -> мысик -> левый бок
  const seamContour: Contour = {
    closed: true,
    segments: [
      {
        kind: 'line',
        p0: { x: 0, y: 0 },
        p1: { x: widthMm, y: 0 },
        edgeType: 'hem',
        label: 'pocket-top-hem',
      },
      {
        kind: 'line',
        p0: { x: widthMm, y: 0 },
        p1: { x: widthMm, y: sideWallMm },
        edgeType: 'seam',
        label: 'pocket-right',
      },
      {
        kind: 'line',
        p0: { x: widthMm, y: sideWallMm },
        p1: { x: widthMm * 0.5, y: heightMm },
        edgeType: 'seam',
        label: 'pocket-bottom-right',
      },
      {
        kind: 'line',
        p0: { x: widthMm * 0.5, y: heightMm },
        p1: { x: 0, y: sideWallMm },
        edgeType: 'seam',
        label: 'pocket-bottom-left',
      },
      {
        kind: 'line',
        p0: { x: 0, y: sideWallMm },
        p1: { x: 0, y: 0 },
        edgeType: 'seam',
        label: 'pocket-left',
      },
    ],
  };

  const topFoldAllowance = Math.max(20, fit.hemAllowance);
  const cutContour = buildOffsetContour(seamContour, {
    seamAllowance: fit.seamAllowance,
    hemAllowance: topFoldAllowance,
  });

  const piece: PatternPiece = {
    id: 'pocket',
    name: 'Нагрудный карман',
    origin: { x: 0, y: 0 },
    seamContour,
    cutContour,
    notches: [],
    grainline: {
      start: { x: widthMm * 0.5, y: 20 },
      end: { x: widthMm * 0.5, y: heightMm - 24 },
      label: 'ДОЛЕВАЯ',
    },
    label: {
      position: { x: 10, y: sideWallMm * 0.48 },
      title: `Карман (${widthMm}×${heightMm})`,
      size: sizeLabel,
      cutQuantity: 'Кроить: 1 дет.',
      allowanceInfo: `Вход ${topFoldAllowance} мм, края ${fit.seamAllowance} мм`,
      generatedDate,
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };

  // Координаты разметки места настрачивания кармана на левой стороне Полочки
  const posX = Math.round(clamp(measurements.chest * 0.055, 62, 85));
  const posY = Math.round(Math.max(150, armscyeDepthMm - 28));

  const frontPlacementMarking: InternalMarking = {
    id: 'front-pocket-placement',
    dashed: true,
    label: `Место кармана (${widthMm}×${heightMm})`,
    labelPos: { x: posX + widthMm * 0.5, y: posY + sideWallMm * 0.5 },
    contour: {
      closed: true,
      segments: seamContour.segments.map((s) =>
        s.kind === 'line'
          ? {
              ...s,
              p0: { x: posX + s.p0.x, y: posY + s.p0.y },
              p1: { x: posX + s.p1.x, y: posY + s.p1.y },
            }
          : s,
      ),
    },
  };

  return {
    piece,
    widthMm,
    heightMm,
    frontPlacementMarking,
  };
}
