import { describe, expect, it } from 'vitest';
import { validatePuzzleSet } from '../src/chess/validate-puzzles';
import type { Puzzle } from '../src/domain/puzzle';

const puzzle: Puzzle = {
  id: 'admissibility-test',
  rating: 1000,
  themes: [],
  source: 'handcrafted-demo',
  goal: 'win',
  diagnosis: 'balanced',
  start: {
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    blunderUci: 'e2e4',
  },
  tree: { lines: [{ id: 'line', moves: ['e7e5'] }] },
  prophylaxisUci: 'd2d4',
  hints: [],
  prophylaxisHints: [],
};

describe('puzzle admissibility', () => {
  it('rejects a significant advantage for the solver before the blunder', () => {
    expect(() => validatePuzzleSet([{ ...puzzle, diagnosis: 'black-advantage' }]))
      .toThrow('gives the solver an advantage before the blunder');
    const whiteSolver: Puzzle = {
      ...puzzle,
      diagnosis: 'white-advantage',
      start: {
        fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        blunderUci: 'e7e5',
      },
      tree: { lines: [{ id: 'line', moves: ['g1f3'] }] },
      prophylaxisUci: 'd7d5',
    };
    expect(() => validatePuzzleSet([whiteSolver]))
      .toThrow('gives the solver an advantage before the blunder');
    expect(() => validatePuzzleSet([{ ...whiteSolver, diagnosis: 'black-advantage' }])).not.toThrow();
  });

  it('accepts a balanced position or an advantage for the blundering side', () => {
    expect(() => validatePuzzleSet([puzzle])).not.toThrow();
    expect(() => validatePuzzleSet([{ ...puzzle, diagnosis: 'white-advantage' }])).not.toThrow();
  });
});
