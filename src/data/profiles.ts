import type { PrintOptions, TshirtFitOptions, TshirtMeasurements } from '../core/types';
import { parsePersistedState, type PersistedAppState } from './persistence';

export const PROFILES_STORAGE_KEY = 'silhouette-studio-profiles-v1';

export interface SavedPatternProfile {
  id: string;
  name: string;
  updatedAt: string;
  measurements: TshirtMeasurements;
  fit: TshirtFitOptions;
  printOptions: PrintOptions;
}

export interface ProfilesExportBundle {
  app: 'silhouette-studio';
  version: 1;
  exportedAt: string;
  profiles: SavedPatternProfile[];
}

function makeProfileId(): string {
  return `prof-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function parseProfilesListJson(raw: string | null): SavedPatternProfile[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const list: unknown[] = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { profiles?: unknown[] }).profiles)
        ? (parsed as { profiles: unknown[] }).profiles
        : [parsed];

    const valid: SavedPatternProfile[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const state = parsePersistedState(JSON.stringify(rec));
      if (!state) continue;

      const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
      const name = rawName.length > 0 ? rawName.slice(0, 60) : 'Импортированный профиль';
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : makeProfileId();
      const updatedAt =
        typeof rec.updatedAt === 'string' && rec.updatedAt.trim()
          ? rec.updatedAt
          : new Date().toISOString().slice(0, 10);

      valid.push({
        id,
        name,
        updatedAt,
        measurements: state.measurements,
        fit: state.fit,
        printOptions: state.printOptions,
      });
    }
    return valid;
  } catch {
    return [];
  }
}

export function upsertProfile(
  existing: SavedPatternProfile[],
  name: string,
  state: Pick<PersistedAppState, 'measurements' | 'fit' | 'printOptions'>,
): SavedPatternProfile[] {
  const cleanName = name.trim() || `Профиль ${existing.length + 1}`;
  const today = new Date().toISOString().slice(0, 10);
  const matchIdx = existing.findIndex(
    (p) => p.name.toLowerCase() === cleanName.toLowerCase(),
  );

  if (matchIdx >= 0) {
    const updated = [...existing];
    updated[matchIdx] = {
      ...updated[matchIdx],
      name: cleanName,
      updatedAt: today,
      measurements: { ...state.measurements },
      fit: { ...state.fit },
      printOptions: { ...state.printOptions },
    };
    return updated;
  }

  return [
    {
      id: makeProfileId(),
      name: cleanName,
      updatedAt: today,
      measurements: { ...state.measurements },
      fit: { ...state.fit },
      printOptions: { ...state.printOptions },
    },
    ...existing,
  ];
}

export function mergeImportedProfiles(
  existing: SavedPatternProfile[],
  imported: SavedPatternProfile[],
): SavedPatternProfile[] {
  let result = [...existing];
  for (const prof of imported) {
    result = upsertProfile(result, prof.name, prof);
  }
  return result;
}

export function serializeProfilesForExport(
  profiles: SavedPatternProfile[],
  currentFallback?: {
    name: string;
    state: Pick<PersistedAppState, 'measurements' | 'fit' | 'printOptions'>;
  },
): string {
  const effectiveProfiles =
    profiles.length > 0
      ? profiles
      : currentFallback
        ? upsertProfile([], currentFallback.name, currentFallback.state)
        : [];

  const bundle: ProfilesExportBundle = {
    app: 'silhouette-studio',
    version: 1,
    exportedAt: new Date().toISOString(),
    profiles: effectiveProfiles,
  };
  return JSON.stringify(bundle, null, 2);
}
