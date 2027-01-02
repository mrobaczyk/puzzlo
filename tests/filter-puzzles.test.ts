import { describe, expect, it } from 'vitest';
import { filterPuzzles } from '../src/data/filter-puzzles';
import { puzzles } from '../src/data/puzzles';

describe('filterPuzzles', () => {
  it('filters by rating, goal, and combined themes', () => {
    const result = filterPuzzles(
      puzzles,
      {
        ratingMin: 842,
        ratingMax: 842,
        goal: 'win',
        themes: ['checkmate', 'boden mate'],
        themeMode: 'and',
        excludeCompleted: false,
      },
      new Set(),
    );

    expect(result.map((puzzle) => puzzle.id)).toEqual(['VGmF0']);
  });

  it('supports OR theme matching and excludes completed IDs', () => {
    const result = filterPuzzles(
      puzzles,
      {
        ratingMin: 0,
        ratingMax: 3000,
        goal: 'all',
        themes: ['checkmate', 'fork'],
        themeMode: 'or',
        excludeCompleted: true,
      },
      new Set(['VGmF0']),
    );

    expect(result.some((puzzle) => puzzle.id === 'VGmF0')).toBe(false);
    expect(result.length).toBeGreaterThan(0);
  });
});
