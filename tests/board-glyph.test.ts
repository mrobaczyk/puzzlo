import { describe, expect, it } from 'vitest';
import {
  boardGlyphPosition,
  boardGlyphShapes,
  boardGlyphSvg,
  glyphKindForMove,
  glyphKindsForMove,
  notationForGlyph,
  stackedBoardGlyphs,
  type BoardGlyph,
} from '../src/chess/board-glyph';
import { applyUci, positionFromFen } from '../src/chess/position';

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

describe('checkmate glyph resolution', () => {
  it('keeps the checkmark alongside checkmate and extra good-move glyphs', () => {
    const mating = positionFromFen(
      'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    );
    applyUci(mating, 'd8h4');
    expect(glyphKindsForMove('correct', mating)).toEqual(['correct', 'checkmate']);

    const quiet = positionFromFen(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    );
    applyUci(quiet, 'e2e4');
    expect(glyphKindsForMove('correct', quiet)).toEqual(['correct']);
    expect(glyphKindsForMove('correct', quiet, ['good'])).toEqual(['correct', 'good']);
    expect(glyphKindsForMove('incorrect', quiet)).toEqual(['incorrect']);
  });

  it('returns checkmate for a mating position and keeps the base kind otherwise', () => {
    const mating = positionFromFen(
      'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    );
    applyUci(mating, 'd8h4');
    expect(glyphKindForMove('correct', mating)).toBe('checkmate');

    const quiet = positionFromFen(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    );
    applyUci(quiet, 'e2e4');
    expect(glyphKindForMove('correct', quiet)).toBe('correct');

    const stalemate = positionFromFen('7k/8/5K2/6Q1/8/8/8/8 w - - 0 1');
    applyUci(stalemate, 'g5g6');
    expect(glyphKindForMove('correct', stalemate)).toBe('stalemate');
  });
});

describe('checkmate notation', () => {
  it('strips the trailing mate suffix only for checkmate glyphs', () => {
    expect(notationForGlyph('4. Qxf7#', 'checkmate')).toBe('4. Qxf7');
    expect(notationForGlyph('4. Qxf7#', 'correct')).toBe('4. Qxf7#');
    expect(notationForGlyph('3... Nf6', 'blunder')).toBe('3... Nf6');
  });
});

describe('Lichess glyph stacking', () => {
  it('stacks multiple glyphs on one square and caps them at four', () => {
    const glyphs: BoardGlyph[] = [
      { square: 'e4', kind: 'correct' },
      { square: 'd5', kind: 'blunder' },
      { square: 'e4', kind: 'checkmate' },
      { square: 'e4', kind: 'incorrect' },
      { square: 'e4', kind: 'blunder' },
      { square: 'e4', kind: 'correct' },
      { square: 'd5', kind: 'correct' },
    ];
    expect(stackedBoardGlyphs(glyphs).map(({ square, kind, stack }) => ({ square, kind, stack })))
      .toEqual([
        { square: 'e4', kind: 'correct', stack: 0 },
        { square: 'd5', kind: 'blunder', stack: 0 },
        { square: 'e4', kind: 'checkmate', stack: 1 },
        { square: 'e4', kind: 'incorrect', stack: 2 },
        { square: 'e4', kind: 'blunder', stack: 3 },
        { square: 'd5', kind: 'correct', stack: 1 },
      ]);
  });

  it('uses Lichess SVG colors and distinct stack offsets', () => {
    expect(boardGlyphSvg('blunder', 0)).toContain('#df5353');
    expect(boardGlyphSvg('correct', 0)).toContain('#22ac38');
    expect(boardGlyphSvg('incorrect', 0)).toContain('#df5353');
    expect(boardGlyphSvg('checkmate', 0)).toContain('#df5353');
    expect(boardGlyphSvg('checkmate', 1)).not.toBe(boardGlyphSvg('checkmate', 0));
    expect(boardGlyphSvg('good', 0)).toContain('#56b4e9');
    expect(boardGlyphSvg('good', 0)).not.toContain('#22ac38');
    expect(boardGlyphSvg('good', 1)).not.toBe(boardGlyphSvg('good', 0));
    expect(boardGlyphSvg('white-better', 0)).toContain('#aaa');
    expect(boardGlyphSvg('black-better', 0)).toContain('#444');
    expect(boardGlyphSvg('equal', 0)).toContain('#82c2ef');
    expect(boardGlyphSvg('stalemate', 0)).toContain('#82c2ef');
    expect(boardGlyphSvg('stalemate', 1)).not.toBe(boardGlyphSvg('stalemate', 0));
  });

  it('builds customSvg auto shapes in Lichess stack order and keeps the hint shape', () => {
    const shapes = boardGlyphShapes(
      [
        { square: 'e4', kind: 'correct' },
        { square: 'e4', kind: 'checkmate' },
      ],
      'd4',
    );
    expect(shapes).toHaveLength(3);
    expect(shapes[0]?.customSvg?.html).toBe(boardGlyphSvg('checkmate', 1));
    expect(shapes[1]?.customSvg?.html).toBe(boardGlyphSvg('correct', 0));
    expect(shapes[2]).toEqual({
      orig: 'd4',
      brush: 'yellow',
    });
  });
});
