import { PDFDocument } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { MM_TO_PT, PRINT_DEFAULT } from '../../data/presets';
import type { Contour, PackedCanvas, PatternPiece, Point, PrintOptions, TileGrid } from '../types';
import { loadCyrillicFonts } from './fontLoader';
import {
  beginTileClipMm,
  drawTextMm,
  drawTileFrameAndMarkers,
  drawVectorLineMm,
  endTileClipMm,
  PdfPageMapper,
  type RgbColorTuple,
} from './pdfHelpers';
import { buildTileGrid } from './tiler';

export const CALIBRATION_SQUARE_SIZE_MM = 300;
export const CALIBRATION_SQUARE_ORIGIN_MM: Point = { x: 25, y: 25 };

export interface ExportCalibrationResult {
  pdfBytes: Uint8Array;
  tileGrid: TileGrid;
  squareOriginMm: Point;
  squareSizeMm: number;
}

/**
 * Создает виртуальный холст с тестовым квадратом ровно 300 x 300 мм.
 */
export function buildCalibrationCanvas(
  originMm: Point = CALIBRATION_SQUARE_ORIGIN_MM,
  sizeMm: number = CALIBRATION_SQUARE_SIZE_MM,
): PackedCanvas {
  const contour: Contour = {
    closed: true,
    segments: [
      { kind: 'line', p0: { x: 0, y: 0 }, p1: { x: sizeMm, y: 0 }, edgeType: 'seam' },
      { kind: 'line', p0: { x: sizeMm, y: 0 }, p1: { x: sizeMm, y: sizeMm }, edgeType: 'seam' },
      { kind: 'line', p0: { x: sizeMm, y: sizeMm }, p1: { x: 0, y: sizeMm }, edgeType: 'seam' },
      { kind: 'line', p0: { x: 0, y: sizeMm }, p1: { x: 0, y: 0 }, edgeType: 'seam' },
    ],
  };

  const box = {
    minX: 0,
    minY: 0,
    maxX: sizeMm,
    maxY: sizeMm,
    width: sizeMm,
    height: sizeMm,
  };

  const piece: PatternPiece = {
    id: 'calibration-square',
    name: 'Калибровочный квадрат 300x300 мм',
    origin: { ...originMm },
    seamContour: contour,
    cutContour: contour,
    notches: [],
    grainline: {
      start: { x: sizeMm / 2, y: 40 },
      end: { x: sizeMm / 2, y: sizeMm - 40 },
      label: 'ДОЛЕВАЯ',
    },
    label: {
      position: { x: 30, y: 50 },
      title: 'Тест печати 300 x 300 мм',
      size: '1:1',
      cutQuantity: 'Калибровочный лист',
      allowanceInfo: 'Без припусков',
      generatedDate: new Date().toISOString().slice(0, 10),
    },
    boundingBox: box,
    cutBoundingBox: box,
  };

  return {
    widthMm: originMm.x + sizeMm + 25,
    heightMm: originMm.y + sizeMm + 25,
    gapMm: 20,
    pieces: [piece],
  };
}

/**
 * Генерирует мини-PDF с калибровочным квадратом ровно 300 x 300 мм,
 * разрезанным на 4 листа A4 (A1, A2, B1, B2) с диагоналями и линейкой внутри.
 */
