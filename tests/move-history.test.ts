import { describe, expect, it } from 'vitest';
import type { Puzzle } from '../src/domain/puzzle';
import { moveHistory } from '../src/session/move-history';
import {
  advanceToBlunder,
  answerDiagnosis,
  createSession,
  giveUp,
  playBlunder,
  selectLine,
  submitProphylaxis,
  submitTreeMove,
} from '../src/session/session-machine';

const puzzle: Puzzle = {
  id: 'history-test',
  rating: 1000,
  themes: [],
  source: 'handcrafted-demo',
  goal: 'win',
  diagnosis: 'balanced',
  start: {
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    blunderUci: 'e2e4',
  },
  tree: {
    lines: [
      { id: 'first', moves: ['e7e5', 'g1f3', 'b8c6'] },
      { id: 'second', moves: ['e7e5', 'f1c4', 'g8f6'] },
    ],
  },
  prophylaxisUci: 'd2d4',
  hints: [],
  prophylaxisHints: [],
};

function startTree() {
  const session = createSession(puzzle);
  return playBlunder(advanceToBlunder(answerDiagnosis(session, 'balanced', puzzle.diagnosis)));
}

describe('move history', () => {
  it('only exposes the blunder and played moves, including the opponent reply', () => {
    const started = startTree();
    expect(moveHistory(puzzle, started).map((frame) => frame.lastMove))
      .toEqual([undefined, 'e2e4']);
    const result = submitTreeMove(started, puzzle, 'e7e5');
    expect(result.kind).toBe('correct');
    const frames = moveHistory(puzzle, result.state);
    expect(frames.map((frame) => frame.lastMove))
      .toEqual([undefined, 'e2e4', 'e7e5', 'g1f3']);
    expect(frames.map((frame) => frame.glyph))
      .toEqual([undefined, 'blunder', 'correct', undefined]);
  });

  it('retains solved branches and the preventive move without revealing future moves', () => {
    const first = submitTreeMove(startTree(), puzzle, 'e7e5');
    const solved = submitTreeMove(first.state, puzzle, 'b8c6');
    const second = selectLine(solved.state, 1);
    expect(moveHistory(puzzle, second).map((frame) => frame.lastMove))
      .toEqual([undefined, 'e2e4', 'e7e5', 'g1f3', 'b8c6', 'e2e4']);

    const secondStart = submitTreeMove(second, puzzle, 'e7e5');
    const allSolved = submitTreeMove(secondStart.state, puzzle, 'g8f6');
    const finished = submitProphylaxis(allSolved.state, puzzle, 'd2d4');
    const frames = moveHistory(puzzle, finished.state);
    expect(frames.slice(-3).map((frame) => frame.lastMove))
      .toEqual(['g8f6', undefined, 'd2d4']);
    expect(frames.at(-1)?.glyph).toBe('correct');
  });

  it('shows the blunder frame immediately in the blunder phase', () => {
    const started = advanceToBlunder(
      answerDiagnosis(createSession(puzzle), 'balanced', puzzle.diagnosis),
    );
    const frames = moveHistory(puzzle, started);
    expect(frames.map((frame) => frame.lastMove)).toEqual([undefined, 'e2e4']);
    expect(frames[1]?.glyph).toBe('blunder');
  });

  it('does not expose unplayed moves when giving up mid-line', () => {
    const result = submitTreeMove(startTree(), puzzle, 'e7e5');
    const frames = moveHistory(puzzle, giveUp(result.state));
    expect(frames.map((frame) => frame.lastMove))
      .toEqual([undefined, 'e2e4', 'e7e5', 'g1f3', 'e2e4']);
  });

  it('marks a mating solution move with the checkmate glyph', () => {
    const matePuzzle: Puzzle = {
      ...puzzle,
      start: {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
        blunderUci: 'g2g4',
      },
      tree: { lines: [{ id: 'mate', moves: ['d8h4'] }] },
      prophylaxisUci: 'e2e3',
    };
    const started = playBlunder(
      advanceToBlunder(answerDiagnosis(createSession(matePuzzle), 'balanced', matePuzzle.diagnosis)),
    );
    const result = submitTreeMove(started, matePuzzle, 'd8h4');
    expect(result.kind).toBe('correct');
    const matingFrame = moveHistory(matePuzzle, result.state).find(
      (frame) => frame.lastMove === 'd8h4',
    );
    expect(matingFrame?.glyph).toBe('checkmate');
  });
});
