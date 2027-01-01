import { SquareSet } from 'chessops/squareSet';
import { parseUci } from 'chessops/util';
import { applyUci, positionFromFen } from '../../src/chess/position';
import type { PuzzleGoal, PuzzleLine } from '../../src/domain/puzzle';

export type DerivedTheme =
  | 'promotion'
  | 'underpromotion'
  | 'castling'
  | 'en passant'
  | 'double check'
  | 'discovered check'
  | 'quiet move';

export function deriveThemes(puzzle: {
  startFen: string;
  blunderUci: string;
  lines: PuzzleLine[];
  goal: PuzzleGoal;
}): DerivedTheme[] {
  const found = new Set<DerivedTheme>();
  for (const line of puzzle.lines) {
    const position = positionFromFen(puzzle.startFen);
    applyUci(position, puzzle.blunderUci);
    for (const uci of line.moves) {
      const move = parseUci(uci);
      if (!move || !('from' in move) || !('to' in move)) break;
      const moving = position.board.get(move.from);
      if (!moving) break;
      const fromFile = move.from & 7;
      const toFile = move.to & 7;
      const target = position.board.get(move.to);
      const promotion = 'promotion' in move ? move.promotion : undefined;
      const isEnPassant =
        moving.role === 'pawn' &&
        fromFile !== toFile &&
        target === undefined &&
        position.epSquare === move.to;
      const isCastling =
        moving.role === 'king' && Math.abs(toFile - fromFile) === 2;
      const isCapture = target !== undefined || isEnPassant;

      position.play(move);

      if (promotion !== undefined) {
        found.add('promotion');
        if (promotion !== 'queen') found.add('underpromotion');
      }
      if (isCastling) found.add('castling');
      if (isEnPassant) found.add('en passant');
      if (position.isCheck()) {
        const checkers = position.ctx().checkers;
        if (checkers.size() >= 2) found.add('double check');
        if (checkers.diff(SquareSet.fromSquare(move.to)).nonEmpty()) {
          found.add('discovered check');
        }
      }
      if (!isCapture && promotion === undefined && !position.isCheck()) {
        found.add('quiet move');
      }
    }
  }
  const order: DerivedTheme[] = [
    'promotion',
    'underpromotion',
    'castling',
    'en passant',
    'double check',
    'discovered check',
    'quiet move',
  ];
  return order.filter((theme) => found.has(theme));
}

export function mergeThemes(
  original: readonly string[],
  derived: readonly DerivedTheme[],
): string[] {
  const result = [...original];
  const seen = new Set(original.map((theme) => theme.toLowerCase()));
  for (const theme of derived) {
    const key = theme.toLowerCase();
    if (seen.has(key)) continue;
    if (theme === 'underpromotion' && seen.has('under promotion')) continue;
    if (theme === 'underpromotion' && seen.has('underpromotion')) continue;
    seen.add(key);
    result.push(theme);
  }
  return result;
}
