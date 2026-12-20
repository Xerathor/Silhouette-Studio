import type { PrintOptions, TshirtFitOptions, TshirtMeasurements } from '../core/types';
import { FIT_DEFAULT, PRINT_DEFAULT, XXXL_DEFAULT } from './presets';

export const STORAGE_KEY = 'silhouette-studio-mvp-state-v2';

export type ActivePreset = 'xxxl' | 'my_size' | 'custom';

export interface PersistedAppState {
  measurements: TshirtMeasurements;
  fit: TshirtFitOptions;
  printOptions: PrintOptions;
  activePreset: ActivePreset;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Берёт из сохранённого объекта только конечные числовые поля, известные в `base`. */
function pickNumbers<T extends object>(base: T, raw: unknown): Partial<T> {
  const out: Partial<T> = {};
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const key of Object.keys(base) as Array<keyof T & string>) {
    if (isFiniteNumber(src[key])) {
      (out as Record<string, unknown>)[key] = src[key];
    }
  }
  return out;
}

/**
 * Разбирает сохранённое состояние из localStorage.
 * База для мерок — XXXL_DEFAULT (без armscyeDepth), чтобы отключённая
 * «Ручная глубина проймы» не возвращалась после перезагрузки страницы.
 */
export function parsePersistedState(raw: string | null): PersistedAppState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const m = parsed.measurements as Record<string, unknown> | undefined;
    const f = parsed.fit as Record<string, unknown> | undefined;
    const p = parsed.printOptions as Record<string, unknown> | undefined;
    if (!m || !isFiniteNumber(m.chest) || !f || !isFiniteNumber(f.chestEase) || !p || !isFiniteNumber(p.marginMm)) {
      return null;
    }

    const measurements: TshirtMeasurements = {
      ...XXXL_DEFAULT,
      ...pickNumbers(XXXL_DEFAULT, m),
    };
    if (isFiniteNumber(m.armscyeDepth) && m.armscyeDepth > 0) {
      measurements.armscyeDepth = m.armscyeDepth;
    }

    const printOptions: PrintOptions = {
      ...PRINT_DEFAULT,
      ...pickNumbers(PRINT_DEFAULT, p),
      includeSeamAllowance:
        typeof p.includeSeamAllowance === 'boolean' ? p.includeSeamAllowance : PRINT_DEFAULT.includeSeamAllowance,
      showA4Grid: typeof p.showA4Grid === 'boolean' ? p.showA4Grid : PRINT_DEFAULT.showA4Grid,
    };

    const preset = parsed.activePreset;
    const activePreset: ActivePreset =
      preset === 'xxxl' || preset === 'my_size' || preset === 'custom' ? preset : 'custom';

    return {
      measurements,
      fit: { ...FIT_DEFAULT, ...pickNumbers(FIT_DEFAULT, f) },
      printOptions,
      activePreset,
    };
  } catch {
    return null;
  }
}
