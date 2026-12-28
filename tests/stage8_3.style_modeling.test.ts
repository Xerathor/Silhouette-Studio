import { FillRule, intersectD, type PathD } from 'clipper2-ts';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  sampleContourVertices,
  segmentEndPoint,
  segmentStartPoint,
  segmentStartTangent,
} from '../src/core/geometry/bezier';
import {
  distanceBetween,
  hasPolygonSelfIntersections,
} from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { buildSeamTruingInspection } from '../src/core/patterns/tshirt/truing';
import {
  measurementsMmToTsotshlCm,
  tsotshlCmToMeasurementsMm,
} from '../src/core/patterns/tshirt/tsotshl';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import { buildTileGrid } from '../src/core/pdf/tiler';
import {
  decodeStateFromUrlSearch,
  encodeStateToUrlHash,
  parsePersistedState,
} from '../src/data/persistence';
import {
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
} from '../src/data/presets';

describe('Stage 8.3 (v1.4): Style Modeling — Necklines, Sleeves/Cuffs, Pocket, Side Slits & Bust Dart', () => {
  it('1. models Crew, V-neck, and Boat necklines with exact fold clipping, +20 mm V-miter neckband, and 180° shoulder truing', () => {
    const crewBundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      necklineShape: 'crew',
    });
    const vNeckBundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      necklineShape: 'v_neck',
    });
    const boatBundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      necklineShape: 'boat',
    });

    // V-образный вырез подходит к центру переда (x = 0) под острым диагональным углом (не под 90°),
    // сохраняет строго вертикальный сгиб X = 0 без самопересечений и добавляет +20 мм к бейке на уголок мысика
    const vFront = vNeckBundle.pieces.find((p) => p.id === 'front')!;
    const vNeckSeg = vFront.seamContour.segments.find((s) => s.label === 'front-neck')!;
    const vStartTan = segmentStartTangent(vNeckSeg);
    // У круглой горловины касательная у сгиба горизонтальна (dy = 0), у V-выреза направлена вверх-вправо (dy < -0.35)
    expect(vStartTan.x).toBeGreaterThan(0.35);
    expect(vStartTan.y).toBeLessThan(-0.35);

    const vFoldEdges = vFront.cutContour.segments.filter((s) => s.edgeType === 'fold');
    expect(vFoldEdges.length).toBeGreaterThanOrEqual(1);
    for (const fe of vFoldEdges) {
      expect(Math.abs(segmentStartPoint(fe).x)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(segmentEndPoint(fe).x)).toBeLessThanOrEqual(0.01);
    }
    expect(
      hasPolygonSelfIntersections(sampleContourVertices(vFront.cutContour, 0.5)),
    ).toBe(false);

    const expectedVNeckbandMm =
      vNeckBundle.metrics.totalNeckMm * MY_SIZE_FIT.neckbandStretchFactor + 20;
    expect(
      Math.abs(vNeckBundle.metrics.neckbandLengthMm - expectedVNeckbandMm),
    ).toBeLessThanOrEqual(0.05);

    // Вырез «Лодочка» расширяет горловину по плечам (HPS.x больше, чем у круглой) и уменьшает глубину выреза
    const crewFront = crewBundle.pieces.find((p) => p.id === 'front')!;
    const boatFront = boatBundle.pieces.find((p) => p.id === 'front')!;
    const crewNeckSeg = crewFront.seamContour.segments.find((s) => s.label === 'front-neck')!;
    const boatNeckSeg = boatFront.seamContour.segments.find((s) => s.label === 'front-neck')!;
    expect(segmentEndPoint(boatNeckSeg).x).toBeGreaterThan(
      segmentEndPoint(crewNeckSeg).x + 15,
    );
    expect(segmentStartPoint(boatNeckSeg).y).toBeLessThan(
      segmentStartPoint(crewNeckSeg).y,
    );
    expect(
      Math.abs(boatBundle.metrics.shoulderBackMm - boatBundle.metrics.shoulderFrontMm),
    ).toBeLessThanOrEqual(0.01);

    // Все три формы выреза обязаны сохранять гладкое сопряжение 180° ± 2.5° на плечевом и боковом швах
    for (const bundle of [crewBundle, vNeckBundle, boatBundle]) {
      const truing = buildSeamTruingInspection(bundle);
      expect(truing.allSmooth).toBe(true);
    }
  });

  it('2. models 3/4 and Long Cuffed sleeves with wrist measurement (Оз) in both mm and 1990s ЦОТШЛ cm', () => {
    const shortBundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      sleeveStyle: 'short',
    });
    const threeQBundle = generateTshirt(
      { ...MY_SIZE_PRESET, wrist: 185 },
      { ...MY_SIZE_FIT, sleeveStyle: 'three_quarter' },
    );
    const longCuffBundle = generateTshirt(
      { ...MY_SIZE_PRESET, wrist: 185 },
      {
        ...MY_SIZE_FIT,
        sleeveStyle: 'long_cuff',
        cuffFinishedHeight: 60,
      },
    );

    expect(shortBundle.pieces).toHaveLength(4);
    expect(threeQBundle.pieces).toHaveLength(4);
    expect(longCuffBundle.pieces).toHaveLength(5);

    const shortSleeve = shortBundle.pieces.find((p) => p.id === 'sleeve')!;
    const threeQSleeve = threeQBundle.pieces.find((p) => p.id === 'sleeve')!;
    const longSleeve = longCuffBundle.pieces.find((p) => p.id === 'sleeve')!;

    expect(threeQSleeve.boundingBox.height).toBeGreaterThan(
      shortSleeve.boundingBox.height + 100,
    );
    expect(longSleeve.boundingBox.height).toBeGreaterThan(
      threeQSleeve.boundingBox.height + 60,
    );

    // Низ длинного рукава под манжету кроится с обычным шовным припуском ('seam'), а не с широкой подгибкой ('hem')
    const longHemSeg = longSleeve.seamContour.segments.find((s) => s.label === 'sleeve-hem')!;
    expect(longHemSeg.edgeType).toBe('seam');

    // Проверяем 5-ю деталь «Манжета рукава» (ширина = (Оз + 12) * K_stretch, высота в разворот = 2 * 60 = 120 мм)
    const cuff = longCuffBundle.pieces.find((p) => p.id === 'cuff')!;
    expect(cuff).toBeDefined();
    const expectedCuffWidth =
      Math.round((185 + 12) * MY_SIZE_FIT.neckbandStretchFactor * 10) / 10;
    expect(Math.abs(cuff.boundingBox.width - expectedCuffWidth)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(cuff.boundingBox.height - 120)).toBeLessThanOrEqual(0.1);
    expect(cuff.internalPaths?.some((ip) => ip.id === 'cuff-fold-line')).toBe(true);
    expect(
      hasPolygonSelfIntersections(sampleContourVertices(cuff.cutContour, 0.5)),
    ).toBe(false);

    // Двусторонняя конвертация мерки Оз (обхват запястья) в модуле школы 90-х ЦОТШЛ
    const cm = measurementsMmToTsotshlCm({ ...MY_SIZE_PRESET, wrist: 185 }, MY_SIZE_FIT);
    expect(cm.oz).toBe(18.5);
    const backToMm = tsotshlCmToMeasurementsMm(cm);
    expect(backToMm.measurements.wrist).toBe(185);
  });

  it('3. combines Patch Pocket, Side Slits, and Bust Dart across silhouettes with exact sewn side equality, non-overlapping 6-piece Auto-Nest, PDF export & URL persistence', async () => {
    for (const silhouetteMode of ['straight', 'a_line', 'fitted'] as const) {
      const fullModeledBundle = generateTshirt(
        { ...MY_SIZE_PRESET, wrist: 190 },
        {
          ...MY_SIZE_FIT,
          silhouetteMode,
          necklineShape: 'v_neck',
          sleeveStyle: 'long_cuff',
          cuffFinishedHeight: 55,
          chestPocket: true,
          sideSlitHeightMm: 65,
          bustDartDepthMm: 28,
        },
      );

      // Должны построиться все 6 деталей без единого самопересечения и с замкнутыми контурами
      expect(fullModeledBundle.pieces.map((p) => p.id)).toEqual([
        'back',
        'front',
        'sleeve',
        'neckband',
        'cuff',
        'pocket',
      ]);

      for (const piece of fullModeledBundle.pieces) {
        const firstStart = segmentStartPoint(piece.seamContour.segments[0]);
        const lastEnd = segmentEndPoint(
          piece.seamContour.segments[piece.seamContour.segments.length - 1],
        );
        expect(distanceBetween(firstStart, lastEnd)).toBeLessThanOrEqual(0.01);
        expect(
          hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.5)),
        ).toBe(false);
      }

      // После стачивания нагрудной вытачки (28 мм) длина бокового шва полочки строго равна боковому шву спинки!
      expect(
        Math.abs(
          fullModeledBundle.metrics.sideBackMm - fullModeledBundle.metrics.sideFrontMm,
        ),
      ).toBeLessThanOrEqual(0.05);

      const back = fullModeledBundle.pieces.find((p) => p.id === 'back')!;
      const front = fullModeledBundle.pieces.find((p) => p.id === 'front')!;

      // Надсечки боковых разрезов на спинке и полочке и надсечки + внутренние линии вытачки и кармана
      expect(back.notches.some((n) => n.id === 'back-side-slit')).toBe(true);
      expect(front.notches.some((n) => n.id === 'front-side-slit')).toBe(true);
      expect(front.notches.some((n) => n.id === 'front-dart-top')).toBe(true);
      expect(front.notches.some((n) => n.id === 'front-dart-bot')).toBe(true);
      expect(front.internalPaths?.some((ip) => ip.id === 'front-bust-dart')).toBe(true);
      expect(
        front.internalPaths?.some((ip) => ip.id === 'front-pocket-placement'),
      ).toBe(true);

      // Проверка виртуального сопряжения швов (Truing) с активной нагрудной вытачкой
      const truing = buildSeamTruingInspection(fullModeledBundle);
      expect(truing.allSmooth).toBe(true);
      expect(truing.groups[1].seamDiffMm).toBeLessThanOrEqual(0.05);
    }

    // Проверка плотной раскладки Auto-Nest для 6 деталей и векторного экспорта PDF A4 1:1
    const bundle6 = generateTshirt(
      { ...MY_SIZE_PRESET, wrist: 190 },
      {
        ...MY_SIZE_FIT,
        necklineShape: 'v_neck',
        sleeveStyle: 'long_cuff',
        cuffFinishedHeight: 55,
        chestPocket: true,
        sideSlitHeightMm: 65,
        bustDartDepthMm: 28,
      },
    );
    const nestPrint = { ...PRINT_DEFAULT, autoNest: true };
    const nestedCanvas = packPatternPieces(bundle6.pieces, {
      printOptions: nestPrint,
    });
    expect(nestedCanvas.pieces).toHaveLength(6);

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

    const tileGrid = buildTileGrid(nestedCanvas, nestPrint);
    const pdfRes = await exportPatternPdf({
      canvas: nestedCanvas,
      printOptions: nestPrint,
      measurements: bundle6.measurements,
      fit: bundle6.fit,
      metrics: bundle6.metrics,
    });
    const doc = await PDFDocument.load(pdfRes.pdfBytes);
    expect(doc.getPageCount()).toBe(1 + tileGrid.printableTiles.length);

    // Проверка сохранения и восстановления всех новых полей Этапа 8.3 в URL / localStorage
    const state = {
      measurements: bundle6.measurements,
      fit: bundle6.fit,
      printOptions: nestPrint,
      activePreset: 'custom' as const,
    };
    const parsedJson = parsePersistedState(JSON.stringify(state));
    expect(parsedJson).toEqual(state);

    const hash = encodeStateToUrlHash(state);
    const decodedUrl = decodeStateFromUrlSearch(`?p=${hash}`);
    expect(decodedUrl).toEqual(state);
  }, 15_000);
});
