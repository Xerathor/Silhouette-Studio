import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  CALIBRATION_SQUARE_SIZE_MM,
  exportCalibrationPdf,
} from '../src/core/pdf/exportCalibration';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import { loadCyrillicFonts } from '../src/core/pdf/fontLoader';
import { getPieceWorldBoundingBox } from '../src/core/pdf/tiler';
import { sampleContourVertices } from '../src/core/geometry/bezier';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import type { BoundingBox, Contour, PackedCanvas, PatternPiece } from '../src/core/types';
import { FIT_DEFAULT, MM_TO_PT, PRINT_DEFAULT, PT_TO_MM, XXXL_DEFAULT } from '../src/data/presets';

interface PdfRectPt {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfClippedLinePt {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  lineWidthPt: number;
  clipRect: PdfRectPt | null;
}

/**
 * Декодирует сырой PDF content stream страницы из реально сохраненного и загруженного PDFDocument.
 */
function decodePageContentStream(pdfDoc: PDFDocument, pageIndex: number): string {
  const page = pdfDoc.getPage(pageIndex);
  const contentsEntry = page.node.Contents();
  if (!contentsEntry) return '';

  const decodeStream = (rawStream: PDFRawStream): string => {
    const filterObj = rawStream.dict.lookup(PDFName.of('Filter'));
    const isFlate =
      filterObj instanceof PDFName && filterObj.asString() === '/FlateDecode';
    const bytes = isFlate
      ? zlib.inflateSync(Buffer.from(rawStream.contents))
      : Buffer.from(rawStream.contents);
    return bytes.toString('latin1');
  };

  if (contentsEntry instanceof PDFRawStream) {
    return decodeStream(contentsEntry);
  }
  if (contentsEntry instanceof PDFArray) {
    const chunks: string[] = [];
    for (let i = 0; i < contentsEntry.size(); i += 1) {
      const item = contentsEntry.lookup(i);
      if (item instanceof PDFRawStream) {
        chunks.push(decodeStream(item));
      }
    }
    return chunks.join('\n');
  }
  return '';
}

/**
 * Парсит прямоугольники (`x y w h re`), активные области клиппинга (`re W n`)
 * и нарисованные отрезки (`x0 y0 m x1 y1 l`) из PDF content stream.
 */
function parsePdfGraphicsStream(streamText: string): {
  rectangles: PdfRectPt[];
  clipRects: PdfRectPt[];
  lines: PdfClippedLinePt[];
} {
  const rectangles: PdfRectPt[] = [];
  const clipRects: PdfRectPt[] = [];
  const lines: PdfClippedLinePt[] = [];

  interface GraphicsState {
    lineWidthPt: number;
    clipRect: PdfRectPt | null;
  }

  const stateStack: GraphicsState[] = [];
  let state: GraphicsState = { lineWidthPt: 1, clipRect: null };
  let pendingRect: PdfRectPt | null = null;
  let currentMove: { x: number; y: number } | null = null;

  // Разбиваем поток по строкам операторов pdf-lib
  const tokens = streamText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of tokens) {
    if (line === 'q') {
      stateStack.push({
        lineWidthPt: state.lineWidthPt,
        clipRect: state.clipRect ? { ...state.clipRect } : null,
      });
      continue;
    }
    if (line === 'Q') {
      const prev = stateStack.pop();
      if (prev) state = prev;
      pendingRect = null;
      currentMove = null;
      continue;
    }
    if (line === 'W' || line === 'W*') {
      if (pendingRect) {
        state.clipRect = { ...pendingRect };
        clipRects.push({ ...pendingRect });
      }
      continue;
    }
    if (line === 'n' || line === 'S' || line === 'f' || line === 'B') {
      pendingRect = null;
      currentMove = null;
      continue;
    }

    const parts = line.split(/\s+/);
    const op = parts[parts.length - 1];

    if (op === 'w' && parts.length === 2) {
      const w = Number(parts[0]);
      if (Number.isFinite(w)) state.lineWidthPt = w;
    } else if (op === 're' && parts.length === 5) {
      const [x, y, width, height] = parts.slice(0, 4).map(Number);
      if ([x, y, width, height].every(Number.isFinite)) {
        const rect = { x, y, width, height };
        rectangles.push(rect);
        pendingRect = rect;
      }
    } else if (op === 'm' && parts.length === 3) {
      const [x, y] = parts.slice(0, 2).map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        currentMove = { x, y };
      }
    } else if (op === 'l' && parts.length === 3 && currentMove) {
      const [x1, y1] = parts.slice(0, 2).map(Number);
      if (Number.isFinite(x1) && Number.isFinite(y1)) {
        lines.push({
          x0: currentMove.x,
          y0: currentMove.y,
          x1,
          y1,
          lineWidthPt: state.lineWidthPt,
          clipRect: state.clipRect ? { ...state.clipRect } : null,
        });
        currentMove = { x: x1, y: y1 };
      }
    }
  }

  return { rectangles, clipRects, lines };
}

