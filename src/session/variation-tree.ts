export interface VariationTreeChild {
  move: string;
  node: VariationTreeNode;
}

export interface VariationTreeNode {
  children: VariationTreeChild[];
  lineIndices: number[];
}

export function buildVariationTree(
  lines: readonly { moves: readonly string[] }[],
): VariationTreeNode {
  const root: VariationTreeNode = { children: [], lineIndices: [] };
  for (const [lineIndex, line] of lines.entries()) {
    let node = root;
    node.lineIndices.push(lineIndex);
    for (const move of line.moves) {
      let child = node.children.find((entry) => entry.move === move);
      if (!child) {
        child = {
          move,
          node: { children: [], lineIndices: [] },
        };
        node.children.push(child);
      }
      node = child.node;
      node.lineIndices.push(lineIndex);
    }
  }
  return root;
}
