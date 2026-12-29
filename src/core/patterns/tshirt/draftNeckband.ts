import type {
  Contour,
  Notch,
  PatternPiece,
  TshirtFitOptions,
} from '../../types';
import { computeContourBoundingBox } from '../../geometry/bezier';
import { clamp } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import { LEFT_SHOULDER_PLACKET_OVERLAP_MM } from './shoulderSnaps';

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
  const isOpenLeftShoulder = fit.shoulderConstruction === 'left_shoulder_snaps';
  const totalNeckMm = 2 * (neckInfo.neckBackHalfMm + neckInfo.neckFrontHalfMm);
  const stretchFactor = clamp(fit.neckbandStretchFactor, 0.65, 0.98);
  // В режиме кнопок на левом плече бейка открытая и включает 2 × 10 мм захода на планки;
  // для V-образного выреза добавляется +20 мм технологического запаса на уголок мысика
  const openPlacketExtraMm = isOpenLeftShoulder
    ? 2 * LEFT_SHOULDER_PLACKET_OVERLAP_MM
    : 0;
  const neckbandLengthMm =
    (totalNeckMm + openPlacketExtraMm) * stretchFactor + (isVNeck ? 20 : 0);
  const finishedWidth = clamp(fit.neckbandFinishedWidth, 8, 60);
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

  // Надсечки вдоль среза притачивания (y = neckbandHeightMm):
  // - для замкнутого кольца: 4 четверти (ЦС, Бок 1, ЦП, Бок 2);
  // - для открытой бейки (кнопки на левом плече): точные станции от края планки спинки через ЦС и правый плечевой шов к ЦП.
  const notchStations: Array<{ id: string; xMm: number; label: string }> =
    isOpenLeftShoulder
      ? [
          {
            id: 'neckband-cb',
            xMm:
              (LEFT_SHOULDER_PLACKET_OVERLAP_MM + neckInfo.neckBackHalfMm) *
              stretchFactor,
            label: 'Середина спинки (ЦС)',
          },
          {
            id: 'neckband-right-shoulder',
            xMm:
              (LEFT_SHOULDER_PLACKET_OVERLAP_MM + 2 * neckInfo.neckBackHalfMm) *
              stretchFactor,
            label: 'Правое плечо (шов)',
          },
          {
            id: 'neckband-cf',
            xMm:
              (LEFT_SHOULDER_PLACKET_OVERLAP_MM +
                2 * neckInfo.neckBackHalfMm +
                neckInfo.neckFrontHalfMm) *
              stretchFactor,
            label: 'Середина переда (ЦП)',
          },
        ]
      : [
          { id: 'neckband-q0-cb', xMm: 0, label: 'ЦС (1/4)' },
          {
            id: 'neckband-q1-side',
            xMm: neckbandLengthMm * 0.25,
            label: 'Бок 1 (2/4)',
          },
          {
            id: 'neckband-q2-cf',
            xMm: neckbandLengthMm * 0.5,
            label: isVNeck ? 'Мысик V (ЦП)' : 'ЦП (3/4)',
          },
          {
            id: 'neckband-q3-side',
            xMm: neckbandLengthMm * 0.75,
            label: 'Бок 2 (4/4)',
          },
        ];

  const notches: Notch[] = notchStations.map((st) =>
    projectNotchToCutContour(
      {
        id: st.id,
        seamPoint: { x: st.xMm, y: neckbandHeightMm },
        inwardNormal: { x: 0, y: -1 },
        lengthMm: 5,
        arcDistanceMm: st.xMm,
        label: st.label,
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
    // Смещаем стрелку долевой к правому краю бейки (92% длины), чтобы центральная текстовая бирка не перекрывалась со стрелкой ДОЛЕВАЯ
    grainline: {
      start: {
        x: Math.max(neckbandLengthMm - 12, neckbandLengthMm * 0.92),
        y: 6,
      },
      end: {
        x: Math.max(neckbandLengthMm - 12, neckbandLengthMm * 0.92),
        y: Math.max(14, neckbandHeightMm - 6),
      },
      label: 'ДОЛЕВАЯ',
    },
    label: {
      position: {
        x: 14,
        y: Math.max(11, neckbandHeightMm * 0.34),
      },
      title: `${
        isOpenLeftShoulder
          ? 'Открытая бейка горловины'
          : isVNeck
            ? 'Бейка V-выреза'
            : 'Бейка горловины'
      } (${neckbandLengthMm.toFixed(1)} × ${neckbandHeightMm.toFixed(0)} мм)`,
      size: sizeLabel,
      cutQuantity: isOpenLeftShoulder
        ? 'Кроить: 1 дет. (открытая полоса под застёжку плеча)'
        : 'Кроить: 1 дет. (рибана / кашкорсе)',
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
