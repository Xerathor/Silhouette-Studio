import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  sampleContourVertices,
  segmentEndTangent,
  segmentStartTangent,
} from '../src/core/geometry/bezier';
import {
  hasPolygonSelfIntersections,
  intersectInfiniteLines,
  lineAngleBetweenDeg,
} from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { solveNeckForTargetFoldedCm } from '../src/core/patterns/tshirt/neckSolver';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import { loadBrandLogoPng } from '../src/core/pdf/fontLoader';
import type { Segment } from '../src/core/types';
import {
  FABRIC_PRESETS,
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from '../src/data/presets';

function getSeg(segments: Segment[], label: string): Segment {
  const found = segments.find((s) => s.label === label);
  if (!found) throw new Error(`Missing segment ${label}`);
  return found;
}

describe('Stage 5 (v1.1): A-Line Silhouette, Mirror Hem Flare, Posture Shift & Fabric Presets', () => {
  it('1. builds A-line silhouette on MY_SIZE_PRESET (71 cm flat chest -> 80 cm flat hem) with 90° angles and matched seams', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      silhouetteMode: 'a_line',
    });

    // По груди: 1320 + 100 = 1420 мм (71.0 см п/о); по бедрам: 1500 + 100 = 1600 мм (80.0 см п/о)
    expect(bundle.metrics.chestGarmentWidthMm).toBe(1420);
    expect(bundle.metrics.hemGarmentWidthMm).toBe(1600);
    expect(Math.abs(bundle.metrics.sideBackMm - bundle.metrics.sideFrontMm)).toBeLessThanOrEqual(
      0.01,
    );
    expect(
      Math.abs(bundle.metrics.shoulderBackMm - bundle.metrics.shoulderFrontMm),
    ).toBeLessThanOrEqual(0.01);
    expect(
      Math.abs(bundle.metrics.sleeveCapEaseActualPercent - MY_SIZE_FIT.sleeveCapEasePercent),
    ).toBeLessThanOrEqual(0.5);

    const back = bundle.pieces.find((p) => p.id === 'back')!;
    const front = bundle.pieces.find((p) => p.id === 'front')!;

    // Проверка углов 90° между наклонным боковым швом, проймой и линией низа
    for (const [piece, prefix] of [
      [back, 'back'],
      [front, 'front'],
    ] as const) {
      const arm = getSeg(piece.seamContour.segments, `${prefix}-armscye`);
      const side = getSeg(piece.seamContour.segments, `${prefix}-side`);
      const hem = getSeg(piece.seamContour.segments, `${prefix}-hem`);

      expect(
        Math.abs(lineAngleBetweenDeg(segmentEndTangent(arm), segmentStartTangent(side)) - 90),
      ).toBeLessThanOrEqual(2.0);
      expect(
        Math.abs(lineAngleBetweenDeg(segmentEndTangent(side), segmentStartTangent(hem)) - 90),
      ).toBeLessThanOrEqual(2.0);

      expect(hasPolygonSelfIntersections(sampleContourVertices(piece.seamContour, 0.5))).toBe(
        false,
      );
      expect(hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.5))).toBe(
        false,
      );
    }
  });

  it('2. builds smooth fitted silhouette without self-intersections and with identical Back/Front curved side seams', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      silhouetteMode: 'fitted',
    });

    expect(Math.abs(bundle.metrics.sideBackMm - bundle.metrics.sideFrontMm)).toBeLessThanOrEqual(
      0.01,
    );
    for (const piece of bundle.pieces) {
      expect(hasPolygonSelfIntersections(sampleContourVertices(piece.seamContour, 0.5))).toBe(
        false,
      );
      expect(hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.5))).toBe(
        false,
      );
    }
  });

  it('3. shifts shoulder seam forward (+15 mm for stooped posture) while keeping shoulder seam lengths strictly equal', () => {
    const baseBundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    const shiftedBundle = generateTshirt(XXXL_DEFAULT, {
      ...FIT_DEFAULT,
      shoulderShiftForward: 15,
    });

    // Спинка удлинилась в пройме, полочка укоротилась, а длины плечевых швов остались строго равны!
    expect(shiftedBundle.metrics.armscyeBackMm).toBeGreaterThan(baseBundle.metrics.armscyeBackMm);
    expect(shiftedBundle.metrics.armscyeFrontMm).toBeLessThan(baseBundle.metrics.armscyeFrontMm);
    expect(
      Math.abs(shiftedBundle.metrics.shoulderBackMm - shiftedBundle.metrics.shoulderFrontMm),
    ).toBeLessThanOrEqual(0.01);
    expect(
      Math.abs(shiftedBundle.metrics.sideBackMm - shiftedBundle.metrics.sideFrontMm),
    ).toBeLessThanOrEqual(0.01);
    expect(
      Math.abs(
        shiftedBundle.metrics.sleeveCapEaseActualPercent - FIT_DEFAULT.sleeveCapEasePercent,
      ),
    ).toBeLessThanOrEqual(0.5);
  });

  it('4. creates mirror-flared hem allowance on tapered Sleeve so folded 25 mm hem matches sleeve width 1:1', () => {
    const hemAllowance = 25;
    const bundle = generateTshirt(XXXL_DEFAULT, {
      ...FIT_DEFAULT,
      seamAllowance: 10,
      hemAllowance,
    });
    const sleeve = bundle.pieces.find((p) => p.id === 'sleeve')!;
    const hemSeg = getSeg(sleeve.seamContour.segments, 'sleeve-hem');
    const hemY = hemSeg.p0.y; // 260 мм

    // Находим полуширину контура реза рукава на трех уровнях:
    // 1) выше сгиба на 25 мм (Y = hemY - 25 = 235 мм)
    // 2) точно на линии сгиба низа (Y = hemY = 260 мм)
    // 3) на самом нижнем срезе припуска подгибки (Y = hemY + 25 = 285 мм)
    const maxRightXAtY = (targetY: number): number => {
      let bestX = -Infinity;
      for (const seg of sleeve.cutContour.segments) {
        if (seg.kind !== 'line') continue;
        const minY = Math.min(seg.p0.y, seg.p1.y);
        const maxY = Math.max(seg.p0.y, seg.p1.y);
        if (targetY >= minY - 0.05 && targetY <= maxY + 0.05) {
          if (Math.abs(seg.p1.y - seg.p0.y) < 0.05) {
            bestX = Math.max(bestX, seg.p0.x, seg.p1.x);
          } else {
            const hit = intersectInfiniteLines(
              seg.p0,
              { x: seg.p1.x - seg.p0.x, y: seg.p1.y - seg.p0.y },
              { x: 0, y: targetY },
              { x: 1, y: 0 },
            );
            if (hit) bestX = Math.max(bestX, hit.x);
          }
        }
      }
      return bestX;
    };

    const widthAboveFold = maxRightXAtY(hemY - hemAllowance);
    const widthAtFold = maxRightXAtY(hemY);
    const widthAtBottomCut = maxRightXAtY(hemY + hemAllowance);

    // За счет зеркального уступа низ припуска обязан расширяться наружу (шире линии сгиба!)
    // и совпадать с шириной рукава на уровне (hemY - 25 мм) с точностью ±0.4 мм
    expect(widthAtBottomCut).toBeGreaterThan(widthAtFold + 0.8);
    expect(Math.abs(widthAtBottomCut - widthAboveFold)).toBeLessThanOrEqual(0.4);
  });

  it('5. validates all 4 knit fabric presets and embeds Logo_SS.png on PDF Title Page', async () => {
    for (const preset of FABRIC_PRESETS) {
      const bundle = generateTshirt(MY_SIZE_PRESET, {
        ...MY_SIZE_FIT,
        fabricPreset: preset.id,
        chestEase: preset.chestEase,
        bellyEase: preset.bellyEase,
        bicepEase: preset.bicepEase,
        neckbandStretchFactor: preset.neckbandStretchFactor,
        sleeveCapEasePercent: preset.sleeveCapEasePercent,
      });
      expect(bundle.pieces.length).toBe(4);
      for (const piece of bundle.pieces) {
        expect(hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.5))).toBe(
          false,
        );
      }
    }

    const logoBytes = await loadBrandLogoPng();
    expect(logoBytes).not.toBeNull();
    expect(logoBytes!.byteLength).toBeGreaterThan(10_000);

    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const canvas = packPatternPieces(bundle.pieces, {
      gapMm: 24,
      printOptions: PRINT_DEFAULT,
    });
    const { pdfBytes, tileGrid } = await exportPatternPdf({
      canvas,
      printOptions: PRINT_DEFAULT,
      measurements: bundle.measurements,
      fit: bundle.fit,
      metrics: bundle.metrics,
    });
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(1 + tileGrid.printableTiles.length);
  });

  it('6. matches 6.0 cm finished front neckline depth and ~575 mm (28.8 cm folded) seam perimeter on MY_SIZE_FIT', () => {
    // Готовая глубина спереди: 75 мм шов - 15 мм бейка = ровно 60 мм (6.0 см)
    expect(MY_SIZE_FIT.frontNeckDepth - MY_SIZE_FIT.neckbandFinishedWidth).toBe(60);

    const mySizeBundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    // Периметр шва горловины попадает в целевой диапазон 570..582 мм (~28.5..29.1 см вдвое при вытягивании в линию)
    expect(mySizeBundle.metrics.totalNeckMm).toBeGreaterThanOrEqual(568);
    expect(mySizeBundle.metrics.totalNeckMm).toBeLessThanOrEqual(585);
    // При комфортном периметре шва >= 520 мм предупреждение о тесной горловине не срабатывает
    expect(
      mySizeBundle.metrics.warnings.some((w) => w.includes('Периметр шва горловины')),
    ).toBe(false);

    // Решатель neckSolver сохраняет заданную глубину переда 75 мм (6.0 см готовая), подбирая ширину под 28.8..29.0 см шва вдвое
    for (const targetSeamFoldedCm of [27.0, 28.8, 30.5]) {
      const s = solveNeckForTargetFoldedCm(MY_SIZE_PRESET, MY_SIZE_FIT, targetSeamFoldedCm);
      expect(Math.abs(s.achievedFoldedSeamCm - targetSeamFoldedCm)).toBeLessThanOrEqual(0.2);
    }
  });
});
