import { sanitizeCurveOverrides } from '../core/geometry/curveOverrides';
import type {
  EnvelopeNeckFinish,
  FabricPresetId,
  NecklineShape,
  PrintOptions,
  ShoulderConstruction,
  SilhouetteMode,
  SleeveStyle,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../core/types';
import { FIT_DEFAULT, PRINT_DEFAULT, XXXL_DEFAULT } from './presets';

export const STORAGE_KEY = 'silhouette-studio-mvp-state-v5';

export type ActivePreset = 'xxxl' | 'my_size' | 'baby_62' | 'custom';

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
    if (isFiniteNumber(m.backHalfWidth) && m.backHalfWidth > 0) {
      measurements.backHalfWidth = m.backHalfWidth;
    }
    if (isFiniteNumber(m.chestHalfWidth) && m.chestHalfWidth > 0) {
      measurements.chestHalfWidth = m.chestHalfWidth;
    }
    if (isFiniteNumber(m.wrist) && m.wrist > 0) {
      measurements.wrist = m.wrist;
    }
    if (isFiniteNumber(m.headCircumference) && m.headCircumference > 0) {
      measurements.headCircumference = m.headCircumference;
    }

    const printOptions: PrintOptions = {
      ...PRINT_DEFAULT,
      ...pickNumbers(PRINT_DEFAULT, p),
      includeSeamAllowance:
        typeof p.includeSeamAllowance === 'boolean' ? p.includeSeamAllowance : PRINT_DEFAULT.includeSeamAllowance,
      showA4Grid: typeof p.showA4Grid === 'boolean' ? p.showA4Grid : PRINT_DEFAULT.showA4Grid,
    };
    if (typeof p.autoNest === 'boolean') {
      printOptions.autoNest = p.autoNest;
    }

    const preset = parsed.activePreset;
    const activePreset: ActivePreset =
      preset === 'xxxl' ||
      preset === 'my_size' ||
      preset === 'baby_62' ||
      preset === 'custom'
        ? preset
        : 'custom';

    const mergedFit: TshirtFitOptions = {
      ...FIT_DEFAULT,
      ...pickNumbers(FIT_DEFAULT, f),
    };
    const sil = f.silhouetteMode;
    if (sil === 'straight' || sil === 'a_line' || sil === 'fitted') {
      mergedFit.silhouetteMode = sil as SilhouetteMode;
    }
    const fab = f.fabricPreset;
    if (
      fab === 'kulirka_lycra' ||
      fab === 'kulirka_cotton' ||
      fab === 'footer_2thread' ||
      fab === 'interlock' ||
      fab === 'baby_cotton' ||
      fab === 'custom'
    ) {
      mergedFit.fabricPreset = fab as FabricPresetId;
    }
    const cleanOverrides = sanitizeCurveOverrides(f.curveOverrides);
    if (cleanOverrides) {
      mergedFit.curveOverrides = cleanOverrides;
    }
    if (
      f.necklineShape === 'crew' ||
      f.necklineShape === 'v_neck' ||
      f.necklineShape === 'boat'
    ) {
      mergedFit.necklineShape = f.necklineShape as NecklineShape;
    }
    if (
      f.sleeveStyle === 'short' ||
      f.sleeveStyle === 'three_quarter' ||
      f.sleeveStyle === 'long_cuff'
    ) {
      mergedFit.sleeveStyle = f.sleeveStyle as SleeveStyle;
    }
    if (isFiniteNumber(f.cuffFinishedHeight) && f.cuffFinishedHeight > 0) {
      mergedFit.cuffFinishedHeight = f.cuffFinishedHeight;
    }
    if (typeof f.chestPocket === 'boolean') {
      mergedFit.chestPocket = f.chestPocket;
    }
    if (isFiniteNumber(f.sideSlitHeightMm) && f.sideSlitHeightMm >= 0) {
      mergedFit.sideSlitHeightMm = f.sideSlitHeightMm;
    }
    if (isFiniteNumber(f.bustDartDepthMm) && f.bustDartDepthMm >= 0) {
      mergedFit.bustDartDepthMm = f.bustDartDepthMm;
    }
    if (
      f.shoulderConstruction === 'fold' ||
      f.shoulderConstruction === 'left_shoulder_snaps' ||
      f.shoulderConstruction === 'envelope'
    ) {
      mergedFit.shoulderConstruction = f.shoulderConstruction as ShoulderConstruction;
    }
    if (isFiniteNumber(f.envelopeOverlapMm) && f.envelopeOverlapMm > 0) {
      mergedFit.envelopeOverlapMm = f.envelopeOverlapMm;
    }
    if (
      f.envelopeNeckFinish === 'binding' ||
      f.envelopeNeckFinish === 'neckband'
    ) {
      mergedFit.envelopeNeckFinish = f.envelopeNeckFinish as EnvelopeNeckFinish;
    }
    if (isFiniteNumber(f.envelopeBindingWidthMm) && f.envelopeBindingWidthMm > 0) {
      mergedFit.envelopeBindingWidthMm = f.envelopeBindingWidthMm;
    }

    return {
      measurements,
      fit: mergedFit,
      printOptions,
      activePreset,
    };
  } catch {
    return null;
  }
}

/**
 * Кодирует текущие параметры выкройки в компактную URL-строку (?p=...) для шеринга ссылкой без бэкенда.
 */
export function encodeStateToUrlHash(state: PersistedAppState): string {
  const json = JSON.stringify(state);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return encodeURIComponent(btoa(bin));
}

export function decodeStateFromUrlSearch(search: string): PersistedAppState | null {
  try {
    const params = new URLSearchParams(search);
    const encoded = params.get('p');
    if (!encoded) return null;
    const bin = atob(decodeURIComponent(encoded));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return parsePersistedState(json);
  } catch {
    return null;
  }
}
