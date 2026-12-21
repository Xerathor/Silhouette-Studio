import { describe, expect, it } from 'vitest';
import {
  sampleContourVertices,
  segmentEndTangent,
  segmentStartTangent,
  toBezierInstance,
} from '../src/core/geometry/bezier';
import {
  hasPolygonSelfIntersections,
  lineAngleBetweenDeg,
} from '../src/core/geometry/math';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import {
  measurementsMmToTsotshlCm,
  solveTsotshlShoulderArcs,
  tsotshlCmToMeasurementsMm,
} from '../src/core/patterns/tshirt/tsotshl';
import type { CubicBezierSegment, Segment } from '../src/core/types';
import {
  decodeStateFromUrlSearch,
  encodeStateToUrlHash,
  parsePersistedState,
} from '../src/data/persistence';
import {
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from '../src/data/presets';
import {
  mergeImportedProfiles,
  parseProfilesListJson,
  serializeProfilesForExport,
  upsertProfile,
} from '../src/data/profiles';

function getSeg(segments: Segment[], label: string): Segment {
  const found = segments.find((s) => s.label === label);
  if (!found) throw new Error(`Missing segment ${label}`);
  return found;
}

describe('Stage 6 (v1.2): Native 1990s TSOTSHL Input Mode & Pattern Profiles Manager', () => {
  it('1. converts MY_SIZE_PRESET and XXXL_DEFAULT bidirectionally between CAD mm and 1990s TSOTSHL cm without drift', () => {
    // Прямой перевод личного размера (из записей портного 90-х) в см и обратно в мм
    const cm = measurementsMmToTsotshlCm(MY_SIZE_PRESET, MY_SIZE_FIT, { dts2: 44 });
    expect(cm.sg3).toBe(66);
    expect(cm.st).toBe(61);
    expect(cm.sb).toBe(75);
    expect(cm.ssh).toBe(20);
    expect(cm.shp).toBeCloseTo(16.0, 1);
    expect(cm.dts2).toBe(44);
    expect(cm.vpk).toBeCloseTo(46.0, 1);
    expect(cm.op).toBe(48);
    expect(cm.di).toBe(80);
    expect(cm.dr).toBe(30);
    expect(cm.vprz).toBe(27);

    const roundTrip = tsotshlCmToMeasurementsMm(cm);
    expect(roundTrip.exactShoulderArc).toBe(true);
    expect(roundTrip.measurements.chest).toBe(MY_SIZE_PRESET.chest);
    expect(roundTrip.measurements.waist).toBe(MY_SIZE_PRESET.waist);
    expect(roundTrip.measurements.hip).toBe(MY_SIZE_PRESET.hip);
    expect(roundTrip.measurements.neck).toBe(MY_SIZE_PRESET.neck);
    expect(Math.abs(roundTrip.measurements.shoulderWidth - MY_SIZE_PRESET.shoulderWidth)).toBeLessThanOrEqual(2);
    expect(Math.abs(roundTrip.measurements.shoulderSlope - MY_SIZE_PRESET.shoulderSlope)).toBeLessThanOrEqual(1);
    expect(roundTrip.measurements.garmentLength).toBe(MY_SIZE_PRESET.garmentLength);
    expect(roundTrip.measurements.bicep).toBe(MY_SIZE_PRESET.bicep);
    expect(roundTrip.measurements.sleeveLength).toBe(MY_SIZE_PRESET.sleeveLength);
    expect(roundTrip.measurements.armscyeDepth).toBe(MY_SIZE_PRESET.armscyeDepth);
    expect(roundTrip.recommendedFrontHemDropMm).toBe(MY_SIZE_FIT.frontHemDrop);

    // Проверка эталонного XXXL_DEFAULT (без ручной глубины проймы)
    const xxxlCm = measurementsMmToTsotshlCm(XXXL_DEFAULT, FIT_DEFAULT);
    expect(xxxlCm.vprz).toBeUndefined();
    const xxxlBack = tsotshlCmToMeasurementsMm(xxxlCm);
    expect(xxxlBack.exactShoulderArc).toBe(true);
    expect(xxxlBack.measurements.armscyeDepth).toBeUndefined();
    expect(xxxlBack.measurements.chest).toBe(XXXL_DEFAULT.chest);
    expect(Math.abs(xxxlBack.measurements.shoulderWidth - XXXL_DEFAULT.shoulderWidth)).toBeLessThanOrEqual(2);

    // Граничный случай: несовместные дуги циркуля безопасно откатываются без NaN
    const fallbackArc = solveTsotshlShoulderArcs(20, 14, 44, 25);
    expect(fallbackArc.exactIntersection).toBe(false);
    expect(Number.isFinite(fallbackArc.shoulderWidthMm)).toBe(true);
    expect(fallbackArc.shoulderSlopeMm).toBe(45);
  });

  it('2. shapes Back and Front armscye curves directly from Шс (backHalfWidth) and ШгII (chestHalfWidth) while preserving 90° angles and sleeve ease', () => {
    const baseBundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const shapedBundle = generateTshirt(
      {
        ...MY_SIZE_PRESET,
        backHalfWidth: 215, // Шс = 21.5 см
        chestHalfWidth: 195, // ШгII = 19.5 см (глубже вырез проймы спереди)
      },
      MY_SIZE_FIT,
    );

    const baseFront = baseBundle.pieces.find((p) => p.id === 'front')!;
    const shapedFront = shapedBundle.pieces.find((p) => p.id === 'front')!;
    const shapedBack = shapedBundle.pieces.find((p) => p.id === 'back')!;

    const baseFrontArm = getSeg(baseFront.seamContour.segments, 'front-armscye') as CubicBezierSegment;
    const shapedFrontArm = getSeg(shapedFront.seamContour.segments, 'front-armscye') as CubicBezierSegment;
    const shapedBackArm = getSeg(shapedBack.seamContour.segments, 'back-armscye') as CubicBezierSegment;

    const baseFrontMid = toBezierInstance(baseFrontArm).get(0.5);
    const shapedFrontMid = toBezierInstance(shapedFrontArm).get(0.5);
    const shapedBackMid = toBezierInstance(shapedBackArm).get(0.5);

    // При заданном узком ШгII = 19.5 см средняя точка проймы переда уходит глубже к центру, чем у базовой и чем у спинки (Шс = 21.5 см)
    expect(shapedFrontMid.x).toBeLessThan(baseFrontMid.x - 5);
    expect(shapedFrontMid.x).toBeLessThan(shapedBackMid.x - 10);

    // Проверка сохранения углов 90° у плечевой точки SP и бокового шва Arm_side + отсутствия самопересечений
    for (const [piece, prefix] of [
      [shapedBack, 'back'],
      [shapedFront, 'front'],
    ] as const) {
      const shoulder = getSeg(piece.seamContour.segments, `${prefix}-shoulder`);
      const arm = getSeg(piece.seamContour.segments, `${prefix}-armscye`);
      const side = getSeg(piece.seamContour.segments, `${prefix}-side`);

      expect(
        Math.abs(lineAngleBetweenDeg(segmentEndTangent(shoulder), segmentStartTangent(arm)) - 90),
      ).toBeLessThanOrEqual(2.0);
      expect(
        Math.abs(lineAngleBetweenDeg(segmentEndTangent(arm), segmentStartTangent(side)) - 90),
      ).toBeLessThanOrEqual(2.0);

      expect(hasPolygonSelfIntersections(sampleContourVertices(piece.seamContour, 0.5))).toBe(false);
      expect(hasPolygonSelfIntersections(sampleContourVertices(piece.cutContour, 0.5))).toBe(false);
    }

    // Окат рукава автоматически подстраивается под новую длину проймы с точностью ±0.5%
    expect(
      Math.abs(shapedBundle.metrics.sleeveCapEaseActualPercent - MY_SIZE_FIT.sleeveCapEasePercent),
    ).toBeLessThanOrEqual(0.5);
  });

  it('3. manages named measurement profiles (upsert, case-insensitive update, JSON bundle export/import, URL & storage persistence)', () => {
    const customMeasurements = {
      ...MY_SIZE_PRESET,
      backHalfWidth: 225,
      chestHalfWidth: 210,
    };

    // 1. Создание и обновление карточек профилей
    let list = upsertProfile([], 'Жена — кулирка', {
      measurements: customMeasurements,
      fit: MY_SIZE_FIT,
      printOptions: PRINT_DEFAULT,
    });
    expect(list).toHaveLength(1);
    expect(list[0].measurements.backHalfWidth).toBe(225);
    expect(list[0].measurements.chestHalfWidth).toBe(210);

    list = upsertProfile(list, 'База XXXL ТЗ', {
      measurements: XXXL_DEFAULT,
      fit: FIT_DEFAULT,
      printOptions: PRINT_DEFAULT,
    });
    expect(list).toHaveLength(2);

    // Обновление существующего профиля без дублирования (регистронезависимо)
    const firstId = list[1].id;
    list = upsertProfile(list, 'жена — кулирка', {
      measurements: { ...customMeasurements, garmentLength: 820 },
      fit: MY_SIZE_FIT,
      printOptions: PRINT_DEFAULT,
    });
    expect(list).toHaveLength(2);
    const updatedWife = list.find((p) => p.id === firstId)!;
    expect(updatedWife.measurements.garmentLength).toBe(820);

    // 2. Сериализация в .json и обратный импорт + слияние
    const exportedJson = serializeProfilesForExport(list);
    const parsedBundle = parseProfilesListJson(exportedJson);
    expect(parsedBundle).toHaveLength(2);
    expect(
      parsedBundle.find((p) => p.name.toLowerCase().includes('жена'))?.measurements.chestHalfWidth,
    ).toBe(210);

    const merged = mergeImportedProfiles(
      [list[0]],
      parsedBundle,
    );
    expect(merged).toHaveLength(2);

    // Защита от битого JSON
    expect(parseProfilesListJson('{corrupted')).toEqual([]);
    expect(parseProfilesListJson(null)).toEqual([]);

    // 3. Сохранение Шс / ШгII в localStorage и URL-ссылке (?p=...)
    const state = {
      measurements: customMeasurements,
      fit: MY_SIZE_FIT,
      printOptions: PRINT_DEFAULT,
      activePreset: 'custom' as const,
    };
    const persisted = parsePersistedState(JSON.stringify(state));
    expect(persisted?.measurements.backHalfWidth).toBe(225);
    expect(persisted?.measurements.chestHalfWidth).toBe(210);

    const token = encodeStateToUrlHash(state);
    const fromUrl = decodeStateFromUrlSearch(`?p=${token}`);
    expect(fromUrl?.measurements.backHalfWidth).toBe(225);
    expect(fromUrl?.measurements.chestHalfWidth).toBe(210);
  });

  it('4. emits automatic yellow warning when neckline seam perimeter drops below max(520 mm, neck + 80 mm)', () => {
    // При вводе реального Ош = 400 мм и малом расширении горловины (15 мм, как на рубашке с застежкой)
    // периметр шва падает ниже 520 мм -> программа обязана выдать предупреждение о тесном вырезе
    const tightBundle = generateTshirt(MY_SIZE_PRESET, {
      ...FIT_DEFAULT,
      neckWidthExtra: 15,
      frontNeckDepth: 75,
    });
    expect(tightBundle.metrics.totalNeckMm).toBeLessThan(520);
    expect(
      tightBundle.metrics.warnings.some((w) =>
        w.includes('Периметр шва горловины') && w.includes('520 мм'),
      ),
    ).toBe(true);

    // При широкой шее Ош = 480 мм порог поднимается до Ош + 80 = 560 мм
    const wideNeckTight = generateTshirt(
      { ...XXXL_DEFAULT, neck: 480 },
      { ...FIT_DEFAULT, neckWidthExtra: 20, frontNeckDepth: 85 },
    );
    expect(wideNeckTight.metrics.totalNeckMm).toBeLessThan(560);
    expect(
      wideNeckTight.metrics.warnings.some((w) => w.includes('560 мм')),
    ).toBe(true);
  });
});
