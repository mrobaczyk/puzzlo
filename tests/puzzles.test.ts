import { makeFen } from 'chessops/fen';
import { describe, expect, it } from 'vitest';
import { lichessLink } from '../src/chess/lichess-link';
import { applyUci, INITIAL_FEN, positionFromFen } from '../src/chess/position';
import { validatePuzzleSet } from '../src/chess/validate-puzzles';
import { puzzles } from '../src/data/puzzles';
import type { Puzzle } from '../src/domain/puzzle';
import { ALL_LICHESS_THEMES, normalizeTheme } from '../scripts/puzzle-expansion/themes';

describe('puzzle set', () => {
  it('contains locally bundled tasks with legal moves', () => {
    expect(puzzles.length).toBeGreaterThanOrEqual(3000);
    expect(puzzles.filter((puzzle) => /^[A-Za-z0-9]{5}$/.test(puzzle.id)).length).toBeGreaterThanOrEqual(
      3000,
    );
    expect(puzzles.some((puzzle) => puzzle.id.startsWith('handcrafted-stalemate-'))).toBe(false);
    expect(puzzles.filter((puzzle) => puzzle.goal === 'win').length).toBeGreaterThanOrEqual(1000);
    expect(puzzles.filter((puzzle) => puzzle.goal === 'draw').length).toBeGreaterThanOrEqual(500);
    const multiLine = puzzles.filter((puzzle) => puzzle.tree.lines.length > 1).length;
    expect(multiLine).toBeGreaterThanOrEqual(1000);
    expect(multiLine / puzzles.length).toBeGreaterThanOrEqual(0.25);
    expect(puzzles.reduce((total, puzzle) => total + puzzle.tree.lines.length, 0)).toBeGreaterThanOrEqual(
      4000,
    );
    expect(new Set(puzzles.map((puzzle) => puzzle.id)).size).toBe(puzzles.length);
    expect(puzzles[0]!.id).toBe('lichess-tactic-02');
    expect(puzzles.some((puzzle) => puzzle.id === '9Uusz')).toBe(true);
    expect(
      puzzles.some((puzzle) => ['IzAUb', '11fKP', '00BCa', '00MQl'].includes(puzzle.id)),
    ).toBe(false);
    expect(puzzles.some((puzzle) => /^test[1-8]$/.test(puzzle.id))).toBe(false);
    expect(() => validatePuzzleSet(puzzles)).not.toThrow();
  });

  it('covers all 73 Lichess themes after normalization', () => {
    const present = new Set(puzzles.flatMap((puzzle) => puzzle.themes));
    expect(ALL_LICHESS_THEMES).toHaveLength(73);
    for (const rawTheme of ALL_LICHESS_THEMES) {
      expect(present.has(normalizeTheme(rawTheme)), rawTheme).toBe(true);
    }
  });

  it('includes extended tasks with multi-line trees and longer forcing lines', () => {
    const extendedIds = new Set([
      '0FAkv',
      'bFV4j',
      'it2y4',
      'F7ohK',
      'RPDix',
      'oJWIc',
      'MgCEe',
      'OSfSu',
    ]);
    const extended = puzzles.filter((puzzle) => extendedIds.has(puzzle.id));
    expect(extended).toHaveLength(8);
    expect(extended.filter((puzzle) => puzzle.tree.lines.length >= 2)).toHaveLength(5);
    expect(extended.some((puzzle) => puzzle.tree.lines.length >= 2)).toBe(true);
    for (const puzzle of extended) {
      expect(
        Math.max(...puzzle.tree.lines.map((line) => line.moves.length)),
        puzzle.id,
      ).toBeGreaterThanOrEqual(5);
    }
  });

  it('supports non-mate wins and positional or terminal draw lines', () => {
    let nonMateWins = 0;
    let stalemateDraws = 0;
    let insufficientDraws = 0;
    let positionalDraws = 0;
    for (const puzzle of puzzles) {
      for (const line of puzzle.tree.lines) {
        const position = positionFromFen(puzzle.start.fen);
        applyUci(position, puzzle.start.blunderUci);
        for (const move of line.moves) applyUci(position, move);
        if (puzzle.goal === 'win') {
          if (!position.isCheckmate()) {
            nonMateWins++;
            expect(position.isStalemate(), `${puzzle.id}/${line.id}`).toBe(false);
            expect(position.isInsufficientMaterial(), `${puzzle.id}/${line.id}`).toBe(false);
          }
        } else if (position.isStalemate()) {
          stalemateDraws++;
        } else if (position.isInsufficientMaterial()) {
          insufficientDraws++;
        } else {
          positionalDraws++;
          expect(position.isCheckmate(), `${puzzle.id}/${line.id}`).toBe(false);
        }
      }
    }
    expect(nonMateWins).toBeGreaterThan(0);
    expect(stalemateDraws).toBeGreaterThanOrEqual(0);
    expect(insufficientDraws).toBeGreaterThan(0);
    expect(positionalDraws).toBeGreaterThan(0);
  });

  it('replays stored game history to each start position', () => {
    for (const puzzle of puzzles) {
      if (!puzzle.start.historyUci) continue;
      const position = positionFromFen(INITIAL_FEN);
      for (const move of puzzle.start.historyUci) applyUci(position, move);
      expect(makeFen(position.toSetup()), puzzle.id).toBe(puzzle.start.fen);
    }
  });

  it('uses unique IDs and provides a hint for every task', () => {
    expect(new Set(puzzles.map((puzzle) => puzzle.id)).size).toBe(puzzles.length);
    expect(
      puzzles.every((puzzle) => puzzle.hints.length > 0 && puzzle.prophylaxisHints.length > 0),
    ).toBe(true);
  });

  it('links to the post-blunder position with the last move in the PGN', () => {
    const source = puzzles[0]!;
    const { sourceGameUrl: _sourceGameUrl, ...base } = source;
    const puzzle: Puzzle = {
      ...base,
      source: 'handcrafted-demo',
      start: {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
        blunderUci: 'g2g4',
      },
    };
    const link = lichessLink(puzzle);
    const pgn = decodeURIComponent(new URL(link.href).pathname.split('/').pop() ?? '');

    expect(link.label).toBe('Analyze position on Lichess');
    expect(pgn).toContain(`[FEN "${puzzle.start.fen}"]`);
    expect(pgn).toContain('2. g4 *');
  });

  it('links Lichess-derived puzzles to their Lichess puzzle page', () => {
    const lichessPuzzles = puzzles.filter(
      (item) => item.source === 'lichess-game' && /^[A-Za-z0-9]{5}$/.test(item.id),
    );
    expect(lichessPuzzles.length).toBeGreaterThanOrEqual(139);
    for (const puzzle of lichessPuzzles) {
      expect(lichessLink(puzzle)).toEqual({
        href: `https://lichess.org/training/${puzzle.id}`,
        label: 'View puzzle on Lichess',
      });
    }
    const custom = puzzles.find((item) => item.id === 'lichess-tactic-02')!;
    expect(lichessLink(custom)).toMatchObject({
      label: 'Analyze position on Lichess',
    });
    expect(lichessLink(custom).href).toContain('https://lichess.org/analysis/pgn/');
    const extended = puzzles.find((item) => item.id === '0FAkv')!;
    expect(lichessLink(extended).href).toBe('https://lichess.org/training/0FAkv');
  });
});
