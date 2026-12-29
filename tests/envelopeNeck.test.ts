import { FillRule, intersectD, type PathD } from 'clipper2-ts';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  cubicPointAt,
  pointOnSegmentAtArcDistance,
  sampleContourVertices,
  segmentEndPoint,
  segmentEndTangent,
  segmentStartPoint,
  segmentStartTangent,
} from '../src/core/geometry/bezier';
import {
  clamp,
  distanceBetween,
  hasPolygonSelfIntersections,
  lerpPoints,
  lineAngleBetweenDeg,
} from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { reflectPointAcrossShoulderLine } from '../src/core/patterns/tshirt/envelopeNeck';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { buildSeamTruingInspection } from '../src/core/patterns/tshirt/truing';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import { buildTileGrid } from '../src/core/pdf/tiler';
import type { Contour, CubicBezierSegment, Point } from '../src/core/types';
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

function minDistanceFromPointToContour(pt: Point, contour: Contour): number {
  let best = Infinity;
  const verts = sampleContourVertices(contour, 0.4);
  for (let i = 0; i < verts.length; i += 1) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq > 1e-12
        ? clamp(((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq, 0, 1)
        : 0;
    const proj = lerpPoints(a, b, t);
    const d = distanceBetween(pt, proj);
    if (d < best) best = d;
  }
  return best;
}

describe('TZ_Envelope_Neck (62 cm): Envelope / Lap-Shoulder Neckline', () => {
  const envelopeFit = {
    ...BABY_62_FIT,
    shoulderConstruction: 'envelope' as const,
    envelopeOverlapMm: 18,
    envelopeNeckFinish: 'binding' as const,
    envelopeBindingWidthMm: 32,
  };

  it('1. preserves regressions across XXXL, MY_SIZE, and Baby 62 left-shoulder snaps', () => {
    const xxxl = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    expect(xxxl.pieces).toHaveLength(4);
    expect(xxxl.metrics.chestGarmentWidthMm / 2).toBeCloseTo(680, 3);

    const mySize = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    expect(mySize.pieces).toHaveLength(4);
    expect(mySize.metrics.hemGarmentWidthMm / 2).toBeCloseTo(800, 3);

    const babySnaps = generateTshirt(BABY_62_PRESET, BABY_62_FIT);
    expect(babySnaps.pieces).toHaveLength(4);
    expect(babySnaps.pieces.find((p) => p.id === 'front')?.snapMarkers).toHaveLength(2);
  });

  it('2. returns Front and Back to center-fold symmetry (hasFold === true, 0 mm fold allowance) with lap-shoulder cut labels', () => {
    const bundle = generateTshirt(BABY_62_PRESET, envelopeFit, {
      sizeLabel: 'Ребёнок 62 см',
    });

    const back = bundle.pieces.find((p) => p.id === 'back')!;
    const front = bundle.pieces.find((p) => p.id === 'front')!;

    expect(back.foldLine).toBeDefined();
    expect(front.foldLine).toBeDefined();
    expect(back.snapMarkers).toBeUndefined();
    expect(front.snapMarkers).toBeUndefined();
    expect(front.label.cutQuantity).toContain('со сгибом (нахлёст сверху)');
    expect(back.label.cutQuantity).toContain('со сгибом (нахлёст снизу)');

    for (const piece of [back, front]) {
      const foldCutEdges = piece.cutContour.segments.filter((s) => s.edgeType === 'fold');
      expect(foldCutEdges.length).toBeGreaterThanOrEqual(1);
      for (const fe of foldCutEdges) {
        expect(Math.abs(segmentStartPoint(fe).x)).toBeLessThanOrEqual(0.01);
        expect(Math.abs(segmentEndPoint(fe).x)).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it('3. verifies exact isometric reflection (< 0.2 mm) of Front/Back 18 mm armscye extensions and mandatory overlap notches', () => {
    const overlapMm = 18;
    const bundle = generateTshirt(
      BABY_62_PRESET,
      { ...envelopeFit, envelopeOverlapMm: overlapMm },
      { sizeLabel: 'Ребёнок 62 см' },
    );

    const back = bundle.pieces.find((p) => p.id === 'back')!;
    const front = bundle.pieces.find((p) => p.id === 'front')!;

    const backBaseShoulder = back.internalPaths!.find(
      (m) => m.id === 'back-base-shoulder-ref',
    )!.contour.segments[0];
    const frontBaseShoulder = front.internalPaths!.find(
      (m) => m.id === 'front-base-shoulder-ref',
    )!.contour.segments[0];

    const backN = segmentStartPoint(backBaseShoulder);
    const backP = segmentEndPoint(backBaseShoulder);
    const frontN = segmentStartPoint(frontBaseShoulder);
    const frontP = segmentEndPoint(frontBaseShoulder);

    const frontExt = front.seamContour.segments.find(
      (s) => s.label === 'front-armscye-overlap',
    ) as CubicBezierSegment;
    const backExt = back.seamContour.segments.find(
      (s) => s.label === 'back-armscye-overlap',
    ) as CubicBezierSegment;
    const backBaseArm = back.seamContour.segments.find(
      (s) => s.label === 'back-armscye',
    ) as CubicBezierSegment;
    const frontBaseArm = front.seamContour.segments.find(
      (s) => s.label === 'front-armscye',
    ) as CubicBezierSegment;

    // Проверяем по 15 контрольным точкам дуги (0..18 мм): при отражении через линию плеча
    // расширение Полочки (E_f -> P_f) обязано совпасть с верхними 18 мм проймы Спинки (P_b -> Q_b) с точностью < 0.2 мм
    for (let k = 0; k <= 14; k += 1) {
      const distFromP = (overlapMm * k) / 14;
      // На frontExt обход идет от E_f (0) к P_f (overlapMm), поэтому расстояние от P_f = overlapMm - distFromP
      const ptOnFrontExt = pointOnSegmentAtArcDistance(
        frontExt,
        overlapMm - distFromP,
      ).point;
      const mappedOntoBack = reflectPointAcrossShoulderLine(
        ptOnFrontExt,
        frontN,
        frontP,
        backN,
        backP,
      );
      const expectedOnBackArm = pointOnSegmentAtArcDistance(
        backBaseArm,
        distFromP,
      ).point;
      expect(distanceBetween(mappedOntoBack, expectedOnBackArm)).toBeLessThan(0.2);

      // И симметрично: расширение Спинки (E_b -> P_b) совпадает с верхними 18 мм проймы Полочки
      const ptOnBackExt = pointOnSegmentAtArcDistance(
        backExt,
        overlapMm - distFromP,
      ).point;
      const mappedOntoFront = reflectPointAcrossShoulderLine(
        ptOnBackExt,
        backN,
        backP,
        frontN,
        frontP,
      );
      const expectedOnFrontArm = pointOnSegmentAtArcDistance(
        frontBaseArm,
        distFromP,
      ).point;
      expect(distanceBetween(mappedOntoFront, expectedOnFrontArm)).toBeLessThan(0.2);
    }

    // Проверка обязательных надсечек совмещения плеча и границ нахлёста
    expect(front.notches.some((n) => n.label === 'ПЛЕЧО / СОВМЕЩЕНИЕ')).toBe(true);
    expect(front.notches.some((n) => n.label === 'Край спинки')).toBe(true);
    expect(back.notches.some((n) => n.label === 'ПЛЕЧО / СОВМЕЩЕНИЕ')).toBe(true);
    expect(back.notches.some((n) => n.label === 'Край полочки')).toBe(true);
  });

  it('4. preserves sleeve invariance (base armscye and sleeve cap unchanged < 0.5 mm, ease in 0..+3%)', () => {
    const classicFoldBundle = generateTshirt(BABY_62_PRESET, {
      ...BABY_62_FIT,
      shoulderConstruction: 'fold',
    });
    const envBundle = generateTshirt(BABY_62_PRESET, envelopeFit);

    expect(
      Math.abs(
        envBundle.metrics.armscyeTotalMm - classicFoldBundle.metrics.armscyeTotalMm,
      ),
    ).toBeLessThan(0.5);
    expect(
      Math.abs(
        envBundle.metrics.sleeveCapLengthMm -
          classicFoldBundle.metrics.sleeveCapLengthMm,
      ),
    ).toBeLessThan(0.5);
    expect(envBundle.metrics.sleeveCapEaseActualPercent).toBeGreaterThanOrEqual(0.0);
    expect(envBundle.metrics.sleeveCapEaseActualPercent).toBeLessThanOrEqual(3.0);
  });

  it('5. applies 0 mm neckline allowance for Binding vs 7 mm for Neckband and generates 2 separate binding strips', () => {
    const bindingBundle = generateTshirt(BABY_62_PRESET, {
      ...envelopeFit,
      envelopeNeckFinish: 'binding',
      envelopeBindingWidthMm: 32,
    });
    const neckbandBundle = generateTshirt(BABY_62_PRESET, {
      ...envelopeFit,
      envelopeNeckFinish: 'neckband',
    });

    // В обоих вариантах генерируются 5 деталей (Спинка, Полочка, Рукав, Окантовка полочки, Окантовка спинки)
    expect(bindingBundle.pieces.map((p) => p.id)).toEqual([
      'back',
      'front',
      'sleeve',
      'neckband',
      'neckband-back',
    ]);

    for (const pieceId of ['front', 'back'] as const) {
      const bindPiece = bindingBundle.pieces.find((p) => p.id === pieceId)!;
      const bandPiece = neckbandBundle.pieces.find((p) => p.id === pieceId)!;
      const bindNeck = bindPiece.seamContour.segments.find(
        (s) => s.label === `${pieceId}-neck`,
      ) as CubicBezierSegment;
      const bandNeck = bandPiece.seamContour.segments.find(
        (s) => s.label === `${pieceId}-neck`,
      ) as CubicBezierSegment;
      const bindArm = bindPiece.seamContour.segments.find(
        (s) => s.label === `${pieceId}-armscye`,
      ) as CubicBezierSegment;

      // Проверяем отступ контура реза в средних точках горловины (t = 0.25, 0.5, 0.75)
      for (const t of [0.25, 0.5, 0.75]) {
        const dBinding = minDistanceFromPointToContour(
          cubicPointAt(bindNeck, t),
          bindPiece.cutContour,
        );
        expect(dBinding).toBeLessThanOrEqual(0.08);

        const dNeckband = minDistanceFromPointToContour(
          cubicPointAt(bandNeck, t),
          bandPiece.cutContour,
        );
        expect(Math.abs(dNeckband - 7.0)).toBeLessThanOrEqual(0.2);
      }

      // При этом по пройме в режиме Окантовка припуск остается 7 мм
      const dArm = minDistanceFromPointToContour(
        cubicPointAt(bindArm, 0.5),
        bindPiece.cutContour,
      );
      expect(Math.abs(dArm - 7.0)).toBeLessThanOrEqual(0.2);
    }

    // Проверка размеров и надсечек двух отдельных полос окантовки
    const frontStrip = bindingBundle.pieces.find((p) => p.id === 'neckband')!;
    const backStrip = bindingBundle.pieces.find((p) => p.id === 'neckband-back')!;
    expect(Math.abs(frontStrip.cutBoundingBox.height - 32)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(backStrip.cutBoundingBox.height - 32)).toBeLessThanOrEqual(0.1);
    expect(frontStrip.notches[0]?.label).toBe('СЕРЕДИНА ПЕРЕДА');
    expect(backStrip.notches[0]?.label).toBe('СЕРЕДИНА СПИНКИ');

    const expectedFrontStripLen =
      2 * bindingBundle.metrics.neckFrontMm * BABY_62_FIT.neckbandStretchFactor + 20;
    const expectedBackStripLen =
      2 * bindingBundle.metrics.neckBackMm * BABY_62_FIT.neckbandStretchFactor + 20;
    expect(
      Math.abs(frontStrip.cutBoundingBox.width - expectedFrontStripLen),
    ).toBeLessThanOrEqual(0.2);
    expect(
      Math.abs(backStrip.cutBoundingBox.width - expectedBackStripLen),
    ).toBeLessThanOrEqual(0.2);
  });

  it('6. guarantees zero self-intersections and 75°–105° junction angles at E_f, E_b and 90° at center fold', () => {
    for (const finish of ['binding', 'neckband'] as const) {
      const bundle = generateTshirt(BABY_62_PRESET, {
        ...envelopeFit,
        envelopeNeckFinish: finish,
      });

      for (const piece of bundle.pieces) {
        expect(
          hasPolygonSelfIntersections(sampleContourVertices(piece.seamContour, 0.4)),
        ).toBe(false);
        expect(
          hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.4)),
        ).toBe(false);
      }

      for (const pieceId of ['front', 'back'] as const) {
        const piece = bundle.pieces.find((p) => p.id === pieceId)!;
        const neckSeg = piece.seamContour.segments.find(
          (s) => s.label === `${pieceId}-neck`,
        )!;
        const armOvSeg = piece.seamContour.segments.find(
          (s) => s.label === `${pieceId}-armscye-overlap`,
        )!;

        // Угол у сгиба X = 0 строго 90° ± 1°
        const foldAngle = lineAngleBetweenDeg(segmentStartTangent(neckSeg), {
          x: 0,
          y: 1,
        });
        expect(Math.abs(foldAngle - 90)).toBeLessThanOrEqual(1.0);

        // Угол примыкания горловины к продолженной пройме в точке E_f / E_b в пределах 75°..105° (фактически ~90°)
        const eAngle = lineAngleBetweenDeg(
          segmentEndTangent(neckSeg),
          segmentStartTangent(armOvSeg),
        );
        expect(eAngle).toBeGreaterThanOrEqual(75);
        expect(eAngle).toBeLessThanOrEqual(105);
      }
    }
  });

  it('7. verifies head passage (L_front_full + L_back_full >= 420 mm for 400 mm head), zero tight-neck warnings, and 36 mm overlap Truing', () => {
    const bundle = generateTshirt(BABY_62_PRESET, envelopeFit);

    expect(bundle.metrics.envelopeOpenNeckMm).toBeDefined();
    expect(bundle.metrics.envelopeOpenNeckMm!).toBeGreaterThanOrEqual(420);
    expect(
      bundle.metrics.warnings.some((w) => w.includes('узкой для головы')),
    ).toBe(false);

    const truing = buildSeamTruingInspection(bundle);
    expect(truing.allSmooth).toBe(true);
    expect(Math.abs((truing.groups[0].overlapLengthMm ?? 0) - 36)).toBeLessThanOrEqual(0.2);
  });

  it('8. packs all 5 Baby 62 Envelope pieces into <= 4 A4 sheets with Auto-Nest, exports valid A4 PDF & round-trips persistence', async () => {
    const nestPrint = { ...PRINT_DEFAULT, autoNest: true };
    const bundle = generateTshirt(BABY_62_PRESET, envelopeFit, {
      sizeLabel: 'Ребёнок 62 см',
    });

    const packed = packPatternPieces(bundle.pieces, { printOptions: nestPrint });
    const grid = buildTileGrid(packed, nestPrint);

    expect(packed.pieces).toHaveLength(5);
    expect(grid.printableTiles.length).toBeLessThanOrEqual(4);

    // Проверка отсутствия пересечений всех 5 деталей на раскладке
    const worldPolys: PathD[] = packed.pieces.map((p) =>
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

    const pdfRes = await exportPatternPdf({
      canvas: packed,
      printOptions: nestPrint,
      measurements: bundle.measurements,
      fit: bundle.fit,
      metrics: bundle.metrics,
      title: 'Детская футболка (американская пройма)',
      sizeLabel: 'Ребёнок 62 см',
    });
    const doc = await PDFDocument.load(pdfRes.pdfBytes);
    expect(doc.getPageCount()).toBe(1 + grid.printableTiles.length);

    const state = {
      measurements: BABY_62_PRESET,
      fit: envelopeFit,
      printOptions: nestPrint,
      activePreset: 'baby_62' as const,
    };
    expect(parsePersistedState(JSON.stringify(state))).toEqual(state);
    const hash = encodeStateToUrlHash(state);
    expect(decodeStateFromUrlSearch(`?p=${hash}`)).toEqual(state);
  }, 15_000);
});
