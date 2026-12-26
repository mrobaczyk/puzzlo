import { describe, expect, it } from 'vitest';
import { boardGlyphPosition } from '../src/chess/board-glyph';

describe('board glyph positioning', () => {
  it('places glyphs on the correct squares for either board orientation', () => {
    expect(boardGlyphPosition('a1', 'white')).toEqual({ column: 0, row: 7 });
    expect(boardGlyphPosition('h8', 'white')).toEqual({ column: 7, row: 0 });
    expect(boardGlyphPosition('c2', 'white')).toEqual({ column: 2, row: 6 });
    expect(boardGlyphPosition('a1', 'black')).toEqual({ column: 7, row: 0 });
    expect(boardGlyphPosition('h8', 'black')).toEqual({ column: 0, row: 7 });
    expect(boardGlyphPosition('c2', 'black')).toEqual({ column: 5, row: 1 });
  });
});
