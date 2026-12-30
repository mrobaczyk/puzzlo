import type { Puzzle } from '../domain/puzzle';
import { puzzles } from './puzzles';

function cloneCorpusPuzzle(id: string, corpusId: string): Puzzle {
  const source = puzzles.find((item) => item.id === corpusId);
  if (!source) throw new Error(`Missing corpus puzzle ${corpusId} for test puzzle ${id}`);
  const { sourceGameUrl: _sourceGameUrl, ...rest } = source;
  return {
    ...rest,
    id,
    rating: 1000,
    source: 'handcrafted-demo',
    themes: [...source.themes, 'test'],
  };
}

const standardHints: Puzzle['hints'] = ['themes', 'moveKind', 'pieceType', 'piece'];
const standardProphylaxisHints: Puzzle['prophylaxisHints'] = [
  'pieceType',
  'piece',
  'moveKind',
];

const stalematePuzzle: Puzzle = {
  id: 'test1',
  rating: 1000,
  themes: ['stalemate', 'endgame', 'test'],
  source: 'handcrafted-demo',
  goal: 'draw',
  diagnosis: 'balanced',
  start: {
    fen: '7k/p4K2/8/8/N3Q3/8/8/8 b - - 0 1',
    blunderUci: 'a7a5',
  },
  tree: {
    lines: [{ id: 'stalemate', moves: ['e4g6'] }],
  },
  prophylaxisUci: 'a7a6',
  hints: standardHints,
  prophylaxisHints: standardProphylaxisHints,
};

const foolMatePuzzle: Puzzle = {
  id: 'test2',
  rating: 1000,
  themes: ['checkmate', 'short', 'test'],
  source: 'handcrafted-demo',
  goal: 'win',
  diagnosis: 'balanced',
  start: {
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
    blunderUci: 'g2g4',
    historyUci: ['f2f3', 'e7e5'],
  },
  tree: {
    lines: [{ id: 'mate', moves: ['d8h4'] }],
  },
  prophylaxisUci: 'e2e3',
  hints: standardHints,
  prophylaxisHints: standardProphylaxisHints,
};

const promotionSolutionPuzzle: Puzzle = {
  id: 'test4',
  rating: 1000,
  themes: ['promotion', 'test'],
  source: 'handcrafted-demo',
  goal: 'win',
  diagnosis: 'balanced',
  start: {
    fen: '7k/pP6/8/8/8/8/8/K7 b - - 0 1',
    blunderUci: 'a7a6',
  },
  tree: {
    lines: [{ id: 'promotion', moves: ['b7b8q'] }],
  },
  prophylaxisUci: 'a7a5',
  hints: standardHints,
  prophylaxisHints: standardProphylaxisHints,
};

const insufficientMaterialPuzzle: Puzzle = {
  id: 'test5',
  rating: 1000,
  themes: ['endgame', 'insufficient material', 'test'],
  source: 'handcrafted-demo',
  goal: 'draw',
  diagnosis: 'balanced',
  start: {
    fen: 'k7/5p2/8/6K1/8/8/8/8 b - - 0 1',
    blunderUci: 'f7f6',
  },
  tree: {
    lines: [{ id: 'draw', moves: ['g5f6'] }],
  },
  prophylaxisUci: 'a8b8',
  hints: standardHints,
  prophylaxisHints: standardProphylaxisHints,
};

const saavedraPuzzle: Puzzle = {
  id: 'test7',
  rating: 1000,
  themes: ['underpromotion', 'saavedra', 'test'],
  source: 'handcrafted-demo',
  goal: 'win',
  diagnosis: 'black-advantage',
  start: {
    fen: '8/2P5/8/3r4/8/8/2K5/k7 b - - 0 1',
    blunderUci: 'd5d4',
  },
  tree: {
    lines: [{ id: 'saavedra', moves: ['c7c8r', 'd4a4', 'c2b3'] }],
  },
  prophylaxisUci: 'd5c5',
  hints: standardHints,
  prophylaxisHints: standardProphylaxisHints,
};

const promotionBranchPuzzle: Puzzle = {
  id: 'test8',
  rating: 1000,
  themes: ['promotion', 'branch', 'test'],
  source: 'handcrafted-demo',
  goal: 'win',
  diagnosis: 'balanced',
  start: {
    fen: '7k/p7/8/8/4Q3/8/2p5/K7 b - - 0 1',
    blunderUci: 'a7a6',
  },
  tree: {
    lines: [
      { id: 'queen', moves: ['e4d5', 'c2c1q', 'a1a2'] },
      { id: 'rook', moves: ['e4d5', 'c2c1r', 'a1a2'] },
    ],
  },
  prophylaxisUci: 'c2c1q',
  hints: standardHints,
  prophylaxisHints: standardProphylaxisHints,
};

export const testPuzzles: Puzzle[] = [
  stalematePuzzle,
  foolMatePuzzle,
  cloneCorpusPuzzle('test3', 'I5OkL'),
  promotionSolutionPuzzle,
  insufficientMaterialPuzzle,
  cloneCorpusPuzzle('test6', 'bFV4j'),
  saavedraPuzzle,
  promotionBranchPuzzle,
];

const basePath = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export function testPuzzleIndex(selectedPuzzle: Puzzle): number {
  return testPuzzles.findIndex((item) => item.id === selectedPuzzle.id);
}

export function isTestPuzzle(selectedPuzzle: Puzzle): boolean {
  return testPuzzleIndex(selectedPuzzle) >= 0;
}

export function testPuzzleUrlPath(index: number): string {
  return `${basePath}test${index + 1}`;
}

export function testPuzzleForPath(pathname: string): Puzzle | undefined {
  const match = pathname.match(/\/test(\d+)\/?$/);
  if (!match) return undefined;
  const index = Number.parseInt(match[1] ?? '', 10);
  if (!Number.isInteger(index) || index < 1) return undefined;
  return testPuzzles[index - 1];
}
