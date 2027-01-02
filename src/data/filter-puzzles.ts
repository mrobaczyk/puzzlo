import type { Puzzle, PuzzleGoal } from '../domain/puzzle';
import { applyUci, positionFromFen } from '../chess/position';

export type PieceCountBucket = '3-5' | '6-10' | '11-16' | '17-32';

export const PIECE_COUNT_BUCKETS: ReadonlyArray<{
  id: PieceCountBucket;
  label: string;
}> = [
  { id: '3-5', label: '3–5' },
  { id: '6-10', label: '6–10' },
  { id: '11-16', label: '11–16' },
  { id: '17-32', label: '17–32' },
];

export interface PuzzleFilters {
  ratingMin: number;
  ratingMax: number;
  goal: PuzzleGoal | 'all';
  themes: string[];
  themeMode: 'and' | 'or';
  excludeCompleted: boolean;
  pieceCountBuckets?: PieceCountBucket[];
}

const pieceCountCache = new WeakMap<Puzzle, number>();

export function pieceCountAfterBlunder(puzzle: Puzzle): number {
  const cached = pieceCountCache.get(puzzle);
  if (cached !== undefined) return cached;
  const position = positionFromFen(puzzle.start.fen);
  applyUci(position, puzzle.start.blunderUci);
  const count = position.board.occupied.size();
  pieceCountCache.set(puzzle, count);
  return count;
}

export function pieceCountBucketForCount(count: number): PieceCountBucket {
  if (count <= 5) return '3-5';
  if (count <= 10) return '6-10';
  if (count <= 16) return '11-16';
  return '17-32';
}

export function pieceCountBucketForPuzzle(puzzle: Puzzle): PieceCountBucket {
  return pieceCountBucketForCount(pieceCountAfterBlunder(puzzle));
}

export function filterPuzzles(
  source: Puzzle[],
  filters: PuzzleFilters,
  completedIds: ReadonlySet<string>,
): Puzzle[] {
  return source.filter((puzzle) => {
    if (puzzle.rating < filters.ratingMin || puzzle.rating > filters.ratingMax) return false;
    if (filters.goal !== 'all' && puzzle.goal !== filters.goal) return false;
    if (filters.excludeCompleted && completedIds.has(puzzle.id)) return false;
    if (
      filters.pieceCountBuckets &&
      filters.pieceCountBuckets.length > 0 &&
      !filters.pieceCountBuckets.includes(pieceCountBucketForPuzzle(puzzle))
    ) {
      return false;
    }

    if (filters.themes.length === 0) return true;
    return filters.themeMode === 'and'
      ? filters.themes.every((theme) => puzzle.themes.includes(theme))
      : filters.themes.some((theme) => puzzle.themes.includes(theme));
  });
}

export function chooseRandomPuzzle(source: Puzzle[], excludedId?: string): Puzzle | undefined {
  const candidates = source.filter((puzzle) => puzzle.id !== excludedId);
  const pool = candidates.length > 0 ? candidates : source;
  if (pool.length === 0) return undefined;
  return pool[Math.floor(Math.random() * pool.length)];
}
