import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { puzzles as existingPuzzles } from '../../src/data/puzzles';
import type { Puzzle } from '../../src/domain/puzzle';
import { existingHintDefaults } from './audit-existing';
import { deriveThemes, mergeThemes } from './derive-themes';
import { normalizeTheme } from './themes';
import type { ExpandedPuzzleDraft } from './types';

export interface MergeOptions {
  inputPath?: string;
  outputPath?: string;
  maxTotal?: number;
}

interface MergedDraft extends ExpandedPuzzleDraft {
  historyUci: string[];
  sourceGameUrl: string;
  themes: string[];
}

async function readMergedDrafts(path: string): Promise<MergedDraft[]> {
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch {
    return [];
  }
  const rows: MergedDraft[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as MergedDraft);
    } catch {
      // Ignore truncated trailing line.
    }
  }
  return rows;
}

export function mergePuzzleSets(
  existing: readonly Puzzle[],
  incoming: readonly Puzzle[],
  excludedIds: ReadonlySet<string> = new Set(),
): Puzzle[] {
  const result = [...existing];
  const ids = new Set<string>([...existing.map((puzzle) => puzzle.id), ...excludedIds]);
  const sortedIncoming = [...incoming].sort(
    (left, right) => left.rating - right.rating || left.id.localeCompare(right.id),
  );
  for (const puzzle of sortedIncoming) {
    if (ids.has(puzzle.id)) continue;
    ids.add(puzzle.id);
    result.push(puzzle);
  }
  return result;
}

function visualLeafOrder(lines: readonly { moves: readonly string[] }[]): number[] {
  interface Node {
    children: Array<{ move: string; node: Node }>;
    lineIndices: number[];
  }
  const root: Node = { children: [], lineIndices: [] };
  for (const [lineIndex, line] of lines.entries()) {
    let node = root;
    node.lineIndices.push(lineIndex);
    for (const move of line.moves) {
      let child = node.children.find((entry) => entry.move === move);
      if (!child) {
        child = { move, node: { children: [], lineIndices: [] } };
        node.children.push(child);
      }
      node = child.node;
      node.lineIndices.push(lineIndex);
    }
  }
  const order: number[] = [];
  const visit = (node: Node) => {
    for (const child of node.children) {
      if (child.node.lineIndices.length === 1) {
        const lineIndex = child.node.lineIndices[0]!;
        if (!order.includes(lineIndex)) order.push(lineIndex);
      } else {
        visit(child.node);
      }
    }
  };
  visit(root);
  for (let index = 0; index < lines.length; index++) {
    if (!order.includes(index)) order.push(index);
  }
  return order;
}

export function sortLinesForVariationTree<T extends { moves: string[] }>(lines: readonly T[]): T[] {
  const order = visualLeafOrder(lines);
  return order.map((index) => lines[index]!);
}

export function draftToPuzzle(draft: MergedDraft): Puzzle {
  const hintDefaults = existingHintDefaults();
  const normalizedThemes = [...new Set(draft.rawThemes.map((theme) => normalizeTheme(theme)))];
  const derivedThemes = deriveThemes({
    startFen: draft.startFen,
    blunderUci: draft.blunderUci,
    lines: draft.lines,
    goal: draft.goal,
  });
  return {
    id: draft.id,
    rating: draft.rating,
    themes: mergeThemes(normalizedThemes, derivedThemes),
    source: 'lichess-game',
    sourceGameUrl: draft.sourceGameUrl,
    goal: draft.goal,
    diagnosis: draft.diagnosis,
    start: {
      fen: draft.startFen,
      blunderUci: draft.blunderUci,
      historyUci: [...draft.historyUci],
    },
    tree: {
      lines: sortLinesForVariationTree(
        draft.lines.map((line) => ({ id: line.id, moves: [...line.moves] })),
      ),
    },
    prophylaxisUci: draft.prophylaxisUci,
    hints: hintDefaults.hints,
    prophylaxisHints: hintDefaults.prophylaxisHints,
  };
}

function renderPuzzlesModule(puzzles: Puzzle[]): string {
  return `import type { Puzzle } from '../domain/puzzle';

export const expandedRawPuzzles: Puzzle[] = ${JSON.stringify(puzzles, null, 2)};
`;
}

export async function writeExpandedPuzzlesFile(
  mergeBasePuzzles: readonly Puzzle[],
  drafts: readonly MergedDraft[],
  outputPath: string,
  maxTotal: number,
): Promise<{ written: number; skipped: number }> {
  const excludedIds = new Set([
    'test1',
    'test2',
    'test3',
    'test4',
    'test5',
    'test6',
    'test7',
    'test8',
  ]);
  const converted = drafts.map((draft) => draftToPuzzle(draft));
  const merged = mergePuzzleSets(mergeBasePuzzles, converted, excludedIds);
  const limited = merged.slice(0, Math.max(mergeBasePuzzles.length, maxTotal));
  const newPuzzles = limited.slice(mergeBasePuzzles.length);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, renderPuzzlesModule(newPuzzles), 'utf8');
  return {
    written: newPuzzles.length,
    skipped: converted.length - newPuzzles.length,
  };
}

export async function runMerge(options: MergeOptions = {}): Promise<void> {
  const inputPath = resolve(options.inputPath ?? 'build-data/expansion/merged-drafts.jsonl');
  const outputPath = resolve(options.outputPath ?? 'src/data/expanded-puzzles.ts');
  const maxTotal = options.maxTotal ?? 5000;
  const drafts = await readMergedDrafts(inputPath);
  const result = await writeExpandedPuzzlesFile(
    existingPuzzles,
    drafts,
    outputPath,
    maxTotal,
  );
  console.log(
    `[merge] drafts ${drafts.length}, wrote ${result.written} new puzzles (${existingPuzzles.length + result.written} total), skipped ${result.skipped}`,
  );
}
