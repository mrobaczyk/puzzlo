import { makeFen } from 'chessops/fen';
import { glyphKindForMove, type BoardGlyphKind } from '../chess/board-glyph';
import { applyUci, positionFromFen } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import type { SessionState } from './session-machine';

export interface MoveFrame {
  fen: string;
  lastMove?: string;
  glyph?: BoardGlyphKind;
}

export function moveHistory(puzzle: Puzzle, session: SessionState): MoveFrame[] {
  const frames: MoveFrame[] = [{ fen: puzzle.start.fen }];
  if (session.phase === 'diagnosis') return frames;
  if (session.phase === 'blunder') {
    const position = positionFromFen(puzzle.start.fen);
    applyUci(position, puzzle.start.blunderUci);
    frames.push({
      fen: makeFen(position.toSetup()),
      lastMove: puzzle.start.blunderUci,
      glyph: glyphKindForMove('blunder', position),
    });
    return frames;
  }

  const addLine = (moves: string[]) => {
    const position = positionFromFen(puzzle.start.fen);
    applyUci(position, puzzle.start.blunderUci);
    frames.push({
      fen: makeFen(position.toSetup()),
      lastMove: puzzle.start.blunderUci,
      glyph: glyphKindForMove('blunder', position),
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
      });
    });
  };

  puzzle.tree.lines.forEach((line, index) => {
    if (session.solvedLines[index]) addLine(line.moves);
  });
  if (session.activeLine !== null && !session.solvedLines[session.activeLine]) {
    const line = puzzle.tree.lines[session.activeLine];
    if (!line) throw new Error('Saved variation was not found');
    addLine(line.moves.slice(0, session.nextPly));
  } else if (session.phase === 'tree' || session.phase === 'given-up') {
    addLine([]);
  }

  if (session.phase === 'prophylaxis' || session.phase === 'complete') {
    frames.push({ fen: puzzle.start.fen });
    if (session.phase === 'complete') {
      const position = positionFromFen(puzzle.start.fen);
      applyUci(position, puzzle.prophylaxisUci);
      frames.push({
        fen: makeFen(position.toSetup()),
        lastMove: puzzle.prophylaxisUci,
        glyph: glyphKindForMove('correct', position),
      });
    }
  } else if (session.phase === 'given-up' && frames.at(-1)?.lastMove !== puzzle.start.blunderUci) {
    addLine([]);
  }
  return frames;
}