/**
 * Вычисляет видимую длину горизонтального или вертикального отрезка после применения PDF-клиппинга `re W n`.
 */
function computeClippedAxisSegmentLengthPt(
  seg: PdfClippedLinePt,
  axis: 'x' | 'y',
): number {
  const clip = seg.clipRect;
  if (!clip) {
    return axis === 'x' ? Math.abs(seg.x1 - seg.x0) : Math.abs(seg.y1 - seg.y0);
  }

  const clipMinX = clip.x;
  const clipMaxX = clip.x + clip.width;
  const clipMinY = clip.y;
  const clipMaxY = clip.y + clip.height;

  if (axis === 'x') {
    // Горизонтальный отрезок: y0 === y1
    const y = seg.y0;
    if (y < clipMinY - 1e-4 || y > clipMaxY + 1e-4) return 0;
    const minX = Math.max(Math.min(seg.x0, seg.x1), clipMinX);
    const maxX = Math.min(Math.max(seg.x0, seg.x1), clipMaxX);
    return Math.max(0, maxX - minX);
  }

  // Вертикальный отрезок: x0 === x1
  const x = seg.x0;
  if (x < clipMinX - 1e-4 || x > clipMaxX + 1e-4) return 0;
  const minY = Math.max(Math.min(seg.y0, seg.y1), clipMinY);
  const maxY = Math.min(Math.max(seg.y0, seg.y1), clipMaxY);
  return Math.max(0, maxY - minY);
}

/**
 * Вспомогательная фабрика прямоугольной детали с заданными размерами и припуском.
 */
function createRectTestPiece(params: {
  id: string;
  name: string;
  originX: number;
  originY: number;
  widthMm: number;
  heightMm: number;
  seamAllowanceMm?: number;
  hemAllowanceMm?: number;
  hasFoldLeft?: boolean;
}): PatternPiece {
  const sa = params.seamAllowanceMm ?? 0;
  const ha = params.hemAllowanceMm ?? sa;
  const leftAllowance = params.hasFoldLeft ? 0 : sa;

  const makeRectContour = (minX: number, minY: number, maxX: number, maxY: number): Contour => ({
    closed: true,
    segments: [
      { kind: 'line', p0: { x: minX, y: minY }, p1: { x: maxX, y: minY }, edgeType: 'seam' },
      { kind: 'line', p0: { x: maxX, y: minY }, p1: { x: maxX, y: maxY }, edgeType: 'seam' },
      { kind: 'line', p0: { x: maxX, y: maxY }, p1: { x: minX, y: maxY }, edgeType: 'hem' },
      {
        kind: 'line',
        p0: { x: minX, y: maxY },
        p1: { x: minX, y: minY },
        edgeType: params.hasFoldLeft ? 'fold' : 'seam',
      },
    ],
  });

  const seamBox: BoundingBox = {
    minX: 0,
    minY: 0,
    maxX: params.widthMm,
    maxY: params.heightMm,
    width: params.widthMm,
    height: params.heightMm,
  };

  const cutBox: BoundingBox = {
    minX: -leftAllowance,
    minY: -sa,
    maxX: params.widthMm + sa,
    maxY: params.heightMm + ha,
    width: params.widthMm + leftAllowance + sa,
    height: params.heightMm + sa + ha,
  };

  return {
    id: params.id,
    name: params.name,
    origin: { x: params.originX, y: params.originY },
    seamContour: makeRectContour(seamBox.minX, seamBox.minY, seamBox.maxX, seamBox.maxY),
    cutContour: makeRectContour(cutBox.minX, cutBox.minY, cutBox.maxX, cutBox.maxY),
    notches: [
      {
        id: `${params.id}-n1`,
        seamPoint: { x: params.widthMm, y: params.heightMm / 2 },
        cutPoint: { x: cutBox.maxX, y: params.heightMm / 2 },
        inwardNormal: { x: -1, y: 0 },
        lengthMm: 5,
      },
    ],
    grainline: {
      start: { x: params.widthMm * 0.5, y: 20 },
      end: { x: params.widthMm * 0.5, y: Math.max(40, params.heightMm - 20) },
      label: 'ДОЛЕВАЯ',
    },
    foldLine: params.hasFoldLeft
      ? {
          start: { x: 0, y: 20 },
          end: { x: 0, y: Math.max(40, params.heightMm - 20) },
          inwardNormal: { x: 1, y: 0 },
          label: 'СГИБ ТКАНИ (ПРИПУСК 0 ММ)',
        }
      : undefined,
    label: {
      position: { x: 15, y: 25 },
      title: params.name,
      size: 'XXXL',
      cutQuantity: params.hasFoldLeft ? 'Кроить: 1 со сгибом' : 'Кроить: 2 дет.',
      allowanceInfo: `Швы ${sa} мм, низ ${ha} мм`,
      generatedDate: '2026-12-19',
    },
    boundingBox: seamBox,
    cutBoundingBox: cutBox,
  };
}

