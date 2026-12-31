import { hintScope, type Diagnosis, type HintType, type Puzzle } from '../domain/puzzle';
import type { Key } from '@lichess-org/chessground/types';
import { createHint, isHintAvailable } from './hints';

export type SessionPhase = 'diagnosis' | 'tree' | 'prophylaxis' | 'complete' | 'given-up';
export type AssessmentStage = 'before' | 'blunder' | 'outcome' | 'outcome-done';

export interface SessionState {
  phase: SessionPhase;
  diagnosisAttempts: number;
  diagnosisSolved?: boolean;
  assessmentStage?: AssessmentStage;
  outcomeAttempts?: number;
  mistakes: number;
  solvedLines: boolean[];
  activeLine: number | null;
  nextPly: number;
  hintsUsed: number[];
  positionHintsUsed: number[];
  prophylaxisHintsUsed: number[];
  hintVersion?: 5;
  solutionRevealed?: boolean;
  playedLinePlies?: number[];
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
    diagnosisSolved: false,
    assessmentStage: 'before',
    outcomeAttempts: 0,
    mistakes: 0,
    solvedLines: puzzle.tree.lines.map(() => false),
    activeLine: null,
    nextPly: 0,
    hintsUsed: [],
    positionHintsUsed: [],
    prophylaxisHintsUsed: [],
    hintVersion: 5,
    solutionRevealed: false,
  };
}

export function giveUp(state: SessionState): SessionState {
  if (state.phase === 'complete' || state.phase === 'given-up') return state;
  return { ...state, phase: 'given-up', solutionRevealed: false };
}

export function giveUpTree(
  state: SessionState,
  puzzle: Puzzle,
): SessionState {
  if (state.phase !== 'tree' || state.solutionRevealed) return state;
  return {
    ...state,
    solutionRevealed: true,
    playedLinePlies: puzzle.tree.lines.map((line, index) => {
      if (state.solvedLines[index]) return line.moves.length;
      if (state.activeLine === index) return Math.min(state.nextPly, line.moves.length);
      return 0;
    }),
  };
}

export function revealProphylaxisSolution(state: SessionState): SessionState {
  if (state.phase !== 'prophylaxis' || state.solutionRevealed) return state;
  return { ...state, solutionRevealed: true };
}

