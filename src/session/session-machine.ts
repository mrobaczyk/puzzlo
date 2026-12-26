import type { Diagnosis, Puzzle } from '../domain/puzzle';

export type SessionPhase = 'diagnosis' | 'blunder' | 'tree' | 'prophylaxis' | 'complete';

export interface SessionState {
  phase: SessionPhase;
  diagnosisAttempts: number;
  mistakes: number;
  solvedLines: boolean[];
  activeLine: number | null;
  nextPly: number;
  hintsUsed: number[];
  prophylaxisHintsUsed: number[];
}

export type TreeMoveResult =
  | { kind: 'wrong'; state: SessionState }
  | {
      kind: 'correct';
      state: SessionState;
      opponentMove?: string;
      lineComplete: boolean;
      allLinesComplete: boolean;
    };

export function createSession(puzzle: Puzzle): SessionState {
  return {
    phase: 'diagnosis',
    diagnosisAttempts: 0,
    mistakes: 0,
    solvedLines: puzzle.tree.lines.map(() => false),
    activeLine: null,
    nextPly: 0,
    hintsUsed: [],
    prophylaxisHintsUsed: [],
  };
}

export function answerDiagnosis(
  state: SessionState,
  answer: Diagnosis,
  expected: Diagnosis,
): SessionState {
  if (state.phase !== 'diagnosis') return state;
  if (answer !== expected) {
    return { ...state, diagnosisAttempts: state.diagnosisAttempts + 1 };
  }
  return { ...state, phase: 'blunder' };
}

export function playBlunder(state: SessionState): SessionState {
  return state.phase === 'blunder' ? { ...state, phase: 'tree' } : state;
}

export function selectLine(state: SessionState, lineIndex: number): SessionState {
  if (
    state.phase !== 'tree' ||
    state.activeLine !== null ||
    state.solvedLines[lineIndex] !== false
  ) {
    return state;
  }
  return { ...state, activeLine: lineIndex, nextPly: 0 };
}

export function revealedMoveCount(
  state: SessionState,
  lineIndex: number,
  lineLength: number,
): number {
  if (state.solvedLines[lineIndex]) return lineLength;
  if (state.phase !== 'tree' || state.activeLine !== lineIndex) return 0;
  return Math.min(state.nextPly, lineLength);
}

export function submitTreeMove(
  state: SessionState,
  puzzle: Puzzle,
  moveUci: string,
): TreeMoveResult {
  if (state.phase !== 'tree' || state.activeLine === null) {
    return { kind: 'wrong', state: { ...state, mistakes: state.mistakes + 1 } };
  }

  const line = puzzle.tree.lines[state.activeLine];
  const expectedMove = line?.moves[state.nextPly];
  if (moveUci !== expectedMove || !line) {
    return { kind: 'wrong', state: { ...state, mistakes: state.mistakes + 1 } };
  }

  const opponentMove = line.moves[state.nextPly + 1];
  const nextPly = state.nextPly + (opponentMove ? 2 : 1);
  const lineComplete = nextPly >= line.moves.length;
  const solvedLines = [...state.solvedLines];
  if (lineComplete) solvedLines[state.activeLine] = true;
  const allLinesComplete = solvedLines.every(Boolean);

  const nextState: SessionState = {
    ...state,
    phase: allLinesComplete ? 'prophylaxis' : 'tree',
    solvedLines,
    activeLine: lineComplete ? null : state.activeLine,
    nextPly,
  };

  return {
    kind: 'correct',
    state: nextState,
    ...(opponentMove ? { opponentMove } : {}),
    lineComplete,
    allLinesComplete,
  };
}

export function submitProphylaxis(
  state: SessionState,
  puzzle: Puzzle,
  moveUci: string,
): { state: SessionState; correct: boolean } {
  if (state.phase !== 'prophylaxis' || moveUci !== puzzle.prophylaxisUci) {
    return {
      state: { ...state, mistakes: state.mistakes + 1 },
      correct: false,
    };
  }
  return { state: { ...state, phase: 'complete' }, correct: true };
}

export function useHint(state: SessionState, puzzle: Puzzle): { state: SessionState; hint?: string } {
  const treePhase = state.phase === 'tree';
  const hints =
    treePhase ? puzzle.hints : state.phase === 'prophylaxis' ? puzzle.prophylaxisHints : [];
  const hintsUsed = treePhase ? state.hintsUsed : state.prophylaxisHintsUsed;
  const availableIndex = hints.findIndex((_, index) => !hintsUsed.includes(index));
  if (availableIndex < 0) return { state };

  const hint = hints[availableIndex]?.text;
  if (!hint) return { state };
  return {
    state: treePhase
      ? { ...state, hintsUsed: [...state.hintsUsed, availableIndex] }
      : { ...state, prophylaxisHintsUsed: [...state.prophylaxisHintsUsed, availableIndex] },
    hint,
  };
}
