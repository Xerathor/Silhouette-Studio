import { describe, expect, it } from 'vitest';
import {
  sampleContourVertices,
  segmentStartTangent,
} from '../src/core/geometry/bezier';
import {
  computeConstrainedHandleVec,
  countActiveCurveOverrides,
  inverseRotateVector,
  normalizeOverrideKey,
} from '../src/core/geometry/curveOverrides';
import {
  hasPolygonSelfIntersections,
  lineAngleBetweenDeg,
} from '../src/core/geometry/math';
import { rotatePatternPiece } from '../src/core/geometry/transform';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { buildSeamTruingInspection } from '../src/core/patterns/tshirt/truing';
import type { CubicBezierSegment, Segment } from '../src/core/types';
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

function findCubic(segments: Segment[], label: string): CubicBezierSegment {
  const seg = segments.find((s) => s.label === label);
  if (!seg || seg.kind !== 'cubic') {
    throw new Error(`Expected cubic segment ${label}`);
  }
  return seg;
}

describe('Stage 8.1 (v1.4): Interactive Live Bezier Curve Handles & Cascading Recalculation', () => {
  it('1. locks dragged C1/C2 handles strictly to 90° seam/fold tangents by default and unlocks free angle with Shift', () => {
    const baseBundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const front = baseBundle.pieces.find((p) => p.id === 'front')!;
    const frontNeck = findCubic(front.seamContour.segments, 'front-neck');
    const frontArm = findCubic(front.seamContour.segments, 'front-armscye');

    // Пытаемся утащить C1 горловины переда наискосок вверх-вправо (x=+95, y=-40) БЕЗ Shift:
    // умная фиксация 90° обязана удержать dy === 0 (строго перпендикулярно линии сгиба X=0!)
    const lockedNeckC1 = computeConstrainedHandleVec(
      { x: 95, y: -40 },
      frontNeck,
      'c1',
      false,
    );
    expect(Math.abs(lockedNeckC1.y)).toBeLessThanOrEqual(0.01);
    expect(lockedNeckC1.x).toBeCloseTo(95, 1);

    // С зажатым Shift / свободным режимом (freeAngle = true) произвольный угол разрешен,
    // а при приближении ближе ±6° к лучу 90° мягкий магнит аккуратно выравнивает угол в 90°
    const freeNeckC1 = computeConstrainedHandleVec(
      { x: 80, y: -25 },
      frontNeck,
      'c1',
      true,
      { magneticSnapDeg: 6 },
    );
    expect(freeNeckC1.y).toBeCloseTo(-25, 1);
    expect(freeNeckC1.x).toBeCloseTo(80, 1);

    const magnetSnappedNeckC1 = computeConstrainedHandleVec(
      { x: 85, y: -4 }, // ~2.7° от горизонтального луча 90° -> примагничивается в dy = 0!
      frontNeck,
      'c1',
      true,
      { magneticSnapDeg: 6 },
    );
    expect(Math.abs(magnetSnappedNeckC1.y)).toBeLessThanOrEqual(0.01);
    expect(magnetSnappedNeckC1.x).toBeCloseTo(85, 1);

    // Перетаскиваем C1 и C2 проймы переда в режиме 90° lock -> виртуальная проверка швов Truing подтверждает 180° ± 2.5°!
    const lockedArmC1 = computeConstrainedHandleVec(
      { x: -55, y: 150 },
      frontArm,
      'c1',
      false,
    );
    const lockedArmC2 = computeConstrainedHandleVec(
      { x: -115, y: -30 },
      frontArm,
      'c2',
      false,
    );

    const editedBundle = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      curveOverrides: {
        'front-neck': { c1Vec: lockedNeckC1 },
        'front-armscye': { c1Vec: lockedArmC1, c2Vec: lockedArmC2 },
      },
    });

    const editedFront = editedBundle.pieces.find((p) => p.id === 'front')!;
    const editedNeck = findCubic(editedFront.seamContour.segments, 'front-neck');
    expect(
      Math.abs(lineAngleBetweenDeg(segmentStartTangent(editedNeck), { x: 0, y: 1 }) - 90),
    ).toBeLessThanOrEqual(0.5);

    const truing = buildSeamTruingInspection(editedBundle);
    expect(truing.allSmooth).toBe(true);
  });

  it('2. cascades neckline & armscye Bezier edits immediately into Neckband length, Sleeve cap height, and coupled Fitted side seams', () => {
    const base = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);

    // 1) Выгибаем рычаг C1 горловины переда шире (делаем более квадратный/лодочный низ выреза):
    // периметр шва горловины увеличивается -> деталь Бейки мгновенно удлиняется пропорционально К=0.85!
    const front = base.pieces.find((p) => p.id === 'front')!;
    const baseFrontNeck = findCubic(front.seamContour.segments, 'front-neck');
    const widerNeckC1 = computeConstrainedHandleVec(
      { x: 112, y: 0 },
      baseFrontNeck,
      'c1',
      false,
    );

    const neckEdited = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      curveOverrides: {
        'front-neck': { c1Vec: widerNeckC1 },
      },
    });
    expect(neckEdited.metrics.totalNeckMm).toBeGreaterThan(base.metrics.totalNeckMm + 4);
    const neckbandPiece = neckEdited.pieces.find((p) => p.id === 'neckband')!;
    expect(
      Math.abs(
        neckbandPiece.boundingBox.width -
          neckEdited.metrics.totalNeckMm * MY_SIZE_FIT.neckbandStretchFactor,
      ),
    ).toBeLessThanOrEqual(0.2);

    // 2) Углубляем рычаг C2 проймы переда внутрь (глубже выхват проймы -> длина проймы растет):
    // солвер оката рукава мгновенно пересчитывает высоту оката H и удерживает целевую посадку 1.5% ± 0.5%!
    const baseFrontArm = findCubic(front.seamContour.segments, 'front-armscye');
    const deeperArmC2 = computeConstrainedHandleVec(
      { x: -175, y: 0 },
      baseFrontArm,
      'c2',
      false,
    );

    const armEdited = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      curveOverrides: {
        'front-armscye': { c2Vec: deeperArmC2 },
      },
    });
    expect(armEdited.metrics.armscyeTotalMm).toBeGreaterThan(base.metrics.armscyeTotalMm + 5);
    expect(armEdited.metrics.sleeveCapHeightMm).toBeGreaterThan(
      base.metrics.sleeveCapHeightMm + 2,
    );
    expect(
      Math.abs(
        armEdited.metrics.sleeveCapEaseActualPercent - MY_SIZE_FIT.sleeveCapEasePercent,
      ),
    ).toBeLessThanOrEqual(0.5);

    // 3) Прямая правка кривой самого оката рукава обновляет фактическую посадку оката и контур реза без самопересечений
    const sleeveEdited = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      curveOverrides: {
        'sleeve-cap-front-lower': { c2Vec: { x: -95, y: -5 } },
      },
    });
    const slvPiece = sleeveEdited.pieces.find((p) => p.id === 'sleeve')!;
    expect(
      hasPolygonSelfIntersections(sampleContourVertices(slvPiece.cutContour, 0.5)),
    ).toBe(false);
    expect(sleeveEdited.metrics.sleeveCapLengthMm).not.toBeCloseTo(
      base.metrics.sleeveCapLengthMm,
      1,
    );

    // 4) В приталенном силуэте правка бокового шва синхронно меняет и Спинку, и Полочку (Δ длины = 0.00 мм)
    const sideKey = normalizeOverrideKey('front-side')!;
    expect(sideKey).toBe('body-side');
    expect(normalizeOverrideKey('back-side')).toBe('body-side');

    const fittedEdited = generateTshirt(MY_SIZE_PRESET, {
      ...MY_SIZE_FIT,
      silhouetteMode: 'fitted',
      curveOverrides: {
        [sideKey]: { c1Vec: { x: -35, y: 180 } },
      },
    });
    expect(
      Math.abs(fittedEdited.metrics.sideBackMm - fittedEdited.metrics.sideFrontMm),
    ).toBeLessThanOrEqual(0.01);
  });

  it('3. maps mouse drag vectors accurately on rotated Auto-Nested pieces and round-trips/resets overrides in persistence', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const back = bundle.pieces.find((p) => p.id === 'back')!;
    const origArm = findCubic(back.seamContour.segments, 'back-armscye');
    const origVec = {
      x: origArm.c1.x - origArm.p0.x,
      y: origArm.c1.y - origArm.p0.y,
    };

    for (const deg of [0, 90, 180, 270] as const) {
      const rotated = rotatePatternPiece(back, deg);
      const rotArm = findCubic(rotated.seamContour.segments, 'back-armscye');
      const worldVec = {
        x: rotArm.c1.x - rotArm.p0.x,
        y: rotArm.c1.y - rotArm.p0.y,
      };
      const recovered = inverseRotateVector(worldVec, deg);
      expect(recovered.x).toBeCloseTo(origVec.x, 4);
      expect(recovered.y).toBeCloseTo(origVec.y, 4);
    }

    const fitWithOverrides = {
      ...MY_SIZE_FIT,
      curveOverrides: {
        'front-neck': { c1Vec: { x: 88.5, y: 0 } },
        'back-armscye': { c1Vec: { x: -42, y: 110 }, c2Vec: { x: -75, y: -6 } },
      },
    };
    expect(countActiveCurveOverrides(fitWithOverrides.curveOverrides)).toBe(3);

    const state = {
      measurements: MY_SIZE_PRESET,
      fit: fitWithOverrides,
      printOptions: PRINT_DEFAULT,
      activePreset: 'custom' as const,
    };
    const fromStorage = parsePersistedState(JSON.stringify(state));
    expect(fromStorage?.fit.curveOverrides).toEqual(fitWithOverrides.curveOverrides);

    const token = encodeStateToUrlHash(state);
    const fromUrl = decodeStateFromUrlSearch(`?p=${token}`);
    expect(fromUrl?.fit.curveOverrides).toEqual(fitWithOverrides.curveOverrides);

    // После сброса curveOverrides === undefined геометрия совпадает с исходной до 0.001 мм
    const resetBundle = generateTshirt(MY_SIZE_PRESET, {
      ...fitWithOverrides,
      curveOverrides: undefined,
    });
    expect(countActiveCurveOverrides(resetBundle.fit.curveOverrides)).toBe(0);
    expect(resetBundle.metrics.totalNeckMm).toBeCloseTo(bundle.metrics.totalNeckMm, 4);
    expect(resetBundle.metrics.armscyeTotalMm).toBeCloseTo(bundle.metrics.armscyeTotalMm, 4);
  });
});
