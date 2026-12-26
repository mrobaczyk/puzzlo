import { describe, expect, it } from 'vitest';
import { puzzles } from '../src/data/puzzles';
import { createHint } from '../src/session/hints';
import {
  answerDiagnosis,
  createSession,
  giveUp,
  migrateHintState,
  playBlunder,
  revealedMoveCount,
  selectLine,
  submitProphylaxis,
  submitTreeMove,
  useHint,
  type SessionState,
} from '../src/session/session-machine';

describe('extended session', () => {
  it('ends a session on giving up without marking its lines solved', () => {
    const state = { ...createSession(puzzles[0]!), phase: 'tree' as const };
    const surrendered = giveUp(state);
    expect(surrendered.phase).toBe('given-up');
    expect(surrendered.solvedLines).toEqual(state.solvedLines);
    expect(giveUp(surrendered)).toBe(surrendered);
    const complete = { ...state, phase: 'complete' as const };
    expect(giveUp(complete)).toBe(complete);
  });
  it('resets hint indices from older saved sessions after hint types change', () => {
    const puzzle = puzzles[0]!;
    const { hintVersion: _, ...legacyState } = {
      ...createSession(puzzle),
      hintsUsed: [0, 1],
      prophylaxisHintsUsed: [0],
    };

    expect(migrateHintState(legacyState)).toMatchObject({
      hintVersion: 2,
      hintsUsed: [],
      prophylaxisHintsUsed: [],
    });
  });

  it('gives non-spoiling hints about goal, themes, tree shape, move type, and piece', () => {
    const puzzle = puzzles[0]!;
    const treeState = { ...createSession(puzzle), phase: 'tree' as const };

    expect(createHint(puzzle, treeState, 'goal').text).toContain('winning continuation');
    expect(createHint(puzzle, treeState, 'themes').text).toContain('king attack');
    expect(createHint(puzzle, treeState, 'treeShape').text).toContain('1 branch');
    expect(createHint(puzzle, treeState, 'moveKind').text).toContain('gives check');
    expect(createHint(puzzle, treeState, 'moveKind').text).not.toContain('h4');
    expect(createHint(puzzle, treeState, 'piece').text).toContain('queen on d8');
    expect(createHint(puzzle, treeState, 'piece').text).not.toContain('h4');
    expect(createHint(puzzle, treeState, 'piece').highlightedSquare).toBe('d8');

    const defenseState = { ...treeState, phase: 'prophylaxis' as const };
    expect(createHint(puzzle, defenseState, 'piece').text).toContain('pawn on e2');
    expect(createHint(puzzle, defenseState, 'moveKind').text).toContain('quiet');
    expect(createHint(puzzle, defenseState, 'piece').text).not.toContain('e3');
  });

  it('reveals only moves already played in each variation', () => {
    const puzzle = puzzles[0]!;
    const extendedPuzzle = {
      ...puzzle,
      tree: {
        lines: [{ ...puzzle.tree.lines[0]!, moves: ['d8h4', 'g2g3', 'h4e4'] }],
      },
    };
    const initial = { ...createSession(extendedPuzzle), phase: 'tree' as const };
    expect(revealedMoveCount(initial, 0, 3)).toBe(0);

    const selected = selectLine(initial, 0);
    expect(revealedMoveCount(selected, 0, 3)).toBe(0);
    expect(revealedMoveCount(selected, 1, 3)).toBe(0);

    const afterFirstMove = { ...selected, nextPly: 2 };
    expect(revealedMoveCount(afterFirstMove, 0, 3)).toBe(2);
    expect(revealedMoveCount(afterFirstMove, 1, 3)).toBe(0);

    expect(revealedMoveCount({ ...afterFirstMove, solvedLines: [true] }, 0, 3)).toBe(3);
  });

  it('runs diagnosis, blunder, tree, and prophylaxis in order', () => {
    const puzzle = puzzles[0]!;
    let state = createSession(puzzle);

    state = answerDiagnosis(state, 'black-advantage', puzzle.diagnosis);
    expect(state.phase).toBe('diagnosis');
    expect(state.diagnosisAttempts).toBe(1);

    state = answerDiagnosis(state, puzzle.diagnosis, puzzle.diagnosis);
    state = playBlunder(state);
    expect(state.activeLine).toBe(0);
    state = selectLine(state, 0);
    const treeResult = submitTreeMove(state, puzzle, puzzle.tree.lines[0]!.moves[0]!);
    expect(treeResult.kind).toBe('correct');
    if (treeResult.kind !== 'correct') return;

    state = treeResult.state;
    expect(state.phase).toBe('prophylaxis');
    const defense = submitProphylaxis(state, puzzle, puzzle.prophylaxisUci);
    expect(defense.correct).toBe(true);
    expect(defense.state.phase).toBe('complete');
  });

  it('requires every stored branch before opening prophylaxis', () => {
    const original = puzzles[0]!;
    const puzzle = {
      ...original,
      tree: {
        lines: [
          ...original.tree.lines,
          { ...original.tree.lines[0]!, id: 'second-mate' },
        ],
      },
    };
    let state = playBlunder(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis));
    state = selectLine(state, 0);
    expect(selectLine(state, 1)).toBe(state);
    const first = submitTreeMove(state, puzzle, puzzle.tree.lines[0]!.moves[0]!);
    expect(first.kind).toBe('correct');
    if (first.kind !== 'correct') return;
    expect(first.allLinesComplete).toBe(false);
    expect(first.state.phase).toBe('tree');

    state = selectLine(first.state, 1);
    const second = submitTreeMove(state, puzzle, puzzle.tree.lines[1]!.moves[0]!);
    expect(second.kind).toBe('correct');
    if (second.kind !== 'correct') return;
    expect(second.allLinesComplete).toBe(true);
    expect(second.state.phase).toBe('prophylaxis');
  });

  it('plays both responses in the game-based puzzle before prophylaxis', () => {
    const puzzle = puzzles.find((item) => item.id === 'lichess-1cjjGGx0-29')!;
    let state = playBlunder(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis));
    for (const [index, response] of ['c1c2', 'b1a2'].entries()) {
      if (index > 0) state = selectLine(state, index);
      const first = submitTreeMove(state, puzzle, 'c3c2');
      expect(first.kind).toBe('correct');
      if (first.kind !== 'correct') throw new Error('Expected the checking move to be correct');
      expect(first.opponentMove).toBe(response);
      const last = submitTreeMove(first.state, puzzle, puzzle.tree.lines[index]!.moves[2]!);
      expect(last.kind).toBe('correct');
      if (last.kind !== 'correct') throw new Error('Expected the mating move to be correct');
      state = last.state;
      expect(state.phase).toBe(index === 0 ? 'tree' : 'prophylaxis');
    }
    expect(submitProphylaxis(state, puzzle, 'c1c2').state.phase).toBe('complete');
  });

  it('returns distinct hints without repeating them', () => {
    const puzzle = puzzles[0]!;
    let state: SessionState = { ...createSession(puzzle), phase: 'tree' };
    const seen = new Set<string>();

    for (let index = 0; index < puzzle.hints.length; index++) {
      const result = useHint(state, puzzle);
      expect(result.hint).toBeDefined();
      seen.add(result.hint!);
      state = result.state;
    }

    expect(seen.size).toBe(puzzle.hints.length);
    expect(useHint(state, puzzle).hint).toBeUndefined();

    state = { ...state, phase: 'prophylaxis' };
    const prophylaxisHint = useHint(state, puzzle);
    expect(prophylaxisHint.hint).toBeDefined();
    expect(prophylaxisHint.state.prophylaxisHintsUsed).toHaveLength(1);
  });
});
