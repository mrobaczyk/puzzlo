import type { Puzzle } from '../domain/puzzle';
import { applyUci, positionFromFen } from './position';

export function validatePuzzleSet(puzzles: Puzzle[]): void {
  const ids = new Set<string>();
  for (const puzzle of puzzles) {
    if (ids.has(puzzle.id)) throw new Error(`Duplicate puzzle ID: ${puzzle.id}`);
    ids.add(puzzle.id);
    if (puzzle.tree.lines.length === 0) throw new Error(`Puzzle ${puzzle.id} has no variations`);

    const beforeBlunder = positionFromFen(puzzle.start.fen);
    const blunderingSide = beforeBlunder.turn;
    const solvingSide = blunderingSide === 'white' ? 'black' : 'white';
    if (
      (solvingSide === 'white' && puzzle.diagnosis === 'white-advantage') ||
      (solvingSide === 'black' && puzzle.diagnosis === 'black-advantage')
    ) {
      throw new Error(`Puzzle ${puzzle.id} gives the solver an advantage before the blunder`);
    }
    applyUci(beforeBlunder, puzzle.start.blunderUci);

    for (const line of puzzle.tree.lines) {
      if (line.moves.length === 0) throw new Error(`Puzzle ${puzzle.id} has an empty variation`);
      const position = beforeBlunder.clone();
      for (const [index, move] of line.moves.entries()) {
        const expectedSide = index % 2 === 0 ? solvingSide : blunderingSide;
        if (position.turn !== expectedSide) {
          throw new Error(`Invalid move order in variation ${line.id}`);
        }
        applyUci(position, move);
      }
    }

    const defense = positionFromFen(puzzle.start.fen);
    applyUci(defense, puzzle.prophylaxisUci);
  }
}