/**
 * Проверяет, что целевой прямоугольник `target` полностью (на 100% площади без зазоров)
 * покрыт объединением прямоугольников `tiles` методом декомпозиции сетки координат.
 */
function isBoxFullyCoveredByTiles(target: BoundingBox, tileBoxes: BoundingBox[]): boolean {
  const xs = new Set<number>([target.minX, target.maxX]);
  const ys = new Set<number>([target.minY, target.maxY]);

  for (const t of tileBoxes) {
    if (t.minX > target.minX && t.minX < target.maxX) xs.add(t.minX);
    if (t.maxX > target.minX && t.maxX < target.maxX) xs.add(t.maxX);
    if (t.minY > target.minY && t.minY < target.maxY) ys.add(t.minY);
    if (t.maxY > target.minY && t.maxY < target.maxY) ys.add(t.maxY);
  }

  const sortedX = Array.from(xs).sort((a, b) => a - b);
  const sortedY = Array.from(ys).sort((a, b) => a - b);

  for (let ix = 0; ix < sortedX.length - 1; ix += 1) {
    const midX = (sortedX[ix] + sortedX[ix + 1]) / 2;
    for (let iy = 0; iy < sortedY.length - 1; iy += 1) {
      const midY = (sortedY[iy] + sortedY[iy + 1]) / 2;
      const covered = tileBoxes.some(
        (t) =>
          midX >= t.minX - 1e-6 &&
          midX <= t.maxX + 1e-6 &&
          midY >= t.minY - 1e-6 &&
          midY <= t.maxY + 1e-6,
      );
      if (!covered) return false;
    }
  }
  return true;
}

