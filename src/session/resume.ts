import { applyUci, positionFromFen } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import { createSession, type SessionPhase, type SessionState } from './session-machine';

export type SavedProgressStatus = 'in-progress' | 'completed' | 'given-up';

export interface SavedSessionRecord {
  session: SessionState;
  puzzleFingerprint?: string;
}

export interface ResolvedSession {
  session: SessionState;
  reset: boolean;
  reason?: 'puzzle-changed' | 'invalid-session';
}

const VALID_PHASES = new Set<SessionPhase>([
  'diagnosis',
  'tree',
  'prophylaxis',
  'complete',
  'given-up',
]);

const VALID_ASSESSMENT_STAGES = new Set([
  'before',
  'blunder',
  'outcome',
  'outcome-done',
]);

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isIndexList(value: unknown, limit: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((item) => isInteger(item) && item >= 0 && item < limit)
  );
}

function replayLinePrefixIsLegal(puzzle: Puzzle, lineIndex: number, ply: number): boolean {
  const line = puzzle.tree.lines[lineIndex];
  if (!line || ply < 0 || ply > line.moves.length) return false;
  const position = positionFromFen(puzzle.start.fen);
  try {
    applyUci(position, puzzle.start.blunderUci);
    for (const move of line.moves.slice(0, ply)) applyUci(position, move);
    return true;
  } catch {
    return false;
  }
}

function prophylaxisIsLegal(puzzle: Puzzle): boolean {
  const position = positionFromFen(puzzle.start.fen);
  try {
    applyUci(position, puzzle.prophylaxisUci);
    return true;
  } catch {
    return false;
  }
}

export function puzzleFingerprint(puzzle: Puzzle): string {
  const payload = JSON.stringify({
    id: puzzle.id,
    start: puzzle.start,
    goal: puzzle.goal,
    diagnosis: puzzle.diagnosis,
    tree: puzzle.tree.lines.map((line) => ({ id: line.id, moves: line.moves })),
    prophylaxisUci: puzzle.prophylaxisUci,
    hints: puzzle.hints,
    prophylaxisHints: puzzle.prophylaxisHints,
  });
  let hash = 0x811c9dc5;
  for (let index = 0; index < payload.length; index++) {
    hash ^= payload.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function sessionIsCompatible(puzzle: Puzzle, state: SessionState): boolean {
  if (!state || typeof state !== 'object') return false;
  if (!VALID_PHASES.has(state.phase)) return false;
  if (
    state.assessmentStage !== undefined &&
    !VALID_ASSESSMENT_STAGES.has(state.assessmentStage)
  ) {
    return false;
  }
  if (
    state.outcomeAttempts !== undefined &&
    (!isInteger(state.outcomeAttempts) || state.outcomeAttempts < 0)
  ) {
    return false;
  }
  if (state.solutionRevealed !== undefined && typeof state.solutionRevealed !== 'boolean') {
    return false;
  }
  if (state.playedLinePlies !== undefined) {
    if (
      !Array.isArray(state.playedLinePlies) ||
      state.playedLinePlies.length !== puzzle.tree.lines.length ||
      !state.playedLinePlies.every(
        (count, index) =>
          isInteger(count) &&
          count >= 0 &&
          count <= (puzzle.tree.lines[index]?.moves.length ?? 0),
      )
    ) {
      return false;
    }
  }
  if (!Array.isArray(state.solvedLines) || state.solvedLines.length !== puzzle.tree.lines.length) {
    return false;
  }
  if (!state.solvedLines.every((solved) => typeof solved === 'boolean')) return false;
  if (!isInteger(state.diagnosisAttempts) || state.diagnosisAttempts < 0) return false;
  if (!isInteger(state.mistakes) || state.mistakes < 0) return false;
  if (!isInteger(state.nextPly) || state.nextPly < 0) return false;
  if (
    state.activeLine !== null &&
    (!isInteger(state.activeLine) ||
      state.activeLine < 0 ||
      state.activeLine >= puzzle.tree.lines.length)
  ) {
    return false;
  }
  if (
    !isIndexList(state.hintsUsed, puzzle.hints.length) ||
    !isIndexList(state.positionHintsUsed, Math.max(puzzle.hints.length, 1)) ||
    !isIndexList(state.prophylaxisHintsUsed, puzzle.prophylaxisHints.length)
  ) {
    return false;
  }
  if (state.phase !== 'diagnosis' && !state.diagnosisSolved) return false;
  const maxLineLength = Math.max(...puzzle.tree.lines.map((line) => line.moves.length), 0);
  if (state.activeLine !== null) {
    const line = puzzle.tree.lines[state.activeLine];
    if (!line || state.nextPly > line.moves.length) return false;
    if (state.phase === 'tree') {
      if (state.nextPly % 2 !== 0) return false;
      if (state.solvedLines[state.activeLine]) return false;
      if (!replayLinePrefixIsLegal(puzzle, state.activeLine, state.nextPly)) return false;
    }
  } else if (state.nextPly > maxLineLength) {
    return false;
  }
  if (
    (state.phase === 'prophylaxis' ||
      state.phase === 'complete' ||
      state.phase === 'given-up') &&
    (state.activeLine !== null || !prophylaxisIsLegal(puzzle))
  ) {
    return false;
  }
  return true;
}

export function resolveSavedSession(
  puzzle: Puzzle,
  saved?: SavedSessionRecord,
): ResolvedSession {
  if (!saved) return { session: createSession(puzzle), reset: false };
  if (
    saved.puzzleFingerprint !== undefined &&
    saved.puzzleFingerprint !== puzzleFingerprint(puzzle)
  ) {
    return { session: createSession(puzzle), reset: true, reason: 'puzzle-changed' };
  }
  if (!sessionIsCompatible(puzzle, saved.session)) {
    return { session: createSession(puzzle), reset: true, reason: 'invalid-session' };
  }
  return { session: saved.session, reset: false };
}

export function progressStatusFor(
  phase: SessionPhase,
  previousStatus: SavedProgressStatus | undefined,
): SavedProgressStatus {
  if (phase === 'complete' || previousStatus === 'completed') return 'completed';
  if (phase === 'given-up') return 'given-up';
  return 'in-progress';
}
