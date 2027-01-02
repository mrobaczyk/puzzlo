import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import type { Puzzle } from '../domain/puzzle';
import { applyUci, positionFromFen } from './position';

export interface VariationLineLike {
  id: string;
  moves: readonly string[];
}

function isCoveredBy(longer: readonly string[], shorter: readonly string[]): boolean {
  const memo = new Map<string, boolean>();

  const visit = (longIndex: number, shortIndex: number): boolean => {
    const key = `${longIndex}:${shortIndex}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let result: boolean;
    if (longIndex === longer.length) {
      result = shortIndex === shorter.length;
    } else if (shortIndex === shorter.length) {
      const remaining = longer.length - longIndex;
      result = remaining % 2 === 0 && longIndex % 2 === 1;
    } else if (longer[longIndex] === shorter[shortIndex]) {
      result = visit(longIndex + 1, shortIndex + 1);
    } else if (longIndex % 2 === 1 && longIndex + 1 < longer.length) {
      result = visit(longIndex + 2, shortIndex);
    } else {
      result = false;
    }

    memo.set(key, result);
    return result;
  };

  return visit(0, 0);
}

/**
 * Drops variations that only repeat a continuation from a longer line after an
 * optional opponent interposition plus the solver's reply. The longer line is
 * kept because it contains every solver move from the shorter one.
 */
export function pruneInterpositionDuplicates<T extends VariationLineLike>(
  lines: readonly T[],
): T[] {
  return lines.filter((line, index) => {
    return !lines.some((other, otherIndex) => {
      if (otherIndex === index) return false;
      if (!isCoveredBy(other.moves, line.moves)) return false;
      const identical = isCoveredBy(line.moves, other.moves);
      return !identical || otherIndex < index;
    });
  });
}

export function finalMoveSan(puzzle: Puzzle, moves: readonly string[]): string | undefined {
  const lastMove = moves.at(-1);
  if (!lastMove) return undefined;
  const move = parseUci(lastMove);
  if (!move) return undefined;
  const position = positionFromFen(puzzle.start.fen);
  applyUci(position, puzzle.start.blunderUci);
  for (const priorMove of moves.slice(0, -1)) applyUci(position, priorMove);
  return makeSan(position, move);
}

export function finalMatingMoveSan(
  puzzle: Puzzle,
  moves: readonly string[],
): string | undefined {
  const san = finalMoveSan(puzzle, moves);
  if (san === undefined) return undefined;
  const position = positionFromFen(puzzle.start.fen);
  applyUci(position, puzzle.start.blunderUci);
  for (const move of moves) applyUci(position, move);
  return position.isCheckmate() ? san : undefined;
}

/**
 * Drops variations whose solver-move sequence is already covered by another
 * variation (equal or a prefix of a longer line). Different opponent replies
 * are not enough to keep a separate line when the player has to find the same
 * moves again. Only UCI moves are compared, so check/checkmate status is
 * intentionally ignored (the same solver move may give check in one line and
 * not in another).
 */
export function pruneDuplicateSolverSequences<T extends VariationLineLike>(
  lines: readonly T[],
): T[] {
  const solverSequences = lines.map((line) =>
    line.moves.filter((_, moveIndex) => moveIndex % 2 === 0),
  );
  return lines.filter((_, index) => {
    const sequence = solverSequences[index]!;
    return !solverSequences.some((other, otherIndex) => {
      if (otherIndex === index || other.length < sequence.length) return false;
      const isPrefix = sequence.every((move, moveIndex) => other[moveIndex] === move);
      if (!isPrefix) return false;
      return other.length > sequence.length || otherIndex < index;
    });
  });
}

export function pruneRepeatedFinalMoves<T extends VariationLineLike>(
  lines: readonly T[],
  finalKey: (line: T) => string | undefined,
): T[] {
  const longestByKey = new Map<string, number>();
  for (const [index, line] of lines.entries()) {
    const key = finalKey(line);
    if (key === undefined) continue;
    const existingIndex = longestByKey.get(key);
    if (
      existingIndex === undefined ||
      line.moves.length > (lines[existingIndex]?.moves.length ?? 0)
    ) {
      longestByKey.set(key, index);
    }
  }
  const keep = new Set(longestByKey.values());
  return lines.filter((line, index) => {
    const key = finalKey(line);
    return key === undefined || keep.has(index);
  });
}
