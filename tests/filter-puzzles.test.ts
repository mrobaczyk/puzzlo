import { describe, expect, it } from 'vitest';
import { filterPuzzles } from '../src/data/filter-puzzles';
import { puzzles } from '../src/data/puzzles';

describe('filterPuzzles', () => {
  it('filters by rating, goal, and combined themes', () => {
    const result = filterPuzzles(
      puzzles,
      {
        ratingMin: 1300,
        ratingMax: 1300,
        goal: 'win',
        themes: ['checkmate', 'back rank mate'],
        themeMode: 'and',
        excludeCompleted: false,
      },
      new Set(),
    );

    expect(result.map((puzzle) => puzzle.id)).toEqual(['lichess-tactic-02']);
  });

  it('supports OR theme matching and excludes completed IDs', () => {
    const result = filterPuzzles(
      puzzles,
      {
        ratingMin: 0,
        ratingMax: 3000,
        goal: 'all',
        themes: ['king attack', 'check'],
        themeMode: 'or',
        excludeCompleted: true,
      },
      new Set(['lichess-tactic-02']),
    );

    expect(result.some((puzzle) => puzzle.id === 'lichess-tactic-02')).toBe(false);
    expect(result.length).toBeGreaterThan(0);
  });
});
