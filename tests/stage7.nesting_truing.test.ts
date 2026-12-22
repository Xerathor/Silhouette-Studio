import { FillRule, intersectD, type PathD } from 'clipper2-ts';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  contourLength,
  sampleContourVertices,
} from '../src/core/geometry/bezier';
import {
  distanceBetween,
  hasPolygonSelfIntersections,
} from '../src/core/geometry/math';
import { rotatePatternPiece } from '../src/core/geometry/transform';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { buildSeamTruingInspection } from '../src/core/patterns/tshirt/truing';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import { buildTileGrid } from '../src/core/pdf/tiler';
import {
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from '../src/data/presets';

describe('Stage 7 (v1.3): Polygon Auto-Nesting, Virtual Seam Truing & Piece Transforms', () => {
  it('1. rotates PatternPieces across 0°/90°/180°/270° preserving exact perimeter, grainline length, and closed contours', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);

    for (const piece of bundle.pieces) {
      const baseSeamLen = contourLength(piece.seamContour);
      const baseCutLen = contourLength(piece.cutContour);
      const baseGrainLen = distanceBetween(piece.grainline.start, piece.grainline.end);

      for (const deg of [0, 90, 180, 270] as const) {
        const rotated = rotatePatternPiece(piece, deg);
        expect(Math.abs(contourLength(rotated.seamContour) - baseSeamLen)).toBeLessThanOrEqual(0.02);
        expect(Math.abs(contourLength(rotated.cutContour) - baseCutLen)).toBeLessThanOrEqual(0.02);
        expect(
          Math.abs(distanceBetween(rotated.grainline.start, rotated.grainline.end) - baseGrainLen),
        ).toBeLessThanOrEqual(0.01);
        expect(
          hasPolygonSelfIntersections(sampleContourVertices(rotated.cutContour, 0.5)),
        ).toBe(false);

        if (deg === 90 || deg === 270) {
          expect(Math.abs(rotated.boundingBox.width - piece.boundingBox.height)).toBeLessThanOrEqual(0.1);
          expect(Math.abs(rotated.boundingBox.height - piece.boundingBox.width)).toBeLessThanOrEqual(0.1);
        }
      }
    }
  });

  it('2. reduces printable A4 sheets via Polygon Auto-Nesting without any cut-contour overlaps and exports valid A4 PDF', async () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);

    const stdPrint = { ...PRINT_DEFAULT, autoNest: false };
    const nestPrint = { ...PRINT_DEFAULT, autoNest: true };

    const stdCanvas = packPatternPieces(bundle.pieces, { printOptions: stdPrint });
    const stdGrid = buildTileGrid(stdCanvas, stdPrint);

    const nestedCanvas = packPatternPieces(bundle.pieces, { printOptions: nestPrint });
    const nestedGrid = buildTileGrid(nestedCanvas, nestPrint);

    // Плотная раскладка «валетом» обязана полностью убирать 5-ю колонку (4 колонки вместо 5!)
    // и сокращать число рабочих листов A4 с 22 до <= 19 (а при поле принтера 7 мм или на базе XXXL 780 мм — еще глубже!)
    expect(stdGrid.cols).toBe(5);
    expect(nestedGrid.cols).toBeLessThanOrEqual(4);
    expect(nestedGrid.printableTiles.length).toBeLessThanOrEqual(19);
    expect(stdGrid.printableTiles.length - nestedGrid.printableTiles.length).toBeGreaterThanOrEqual(3);

    // При уменьшении поля принтера с 10 до 7 мм (высота 3 рядов = 849 мм > 839 мм высоты спинки) освобождается и D4 -> <= 18 листов!
    const margin7Print = { ...PRINT_DEFAULT, marginMm: 7, autoNest: true };
    const margin7Nested = packPatternPieces(bundle.pieces, { printOptions: margin7Print });
    const margin7Grid = buildTileGrid(margin7Nested, margin7Print);
    expect(margin7Grid.cols).toBeLessThanOrEqual(4);
    expect(margin7Grid.printableTiles.length).toBeLessThanOrEqual(18);

    // На базовом XXXL_DEFAULT (длина 780 мм) раскладка «валетом» сокращает печать с 18 до <= 16 листов
    const xxxlBundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    const xxxlNested = packPatternPieces(xxxlBundle.pieces, { printOptions: nestPrint });
    const xxxlNestedGrid = buildTileGrid(xxxlNested, nestPrint);
    expect(xxxlNestedGrid.printableTiles.length).toBeLessThanOrEqual(16);

    // Строгая проверка отсутствия пересечений реальных полигонов реза всех 4 деталей через Clipper2
    const worldPolys: PathD[] = nestedCanvas.pieces.map((p) =>
      sampleContourVertices(p.cutContour, 1.0).map((pt) => ({
        x: p.origin.x + pt.x,
        y: p.origin.y + pt.y,
      })),
    );

    for (let i = 0; i < worldPolys.length; i += 1) {
      for (let j = i + 1; j < worldPolys.length; j += 1) {
        const overlap = intersectD([worldPolys[i]], [worldPolys[j]], FillRule.NonZero, 3);
        expect(
          overlap.length,
          `Pieces ${nestedCanvas.pieces[i].id} and ${nestedCanvas.pieces[j].id} must not overlap`,
        ).toBe(0);
      }
    }

    // Проверяем сквозной экспорт плотной раскладки в PDF 1:1
    const pdfRes = await exportPatternPdf({
      canvas: nestedCanvas,
      printOptions: nestPrint,
      measurements: bundle.measurements,
      fit: bundle.fit,
      metrics: bundle.metrics,
    });
    const doc = await PDFDocument.load(pdfRes.pdfBytes);
    expect(doc.getPageCount()).toBe(1 + nestedGrid.printableTiles.length);
  }, 15_000);

  it('3. verifies 180° ± 2.5° smooth seam transitions in Virtual Seam Truing across Straight, A-line, and Posture-Shifted patterns', () => {
    const configs = [
      generateTshirt(XXXL_DEFAULT, FIT_DEFAULT),
      generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT),
      generateTshirt(MY_SIZE_PRESET, {
        ...MY_SIZE_FIT,
        silhouetteMode: 'fitted',
        shoulderShiftForward: 15,
      }),
    ];

    for (const bundle of configs) {
      const truing = buildSeamTruingInspection(bundle);
      expect(truing.allSmooth).toBe(true);
      expect(truing.groups).toHaveLength(2);

      for (const grp of truing.groups) {
        expect(grp.seamDiffMm).toBeLessThanOrEqual(0.05);
        for (const j of grp.junctions) {
          expect(
            j.deviationFrom180Deg,
            `Junction ${j.id} (${j.title}) deviated from 180°: got ${j.angleDeg.toFixed(2)}°`,
          ).toBeLessThanOrEqual(2.5);
          expect(j.isSmooth).toBe(true);
        }
      }
    }
  });
});
