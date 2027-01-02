import { SquareSet } from 'chessops/squareSet';
import { parseUci } from 'chessops/util';
import { applyUci, positionFromFen } from '../../src/chess/position';
import type { PuzzleGoal, PuzzleLine } from '../../src/domain/puzzle';

export type DerivedTheme =
  | 'promotion'
  | 'underpromotion'
  | 'castling'
  | 'en passant'
  | 'double check';

export function deriveThemes(puzzle: {
  startFen: string;
  blunderUci: string;
  lines: PuzzleLine[];
  goal: PuzzleGoal;
}): DerivedTheme[] {
  void puzzle.goal;
  const found = new Set<DerivedTheme>();
  for (const line of puzzle.lines) {
    const position = positionFromFen(puzzle.startFen);
    applyUci(position, puzzle.blunderUci);
    for (const [index, uci] of line.moves.entries()) {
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
      const isCastling = moving.role === 'king' && Math.abs(toFile - fromFile) === 2;

      position.play(move);

      // Only solver moves describe the puzzle solution theme.
      if (index % 2 !== 0) continue;
      if (promotion !== undefined) {
        found.add('promotion');
        if (promotion !== 'queen') found.add('underpromotion');
      }
      if (isCastling) found.add('castling');
      if (isEnPassant) found.add('en passant');
      if (position.isCheck() && position.ctx().checkers.size() >= 2) {
        found.add('double check');
      }
    }
  }
  const order: DerivedTheme[] = [
    'promotion',
    'underpromotion',
    'castling',
    'en passant',
    'double check',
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
    seen.add(key);
    result.push(theme);
  }
  return result;
}
