import type { Diagnosis, PuzzleGoal, PuzzleLine } from '../../src/domain/puzzle';

export type EngineLimit =
  | { kind: 'depth'; depth: number }
  | { kind: 'movetime'; movetimeMs: number };

export interface LichessPuzzleRow {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  ratingDeviation: number;
  popularity: number;
  nbPlays: number;
  themes: string[];
  gameUrl: string;
}

export interface CandidateRow extends LichessPuzzleRow {
  matchedThemes: string[];
}

export interface PvLine {
  move: string;
  scoreForMoverCp: number;
  mateIn?: number;
  pv: string[];
}

export interface MultiPvAnalysis {
  fen: string;
  depth: number;
  pvs: PvLine[];
}

export type AnalyzeAtFen = (fen: string, multipv: number) => Promise<MultiPvAnalysis>;

export type EngineAnalysisProvider = (fen: string) => Promise<MultiPvAnalysis>;

export type VerifyResult =
  | {
      ok: true;
      goal: PuzzleGoal;
      diagnosis: Diagnosis;
      prophylaxisUci: string;
      line: string[];
    }
  | { ok: false; reason: string };

export interface SideLineResult {
  lines: PuzzleLine[];
  rejected: Array<{ lineId: string; reason: string }>;
}

export interface ExpandedPuzzleDraft {
  id: string;
  rating: number;
  rawThemes: string[];
  gameUrl: string;
  diagnosis: Diagnosis;
  goal: PuzzleGoal;
  startFen: string;
  blunderUci: string;
  prophylaxisUci: string;
  lines: PuzzleLine[];
}
