import { describe, expect, it } from 'vitest';
import { selectCandidates } from '../../scripts/puzzle-expansion/candidates';
import type { LichessPuzzleRow } from '../../scripts/puzzle-expansion/types';

const base: LichessPuzzleRow = {
  id: 'abcde',
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves: ['e2e4', 'e7e5'],
  rating: 1500,
  ratingDeviation: 80,
  popularity: 95,
  nbPlays: 1000,
  themes: ['fork'],
  gameUrl: 'https://lichess.org/game/abcdefgh/black#1',
};

describe('candidate selection', () => {
  it('filters rating, deviation, line length and illegal moves', async () => {
    const rows: LichessPuzzleRow[] = [
      base,
      { ...base, id: 'lowrt', rating: 400 },
      { ...base, id: 'highd', ratingDeviation: 200 },
      { ...base, id: 'badmv', moves: ['e2e5', 'e7e5'] },
      { ...base, id: 'evenline', moves: ['e2e4', 'e7e5', 'g1f3'] },
    ];
    const result = await selectCandidates(rows, {
      quotaPerTheme: 10,
      genericQuota: 10,
      ratingMin: 800,
      ratingMax: 2600,
    });
    expect(result.candidates.map((row) => row.id)).toEqual(['abcde']);
    expect(result.themeCounts.fork).toBeGreaterThan(0);
  });

  it('keeps a separate generic-only quota and deduplicates by id', async () => {
    const rows: LichessPuzzleRow[] = [
      { ...base, id: 'gen01', themes: ['endgame', 'short', 'mateIn2'] },
      { ...base, id: 'gen01', themes: ['endgame', 'short', 'mateIn2'] },
      { ...base, id: 'tac01', themes: ['fork', 'pick'] },
    ];
    const result = await selectCandidates(rows, {
      quotaPerTheme: 4,
      genericQuota: 4,
      ratingMin: 800,
      ratingMax: 2600,
    });
    expect(result.candidates.filter((row) => row.id === 'gen01')).toHaveLength(1);
    expect(result.candidates.some((row) => row.id === 'gen01')).toBe(true);
    expect(result.candidates.some((row) => row.id === 'tac01')).toBe(true);
  });
});
