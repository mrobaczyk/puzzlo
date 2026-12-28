import { describe, expect, it } from 'vitest';
import { parseStockfishInfo } from '../src/engine/stockfish-wasm';

describe('Stockfish WASM info parsing', () => {
  it('parses depth, score and principal variation for multipv 1', () => {
    expect(
      parseStockfishInfo(
        'info depth 14 seldepth 18 multipv 1 score cp 45 nodes 1000 pv e2e4 e7e5 g1f3',
        'fen',
      ),
    ).toEqual({
      fen: 'fen',
      depth: 14,
      seldepth: 18,
      multipv: 1,
      scoreType: 'cp',
      scoreValue: 45,
      pv: ['e2e4', 'e7e5', 'g1f3'],
    });
  });

  it('parses additional multipv lines and ignores bound scores', () => {
    expect(
      parseStockfishInfo('info depth 8 multipv 2 score cp 10 pv d2d4', 'fen'),
    ).toMatchObject({ multipv: 2, scoreValue: 10, pv: ['d2d4'] });
    expect(
      parseStockfishInfo('info depth 8 seldepth 15 multipv 2 score cp 10 pv d2d4', 'fen'),
    ).toMatchObject({ depth: 8, seldepth: 15, multipv: 2 });
    expect(
      parseStockfishInfo(
        'info depth 8 multipv 1 score cp 10 lowerbound pv d2d4',
        'fen',
      ),
    ).toBeUndefined();
  });

  it('parses mate scores', () => {
    expect(
      parseStockfishInfo(
        'info depth 12 multipv 1 score mate -3 nodes 500 pv h7h8',
        'fen',
      ),
    ).toMatchObject({ scoreType: 'mate', scoreValue: -3, pv: ['h7h8'] });
  });
});
