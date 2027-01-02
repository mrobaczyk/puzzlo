import type { PuzzleFilters } from './filter-puzzles';

export interface CustomPuzzleSet {
  id: string;
  name: string;
  createdAt: number;
  filters: PuzzleFilters;
}

export const CUSTOM_SETS_STORAGE_KEY = 'puzzlo.customSets';
export const ACTIVE_SET_STORAGE_KEY = 'puzzlo.activeSet';
export const MIN_RATING = 800;
export const MAX_RATING = 2600;

export function defaultPuzzleFilters(): PuzzleFilters {
  return {
    ratingMin: MIN_RATING,
    ratingMax: MAX_RATING,
    goal: 'all',
    themes: [],
    themeMode: 'or',
    excludeCompleted: true,
    pieceCountBuckets: [],
  };
}

export function normalizeFilters(input: Partial<PuzzleFilters> | undefined): PuzzleFilters {
  const defaults = defaultPuzzleFilters();
  const filters = { ...defaults, ...input };
  return {
    ratingMin:
      typeof filters.ratingMin === 'number' && Number.isFinite(filters.ratingMin)
        ? filters.ratingMin
        : defaults.ratingMin,
    ratingMax:
      typeof filters.ratingMax === 'number' && Number.isFinite(filters.ratingMax)
        ? filters.ratingMax
        : defaults.ratingMax,
    goal: filters.goal === 'win' || filters.goal === 'draw' ? filters.goal : 'all',
    themes: Array.isArray(filters.themes)
      ? [...new Set(filters.themes.filter((theme): theme is string => typeof theme === 'string'))]
      : [],
    themeMode: filters.themeMode === 'and' ? 'and' : 'or',
    excludeCompleted: Boolean(filters.excludeCompleted),
    pieceCountBuckets: Array.isArray(filters.pieceCountBuckets)
      ? filters.pieceCountBuckets.filter(
          (bucket): bucket is NonNullable<PuzzleFilters['pieceCountBuckets']>[number] =>
            bucket === '3-5' || bucket === '6-10' || bucket === '11-16' || bucket === '17-32',
        )
      : [],
  };
}

function storageOrUndefined(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function loadCustomSets(storage = storageOrUndefined()): CustomPuzzleSet[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(CUSTOM_SETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is { id: string; name: string; createdAt: number; filters: PuzzleFilters } =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { id?: unknown }).id === 'string' &&
          typeof (item as { name?: unknown }).name === 'string',
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        filters: normalizeFilters(item.filters),
      }));
  } catch {
    return [];
  }
}

export function persistCustomSets(sets: readonly CustomPuzzleSet[], storage = storageOrUndefined()): void {
  if (!storage) return;
  try {
    storage.setItem(CUSTOM_SETS_STORAGE_KEY, JSON.stringify(sets));
  } catch {
    // Ignore storage failures; custom sets stay in memory for the current page.
  }
}

export function createCustomSet(
  name: string,
  filters: PuzzleFilters,
  createdAt = Date.now(),
): CustomPuzzleSet {
  return {
    id: `set-${createdAt}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim(),
    createdAt,
    filters: normalizeFilters(filters),
  };
}

export function loadActiveSet(storage = storageOrUndefined()): PuzzleFilters | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(ACTIVE_SET_STORAGE_KEY);
    if (!raw) return undefined;
    return normalizeFilters(JSON.parse(raw) as Partial<PuzzleFilters>);
  } catch {
    return undefined;
  }
}

export function saveActiveSet(
  filters: PuzzleFilters | undefined,
  storage = storageOrUndefined(),
): void {
  if (!storage) return;
  try {
    if (!filters) storage.removeItem(ACTIVE_SET_STORAGE_KEY);
    else storage.setItem(ACTIVE_SET_STORAGE_KEY, JSON.stringify(normalizeFilters(filters)));
  } catch {
    // Ignore storage failures.
  }
}

export function describeFilters(filters: PuzzleFilters): string {
  const parts: string[] = [`${filters.themeMode.toUpperCase()}`];
  if (filters.themes.length > 0) {
    parts.push(
      filters.themes.length <= 3
        ? filters.themes.join(', ')
        : `${filters.themes.slice(0, 3).join(', ')} +${filters.themes.length - 3}`,
    );
  } else {
    parts.push('all themes');
  }
  if (filters.goal !== 'all') parts.push(filters.goal);
  if (filters.ratingMin !== MIN_RATING || filters.ratingMax !== MAX_RATING) {
    parts.push(`${filters.ratingMin}–${filters.ratingMax}`);
  }
  if (filters.pieceCountBuckets && filters.pieceCountBuckets.length > 0) {
    parts.push(`${filters.pieceCountBuckets.join('/')} pieces`);
  }
  parts.push(filters.excludeCompleted ? 'uncompleted' : 'includes completed');
  return parts.join(' · ');
}
