import type { Puzzle } from '../../src/domain/puzzle';
import type { CandidateRow } from './types';

const HINTS = ['themes', 'moveKind', 'pieceType', 'piece', 'goal'] as const;
const PROPHYLAXIS_HINTS = ['pieceType', 'piece', 'goal', 'moveKind'] as const;

export function buildCandidateFromExisting(puzzle: Puzzle): CandidateRow {
  const line = puzzle.tree.lines[0]?.moves ?? [];
  return {
    id: puzzle.id,
    fen: puzzle.start.fen,
    moves: [puzzle.start.blunderUci, ...line],
    rating: puzzle.rating,
    ratingDeviation: 0,
    popularity: 100,
    nbPlays: 0,
    themes: [...puzzle.themes],
    matchedThemes: [...puzzle.themes],
    gameUrl: puzzle.sourceGameUrl ?? '',
  };
}

export function existingHintDefaults(): {
  hints: Puzzle['hints'];
  prophylaxisHints: Puzzle['prophylaxisHints'];
} {
  return {
    hints: [...HINTS],
    prophylaxisHints: [...PROPHYLAXIS_HINTS],
  };
}
