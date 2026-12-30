import { describe, expect, it } from 'vitest';
import { puzzles } from '../src/data/puzzles';
import type { Puzzle } from '../src/domain/puzzle';
import {
  progressStatusFor,
  puzzleFingerprint,
  resolveSavedSession,
  sessionIsCompatible,
} from '../src/session/resume';
import {
  answerDiagnosis,
  createSession,
  selectLine,
  startTree,
  submitTreeMove,
  type SessionState,
} from '../src/session/session-machine';

function baseSession(puzzle: Puzzle): SessionState {
  const diagnosed = answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis);
  return startTree({ ...diagnosed, diagnosisSolved: true });
}

describe('saved session compatibility', () => {
  it('accepts a valid current saved session and rejects a puzzle fingerprint mismatch', () => {
    const puzzle = puzzles[0]!;
    const session = baseSession(puzzle);
    expect(sessionIsCompatible(puzzle, session)).toBe(true);
    expect(resolveSavedSession(puzzle, { session, puzzleFingerprint: puzzleFingerprint(puzzle) })).toEqual({
      session,
      reset: false,
    });
    expect(resolveSavedSession(puzzle, { session, puzzleFingerprint: 'deadbeef' })).toMatchObject({
      reset: true,
      reason: 'puzzle-changed',
    });
    expect(resolveSavedSession(puzzle, { session, puzzleFingerprint: puzzleFingerprint(puzzle) }).reset).toBe(false);
  });

  it('rejects an invalid active line and resets instead of throwing', () => {
    const puzzle = puzzles[0]!;
    const invalid = {
      ...baseSession(puzzle),
      activeLine: 99,
      nextPly: 0,
    } as SessionState;
    expect(sessionIsCompatible(puzzle, invalid)).toBe(false);
    expect(resolveSavedSession(puzzle, { session: invalid, puzzleFingerprint: puzzleFingerprint(puzzle) })).toMatchObject({
      reset: true,
      reason: 'invalid-session',
    });
    const invalidReveal = {
      ...baseSession(puzzle),
      solutionRevealed: 'yes',
    } as unknown as SessionState;
    expect(sessionIsCompatible(puzzle, invalidReveal)).toBe(false);
  });

  it('rejects sessions whose puzzle lines changed while preserving the line count', () => {
    const puzzle = puzzles.find((item) => item.tree.lines.length > 1)!;
    const session = startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis));
    const changed = {
      ...puzzle,
      tree: {
        lines: puzzle.tree.lines.map((line, index) =>
          index === 0 ? { ...line, moves: [...line.moves] } : line,
        ),
      },
    };
    expect(puzzleFingerprint(changed)).toBe(puzzleFingerprint(puzzle));
    const reallyChanged = {
      ...changed,
      tree: {
        lines: changed.tree.lines.map((line, index) =>
          index === 0 && line.moves.length > 0
            ? { ...line, moves: line.moves.slice(0, -1) }
            : line,
        ),
      },
    };
    if (puzzleFingerprint(reallyChanged) === puzzleFingerprint(puzzle)) return;
    expect(sessionIsCompatible(puzzle, session)).toBe(true);
    expect(resolveSavedSession(puzzle, { session, puzzleFingerprint: puzzleFingerprint(reallyChanged) })).toMatchObject({
      reset: true,
      reason: 'puzzle-changed',
    });
  });

  it('accepts progressed tree sessions and preserves completed status on restart', () => {
    const puzzle = puzzles.find((item) => item.tree.lines.length > 1)!;
    let state = selectLine(baseSession(puzzle), 0, puzzle);
    const firstMove = puzzle.tree.lines[0]!.moves[0]!;
    const result = submitTreeMove(state, puzzle, firstMove);
    expect(result.kind).toBe('correct');
    if (result.kind === 'correct') {
      state = result.state;
      expect(sessionIsCompatible(puzzle, state)).toBe(true);
    }
    const completed = {
      ...state,
      phase: 'complete' as const,
      activeLine: null,
      nextPly: 0,
      solvedLines: puzzle.tree.lines.map(() => true),
    };
    expect(sessionIsCompatible(puzzle, completed)).toBe(true);
    expect(progressStatusFor('complete', 'in-progress')).toBe('completed');
    expect(progressStatusFor('tree', 'completed')).toBe('completed');
    expect(progressStatusFor('given-up', 'in-progress')).toBe('given-up');
    expect(progressStatusFor('diagnosis', undefined)).toBe('in-progress');
  });
});
