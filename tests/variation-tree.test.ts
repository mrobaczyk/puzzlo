import { describe, expect, it } from 'vitest';
import { buildVariationTree } from '../src/session/variation-tree';

describe('variation tree', () => {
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
