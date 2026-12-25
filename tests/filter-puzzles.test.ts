import { describe, expect, it } from 'vitest';
import { filterPuzzles } from '../src/data/filter-puzzles';
import { puzzles } from '../src/data/puzzles';

describe('filterPuzzles', () => {
  it('filters by rating, goal, and combined themes', () => {
    const result = filterPuzzles(
      puzzles,
      {
        ratingMin: 800,
        ratingMax: 1300,
        goal: 'win',
        themes: ['checkmate', 'king attack'],
        themeMode: 'and',
        excludeCompleted: false,
      },
      new Set(),
    );

    expect(result.map((puzzle) => puzzle.id)).toEqual([
      'demo-scholars-mate',
      'demo-tactic-one',
    ]);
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
      new Set(['demo-scholars-mate']),
    );

    expect(result.some((puzzle) => puzzle.id === 'demo-scholars-mate')).toBe(false);
    expect(result.length).toBeGreaterThan(0);
  });

  it('returns the local draw demo for the draw goal', () => {
    const result = filterPuzzles(
      puzzles,
      {
        ratingMin: 0,
        ratingMax: 3000,
        goal: 'draw',
        themes: [],
        themeMode: 'or',
        excludeCompleted: false,
      },
      new Set(),
    );

    expect(result.map((puzzle) => puzzle.id)).toEqual(['demo-bare-kings']);
  });
});
