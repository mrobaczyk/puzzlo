export type PuzzleGoal = 'win' | 'draw';
export type Diagnosis = 'balanced' | 'white-advantage' | 'black-advantage';
export type HintType = 'goal' | 'themes' | 'treeShape' | 'moveKind' | 'piece';
export type HintScope = 'global' | 'position';

export function hintScope(type: HintType): HintScope {
  return type === 'goal' || type === 'themes' || type === 'treeShape' ? 'global' : 'position';
}

export interface PuzzleLine {
  id: string;
  moves: string[];
}

export interface Puzzle {
  id: string;
  rating: number;
  themes: string[];
  source: 'handcrafted-demo' | 'lichess-game';
  sourceGameUrl?: string;
  goal: PuzzleGoal;
  diagnosis: Diagnosis;
  start: {
    fen: string;
    blunderUci: string;
    historyUci?: string[];
  };
  tree: {
    lines: PuzzleLine[];
  };
  prophylaxisUci: string;
  hints: HintType[];
  prophylaxisHints: HintType[];
}
