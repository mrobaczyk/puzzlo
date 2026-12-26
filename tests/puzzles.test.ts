import { describe, expect, it } from 'vitest';
import { lichessLink } from '../src/chess/lichess-link';
import { applyUci, positionFromFen } from '../src/chess/position';
import { validatePuzzleSet } from '../src/chess/validate-puzzles';
import { puzzles } from '../src/data/puzzles';

describe('demo puzzle set', () => {
  it('contains six locally bundled tasks with legal moves', () => {
    expect(puzzles).toHaveLength(6);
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

  it('links to the post-blunder position with the last move in the PGN', () => {
    const puzzle = puzzles[0]!;
    const link = lichessLink(puzzle);
    const pgn = decodeURIComponent(new URL(link.href).pathname.split('/').pop() ?? '');
    const blackPuzzle = puzzles[1]!;
    const blackPgn = decodeURIComponent(
      new URL(lichessLink(blackPuzzle).href).pathname.split('/').pop() ?? '',
    );

    expect(link.label).toBe('Analyze position on Lichess');
    expect(pgn).toContain(`[FEN "${puzzle.start.fen}"]`);
    expect(pgn).toContain('2. g4 *');
    expect(blackPgn).toContain('3... Nf6 *');
  });

  it('links the game position to its source at the blunder', () => {
    const puzzle = puzzles.find((item) => item.id === 'lichess-1cjjGGx0-29')!;
    expect(lichessLink(puzzle).href).toBe('https://lichess.org/1cjjGGx0#57');
    expect(puzzle.tree.lines.map((line) => line.moves)).toEqual([
      ['c3c2', 'c1c2', 'd4a1'],
      ['c3c2', 'b1a2', 'd4b2'],
    ]);
  });
});
