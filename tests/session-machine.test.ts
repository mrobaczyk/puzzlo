import { describe, expect, it } from 'vitest';
import { puzzles } from '../src/data/puzzles';
import { hintScope } from '../src/domain/puzzle';
import { createHint } from '../src/session/hints';
import {
  answerDiagnosis,
  availableHintCount,
  branchStartPly,
  createSession,
  giveUp,
  giveUpTree,
  migrateHintState,
  nextLineToSolve,
  revealProphylaxisSolution,
  revealedMoveCount,
  selectLine,
  startProphylaxis,
  startTree,
  submitProphylaxis,
  submitTreeMove,
  useHint,
  type SessionState,
} from '../src/session/session-machine';

const simplePuzzle = puzzles.find((item) => item.id === 'VGmF0')!;

describe('extended session', () => {
  it('ends a session on giving up without marking its lines solved', () => {
    const state = { ...createSession(simplePuzzle), phase: 'tree' as const };
    const surrendered = giveUp(state);
    expect(surrendered.phase).toBe('given-up');
    expect(surrendered.solvedLines).toEqual(state.solvedLines);
    expect(giveUp(surrendered)).toBe(surrendered);
    const complete = { ...state, phase: 'complete' as const };
    expect(giveUp(complete)).toBe(complete);
  });
  it('reveals the tree solution without leaving the tree phase', () => {
    const puzzle = puzzles.find((item) => item.id === 'bFV4j')!;
    const state = {
      ...createSession(puzzle),
      phase: 'tree' as const,
      activeLine: 0,
      nextPly: 2,
    };
    const revealed = giveUpTree(state, puzzle);
    expect(revealed.phase).toBe('tree');
    expect(revealed.solutionRevealed).toBe(true);
    expect(revealed.activeLine).toBe(0);
    expect(revealed.nextPly).toBe(2);
    expect(revealed.solvedLines).toEqual(state.solvedLines);
    expect(revealed.playedLinePlies?.[0]).toBe(2);
    expect(giveUpTree(revealed, puzzle)).toBe(revealed);
  });

  it('reveals the prophylaxis solution before ending a given-up session', () => {
    const puzzle = puzzles.find((item) => item.id === 'bFV4j')!;
    const state = {
      ...createSession(puzzle),
      phase: 'prophylaxis' as const,
      diagnosisSolved: true,
      solvedLines: puzzle.tree.lines.map(() => true),
      activeLine: null,
      nextPly: 0,
    };
    const revealed = revealProphylaxisSolution(state);
    expect(revealed.phase).toBe('prophylaxis');
    expect(revealed.solutionRevealed).toBe(true);
    expect(revealProphylaxisSolution(revealed)).toBe(revealed);
    const finished = giveUp(revealed);
    expect(finished.phase).toBe('given-up');
    expect(finished.solutionRevealed).toBe(false);
  });

  it('resets hint indices from older saved sessions after hint types change', () => {
    const puzzle = simplePuzzle;
    const { hintVersion: _, positionHintsUsed: __, ...legacyState } = {
      ...createSession(puzzle),
      hintsUsed: [0, 1],
      prophylaxisHintsUsed: [0],
    };

    expect(migrateHintState(legacyState as SessionState)).toMatchObject({
      hintVersion: 5,
      hintsUsed: [],
      positionHintsUsed: [],
      prophylaxisHintsUsed: [],
    });
  });

  it('gives non-spoiling hints about goal, themes, move type, and piece', () => {
    const puzzle = simplePuzzle;
    const treeState = { ...createSession(puzzle), phase: 'tree' as const };

    expect(createHint(puzzle, treeState, 'goal').text).toBe('You are winning now.');
    expect(createHint({ ...puzzle, goal: 'draw' }, treeState, 'goal').text).toBe(
      'You have a chance to draw now.',
    );
    expect(createHint(puzzle, treeState, 'themes').text).toContain('boden mate');
    expect(createHint(puzzle, treeState, 'moveKind').text).toContain('gives check');
    expect(createHint(puzzle, treeState, 'moveKind').text).not.toContain('e7');
    expect(createHint(puzzle, treeState, 'piece').text).toContain('black bishop on e7');
    expect(createHint(puzzle, treeState, 'piece').text).not.toContain('b4');
    expect(createHint(puzzle, treeState, 'piece').highlightedSquare).toBe('e7');

    const defenseState = { ...treeState, phase: 'prophylaxis' as const };
    expect(createHint(puzzle, defenseState, 'piece').text).toContain('white bishop on f1');
    expect(createHint(puzzle, defenseState, 'moveKind').text).toContain('quiet');
    expect(createHint(puzzle, defenseState, 'piece').text).not.toContain('b5');
  });

  it('reveals only moves already played in each variation', () => {
    const puzzle = simplePuzzle;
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
    const puzzle = simplePuzzle;
    let state = createSession(puzzle);

    state = answerDiagnosis(state, 'black-advantage', puzzle.diagnosis);
    expect(state.phase).toBe('diagnosis');
    expect(state.diagnosisAttempts).toBe(1);

    state = answerDiagnosis(state, puzzle.diagnosis, puzzle.diagnosis);
    expect(state.phase).toBe('diagnosis');
    expect(state.diagnosisSolved).toBe(true);
    state = startTree(state);
    expect(state.phase).toBe('tree');
    expect(state.activeLine).toBe(0);
    state = selectLine(state, 0);
    const treeResult = submitTreeMove(state, puzzle, puzzle.tree.lines[0]!.moves[0]!);
    expect(treeResult.kind).toBe('correct');
    if (treeResult.kind !== 'correct') return;

    state = treeResult.state;
    expect(state.phase).toBe('tree');
    state = startProphylaxis(state);
    expect(state.phase).toBe('prophylaxis');
    const defense = submitProphylaxis(state, puzzle, puzzle.prophylaxisUci);
    expect(defense.correct).toBe(true);
    expect(defense.state.phase).toBe('complete');
  });

  it('requires every stored branch before opening prophylaxis', () => {
    const original = simplePuzzle;
    const puzzle = {
      ...original,
      tree: {
        lines: [
          ...original.tree.lines,
          { ...original.tree.lines[0]!, id: 'second-mate' },
        ],
      },
    };
    let state = startTree(
      answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis),
    );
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
    expect(second.state.phase).toBe('tree');
    expect(startProphylaxis(second.state).phase).toBe('prophylaxis');
  });

  it('plays every response in the long game-based puzzle before prophylaxis', () => {
    const puzzle = puzzles.find((item) => item.id === '0FAkv')!;
    let state = startTree(
      answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis),
    );
    for (const [index, line] of puzzle.tree.lines.entries()) {
      if (index > 0) state = selectLine(state, index);
      for (let ply = 0; ply < line.moves.length; ply += 2) {
        const move = submitTreeMove(state, puzzle, line.moves[ply]!);
        expect(move.kind).toBe('correct');
        if (move.kind !== 'correct') throw new Error('Expected a stored move to be correct');
        if (ply + 1 < line.moves.length) {
          expect(move.opponentMove).toBe(line.moves[ply + 1]);
        }
        state = move.state;
      }
      expect(state.phase).toBe('tree');
    }
    state = startProphylaxis(state);
    expect(state.phase).toBe('prophylaxis');
    expect(submitProphylaxis(state, puzzle, puzzle.prophylaxisUci).state.phase).toBe('complete');
  });

  it('starts a new branch after the shared solver move and differing reply', () => {
    const puzzle = simplePuzzle;
    const branching = {
      ...puzzle,
      tree: {
        lines: [
          { id: 'a', moves: ['d8h4', 'g2g3', 'h4e4'] },
          { id: 'b', moves: ['d8h4', 'e2e3', 'h4e7'] },
        ],
      },
    };
    expect(branchStartPly(branching, 0)).toBe(2);
    expect(branchStartPly(branching, 1)).toBe(2);

    const state = { ...createSession(branching), phase: 'tree' as const };
    const selected = selectLine(state, 1, branching);
    expect(selected.activeLine).toBe(1);
    expect(selected.nextPly).toBe(2);
  });

  it('picks the next unsolved line that needs the fewest moves to rewind', () => {
    const puzzle = {
      ...simplePuzzle,
      tree: {
        lines: [
          { id: 'current', moves: ['a2a3', 'a7a6', 'b2b3'] },
          { id: 'far', moves: ['a2a3', 'b7b6', 'b2b3'] },
          { id: 'near', moves: ['a2a3', 'a7a6', 'b2b4'] },
        ],
      },
    };
    const state: SessionState = {
      ...createSession(puzzle),
      phase: 'tree',
      diagnosisSolved: true,
      solvedLines: [true, false, false],
    };
    expect(nextLineToSolve(puzzle, state, 0)).toBe(2);
    expect(nextLineToSolve(puzzle, state)).toBe(1);
    expect(nextLineToSolve(puzzle, { ...state, solvedLines: [true, true, true] }, 0)).toBe(-1);
  });

  it('keeps puzzle 133 lines in sequential next-line order', () => {
    const puzzle = puzzles.find((item) => item.id === 'vUQlu')!;
    const state = (solvedLines: boolean[], activeLine: number | null): SessionState => ({
      ...createSession(puzzle),
      phase: 'tree',
      diagnosisSolved: true,
      solvedLines,
      activeLine,
    });
    expect(nextLineToSolve(puzzle, state([true, false, false, false], 0), 0)).toBe(1);
    expect(nextLineToSolve(puzzle, state([true, true, false, false], 1), 1)).toBe(2);
    expect(nextLineToSolve(puzzle, state([true, true, true, false], 2), 2)).toBe(3);
  });

  it('starts a branch right at the shared position when the fork is on a solver move', () => {
    const puzzle = simplePuzzle;
    const branching = {
      ...puzzle,
      tree: {
        lines: [
          { id: 'a', moves: ['d8h4', 'g2g3', 'h4e4'] },
          { id: 'b', moves: ['d8h4', 'g2g3', 'h4e7'] },
        ],
      },
    };
    expect(branchStartPly(branching, 0)).toBe(2);
    expect(branchStartPly(branching, 1)).toBe(2);
  });

  it('does not offer a tree hint while waiting for the next line to be selected', () => {
    const puzzle = puzzles.find((item) => item.tree.lines.length > 1)!;
    const state: SessionState = {
      ...createSession(puzzle),
      phase: 'tree',
      diagnosisSolved: true,
      solvedLines: puzzle.tree.lines.map((_, index) => index === 0),
      activeLine: null,
      nextPly: 0,
    };
    expect(useHint(state, puzzle).hint).toBeUndefined();
  });

  it('gives the piece hint only after all other hints are used', () => {
    const puzzle = simplePuzzle;
    let state: SessionState = {
      ...createSession(puzzle),
      phase: 'tree',
      activeLine: 0,
      nextPly: 0,
    };
    const totalHints = availableHintCount(puzzle, state);
    for (let index = 0; index < totalHints; index++) {
      const result = useHint(state, puzzle);
      expect(result.hint).toBeDefined();
      expect(result.hintType).toBeDefined();
      const isPiece = result.hintType === 'piece';
      if (index < totalHints - 1) expect(isPiece).toBe(false);
      else expect(isPiece).toBe(true);
      state = result.state;
    }
  });

  it('does not offer the goal hint in the tree because the instruction states the outcome', () => {
    const balanced = puzzles.find((item) => item.diagnosis === 'balanced')!;
    const balancedState: SessionState = {
      ...createSession(balanced),
      phase: 'tree',
      activeLine: 0,
      nextPly: 0,
    };
    expect(availableHintCount(balanced, balancedState)).toBeLessThan(balanced.hints.length);
    let state = balancedState;
    const balancedTypes: Array<string | undefined> = [];
    for (;;) {
      const result = useHint(state, balanced);
      if (!result.hint) break;
      balancedTypes.push(result.hintType);
      state = result.state;
    }
    expect(balancedTypes).not.toContain('goal');

    const losing = puzzles.find((item) => item.id === 'bFV4j')!;
    const losingState: SessionState = {
      ...createSession(losing),
      phase: 'tree',
      activeLine: 0,
      nextPly: 0,
    };
    expect(availableHintCount(losing, losingState)).toBeLessThan(losing.hints.length);
    let losingStateRun = losingState;
    const losingTypes: Array<string | undefined> = [];
    for (;;) {
      const result = useHint(losingStateRun, losing);
      if (!result.hint) break;
      losingTypes.push(result.hintType);
      losingStateRun = result.state;
    }
    expect(losingTypes).not.toContain('goal');
  });

  it('offers pieceType only when multiple pieces share the type and comes before piece', () => {
    const multiPiece = puzzles.find((item) => item.id === '0FAkv')!;
    const state: SessionState = {
      ...createSession(multiPiece),
      phase: 'tree',
      diagnosisSolved: true,
      activeLine: 0,
      nextPly: 0,
    };
    expect(createHint(multiPiece, state, 'pieceType').text).toContain('white knight move');
    let run = state;
    const types: Array<string | undefined> = [];
    for (;;) {
      const result = useHint(run, multiPiece);
      if (!result.hint) break;
      types.push(result.hintType);
      run = result.state;
    }
    expect(types).toContain('pieceType');
    expect(types.indexOf('pieceType')).toBeLessThan(types.indexOf('piece'));

    const singlePiece = puzzles.find((item) => item.id === 'bFV4j')!;
    const singleState: SessionState = {
      ...createSession(singlePiece),
      phase: 'tree',
      diagnosisSolved: true,
      activeLine: 0,
      nextPly: 0,
    };
    expect(availableHintCount(singlePiece, singleState)).toBe(singlePiece.hints.length - 2);
  });

  it('does not offer the goal hint during prophylaxis because the prompt already states it', () => {
    const puzzle = simplePuzzle;
    const state: SessionState = {
      ...createSession(puzzle),
      phase: 'prophylaxis',
      diagnosisSolved: true,
      activeLine: null,
      nextPly: 0,
    };
    expect(availableHintCount(puzzle, state)).toBe(puzzle.prophylaxisHints.length - 2);
    let run = state;
    const types: Array<string | undefined> = [];
    for (;;) {
      const result = useHint(run, puzzle);
      if (!result.hint) break;
      types.push(result.hintType);
      run = result.state;
    }
    expect(types).not.toContain('goal');
    expect(types).not.toContain('pieceType');
  });

  it('returns distinct hints without repeating them', () => {
    const puzzle = simplePuzzle;
    let state: SessionState = {
      ...createSession(puzzle),
      phase: 'tree',
      activeLine: 0,
      nextPly: 0,
    };
    const totalHints = availableHintCount(puzzle, state);
    const seen = new Set<string>();

    for (let index = 0; index < totalHints; index++) {
      const result = useHint(state, puzzle);
      expect(result.hint).toBeDefined();
      seen.add(result.hint!);
      state = result.state;
    }

    expect(seen.size).toBe(totalHints);
    expect(useHint(state, puzzle).hint).toBeUndefined();

    state = {
      ...state,
      phase: 'prophylaxis',
      positionHintsUsed: [],
      prophylaxisHintsUsed: [],
    };
    const prophylaxisHint = useHint(state, puzzle);
    expect(prophylaxisHint.hint).toBeDefined();
    expect(
      prophylaxisHint.state.prophylaxisHintsUsed.length +
        prophylaxisHint.state.positionHintsUsed.length,
    ).toBe(1);
  });

  it('keeps global hints across positions while resetting position hints', () => {
    const puzzle = puzzles.find((item) => item.id === 'bFV4j')!;
    let state = startTree(
      answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis),
    );
    state = selectLine(state, 0, puzzle);
    let hint = useHint(state, puzzle);
    while (hint.hint) {
      state = hint.state;
      hint = useHint(state, puzzle);
    }
    expect(state.hintsUsed).toHaveLength(1);
    expect(state.positionHintsUsed).toHaveLength(2);
    expect(state.hintsUsed.every((index) => hintScope(puzzle.hints[index]!) === 'global')).toBe(true);
    expect(
      state.positionHintsUsed.every((index) => hintScope(puzzle.hints[index]!) === 'position'),
    ).toBe(true);

    const result = submitTreeMove(state, puzzle, puzzle.tree.lines[0]!.moves[0]!);
    expect(result.kind).toBe('correct');
    if (result.kind !== 'correct') return;
    expect(result.state.hintsUsed).toEqual(state.hintsUsed);
    expect(result.state.positionHintsUsed).toEqual([]);

    const nextHint = useHint(result.state, puzzle);
    expect(nextHint.hintType).toBeDefined();
    expect(hintScope(nextHint.hintType!)).toBe('position');
    expect(nextHint.state.hintsUsed).toEqual(state.hintsUsed);
    expect(nextHint.state.positionHintsUsed).toHaveLength(1);

    const switched = selectLine(
      {
        ...state,
        activeLine: null,
        solvedLines: puzzle.tree.lines.map((_, index) => index === 0),
      },
      1,
      puzzle,
    );
    expect(switched.hintsUsed).toEqual(state.hintsUsed);
    expect(switched.positionHintsUsed).toEqual([]);
  });
});
