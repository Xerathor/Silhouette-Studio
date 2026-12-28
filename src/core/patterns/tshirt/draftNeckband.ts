import type {
  Contour,
  Notch,
  PatternPiece,
  TshirtFitOptions,
} from '../../types';
import { computeContourBoundingBox } from '../../geometry/bezier';
import { clamp } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';

export interface DraftNeckbandResult {
  piece: PatternPiece;
  totalNeckMm: number;
  neckbandLengthMm: number;
  neckbandHeightMm: number;
}

/**
 * Строит деталь 4: Бейка горловины (целый прямоугольник в разворот с 4 надсечками четвертей), Раздел 4.5 ТЗ.
 */
export function draftNeckband(
  neckInfo: {
    neckBackHalfMm: number;
    neckFrontHalfMm: number;
  },
  fit: TshirtFitOptions,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftNeckbandResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const isVNeck = fit.necklineShape === 'v_neck';
  const totalNeckMm = 2 * (neckInfo.neckBackHalfMm + neckInfo.neckFrontHalfMm);
  const stretchFactor = clamp(fit.neckbandStretchFactor, 0.65, 0.98);
  // Для V-образного выреза добавляем +20 мм технологического запаса на формирование уголка мысика по центру переда
  const neckbandLengthMm = totalNeckMm * stretchFactor + (isVNeck ? 20 : 0);
  const finishedWidth = clamp(fit.neckbandFinishedWidth, 10, 60);
  const neckbandHeightMm = 2 * finishedWidth;

  // Обход по часовой стрелке: верх -> правый торец -> нижний срез притачивания -> левый торец
  const seamContour: Contour = {
    closed: true,
    segments: [
      {
        kind: 'line',
        p0: { x: 0, y: 0 },
        p1: { x: neckbandLengthMm, y: 0 },
        edgeType: 'seam',
        label: 'neckband-top',
      },
      {
        kind: 'line',
        p0: { x: neckbandLengthMm, y: 0 },
        p1: { x: neckbandLengthMm, y: neckbandHeightMm },
        edgeType: 'seam',
        label: 'neckband-right',
      },
      {
        kind: 'line',
        p0: { x: neckbandLengthMm, y: neckbandHeightMm },
        p1: { x: 0, y: neckbandHeightMm },
        edgeType: 'seam',
        label: 'neckband-bottom',
      },
      {
        kind: 'line',
        p0: { x: 0, y: neckbandHeightMm },
        p1: { x: 0, y: 0 },
        edgeType: 'seam',
        label: 'neckband-left',
      },
    ],
  };

  // По всем 4 сторонам добавляется основной припуск seamAllowance
  const cutContour = buildOffsetContour(seamContour, {
    seamAllowance: fit.seamAllowance,
    hemAllowance: fit.seamAllowance,
  });

  // 4 надсечки четвертей вдоль среза притачивания (y = neckbandHeightMm):
  // ЦС (шов стачивания кольца в 0 / L), левая четверть (0.25 L), ЦП (0.50 L), правая четверть (0.75 L)
  const quarterStations: Array<{ id: string; ratio: number; label: string }> = [
    { id: 'neckband-q0-cb', ratio: 0, label: 'ЦС (1/4)' },
    { id: 'neckband-q1-side', ratio: 0.25, label: 'Бок 1 (2/4)' },
    {
      id: 'neckband-q2-cf',
      ratio: 0.5,
      label: isVNeck ? 'Мысик V (ЦП)' : 'ЦП (3/4)',
    },
    { id: 'neckband-q3-side', ratio: 0.75, label: 'Бок 2 (4/4)' },
  ];

  const notches: Notch[] = quarterStations.map((q) =>
    projectNotchToCutContour(
      {
        id: q.id,
        seamPoint: { x: neckbandLengthMm * q.ratio, y: neckbandHeightMm },
        inwardNormal: { x: 0, y: -1 },
        lengthMm: 5,
        arcDistanceMm: neckbandLengthMm * q.ratio,
        label: q.label,
      },
      cutContour,
      fit.seamAllowance,
    ),
  );

  const piece: PatternPiece = {
    id: 'neckband',
    name: 'Бейка горловины',
    origin: { x: 0, y: 0 },
    seamContour,
    cutContour,
    notches,
    // Долевая нить трикотажа (рибаны/кашкорсе) идет поперек направления наибольшего растяжения (по высоте бейки)
    // Для наглядного отображения на узкой детали располагаем стрелку вдоль детали с пометкой направления петельных столбиков,
    // либо вертикальную стрелку по центру бейки:
    grainline: {
      start: { x: neckbandLengthMm * 0.84, y: 6 },
      end: { x: neckbandLengthMm * 0.84, y: Math.max(14, neckbandHeightMm - 6) },
      label: 'ДОЛЕВАЯ',
    },
    label: {
      position: {
        x: 14,
        y: Math.max(11, neckbandHeightMm * 0.34),
      },
      title: `${isVNeck ? 'Бейка V-выреза' : 'Бейка горловины'} (${neckbandLengthMm.toFixed(1)} × ${neckbandHeightMm.toFixed(0)} мм)`,
      size: sizeLabel,
      cutQuantity: 'Кроить: 1 дет. (рибана / кашкорсе)',
      allowanceInfo: `Припуски: ${fit.seamAllowance} мм со всех сторон (К растяж. ${stretchFactor})`,
      generatedDate,
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };

  return {
    piece,
    totalNeckMm,
    neckbandLengthMm,
    neckbandHeightMm,
  };
}
