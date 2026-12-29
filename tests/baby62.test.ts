import { FillRule, intersectD, type PathD } from 'clipper2-ts';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  sampleContourVertices,
  segmentEndPoint,
  segmentLength,
  segmentStartPoint,
} from '../src/core/geometry/bezier';
import {
  distanceBetween,
  hasPolygonSelfIntersections,
} from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { buildSeamTruingInspection } from '../src/core/patterns/tshirt/truing';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import { buildTileGrid } from '../src/core/pdf/tiler';
import {
  decodeStateFromUrlSearch,
  encodeStateToUrlHash,
  parsePersistedState,
} from '../src/data/persistence';
import {
  BABY_62_FIT,
  BABY_62_PRESET,
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from '../src/data/presets';

describe('TZ_Baby_62: Infant Knit T-Shirt (62 cm, 1–3 mo) & Left-Shoulder Snap Placket', () => {
  it('1. preserves adult presets (XXXL_DEFAULT & MY_SIZE_PRESET) with 0.0 mm regression', () => {
    const xxxl = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    expect(xxxl.metrics.chestGarmentWidthMm / 2).toBeCloseTo(680, 3);
    expect(Math.abs(xxxl.metrics.sideBackMm - xxxl.metrics.sideFrontMm)).toBeLessThanOrEqual(0.01);
    expect(
      Math.abs(xxxl.metrics.shoulderBackMm - xxxl.metrics.shoulderFrontMm),
    ).toBeLessThanOrEqual(0.01);
    expect(xxxl.pieces.find((p) => p.id === 'front')?.foldLine).toBeDefined();

    const mySize = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    expect(mySize.metrics.chestGarmentWidthMm / 2).toBeCloseTo(710, 3);
    expect(mySize.metrics.hemGarmentWidthMm / 2).toBeCloseTo(800, 3);
    expect(mySize.metrics.totalNeckMm).toBeGreaterThan(570);
    expect(mySize.metrics.totalNeckMm).toBeLessThan(580);
  });

  it('2. validates baseline Baby 62 cm torso geometry (245 mm half-chest, straight hem, 0 mm front drop, equal seams, 295–315 mm neck)', () => {
    const bundle = generateTshirt(BABY_62_PRESET, BABY_62_FIT, {
      sizeLabel: 'Ребёнок 62 см',
    });

    const halfChestMm = bundle.metrics.chestGarmentWidthMm / 2;
    const halfHemMm = bundle.metrics.hemGarmentWidthMm / 2;

    expect(halfChestMm).toBeGreaterThanOrEqual(235);
    expect(halfChestMm).toBeLessThanOrEqual(255);
    expect(halfChestMm).toBeCloseTo(245, 1);
    expect(Math.abs(halfHemMm - halfChestMm)).toBeLessThan(1.0);

    expect(bundle.fit.frontHemDrop).toBe(0);
    expect(
      Math.abs(bundle.metrics.sideBackMm - bundle.metrics.sideFrontMm),
    ).toBeLessThanOrEqual(0.5);

    const back = bundle.pieces.find((p) => p.id === 'back')!;
    const front = bundle.pieces.find((p) => p.id === 'front')!;
    const backRightShoulder = back.seamContour.segments.find(
      (s) => s.label === 'back-shoulder',
    )!;
    const frontRightShoulder = front.seamContour.segments.find(
      (s) => s.label === 'front-shoulder',
    )!;
    expect(
      Math.abs(segmentLength(backRightShoulder) - segmentLength(frontRightShoulder)),
    ).toBeLessThanOrEqual(0.5);

    // Ожидаемый периметр шва горловины для 62 см: 295–315 мм
    expect(bundle.metrics.totalNeckMm).toBeGreaterThanOrEqual(295);
    expect(bundle.metrics.totalNeckMm).toBeLessThanOrEqual(315);
  });

  it('3. builds flat shirt-style infant sleeve cap (H = 35..55 mm, ease 0..+3%) without self-intersections for both short (85 mm) and long (205 mm) sleeves', () => {
    for (const sleeveLength of [85, 205] as const) {
      const bundle = generateTshirt(
        { ...BABY_62_PRESET, sleeveLength },
        BABY_62_FIT,
        { sizeLabel: 'Ребёнок 62 см' },
      );

      expect(bundle.metrics.sleeveCapLengthMm).toBeGreaterThanOrEqual(
        bundle.metrics.armscyeTotalMm,
      );
      expect(bundle.metrics.sleeveCapEaseActualPercent).toBeGreaterThanOrEqual(0.0);
      expect(bundle.metrics.sleeveCapEaseActualPercent).toBeLessThanOrEqual(3.0);

      // Пологий детский окат без острого «взрослого» колпака
      expect(bundle.metrics.sleeveCapHeightMm).toBeGreaterThanOrEqual(35);
      expect(bundle.metrics.sleeveCapHeightMm).toBeLessThanOrEqual(55);

      const sleeve = bundle.pieces.find((p) => p.id === 'sleeve')!;
      expect(Math.abs(sleeve.boundingBox.height - sleeveLength)).toBeLessThanOrEqual(0.5);

      for (const piece of bundle.pieces) {
        for (const contour of [piece.seamContour, piece.cutContour]) {
          for (let i = 0; i < contour.segments.length; i += 1) {
            const seg = contour.segments[i];
            const next = contour.segments[(i + 1) % contour.segments.length];
            expect(
              distanceBetween(segmentEndPoint(seg), segmentStartPoint(next)),
            ).toBeLessThanOrEqual(0.01);
          }
        }
        expect(
          hasPolygonSelfIntersections(sampleContourVertices(piece.seamContour, 0.4)),
        ).toBe(false);
        expect(
          hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.4)),
        ).toBe(false);
      }
    }
  });

  it('4. verifies Left-Shoulder Snaps (unfolded 2x width, hasFold === false, Ø9 mm snap alignment <= 0.1 mm, open neckband, and head-circumference warning toggle)', () => {
    const snapsBundle = generateTshirt(BABY_62_PRESET, BABY_62_FIT, {
      sizeLabel: 'Ребёнок 62 см',
    });
    const foldedBundle = generateTshirt(
      BABY_62_PRESET,
      { ...BABY_62_FIT, shoulderConstruction: 'fold' },
      { sizeLabel: 'Ребёнок 62 см' },
    );

    const snapsBack = snapsBundle.pieces.find((p) => p.id === 'back')!;
    const snapsFront = snapsBundle.pieces.find((p) => p.id === 'front')!;
    const foldedBack = foldedBundle.pieces.find((p) => p.id === 'back')!;
    const foldedFront = foldedBundle.pieces.find((p) => p.id === 'front')!;

    // В режиме «Кнопки на левом плече» полочка и спинка строятся в полный разворот (ширина удваивается, сгиба нет)
    expect(snapsFront.foldLine).toBeUndefined();
    expect(snapsBack.foldLine).toBeUndefined();
    expect(snapsFront.seamContour.segments.some((s) => s.edgeType === 'fold')).toBe(false);
    expect(snapsBack.seamContour.segments.some((s) => s.edgeType === 'fold')).toBe(false);
    expect(Math.abs(snapsFront.boundingBox.width - 2 * foldedFront.boundingBox.width)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(snapsBack.boundingBox.width - 2 * foldedBack.boundingBox.width)).toBeLessThanOrEqual(1.0);

    // Проверка анатомического расположения левого плеча с лица:
    // на Полочке левое плечо справа от центра (X > 0), на Спинке с лица — слева от центра (X < 0)
    expect(snapsFront.snapMarkers).toHaveLength(2);
    expect(snapsBack.snapMarkers).toHaveLength(2);
    for (let i = 0; i < 2; i += 1) {
      const fSnap = snapsFront.snapMarkers![i];
      const bSnap = snapsBack.snapMarkers![i];
      expect(fSnap.diameterMm).toBe(9);
      expect(bSnap.diameterMm).toBe(9);
      expect(fSnap.center.x).toBeGreaterThan(0);
      expect(bSnap.center.x).toBeLessThan(0);
      expect(
        Math.abs(fSnap.distanceFromNeckMm - bSnap.distanceFromNeckMm),
      ).toBeLessThanOrEqual(0.1);
      expect(
        Math.abs(
          fSnap.distanceFromShoulderLineMm - bSnap.distanceFromShoulderLineMm,
        ),
      ).toBeLessThanOrEqual(0.1);
    }

    // Проверка явных подписей СЕРЕДИНА ДЕТАЛИ, ЛЕВОЕ ПЛЕЧО (ЗАСТЁЖКА), ПРАВОЕ ПЛЕЧО (ШОВ)
    const frontMarkLabels = (snapsFront.internalPaths ?? []).map((m) => m.label);
    expect(frontMarkLabels).toContain('СЕРЕДИНА ДЕТАЛИ');
    expect(frontMarkLabels).toContain('ЛЕВОЕ ПЛЕЧО (ЗАСТЁЖКА)');
    expect(frontMarkLabels).toContain('ПРАВОЕ ПЛЕЧО (ШОВ)');

    // Проверка открытой бейки горловины: длина в крое = (периметр + 2*10) * 0.85 + 2*7, ширина в крое = 38 мм
    const openNeckband = snapsBundle.pieces.find((p) => p.id === 'neckband')!;
    const expectedCutNeckLen =
      (snapsBundle.metrics.totalNeckMm + 20) * BABY_62_FIT.neckbandStretchFactor +
      2 * BABY_62_FIT.seamAllowance;
    expect(
      Math.abs(openNeckband.cutBoundingBox.width - expectedCutNeckLen),
    ).toBeLessThanOrEqual(0.2);
    expect(Math.abs(openNeckband.cutBoundingBox.height - 38)).toBeLessThanOrEqual(0.1);
    expect(openNeckband.notches.map((n) => n.id)).toEqual([
      'neckband-cb',
      'neckband-right-shoulder',
      'neckband-cf',
    ]);

    // Виртуальная «Проверка швов» стыкует правое плечо, бок и проверяет совмещение кнопок левого плеча <= 0.1 мм
    const truing = buildSeamTruingInspection(snapsBundle);
    expect(truing.allSmooth).toBe(true);
    expect(truing.groups).toHaveLength(3);
    const snapGroup = truing.groups.find((g) => g.id === 'left-shoulder-snaps')!;
    expect(snapGroup.snapPairs).toHaveLength(2);
    for (const pair of snapGroup.snapPairs!) {
      expect(pair.mismatchMm).toBeLessThanOrEqual(0.1);
    }

    // Проверка предупреждения о прохождении головы (Огол = 400 мм):
    // с кнопками предупреждения нет, при выключении кнопок — появляется warning про 40 см и застёжку
    expect(
      snapsBundle.metrics.warnings.some((w) => w.includes('узкой для головы')),
    ).toBe(false);
    expect(
      foldedBundle.metrics.warnings.some(
        (w) => w.includes('узкой для головы') && w.includes('40 см'),
      ),
    ).toBe(true);
  });

  it('5. packs Baby 62 cm into <= 6 A4 sheets (unfolded snaps) and <= 4 A4 sheets (folded) with Auto-Nest, exports valid A4 PDF & round-trips persistence', async () => {
    const nestPrint = { ...PRINT_DEFAULT, autoNest: true };

    const snapsBundle = generateTshirt(BABY_62_PRESET, BABY_62_FIT, {
      sizeLabel: 'Ребёнок 62 см',
    });
    const snapsCanvas = packPatternPieces(snapsBundle.pieces, {
      printOptions: nestPrint,
    });
    const snapsGrid = buildTileGrid(snapsCanvas, nestPrint);

    expect(snapsGrid.printableTiles.length).toBeLessThanOrEqual(6);

    // Строгая проверка отсутствия наложений полигонов реза всех 4 деталей
    const worldPolys: PathD[] = snapsCanvas.pieces.map((p) =>
      sampleContourVertices(p.cutContour, 0.8).map((pt) => ({
        x: p.origin.x + pt.x,
        y: p.origin.y + pt.y,
      })),
    );
    for (let i = 0; i < worldPolys.length; i += 1) {
      for (let j = i + 1; j < worldPolys.length; j += 1) {
        const overlap = intersectD([worldPolys[i]], [worldPolys[j]], FillRule.NonZero, 3);
        expect(overlap.length).toBe(0);
      }
    }

    // В режиме со сгибом раскладка занимает <= 4 рабочих листов A4
    const foldedBundle = generateTshirt(
      BABY_62_PRESET,
      { ...BABY_62_FIT, shoulderConstruction: 'fold' },
      { sizeLabel: 'Ребёнок 62 см' },
    );
    const foldedCanvas = packPatternPieces(foldedBundle.pieces, {
      printOptions: nestPrint,
    });
    const foldedGrid = buildTileGrid(foldedCanvas, nestPrint);
    expect(foldedGrid.printableTiles.length).toBeLessThanOrEqual(4);

    // Экспорт в многостраничный PDF 1:1 (титульный лист с параметрами + листы лекал с кружками кнопок)
    const pdfRes = await exportPatternPdf({
      canvas: snapsCanvas,
      printOptions: nestPrint,
      measurements: snapsBundle.measurements,
      fit: snapsBundle.fit,
      metrics: snapsBundle.metrics,
      title: 'Детская трикотажная футболка',
      sizeLabel: 'Ребёнок 62 см',
    });
    const doc = await PDFDocument.load(pdfRes.pdfBytes);
    expect(doc.getPageCount()).toBe(1 + snapsGrid.printableTiles.length);

    // Проверка сохранения и восстановления пресета baby_62 и всех детских параметров в URL / localStorage
    const persistedState = {
      measurements: BABY_62_PRESET,
      fit: BABY_62_FIT,
      printOptions: nestPrint,
      activePreset: 'baby_62' as const,
    };
    expect(parsePersistedState(JSON.stringify(persistedState))).toEqual(persistedState);
    const urlHash = encodeStateToUrlHash(persistedState);
    expect(decodeStateFromUrlSearch(`?p=${urlHash}`)).toEqual(persistedState);
  }, 15_000);
});
