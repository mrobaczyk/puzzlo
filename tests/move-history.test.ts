import { describe, expect, it } from 'vitest';
import type { Puzzle } from '../src/domain/puzzle';
import { moveHistory } from '../src/session/move-history';
import {
  answerDiagnosis,
  createSession,
  giveUp,
  selectLine,
  startProphylaxis,
  startTree,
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

function startTreeSession() {
  const session = createSession(puzzle);
  return startTree(answerDiagnosis(session, 'balanced', puzzle.diagnosis));
}

describe('move history', () => {
  it('includes game history frames before the puzzle start', () => {
    const withHistory: Puzzle = {
      ...puzzle,
      start: {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        blunderUci: 'e2e4',
        historyUci: ['e2e4', 'e7e5'],
      },
    };
    const frames = moveHistory(withHistory, createSession(withHistory));
    expect(frames.map((frame) => frame.lastMove)).toEqual([undefined, 'e2e4', 'e7e5']);
    expect(frames.at(-1)?.fen).toBe(withHistory.start.fen);
  });

  it('includes the blunder frame in Assess once the opponent has blundered', () => {
    const withHistory: Puzzle = {
      ...puzzle,
      start: {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        blunderUci: 'g1f3',
        historyUci: ['e2e4', 'e7e5'],
      },
    };
    const outcome = {
      ...answerDiagnosis(createSession(withHistory), withHistory.diagnosis, withHistory.diagnosis),
      assessmentStage: 'outcome' as const,
    };
    const frames = moveHistory(withHistory, outcome);
    expect(frames.map((frame) => frame.lastMove)).toEqual([undefined, 'e2e4', 'e7e5', 'g1f3']);
    expect(frames.at(-1)?.token).toEqual({ kind: 'blunder' });
  });

  it('only exposes the blunder and played moves, including the opponent reply', () => {
    const started = startTreeSession();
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
    const first = submitTreeMove(startTreeSession(), puzzle, 'e7e5');
    const solved = submitTreeMove(first.state, puzzle, 'b8c6');
    const second = selectLine(solved.state, 1);
    expect(moveHistory(puzzle, second).map((frame) => frame.lastMove))
      .toEqual([undefined, 'e2e4', 'e7e5', 'g1f3', 'b8c6', 'e2e4']);

    const secondStart = submitTreeMove(second, puzzle, 'e7e5');
    const allSolved = submitTreeMove(secondStart.state, puzzle, 'g8f6');
    const finished = submitProphylaxis(startProphylaxis(allSolved.state), puzzle, 'd2d4');
    const frames = moveHistory(puzzle, finished.state);
    expect(frames.slice(-3).map((frame) => frame.lastMove))
      .toEqual(['g8f6', undefined, 'd2d4']);
    expect(frames.at(-1)?.glyph).toBe('correct');
  });

  it('does not expose unplayed line moves and shows the preventive move when giving up', () => {
    const result = submitTreeMove(startTreeSession(), puzzle, 'e7e5');
    const frames = moveHistory(puzzle, giveUp(result.state));
    expect(frames.map((frame) => frame.lastMove))
      .toEqual([undefined, 'e2e4', 'e7e5', 'g1f3', undefined, 'd2d4']);
    expect(frames.at(-1)?.lastMove).toBe('d2d4');
    expect(frames.some((frame) => frame.lastMove === 'b8c6')).toBe(false);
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
    const started = startTree(
      answerDiagnosis(createSession(matePuzzle), 'balanced', matePuzzle.diagnosis),
    );
    const result = submitTreeMove(started, matePuzzle, 'd8h4');
    expect(result.kind).toBe('correct');
    const matingFrame = moveHistory(matePuzzle, result.state).find(
      (frame) => frame.lastMove === 'd8h4',
    );
    expect(matingFrame?.glyph).toBe('checkmate');
  });
});