describe('7.4. PDF Tiling & 1:1 Scale Verification (pdf.tiling.test.ts)', () => {
  it('loads local Cyrillic TTF fonts cleanly without network access', async () => {
    const fonts = await loadCyrillicFonts();
    expect(fonts.regular.byteLength).toBeGreaterThan(100_000);
    expect(fonts.bold.byteLength).toBeGreaterThan(100_000);
  });

  it('1. verifies A4 page dimensions (595.28 ± 0.5 pt x 841.89 ± 0.5 pt) for both pattern and calibration PDFs', async () => {
    const calib = await exportCalibrationPdf(PRINT_DEFAULT);
    const reloadedCalib = await PDFDocument.load(calib.pdfBytes);
    expect(reloadedCalib.getPageCount()).toBe(4);

    for (const page of reloadedCalib.getPages()) {
      const { width, height } = page.getSize();
      expect(Math.abs(width - 595.28)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(height - 841.89)).toBeLessThanOrEqual(0.5);
    }

    const piece = createRectTestPiece({
      id: 'sample',
      name: 'Тестовая деталь',
      originX: 20,
      originY: 20,
      widthMm: 220,
      heightMm: 310,
      seamAllowanceMm: 10,
    });
    const canvas: PackedCanvas = {
      widthMm: 280,
      heightMm: 360,
      gapMm: 20,
      pieces: [piece],
    };

    const patternResult = await exportPatternPdf({
      canvas,
      printOptions: PRINT_DEFAULT,
      measurements: XXXL_DEFAULT,
      fit: FIT_DEFAULT,
    });

    const reloadedPattern = await PDFDocument.load(patternResult.pdfBytes);
    expect(reloadedPattern.getPageCount()).toBe(5); // 1 титульник + 4 тайла

    for (const page of reloadedPattern.getPages()) {
      const { width, height } = page.getSize();
      expect(Math.abs(width - 595.28)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(height - 841.89)).toBeLessThanOrEqual(0.5);
    }
  });

  it('2. verifies 300x300 mm calibration square splits into 2x2=4 A4 sheets and visible clipped segments sum to 300.0 ± 0.1 mm', async () => {
    const printOpts = { ...PRINT_DEFAULT, marginMm: 10, overlapMm: 0 };
    const result = await exportCalibrationPdf(printOpts);

    // Печатная область при marginMm=10: 190 x 277 мм -> сетка ровно 2 x 2 = 4 листа
    expect(result.tileGrid.tileWidthMm).toBe(190);
    expect(result.tileGrid.tileHeightMm).toBe(277);
    expect(result.tileGrid.rows).toBe(2);
    expect(result.tileGrid.cols).toBe(2);
    expect(result.tileGrid.printableTiles.map((t) => t.id)).toEqual(['A1', 'A2', 'B1', 'B2']);

    const reloaded = await PDFDocument.load(result.pdfBytes);
    expect(reloaded.getPageCount()).toBe(4);

    // Извлекаем реальные PDF-потоки со страниц A1 (0), A2 (1), B1 (2), B2 (3)
    const targetStrokeWidthPt = 0.6 * MM_TO_PT;
    const targetFullSidePt = CALIBRATION_SQUARE_SIZE_MM * MM_TO_PT;

    const getVisibleOuterSidesMm = (pageIdx: number) => {
      const raw = decodePageContentStream(reloaded, pageIdx);
      const parsed = parsePdfGraphicsStream(raw);

      // На каждой странице тайла обязан присутствовать векторный клиппинг 190x277 мм
      expect(parsed.clipRects.length).toBeGreaterThanOrEqual(1);
      const tileClip = parsed.clipRects[0];
      expect(Math.abs(tileClip.width * PT_TO_MM - 190)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(tileClip.height * PT_TO_MM - 277)).toBeLessThanOrEqual(0.05);

      // Находим стороны квадрата 300x300 мм (толщина линии 0.6 мм, полная длина до клиппинга 300 мм)
      const squareLines = parsed.lines.filter((line) => {
        const rawLen = Math.hypot(line.x1 - line.x0, line.y1 - line.y0);
        return (
          Math.abs(line.lineWidthPt - targetStrokeWidthPt) < 0.05 &&
          Math.abs(rawLen - targetFullSidePt) < 0.2
        );
      });
      expect(squareLines.length).toBe(4);

      // Верхняя сторона имеет больший Y в PDF-координатах (ось Y в PDF направлена вверх)
      const horizontalSides = squareLines
        .filter((l) => Math.abs(l.y0 - l.y1) < 1e-4)
        .sort((a, b) => b.y0 - a.y0);
      // Левая сторона имеет меньший X в PDF-координатах
      const verticalSides = squareLines
        .filter((l) => Math.abs(l.x0 - l.x1) < 1e-4)
        .sort((a, b) => a.x0 - b.x0);

      expect(horizontalSides.length).toBe(2);
      expect(verticalSides.length).toBe(2);

      return {
        topVisibleMm: computeClippedAxisSegmentLengthPt(horizontalSides[0], 'x') * PT_TO_MM,
        bottomVisibleMm: computeClippedAxisSegmentLengthPt(horizontalSides[1], 'x') * PT_TO_MM,
        leftVisibleMm: computeClippedAxisSegmentLengthPt(verticalSides[0], 'y') * PT_TO_MM,
        rightVisibleMm: computeClippedAxisSegmentLengthPt(verticalSides[1], 'y') * PT_TO_MM,
      };
    };

    const pageA1 = getVisibleOuterSidesMm(0);
    const pageA2 = getVisibleOuterSidesMm(1);
    const pageB1 = getVisibleOuterSidesMm(2);
    const pageB2 = getVisibleOuterSidesMm(3);

    // Сумма видимых отрезков по оси X на листах A1 и A2 = 300.0 ± 0.1 мм
    const sumTopXMm = pageA1.topVisibleMm + pageA2.topVisibleMm;
    expect(pageA1.topVisibleMm).toBeGreaterThan(0);
    expect(pageA2.topVisibleMm).toBeGreaterThan(0);
    expect(Math.abs(sumTopXMm - 300.0)).toBeLessThanOrEqual(0.1);

    // Сумма видимых отрезков нижней грани по оси X на листах B1 и B2 = 300.0 ± 0.1 мм
    const sumBottomXMm = pageB1.bottomVisibleMm + pageB2.bottomVisibleMm;
    expect(Math.abs(sumBottomXMm - 300.0)).toBeLessThanOrEqual(0.1);

    // Сумма видимых отрезков по оси Y на листах A1 и B1 = 300.0 ± 0.1 мм
    const sumLeftYMm = pageA1.leftVisibleMm + pageB1.leftVisibleMm;
    expect(pageA1.leftVisibleMm).toBeGreaterThan(0);
    expect(pageB1.leftVisibleMm).toBeGreaterThan(0);
    expect(Math.abs(sumLeftYMm - 300.0)).toBeLessThanOrEqual(0.1);

    // Сумма видимых отрезков правой грани по оси Y на листах A2 и B2 = 300.0 ± 0.1 мм
    const sumRightYMm = pageA2.rightVisibleMm + pageB2.rightVisibleMm;
    expect(Math.abs(sumRightYMm - 300.0)).toBeLessThanOrEqual(0.1);
  });

  it('3. verifies 100x100 mm (283.46x283.46 pt) and nested 50x50 mm control squares on Title Page', async () => {
    const piece = createRectTestPiece({
      id: 'front-test',
      name: 'Тест титульного листа',
      originX: 20,
      originY: 20,
      widthMm: 120,
      heightMm: 150,
    });
    const canvas: PackedCanvas = {
      widthMm: 160,
      heightMm: 190,
      gapMm: 20,
      pieces: [piece],
    };

    const { pdfBytes } = await exportPatternPdf({
      canvas,
      printOptions: PRINT_DEFAULT,
    });

    const reloaded = await PDFDocument.load(pdfBytes);
    const titleStream = decodePageContentStream(reloaded, 0);
    const { rectangles } = parsePdfGraphicsStream(titleStream);

    const expected100Pt = 100 * MM_TO_PT; // 283.4645669 pt
    const expected50Pt = 50 * MM_TO_PT;   // 141.7322835 pt
    const tolPt = 0.05 * MM_TO_PT;        // ±0.05 мм

    const outer100 = rectangles.find(
      (r) =>
        Math.abs(r.width - expected100Pt) <= tolPt &&
        Math.abs(r.height - expected100Pt) <= tolPt,
    );
    expect(outer100).toBeDefined();
    expect(Math.abs(outer100!.width * PT_TO_MM - 100.0)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(outer100!.height * PT_TO_MM - 100.0)).toBeLessThanOrEqual(0.05);

    const inner50 = rectangles.find(
      (r) =>
        Math.abs(r.width - expected50Pt) <= tolPt &&
        Math.abs(r.height - expected50Pt) <= tolPt,
    );
    expect(inner50).toBeDefined();
    expect(Math.abs(inner50!.width * PT_TO_MM - 50.0)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(inner50!.height * PT_TO_MM - 50.0)).toBeLessThanOrEqual(0.05);
  });

  it('4. filters out empty A4 sheets between two pieces in opposite corners while preserving grid coordinates', async () => {
    // Сетка 4 столбца x 3 строки = 12 ячеек (при W_tile=190, H_tile=277: 760 x 831 мм)
    const topLeftPiece = createRectTestPiece({
      id: 'corner-tl',
      name: 'Деталь в A1',
      originX: 20,
      originY: 20,
      widthMm: 100,
      heightMm: 120,
      seamAllowanceMm: 0,
    });
    const bottomRightPiece = createRectTestPiece({
      id: 'corner-br',
      name: 'Деталь в C4',
      originX: 600,
      originY: 600,
      widthMm: 100,
      heightMm: 120,
      seamAllowanceMm: 0,
    });

    const sparseCanvas: PackedCanvas = {
      widthMm: 730,
      heightMm: 750,
      gapMm: 20,
      pieces: [topLeftPiece, bottomRightPiece],
    };

    const { pdfBytes, tileGrid, totalPages } = await exportPatternPdf({
      canvas: sparseCanvas,
      printOptions: { ...PRINT_DEFAULT, includeSeamAllowance: false },
    });

    expect(tileGrid.cols).toBe(4);
    expect(tileGrid.rows).toBe(3);
    expect(tileGrid.allTiles.length).toBe(12);

    // Непустыми должны быть только A1 и C4 (10 пустых листов пропущены!)
    expect(tileGrid.printableTiles.map((t) => t.id)).toEqual(['A1', 'C4']);
    expect(tileGrid.printableTiles[0].row).toBe(0);
    expect(tileGrid.printableTiles[0].col).toBe(0);
    expect(tileGrid.printableTiles[1].row).toBe(2);
    expect(tileGrid.printableTiles[1].col).toBe(3);

    const reloaded = await PDFDocument.load(pdfBytes);
    const fullGridPageCount = tileGrid.rows * tileGrid.cols + 1; // 13
    expect(totalPages).toBe(3); // 1 титульный + 2 непустых тайла
    expect(reloaded.getPageCount()).toBe(3);
    expect(reloaded.getPageCount()).toBeLessThan(fullGridPageCount);
  });

  it('5. guarantees union of all non-empty tiles completely covers bounding boxes of all 4 real XXXL T-shirt pieces with seam allowances', async () => {
    const bundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    const tshirtCanvas = packPatternPieces(bundle.pieces, {
      gapMm: 20,
      printOptions: PRINT_DEFAULT,
    });

    const { pdfBytes, tileGrid } = await exportPatternPdf({
      canvas: tshirtCanvas,
      printOptions: PRINT_DEFAULT,
      measurements: bundle.measurements,
      fit: bundle.fit,
      metrics: bundle.metrics,
    });

    const reloaded = await PDFDocument.load(pdfBytes);
    expect(reloaded.getPageCount()).toBe(1 + tileGrid.printableTiles.length);

    const printableBoxes: BoundingBox[] = tileGrid.printableTiles.map((tile) => ({
      minX: tile.xMm,
      minY: tile.yMm,
      maxX: tile.xMm + tile.widthMm,
      maxY: tile.yMm + tile.heightMm,
      width: tile.widthMm,
      height: tile.heightMm,
    }));

    expect(tileGrid.printableTiles.length).toBeGreaterThan(0);

    for (const piece of tshirtCanvas.pieces) {
      for (const contour of [piece.seamContour, piece.cutContour]) {
        const pts = sampleContourVertices(contour, 1.0);
        for (const pt of pts) {
          const wx = piece.origin.x + pt.x;
          const wy = piece.origin.y + pt.y;
          const covered = printableBoxes.some(
            (t) =>
              wx >= t.minX - 1e-4 &&
              wx <= t.maxX + 1e-4 &&
              wy >= t.minY - 1e-4 &&
              wy <= t.maxY + 1e-4,
          );
          expect(covered).toBe(true);
        }
      }
    }
  });

  it('6. renders cubic Bezier segments as true vector PDF curves (c operator) and preserves coverage with overlapMm=10', async () => {
    const basePiece = createRectTestPiece({
      id: 'bezier-piece',
      name: 'Деталь с кривой Безье',
      originX: 20,
      originY: 20,
      widthMm: 240,
      heightMm: 180,
      seamAllowanceMm: 10,
    });

    // Заменяем верхнюю грань на кубическую кривую Безье
    basePiece.cutContour = {
      closed: true,
      segments: [
        {
          kind: 'cubic',
          p0: { x: -10, y: -10 },
          c1: { x: 60, y: -35 },
          c2: { x: 180, y: 15 },
          p3: { x: 250, y: -10 },
          edgeType: 'seam',
        },
        ...basePiece.cutContour.segments.slice(1),
      ],
    };

    const canvas: PackedCanvas = {
      widthMm: 300,
      heightMm: 240,
      gapMm: 20,
      pieces: [basePiece],
    };

    const printOpts = { ...PRINT_DEFAULT, overlapMm: 10 };
    const { pdfBytes, tileGrid } = await exportPatternPdf({
      canvas,
      printOptions: printOpts,
    });

    const printableBoxes: BoundingBox[] = tileGrid.printableTiles.map((tile) => ({
      minX: tile.xMm,
      minY: tile.yMm,
      maxX: tile.xMm + tile.widthMm,
      maxY: tile.yMm + tile.heightMm,
      width: tile.widthMm,
      height: tile.heightMm,
    }));
    expect(isBoxFullyCoveredByTiles(getPieceWorldBoundingBox(basePiece, true), printableBoxes)).toBe(
      true,
    );

    const reloaded = await PDFDocument.load(pdfBytes);
    const firstTileStream = decodePageContentStream(reloaded, 1); // Страница 2 (тайл A1)
    // Проверяем наличие нативного PDF оператора кубической кривой Безье (`... c`)
    expect(firstTileStream).toMatch(/\bc\b/);
  });
});
