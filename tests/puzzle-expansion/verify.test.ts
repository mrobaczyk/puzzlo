import { describe, expect, it } from 'vitest';
import { makeFen } from 'chessops/fen';
import { applyUci, positionFromFen } from '../../src/chess/position';
import { buildCandidateFromExisting } from '../../scripts/puzzle-expansion/audit-existing';
import { deriveThemes, mergeThemes } from '../../scripts/puzzle-expansion/derive-themes';
import { dedupeLines, alternativeDefenses, buildSideLines } from '../../scripts/puzzle-expansion/side-lines';
import { isDrawAnalysis as isDrawingAnalysis, isWinningAnalysis, verifyCandidate } from '../../scripts/puzzle-expansion/verify';
import type { AnalyzeAtFen, MultiPvAnalysis } from '../../scripts/puzzle-expansion/types';
import { puzzles } from '../../src/data/puzzles';

function analysis(move: string, score: number, second?: number, mate?: number): MultiPvAnalysis {
  return {
    fen: 'fen',
    depth: 16,
    pvs: [
      {
        move,
        scoreForMoverCp: mate !== undefined ? Math.sign(mate) * (100_000 - Math.abs(mate)) : score,
        ...(mate !== undefined ? { mateIn: mate } : {}),
        pv: [move],
      },
      ...(second !== undefined
        ? [
            {
              move: 'a2a3',
              scoreForMoverCp: second,
              pv: ['a2a3'],
            },
          ]
        : []),
    ],
  };
}

describe('verification helpers', () => {
  it('checks winning and drawing uniqueness', () => {
    expect(isWinningAnalysis(analysis('d1h5', 0, -500, 3))).toBe(true);
    expect(isWinningAnalysis(analysis('d1h5', 0, 5, 3))).toBe(false);
    expect(isWinningAnalysis(analysis('e2e4', 350, -10))).toBe(true);
    expect(isDrawingAnalysis(analysis('e2e4', 10, -400))).toBe(true);
    expect(isDrawingAnalysis(analysis('e2e4', 60, -400))).toBe(false);
    expect(isDrawingAnalysis(analysis('e2e4', 10, -100))).toBe(false);
  });

  it('verifies a composed winning row using injected engine analysis', async () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const afterBlunder = positionFromFen(startFen);
    applyUci(afterBlunder, 'e2e4');
    const afterFen = makeFen(afterBlunder.toSetup());
    const row = {
      id: 'fake1',
      fen: startFen,
      moves: ['e2e4', 'e7e5'],
      rating: 1000,
      ratingDeviation: 50,
      popularity: 90,
      nbPlays: 100,
      themes: ['fork'],
      matchedThemes: ['fork'],
      gameUrl: 'https://lichess.org/game/abcdefgh/black#1',
    };
    const map = new Map<string, MultiPvAnalysis>([
      [startFen, analysis('d2d4', 10, -300)],
      [afterFen, analysis('e7e5', 0, -600, 1)],
    ]);
    const analyzeAt: AnalyzeAtFen = async (fen) => map.get(fen)!;
    const result = await verifyCandidate(row, analyzeAt, { quick: true });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.goal).toBe('win');
      expect(result.diagnosis).toBe('balanced');
      expect(result.prophylaxisUci).toBe('d2d4');
    }
  });
});

describe('side lines and derived themes', () => {
  it('picks alternative defenses and deduplicates exact sequences', () => {
    expect(
      alternativeDefenses(
        { pvs: [{ move: 'e6d6' }, { move: 'f8g6' }, { move: 'f8g6' }, { move: 'e6f5' }] },
        'e6d6',
      ),
    ).toEqual(['f8g6', 'e6f5']);
    const lines = [
      { id: 'main', moves: ['e7e5'] },
      { id: 'branch-2', moves: ['e7e5'] },
    ];
    expect(
      dedupeLines(
        lines,
        'win',
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        'e2e4',
      ),
    ).toHaveLength(1);
  });

  it('derives only exact structural themes and preserves Lichess themes', () => {
    const puzzle = puzzles.find((item) => item.id === 'I5OkL')!;
    const derived = deriveThemes({
      startFen: puzzle.start.fen,
      blunderUci: puzzle.start.blunderUci,
      lines: puzzle.tree.lines,
      goal: puzzle.goal,
    });
    expect(derived).toContain('promotion');
    expect(derived).not.toContain('quiet move' as never);
    expect(derived).not.toContain('discovered check' as never);
    const merged = mergeThemes(['defensive move', 'promotion'], derived);
    expect(merged.filter((theme) => theme === 'promotion')).toHaveLength(1);
    expect(merged).toContain('defensive move');
  });

  it('builds a verified side line with injected analysis', async () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const mainLine = ['e7e5', 'g1f3', 'b8c6'];
    const position = positionFromFen(startFen);
    applyUci(position, 'e2e4');
    applyUci(position, 'e7e5');
    const fenAfterE4E5 = makeFen(position.toSetup());
    const branchPosition = positionFromFen(fenAfterE4E5);
    applyUci(branchPosition, 'd2d4');
    const fenAfterBranch = makeFen(branchPosition.toSetup());
    const map = new Map<string, MultiPvAnalysis>();
    map.set(fenAfterE4E5, analysis('g1f3', 300, -300));
    const defenseAnalysis = analysis('g1f3', 300, -300);
    defenseAnalysis.pvs.push(
      { move: 'd2d4', scoreForMoverCp: 200, pv: ['d2d4'] },
      { move: 'f1c4', scoreForMoverCp: 100, pv: ['f1c4'] },
    );
    map.set(fenAfterE4E5, defenseAnalysis);
    map.set(fenAfterBranch, analysis('d7d5', 350, -100));
    const analyzeAt: AnalyzeAtFen = async (fen) => {
      const hit = map.get(fen);
      if (hit) return hit;
      return analysis('a2a3', -400, -500);
    };
    const result = await buildSideLines(
      {
        startFen,
        blunderUci: 'e2e4',
        goal: 'win',
        mainLine,
      },
      analyzeAt,
    );
    expect(result.lines[0]!.id).toBe('main');
    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines.some((line) => line.id.startsWith('branch-'))).toBe(true);
  });
});
