import { describe, expect, it } from 'vitest';
import { puzzles } from '../src/data/puzzles';
import { createSession, nextLineToSolve } from '../src/session/session-machine';
import { buildVariationTree, type VariationTreeNode } from '../src/session/variation-tree';

function visualLeafOrder(node: VariationTreeNode): number[] {
  const order: number[] = [];
  for (const child of node.children) {
    if (child.node.lineIndices.length === 1) {
      const lineIndex = child.node.lineIndices[0]!;
      if (!order.includes(lineIndex)) order.push(lineIndex);
    } else {
      for (const lineIndex of visualLeafOrder(child.node)) {
        if (!order.includes(lineIndex)) order.push(lineIndex);
      }
    }
  }
  return order;
}

describe('variation tree', () => {
  it('keeps visual line order, numbering, and next-line order aligned in every puzzle', () => {
    for (const puzzle of puzzles.filter((item) => item.tree.lines.length > 1)) {
      const expected = puzzle.tree.lines.map((_, index) => index);
      expect(visualLeafOrder(buildVariationTree(puzzle.tree.lines)), puzzle.id).toEqual(expected);
      const solvedLines = puzzle.tree.lines.map(() => false);
      solvedLines[0] = true;
      let previousLine = 0;
      let state = {
        ...createSession(puzzle),
        phase: 'tree' as const,
        diagnosisSolved: true,
        solvedLines: [...solvedLines],
        activeLine: 0,
        nextPly: 0,
      };
      const order = [0];
      while (order.length < puzzle.tree.lines.length) {
        const nextLine = nextLineToSolve(puzzle, state, previousLine);
        expect(nextLine, puzzle.id).toBe(order.length);
        order.push(nextLine);
        solvedLines[nextLine] = true;
        state = {
          ...state,
          solvedLines: [...solvedLines],
          activeLine: nextLine,
        };
        previousLine = nextLine;
      }
      expect(order, puzzle.id).toEqual(expected);
    }
  });

  it('groups shared prefixes and supports forks at different depths', () => {
    const tree = buildVariationTree([
      { moves: ['a', 'b', 'c'] },
      { moves: ['a', 'b', 'e'] },
      { moves: ['a', 'g', 'h'] },
    ]);

    expect(tree.lineIndices).toEqual([0, 1, 2]);
    expect(tree.children.map((child) => child.move)).toEqual(['a']);
    const first = tree.children[0]!.node;
    expect(first.lineIndices).toEqual([0, 1, 2]);
    expect(first.children.map((child) => child.move)).toEqual(['b', 'g']);
    expect(first.children[0]!.node.lineIndices).toEqual([0, 1]);
    expect(first.children[0]!.node.children.map((child) => child.move)).toEqual(['c', 'e']);
    expect(first.children[1]!.node.lineIndices).toEqual([2]);
    expect(first.children[1]!.node.children.map((child) => child.move)).toEqual(['h']);
  });
});