export function migrateHintState(state: SessionState): SessionState {
  const legacyBlunder = (state.phase as string) === 'blunder';
  if (state.hintVersion === 5 && !legacyBlunder) return state;
  if (legacyBlunder) {
    const nextLine = state.activeLine ?? state.solvedLines.findIndex((solved) => !solved);
    return {
      ...state,
      phase: 'tree',
      activeLine: nextLine >= 0 ? nextLine : null,
      nextPly: 0,
      hintsUsed: [],
      positionHintsUsed: [],
      prophylaxisHintsUsed: [],
      hintVersion: 5,
    };
  }
  return {
    ...state,
    hintsUsed: [],
    positionHintsUsed: [],
    prophylaxisHintsUsed: [],
    hintVersion: 5,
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
  return { ...state, diagnosisSolved: true };
}

export function startTree(state: SessionState): SessionState {
  if (state.phase !== 'diagnosis' || !state.diagnosisSolved) return state;
  const firstUnsolvedLine = state.solvedLines.findIndex((solved) => !solved);
  return {
    ...state,
    phase: 'tree',
    activeLine: firstUnsolvedLine >= 0 ? firstUnsolvedLine : null,
    nextPly: 0,
    positionHintsUsed: [],
    solutionRevealed: false,
  };
}

export function branchStartPly(puzzle: Puzzle, lineIndex: number): number {
  const moves = puzzle.tree.lines[lineIndex]?.moves;
  if (!moves) return 0;
  let maxShared = 0;
  for (const [index, other] of puzzle.tree.lines.entries()) {
    if (index === lineIndex) continue;
    let shared = 0;
    while (
      shared < moves.length &&
      shared < other.moves.length &&
      moves[shared] === other.moves[shared]
    ) {
      shared++;
    }
    maxShared = Math.max(maxShared, shared);
  }
  if (maxShared >= moves.length) return 0;
  return maxShared % 2 === 1 ? Math.min(maxShared + 1, moves.length) : maxShared;
}

export function selectLine(
  state: SessionState,
  lineIndex: number,
  puzzle?: Puzzle,
): SessionState {
  if (
    state.phase !== 'tree' ||
    state.activeLine !== null ||
    state.solvedLines[lineIndex] !== false
  ) {
    return state;
  }
  return {
    ...state,
    activeLine: lineIndex,
    nextPly: puzzle ? branchStartPly(puzzle, lineIndex) : 0,
    positionHintsUsed: [],
  };
}

export function nextLineToSolve(
  puzzle: Puzzle,
  state: SessionState,
  previousLineIndex?: number | null,
): number {
  const unsolved = state.solvedLines
    .map((solved, index) => ({ solved, index }))
    .filter(({ solved }) => !solved)
    .map(({ index }) => index);
  if (unsolved.length === 0) return -1;
  const previousMoves =
    previousLineIndex !== undefined && previousLineIndex !== null
      ? puzzle.tree.lines[previousLineIndex]?.moves
      : undefined;
  if (!previousMoves || previousMoves.length === 0) return unsolved[0]!;
  let bestIndex = unsolved[0]!;
  let bestRewind = Number.POSITIVE_INFINITY;
  for (const index of unsolved) {
    const moves = puzzle.tree.lines[index]?.moves ?? [];
    let shared = 0;
    while (shared < previousMoves.length && shared < moves.length && moves[shared] === previousMoves[shared]) {
      shared++;
    }
    const rewind = previousMoves.length - shared;
    if (rewind < bestRewind) {
      bestRewind = rewind;
      bestIndex = index;
    }
  }
  return bestIndex;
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

export function movesPlayedByUser(
  state: SessionState,
  lineIndex: number,
  lineLength: number,
): number {
  if (state.playedLinePlies) {
    return Math.min(state.playedLinePlies[lineIndex] ?? 0, lineLength);
  }
  if (state.solvedLines[lineIndex]) return lineLength;
  if (state.phase === 'tree' && state.activeLine === lineIndex) {
    return Math.min(state.nextPly, lineLength);
  }
  return 0;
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
    phase: 'tree',
    solvedLines,
    activeLine: lineComplete ? null : state.activeLine,
    nextPly,
    positionHintsUsed: [],
  };

  return {
    kind: 'correct',
    state: nextState,
    ...(opponentMove ? { opponentMove } : {}),
    lineComplete,
    allLinesComplete,
  };
}

export function startProphylaxis(state: SessionState): SessionState {
  if (state.phase !== 'tree' || state.solvedLines.some((solved) => !solved)) return state;
  return {
    ...state,
    phase: 'prophylaxis',
    activeLine: null,
    nextPly: 0,
    positionHintsUsed: [],
    prophylaxisHintsUsed: [],
    solutionRevealed: false,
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
  return {
    state: { ...state, phase: 'complete', solutionRevealed: false },
    correct: true,
  };
}

function activeHints(
  puzzle: Puzzle,
  state: SessionState,
): Array<{ index: number; type: HintType }> {
  const hints =
    state.phase === 'tree'
      ? puzzle.hints
      : state.phase === 'prophylaxis'
        ? puzzle.prophylaxisHints
        : [];
  return hints
    .map((type, index) => ({ index, type }))
    .filter(({ type }) => isHintAvailable(puzzle, state, type));
}

export function availableHintCount(puzzle: Puzzle, state: SessionState): number {
  return activeHints(puzzle, state).length;
}

export function usedHintCount(state: SessionState, puzzle: Puzzle): number {
  const globalUsed = state.phase === 'tree' ? state.hintsUsed : state.prophylaxisHintsUsed;
  return activeHints(puzzle, state).reduce((count, { index, type }) => {
    const used =
      hintScope(type) === 'global'
        ? globalUsed.includes(index)
        : state.positionHintsUsed.includes(index);
    return used ? count + 1 : count;
  }, 0);
}

export function useHint(
  state: SessionState,
  puzzle: Puzzle,
): { state: SessionState; hint?: string; highlightedSquare?: Key; hintType?: HintType } {
  const treePhase = state.phase === 'tree';
  if (treePhase && state.activeLine === null) {
    return { state };
  }
  const globalUsed = treePhase ? state.hintsUsed : state.prophylaxisHintsUsed;
  const available = activeHints(puzzle, state).filter(({ index, type }) =>
    hintScope(type) === 'global'
      ? !globalUsed.includes(index)
      : !state.positionHintsUsed.includes(index),
  );
  if (available.length === 0) return { state };

  const nonPiece = available.filter(({ type }) => type !== 'piece');
  const pool = nonPiece.length > 0 ? nonPiece : available;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  if (!chosen) return { state };
  const { index: hintIndex, type: hintType } = chosen;
  const generated = createHint(puzzle, state, hintType);
  const nextState: SessionState =
    hintScope(hintType) === 'global'
      ? treePhase
        ? { ...state, hintsUsed: [...state.hintsUsed, hintIndex] }
        : { ...state, prophylaxisHintsUsed: [...state.prophylaxisHintsUsed, hintIndex] }
      : { ...state, positionHintsUsed: [...state.positionHintsUsed, hintIndex] };
  return {
    state: nextState,
    hint: generated.text,
    hintType,
    ...(generated.highlightedSquare ? { highlightedSquare: generated.highlightedSquare } : {}),
  };
}
