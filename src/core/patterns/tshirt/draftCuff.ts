import { computeContourBoundingBox } from '../../geometry/bezier';
import { clamp } from '../../geometry/math';
import { buildOffsetContour, projectNotchToCutContour } from '../../geometry/offset';
import type {
  Contour,
  Notch,
  PatternPiece,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../../types';

export interface DraftCuffResult {
  piece: PatternPiece;
  cuffWidthMm: number;
  cuffUnfoldedHeightMm: number;
}

/**
 * Строит деталь 5 (опционально при sleeveStyle === 'long_cuff'):
 * Трикотажная манжета длинного рукава в разворот со сгибом пополам (крой 2 дет.).
 */
export function draftCuff(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  options: { sizeLabel?: string; generatedDate?: string } = {},
): DraftCuffResult {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const wristMm = clamp(measurements.wrist ?? 190, 130, 320);
  const stretchFactor = clamp(fit.neckbandStretchFactor, 0.68, 0.96);
  // Легкая прибавка +12 мм к запястью перед умножением на коэффициент растяжения рибаны/кашкорсе
  const cuffWidthMm = Math.round((wristMm + 12) * stretchFactor * 10) / 10;
  const finishedHeightMm = clamp(fit.cuffFinishedHeight ?? 55, 25, 110);
  const cuffUnfoldedHeightMm = finishedHeightMm * 2;

  const seamContour: Contour = {
    closed: true,
    segments: [
      {
        kind: 'line',
        p0: { x: 0, y: 0 },
        p1: { x: cuffWidthMm, y: 0 },
        edgeType: 'seam',
        label: 'cuff-top',
      },
      {
        kind: 'line',
        p0: { x: cuffWidthMm, y: 0 },
        p1: { x: cuffWidthMm, y: cuffUnfoldedHeightMm },
        edgeType: 'seam',
        label: 'cuff-right',
      },
      {
        kind: 'line',
        p0: { x: cuffWidthMm, y: cuffUnfoldedHeightMm },
        p1: { x: 0, y: cuffUnfoldedHeightMm },
        edgeType: 'seam',
        label: 'cuff-bottom',
      },
      {
        kind: 'line',
        p0: { x: 0, y: cuffUnfoldedHeightMm },
        p1: { x: 0, y: 0 },
        edgeType: 'seam',
        label: 'cuff-left',
      },
    ],
  };

  const cutContour = buildOffsetContour(seamContour, {
    seamAllowance: fit.seamAllowance,
    hemAllowance: fit.seamAllowance,
  });

  const notches: Notch[] = [
    projectNotchToCutContour(
      {
        id: 'cuff-mid-top',
        seamPoint: { x: cuffWidthMm * 0.5, y: 0 },
        inwardNormal: { x: 0, y: 1 },
        lengthMm: 5,
        label: 'Центр манжеты',
      },
      cutContour,
      fit.seamAllowance,
    ),
    projectNotchToCutContour(
      {
        id: 'cuff-fold-left',
        seamPoint: { x: 0, y: finishedHeightMm },
        inwardNormal: { x: 1, y: 0 },
        lengthMm: 5,
        label: 'Линия сгиба',
      },
      cutContour,
      fit.seamAllowance,
    ),
  ];

  const piece: PatternPiece = {
    id: 'cuff',
    name: 'Манжета рукава',
    origin: { x: 0, y: 0 },
    seamContour,
    cutContour,
    notches,
    internalPaths: [
      {
        id: 'cuff-fold-line',
        dashed: true,
        label: 'СГИБ МАНЖЕТЫ ПОПОЛАМ',
        labelPos: { x: cuffWidthMm * 0.5, y: finishedHeightMm - 3 },
        contour: {
          closed: false,
          segments: [
            {
              kind: 'line',
              p0: { x: 4, y: finishedHeightMm },
              p1: { x: cuffWidthMm - 4, y: finishedHeightMm },
              edgeType: 'seam',
            },
          ],
        },
      },
    ],
    grainline: {
      start: { x: cuffWidthMm * 0.85, y: 14 },
      end: { x: cuffWidthMm * 0.85, y: Math.max(28, cuffUnfoldedHeightMm - 14) },
      label: 'ДОЛЕВАЯ',
    },
    label: {
      position: { x: 12, y: Math.max(16, finishedHeightMm * 0.45) },
      title: `Манжета рукава (${cuffWidthMm.toFixed(0)} × ${cuffUnfoldedHeightMm.toFixed(0)} мм)`,
      size: sizeLabel,
      cutQuantity: 'Кроить: 2 дет. (рибана / кашкорсе)',
      allowanceInfo: `Припуски: ${fit.seamAllowance} мм • Оз=${wristMm} мм`,
      generatedDate,
    },
    boundingBox: computeContourBoundingBox(seamContour),
    cutBoundingBox: computeContourBoundingBox(cutContour),
  };

  return {
    piece,
    cuffWidthMm,
    cuffUnfoldedHeightMm,
  };
}
