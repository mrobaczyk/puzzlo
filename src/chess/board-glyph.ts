import type { DrawShape } from '@lichess-org/chessground/draw';
import { endgameGlyphs, glyphToSvg } from '@lichess-org/chessground/glyph';
import type { Key } from '@lichess-org/chessground/types';
import type { Chess } from 'chessops/chess';

export type BoardGlyphKind =
  | 'blunder'
  | 'correct'
  | 'incorrect'
  | 'checkmate'
  | 'stalemate'
  | 'good';

export type BoardGlyph = {
  square: Key;
  kind: BoardGlyphKind;
};

export const MAX_BOARD_GLYPHS_PER_SQUARE = 4;

const glyphs = glyphToSvg(MAX_BOARD_GLYPHS_PER_SQUARE);
const endgames = endgameGlyphs(MAX_BOARD_GLYPHS_PER_SQUARE);
const GOOD_MOVE_FILL = '#56b4e9';

export function glyphKindForMove(kind: BoardGlyphKind, positionAfterMove: Chess): BoardGlyphKind {
  if (positionAfterMove.isCheckmate()) return 'checkmate';
  if (positionAfterMove.isStalemate()) return 'stalemate';
  return kind;
}

export function glyphKindsForMove(
  kind: BoardGlyphKind,
  positionAfterMove: Chess,
  extraKinds: readonly BoardGlyphKind[] = [],
): BoardGlyphKind[] {
  if (kind === 'correct') {
    const kinds: BoardGlyphKind[] = ['correct'];
    if (positionAfterMove.isCheckmate()) kinds.push('checkmate');
    else if (positionAfterMove.isStalemate()) kinds.push('stalemate');
    kinds.push(...extraKinds);
    return kinds;
  }
  return [glyphKindForMove(kind, positionAfterMove), ...extraKinds];
}

export function notationForGlyph(notation: string, kind: BoardGlyphKind): string {
  return kind === 'checkmate' ? notation.replace(/#+$/, '') : notation;
}

export function boardGlyphPosition(square: Key, orientation: 'white' | 'black') {
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
  const rank = Number(square[1]) - 1;
  return {
    column: orientation === 'white' ? file : 7 - file,
    row: orientation === 'white' ? 7 - rank : rank,
  };
}

export function stackedBoardGlyphs(
  boardGlyphs: readonly BoardGlyph[],
): Array<BoardGlyph & { stack: number }> {
  const counts = new Map<Key, number>();
  const result: Array<BoardGlyph & { stack: number }> = [];
  for (const glyph of boardGlyphs) {
    const stack = counts.get(glyph.square) ?? 0;
    if (stack >= MAX_BOARD_GLYPHS_PER_SQUARE) continue;
    counts.set(glyph.square, stack + 1);
    result.push({ ...glyph, stack });
  }
  return result;
}

export function boardGlyphSvg(kind: BoardGlyphKind, stack: number): string {
  if (kind === 'checkmate') return endgames.mate(stack);
  if (kind === 'stalemate') return endgames.stalemate(stack);
  if (kind === 'good') {
    const renderGood = glyphs['!'];
    if (!renderGood) throw new Error('Missing board glyph !');
    return renderGood(stack).replaceAll('#22ac38', GOOD_MOVE_FILL);
  }
  const key = kind === 'blunder' ? '??' : kind === 'correct' ? '\u2713' : '\u2717';
  const render = glyphs[key];
  if (!render) throw new Error(`Missing board glyph ${key}`);
  return render(stack);
}

export function boardGlyphShapes(
  boardGlyphs: readonly BoardGlyph[],
  hintSquare?: Key,
): DrawShape[] {
  const shapes: DrawShape[] = stackedBoardGlyphs(boardGlyphs)
    .map((glyph) => ({
      orig: glyph.square,
      customSvg: { html: boardGlyphSvg(glyph.kind, glyph.stack) },
    }))
    .reverse();
  if (hintSquare) shapes.push({ orig: hintSquare, brush: 'yellow' });
  return shapes;
}
