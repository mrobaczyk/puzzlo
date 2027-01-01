import { describe, expect, it } from 'vitest';
import { makeFen } from 'chessops/fen';
import { applyUci, INITIAL_FEN, positionFromFen } from '../../src/chess/position';
import {
  gameIdFromUrl,
  historyUciFromPgn,
  sourceUrlForGame,
} from '../../scripts/puzzle-expansion/lichess-history';

describe('Lichess history resolution', () => {
  it('extracts game ids and source links', () => {
    expect(gameIdFromUrl('https://lichess.org/game/SaUCYuet/black#107')).toBe('SaUCYuet');
    expect(gameIdFromUrl('https://lichess.org/SaUCYuet#106')).toBe('SaUCYuet');
    expect(sourceUrlForGame('https://lichess.org/game/SaUCYuet/black#107')).toBe(
      'https://lichess.org/SaUCYuet#106',
    );
  });

  it('replays PGN SAN moves to the puzzle start FEN', () => {
    const pgn = '[Event "test"]\n\n1. e4 e5 2. Nf3 *';
    const position = positionFromFen(INITIAL_FEN);
    for (const move of ['e2e4', 'e7e5', 'g1f3']) applyUci(position, move);
    const startFen = makeFen(position.toSetup());
    expect(historyUciFromPgn(pgn, startFen)).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(historyUciFromPgn(pgn, '8/8/8/8/8/8/8/8 w - - 0 1')).toBeUndefined();
  });
});
