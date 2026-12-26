import { describe, expect, it } from 'vitest';
import { applyUci, positionFromFen } from '../src/chess/position';
import { validatePuzzleSet } from '../src/chess/validate-puzzles';
import { puzzles } from '../src/data/puzzles';

describe('demo puzzle set', () => {
  it('contains five locally bundled tasks with legal moves', () => {
    expect(puzzles).toHaveLength(5);
    expect(() => validatePuzzleSet(puzzles)).not.toThrow();
  });

  it('ends winning lines in checkmate and drawn lines with insufficient material', () => {
    for (const puzzle of puzzles) {
      for (const line of puzzle.tree.lines) {
        const position = positionFromFen(puzzle.start.fen);
        applyUci(position, puzzle.start.blunderUci);
        for (const move of line.moves) applyUci(position, move);
        if (puzzle.goal === 'win') {
          expect(position.isCheckmate(), `${puzzle.id}/${line.id}`).toBe(true);
        } else {
          expect(position.isInsufficientMaterial(), `${puzzle.id}/${line.id}`).toBe(true);
        }
      }
    }
  });

  it('uses unique IDs and provides a hint for every task', () => {
    expect(new Set(puzzles.map((puzzle) => puzzle.id)).size).toBe(puzzles.length);
    expect(
      puzzles.every((puzzle) => puzzle.hints.length > 0 && puzzle.prophylaxisHints.length > 0),
    ).toBe(true);
  });
});
