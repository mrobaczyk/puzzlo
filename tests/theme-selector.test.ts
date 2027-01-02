import { describe, expect, it } from 'vitest';
import { PIECE_COUNT_BUCKETS, filterPuzzles } from '../src/data/filter-puzzles';
import { puzzles } from '../src/data/puzzles';
import { allGroupedThemes, THEME_GROUPS } from '../src/data/theme-groups';
import {
  ACTIVE_SET_STORAGE_KEY,
  CUSTOM_SETS_STORAGE_KEY,
  defaultPuzzleFilters,
  loadActiveSet,
  loadCustomSets,
  normalizeFilters,
  persistCustomSets,
  saveActiveSet,
} from '../src/data/custom-sets';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe('theme selector data', () => {
  it('groups all puzzle themes into Lichess-style categories', () => {
    const grouped = allGroupedThemes();
    const present = new Set(puzzles.flatMap((puzzle) => puzzle.themes));
    expect(new Set(grouped).size).toBe(73);
    expect(new Set(grouped)).toEqual(present);
    expect(THEME_GROUPS.map((group) => group.id)).toEqual([
      'phases',
      'motifs',
      'advanced',
      'mates',
      'mate-themes',
      'special-moves',
      'goals',
      'lengths',
      'origin',
    ]);
  });

  it('filters by OR/AND themes and piece-count buckets', () => {
    const base = { ...defaultPuzzleFilters(), excludeCompleted: false };
    const forkOnly = filterPuzzles(
      puzzles,
      { ...base, themes: ['fork'], themeMode: 'or' },
      new Set(),
    );
    const forkAndPin = filterPuzzles(
      puzzles,
      { ...base, themes: ['fork', 'pin'], themeMode: 'and' },
      new Set(),
    );
    expect(forkOnly.length).toBeGreaterThan(forkAndPin.length);
    expect(forkOnly.every((puzzle) => puzzle.themes.includes('fork'))).toBe(true);
    expect(
      forkAndPin.every(
        (puzzle) => puzzle.themes.includes('fork') && puzzle.themes.includes('pin'),
      ),
    ).toBe(true);

    const buckets = PIECE_COUNT_BUCKETS.map((bucket) =>
      filterPuzzles(
        puzzles,
        { ...base, pieceCountBuckets: [bucket.id] },
        new Set(),
      ),
    );
    expect(buckets.every((bucket) => bucket.length > 0)).toBe(true);
    expect(buckets.reduce((total, bucket) => total + bucket.length, 0)).toBe(puzzles.length);
  });

  it('counts pieces in the puzzle start position for bucket filters', () => {
    const puzzle = puzzles.find((item) => item.id === 'zUEZB');
    expect(puzzle).toBeTruthy();
    const base = { ...defaultPuzzleFilters(), excludeCompleted: false };
    const small = filterPuzzles(
      puzzles,
      { ...base, pieceCountBuckets: ['3-5'] },
      new Set(),
    );
    expect(small.some((item) => item.id === 'zUEZB')).toBe(false);
    const sixToTen = filterPuzzles(
      puzzles,
      { ...base, pieceCountBuckets: ['6-10'] },
      new Set(),
    );
    expect(sixToTen.some((item) => item.id === 'zUEZB')).toBe(true);
  });

  it('persists custom sets and the active set', () => {
    const storage = memoryStorage();
    const filters = normalizeFilters({
      themes: ['fork', 'pin'],
      themeMode: 'and',
      pieceCountBuckets: ['11-16'],
      excludeCompleted: false,
    });
    expect(filters.themes).toEqual(['fork', 'pin']);
    expect(filters.themeMode).toBe('and');

    persistCustomSets(
      [{ id: 'set-1', name: 'Fork + pin', createdAt: 1, filters }],
      storage,
    );
    expect(storage.getItem(CUSTOM_SETS_STORAGE_KEY)).toContain('Fork + pin');
    const loaded = loadCustomSets(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]!.filters).toEqual(filters);

    saveActiveSet(filters, storage);
    expect(storage.getItem(ACTIVE_SET_STORAGE_KEY)).toContain('"themeMode":"and"');
    expect(loadActiveSet(storage)).toEqual(filters);
    saveActiveSet(undefined, storage);
    expect(loadActiveSet(storage)).toBeUndefined();
  });
});
