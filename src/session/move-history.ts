import { makeFen } from 'chessops/fen';
import { glyphKindForMove, type BoardGlyphKind } from '../chess/board-glyph';
import { applyUci, INITIAL_FEN, positionFromFen } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import type { SessionState } from './session-machine';

export type MoveTokenRef =
  | { kind: 'history'; index: number }
  | { kind: 'blunder' }
  | { kind: 'line'; lineIndex: number; index: number }
  | { kind: 'preventive' };

export interface MoveFrame {
  fen: string;
  lastMove?: string;
  glyph?: BoardGlyphKind;
  token?: MoveTokenRef;
}

export function moveHistory(puzzle: Puzzle, session: SessionState): MoveFrame[] {
  const frames: MoveFrame[] = [];
  const history = puzzle.start.historyUci ?? [];
  if (history.length > 0) {
    const position = positionFromFen(INITIAL_FEN);
    frames.push({ fen: INITIAL_FEN });
    for (const [index, move] of history.entries()) {
      applyUci(position, move);
      frames.push({
        fen: makeFen(position.toSetup()),
        lastMove: move,
        token: { kind: 'history', index },
      });
    }
  } else {
    frames.push({ fen: puzzle.start.fen });
  }
  if (session.phase === 'diagnosis') return frames;

  const addLine = (moves: string[], lineIndex?: number) => {
    const position = positionFromFen(puzzle.start.fen);
    applyUci(position, puzzle.start.blunderUci);
    frames.push({
      fen: makeFen(position.toSetup()),
      lastMove: puzzle.start.blunderUci,
      glyph: glyphKindForMove('blunder', position),
      token: { kind: 'blunder' },
    });
    moves.forEach((move, index) => {
      applyUci(position, move);
      const glyph =
        index % 2 === 0
          ? glyphKindForMove('correct', position)
          : position.isCheckmate()
            ? 'checkmate'
            : undefined;
      frames.push({
        fen: makeFen(position.toSetup()),
        lastMove: move,
        ...(glyph ? { glyph } : {}),
        ...(lineIndex !== undefined
          ? { token: { kind: 'line' as const, lineIndex, index } }
          : {}),
      });
    });
  };

  puzzle.tree.lines.forEach((line, index) => {
    if (session.solvedLines[index]) addLine(line.moves, index);
  });
  if (session.activeLine !== null && !session.solvedLines[session.activeLine]) {
    const line = puzzle.tree.lines[session.activeLine];
    if (!line) throw new Error('Saved variation was not found');
    addLine(line.moves.slice(0, session.nextPly), session.activeLine);
  } else if (session.phase === 'tree' || session.phase === 'given-up') {
    addLine([]);
  }

  if (session.phase === 'prophylaxis' || session.phase === 'complete') {
    frames.push({
      fen: puzzle.start.fen,
      ...(history.length > 0
        ? { token: { kind: 'history' as const, index: history.length - 1 } }
        : {}),
    });
    if (session.phase === 'complete') {
      const position = positionFromFen(puzzle.start.fen);
      applyUci(position, puzzle.prophylaxisUci);
      frames.push({
        fen: makeFen(position.toSetup()),
        lastMove: puzzle.prophylaxisUci,
        glyph: glyphKindForMove('correct', position),
        token: { kind: 'preventive' },
      });
    }
  } else if (session.phase === 'given-up' && frames.at(-1)?.lastMove !== puzzle.start.blunderUci) {
    addLine([]);
  }
  return frames;
}
