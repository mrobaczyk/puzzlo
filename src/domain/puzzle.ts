export type PuzzleGoal = 'win' | 'draw';
export type Diagnosis = 'balanced' | 'white-advantage' | 'black-advantage';
export type HintType = 'goal' | 'theme' | 'line';

export interface PuzzleLine {
  id: string;
  label: string;
  moves: string[];
}

export interface PuzzleHint {
  type: HintType;
  text: string;
}

export interface Puzzle {
  id: string;
  title: string;
  rating: number;
  themes: string[];
  source: 'handcrafted-demo';
  sourceGameUrl?: string;
  goal: PuzzleGoal;
  diagnosis: Diagnosis;
  start: {
    fen: string;
    blunderUci: string;
  };
  tree: {
    lines: PuzzleLine[];
  };
  prophylaxisUci: string;
  hints: PuzzleHint[];
  prophylaxisHints: PuzzleHint[];
}
