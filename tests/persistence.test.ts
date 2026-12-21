import { describe, expect, it } from 'vitest';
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

describe('localStorage persistence (parsePersistedState)', () => {
  it('does not resurrect manual armscyeDepth after it was switched off or XXXL preset was chosen', () => {
    // JSON.stringify отбрасывает undefined — именно так сохраняется снятая галочка «Ручная глубина проймы»
    const saved = JSON.stringify({
      measurements: { ...XXXL_DEFAULT, armscyeDepth: undefined },
      fit: FIT_DEFAULT,
      printOptions: PRINT_DEFAULT,
      activePreset: 'xxxl',
    });
    const restored = parsePersistedState(saved);
    expect(restored).not.toBeNull();
    expect(restored!.measurements.armscyeDepth).toBeUndefined();
    expect(restored!.measurements).toEqual(XXXL_DEFAULT);
    expect(restored!.activePreset).toBe('xxxl');
  });

  it('keeps manual armscyeDepth and all personal measurements when they were saved', () => {
    const saved = JSON.stringify({
      measurements: MY_SIZE_PRESET,
      fit: { ...FIT_DEFAULT, seamAllowance: 7 },
      printOptions: { ...PRINT_DEFAULT, includeSeamAllowance: false },
      activePreset: 'my_size',
    });
    const restored = parsePersistedState(saved)!;
    expect(restored.measurements).toEqual(MY_SIZE_PRESET);
    expect(restored.fit.seamAllowance).toBe(7);
    expect(restored.printOptions.includeSeamAllowance).toBe(false);
  });

  it('rejects corrupted or non-numeric data instead of crashing the app', () => {
    expect(parsePersistedState(null)).toBeNull();
    expect(parsePersistedState('{not json')).toBeNull();
    expect(parsePersistedState(JSON.stringify({ measurements: { chest: 'abc' } }))).toBeNull();

    const partial = parsePersistedState(
      JSON.stringify({
        measurements: { chest: 1300, waist: 'bad', hip: null },
        fit: { chestEase: 80, seamAllowance: 'x' },
        printOptions: { marginMm: 12 },
        activePreset: 'hacker',
      }),
    )!;
    expect(partial.measurements.chest).toBe(1300);
    expect(partial.measurements.waist).toBe(XXXL_DEFAULT.waist);
    expect(partial.measurements.hip).toBe(XXXL_DEFAULT.hip);
    expect(partial.fit.seamAllowance).toBe(FIT_DEFAULT.seamAllowance);
    expect(partial.printOptions.marginMm).toBe(12);
    expect(partial.activePreset).toBe('custom');
  });

  it('round-trips full pattern state cleanly through URL share query (?p=...)', () => {
    const original = {
      measurements: MY_SIZE_PRESET,
      fit: MY_SIZE_FIT,
      printOptions: PRINT_DEFAULT,
      activePreset: 'my_size' as const,
    };
    const token = encodeStateToUrlHash(original);
    const decoded = decodeStateFromUrlSearch(`?p=${token}`);
    expect(decoded).toEqual(original);
  });
});
