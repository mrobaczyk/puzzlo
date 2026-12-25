import type { Puzzle, PuzzleGoal } from '../domain/puzzle';

export interface PuzzleFilters {
  ratingMin: number;
  ratingMax: number;
  goal: PuzzleGoal | 'all';
  themes: string[];
  themeMode: 'and' | 'or';
  excludeCompleted: boolean;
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
