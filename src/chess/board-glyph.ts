import type { Key } from '@lichess-org/chessground/types';

export type BoardGlyph = {
  square: Key;
  kind: 'blunder' | 'correct' | 'incorrect';
};

export function boardGlyphPosition(square: Key, orientation: 'white' | 'black') {
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
  const rank = Number(square[1]) - 1;
  return {
    column: orientation === 'white' ? file : 7 - file,
    row: orientation === 'white' ? 7 - rank : rank,
  };
}
