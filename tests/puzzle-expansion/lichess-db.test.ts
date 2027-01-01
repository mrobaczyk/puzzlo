import { describe, expect, it } from 'vitest';
import { hasLegalPrefix, parseLichessRow } from '../../scripts/puzzle-expansion/lichess-db';
import { isGenericOnly, normalizeTheme } from '../../scripts/puzzle-expansion/themes';

describe('Lichess database parsing', () => {
  it('parses a row and extracts the theme list', () => {
    const row = parseLichessRow(
      '0FAkv,rnb2r1k/ppRpNQpp/1b5n/4P1N1/8/8/Pq1BK1PP/5B1R b - - 0 15,h6f7 g5f7 f8f7 c7c8 b6d8 c8d8 f7f8 d8f8,1193,76,100,2544,backRankMate mate mateIn4 middlegame veryLong,https://lichess.org/game/oItR6ubz/black#30,Opening',
    );
    expect(row?.id).toBe('0FAkv');
    expect(row?.moves).toHaveLength(8);
    expect(row?.themes).toContain('backRankMate');
    expect(row && hasLegalPrefix(row)).toBe(true);
  });

  it('normalizes camelCase themes and maps mate', () => {
    expect(normalizeTheme('backRankMate')).toBe('back rank mate');
    expect(normalizeTheme('veryLong')).toBe('very long');
    expect(normalizeTheme('mate')).toBe('checkmate');
    expect(normalizeTheme('mateIn5')).toBe('mate in 5');
    expect(normalizeTheme('underPromotion')).toBe('underpromotion');
  });

  it('detects puzzles without a specific tactical motif', () => {
    expect(isGenericOnly(['endgame', 'short', 'mateIn5'])).toBe(true);
    expect(isGenericOnly(['fork', 'endgame'])).toBe(false);
    expect(isGenericOnly([])).toBe(false);
  });
});
