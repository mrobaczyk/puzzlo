import { describe, expect, it } from 'vitest';
import { applyUci, positionFromFen } from '../src/chess/position';
import { validatePuzzleSet } from '../src/chess/validate-puzzles';
import { puzzles } from '../src/data/puzzles';
import {
  isTestPuzzle,
  testPuzzleForPath,
  testPuzzleUrlPath,
  testPuzzles,
} from '../src/data/test-puzzles';
import type { Puzzle } from '../src/domain/puzzle';

function finalPosition(puzzle: Puzzle, lineIndex: number) {
  const position = positionFromFen(puzzle.start.fen);
  applyUci(position, puzzle.start.blunderUci);
  for (const move of puzzle.tree.lines[lineIndex]?.moves ?? []) applyUci(position, move);
  return position;
}

describe('hidden test puzzles', () => {
  it('keeps valid test puzzles outside the normal corpus and routes them by path', () => {
    expect(testPuzzles.length).toBeGreaterThanOrEqual(6);
    expect(() => validatePuzzleSet(testPuzzles)).not.toThrow();
    expect(new Set(testPuzzles.map((item) => item.id)).size).toBe(testPuzzles.length);
    expect(puzzles.some((item) => isTestPuzzle(item))).toBe(false);
    for (const [index, puzzle] of testPuzzles.entries()) {
      expect(isTestPuzzle(puzzle)).toBe(true);
      expect(testPuzzleForPath(testPuzzleUrlPath(index))).toBe(puzzle);
    }
    expect(testPuzzleForPath('/test1')).toBe(testPuzzles[0]);
    expect(testPuzzleForPath('/puzzlo/test3')).toBe(testPuzzles[2]);
    expect(testPuzzleForPath('/nope')).toBeUndefined();
  });

  it('covers stalemate, mate, promotions, insufficient material, and odd long history', () => {
    const byId = new Map(testPuzzles.map((item) => [item.id, item]));
    const stalemate = byId.get('test1')!;
    const mate = byId.get('test2')!;
    const promotionBlunder = byId.get('test3')!;
    const promotionSolution = byId.get('test4')!;
    const insufficient = byId.get('test5')!;
    const oddHistory = byId.get('test6')!;

    expect(finalPosition(stalemate, 0).isStalemate()).toBe(true);
    expect(finalPosition(mate, 0).isCheckmate()).toBe(true);
    expect(promotionBlunder.start.blunderUci).toHaveLength(5);
    expect((promotionBlunder.start.historyUci?.length ?? 0) % 2).toBe(0);
    expect(promotionSolution.tree.lines[0]?.moves[0]).toMatch(/q$/);
    expect(finalPosition(insufficient, 0).isInsufficientMaterial()).toBe(true);
    expect((oddHistory.start.historyUci?.length ?? 0) > 12).toBe(true);
    expect((oddHistory.start.historyUci?.length ?? 0) % 2).toBe(1);
    expect(oddHistory.tree.lines.length).toBeGreaterThan(1);

    const saavedra = byId.get('test7')!;
    expect(saavedra.tree.lines[0]?.moves[0]).toBe('c7c8r');
    const afterBlunder = positionFromFen(saavedra.start.fen);
    applyUci(afterBlunder, saavedra.start.blunderUci);
    const queenLine = afterBlunder.clone();
    applyUci(queenLine, 'c7c8q');
    applyUci(queenLine, 'd4c4');
    applyUci(queenLine, 'c8c4');
    expect(queenLine.isStalemate()).toBe(true);

    const promotionBranch = byId.get('test8')!;
    expect(promotionBranch.tree.lines.map((line) => line.moves[1])).toEqual([
      'c2c1q',
      'c2c1r',
    ]);
    expect(testPuzzles.length).toBeGreaterThanOrEqual(8);
  });
});