export async function exportCalibrationPdf(
  printOptions: PrintOptions = PRINT_DEFAULT,
): Promise<ExportCalibrationResult> {
  const originMm = CALIBRATION_SQUARE_ORIGIN_MM;
  const sizeMm = CALIBRATION_SQUARE_SIZE_MM;
  const canvas = buildCalibrationCanvas(originMm, sizeMm);

  const normalizedPrintOptions: PrintOptions = {
    ...printOptions,
    includeSeamAllowance: false,
  };

  const tileGrid = buildTileGrid(canvas, normalizedPrintOptions, {
    firstTilePageNumber: 1,
  });

  const fontBytes = await loadCyrillicFonts();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle('Тест печати 300x300 мм — A4 (1:1)');
  pdfDoc.setCreator('Silhouette Studio Pattern Maker MVP');

  const regularFont = await pdfDoc.embedFont(fontBytes.regular);
  const boldFont = await pdfDoc.embedFont(fontBytes.bold);
  const fonts = { regular: regularFont, bold: boldFont };

  const pageWidthPt = normalizedPrintOptions.paperWidthMm * MM_TO_PT;
  const pageHeightPt = normalizedPrintOptions.paperHeightMm * MM_TO_PT;
  const mapper = new PdfPageMapper(
    normalizedPrintOptions.paperWidthMm,
    normalizedPrintOptions.paperHeightMm,
  );

  const totalPages = tileGrid.printableTiles.length;
  const sqLeft = originMm.x;
  const sqTop = originMm.y;
  const sqRight = originMm.x + sizeMm;
  const sqBottom = originMm.y + sizeMm;

  const primaryColor: RgbColorTuple = { r: 0.06, g: 0.08, b: 0.12 };
  const diagColor: RgbColorTuple = { r: 0.2, g: 0.38, b: 0.65 };
  const rulerColor: RgbColorTuple = { r: 0.22, g: 0.26, b: 0.32 };

  for (const tile of tileGrid.printableTiles) {
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    drawTileFrameAndMarkers(page, mapper, tile, tileGrid, fonts, totalPages);

    const worldToPage = (worldPt: Point): Point => ({
      x: tileGrid.marginMm + (worldPt.x - tile.xMm),
      y: tileGrid.marginMm + (worldPt.y - tile.yMm),
    });

    beginTileClipMm(
      page,
      mapper,
      tileGrid.marginMm,
      tileGrid.marginMm,
      tile.widthMm,
      tile.heightMm,
    );

    // 1. Внешние 4 стороны квадрата 300 x 300 мм (строго 4 отрезка)
    const tl = worldToPage({ x: sqLeft, y: sqTop });
    const tr = worldToPage({ x: sqRight, y: sqTop });
    const br = worldToPage({ x: sqRight, y: sqBottom });
    const bl = worldToPage({ x: sqLeft, y: sqBottom });

    drawVectorLineMm(page, mapper, tl, tr, { widthMm: 0.6, color: primaryColor });
    drawVectorLineMm(page, mapper, tr, br, { widthMm: 0.6, color: primaryColor });
    drawVectorLineMm(page, mapper, br, bl, { widthMm: 0.6, color: primaryColor });
    drawVectorLineMm(page, mapper, bl, tl, { widthMm: 0.6, color: primaryColor });

    // 2. Две диагонали квадрата (контроль прямоугольности склейки: 424.26 мм)
    drawVectorLineMm(page, mapper, tl, br, {
      widthMm: 0.3,
      color: diagColor,
      dashMm: [3, 2],
    });
    drawVectorLineMm(page, mapper, tr, bl, {
      widthMm: 0.3,
      color: diagColor,
      dashMm: [3, 2],
    });

    // 3. Линейка по верхней и левой сторонам внутри квадрата (шаг 10 мм, подписи каждые 50 мм)
    for (let offset = 10; offset < sizeMm; offset += 10) {
      const isMajor = offset % 50 === 0;
      const tickLen = isMajor ? 5.5 : 3.0;

      // Верхняя шкала (ось X: 0..300 мм)
      const topStart = worldToPage({ x: sqLeft + offset, y: sqTop });
      const topEnd = worldToPage({ x: sqLeft + offset, y: sqTop + tickLen });
      drawVectorLineMm(page, mapper, topStart, topEnd, {
        widthMm: isMajor ? 0.3 : 0.2,
        color: rulerColor,
      });
      if (isMajor) {
        drawTextMm(page, mapper, `${offset}`, topStart.x - 3, topEnd.y + 3.5, {
          font: fonts.regular,
          sizePt: 7,
          color: rulerColor,
        });
      }

      // Левая шкала (ось Y: 0..300 мм)
      const leftStart = worldToPage({ x: sqLeft, y: sqTop + offset });
      const leftEnd = worldToPage({ x: sqLeft + tickLen, y: sqTop + offset });
      drawVectorLineMm(page, mapper, leftStart, leftEnd, {
        widthMm: isMajor ? 0.3 : 0.2,
        color: rulerColor,
      });
      if (isMajor) {
        drawTextMm(page, mapper, `${offset}`, leftEnd.x + 1.5, leftStart.y + 1, {
          font: fonts.regular,
          sizePt: 7,
          color: rulerColor,
        });
      }
    }

    // 4. Инструкция внутри квадрата
    const infoAnchor = worldToPage({ x: sqLeft + 22, y: sqTop + 26 });
    drawTextMm(
      page,
      mapper,
      'ТЕСТ ПЕЧАТИ: КВАДРАТ РОВНО 300.0 x 300.0 ММ (4 ЛИСТА A4)',
      infoAnchor.x,
      infoAnchor.y,
      {
        font: fonts.bold,
        sizePt: 10,
        color: primaryColor,
      },
    );
    drawTextMm(
      page,
      mapper,
      'Склейте листы A1, A2, B1, B2 по пунктирной рамке и мишеням в углах.',
      infoAnchor.x,
      infoAnchor.y + 5.5,
      {
        font: fonts.regular,
        sizePt: 8,
        color: rulerColor,
      },
    );
    drawTextMm(
      page,
      mapper,
      'Проверка линейкой: сторона = 300.0 мм, диагональ = 424.3 мм.',
      infoAnchor.x,
      infoAnchor.y + 10.5,
      {
        font: fonts.bold,
        sizePt: 8,
        color: diagColor,
      },
    );

    endTileClipMm(page);
  }

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    tileGrid,
    squareOriginMm: originMm,
    squareSizeMm: sizeMm,
  };
}
