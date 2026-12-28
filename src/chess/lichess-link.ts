import { makeSan } from 'chessops/san';
import { makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import type { Puzzle } from '../domain/puzzle';
import { positionFromFen } from './position';

export function lichessLink(puzzle: Puzzle): { href: string; label: string } {
  if (puzzle.source === 'lichess-game' && /^[A-Za-z0-9]{5}$/.test(puzzle.id)) {
    return {
      href: `https://lichess.org/training/${puzzle.id}`,
      label: 'View puzzle on Lichess',
    };
  }
  if (puzzle.sourceGameUrl) {
    return {
      href: puzzle.sourceGameUrl,
      label: 'View source game on Lichess',
    };
  }

  const position = positionFromFen(puzzle.start.fen);
  const move = parseUci(puzzle.start.blunderUci);
  if (!move) throw new Error(`Invalid blunder move in puzzle ${puzzle.id}`);
  const moveNumber = Number(makeFen(position.toSetup()).split(' ')[5] ?? 1);
  const movePrefix = position.turn === 'white' ? `${moveNumber}.` : `${moveNumber}...`;
  const pgn = `[Event "Puzzlo analysis"]\n[SetUp "1"]\n[FEN "${puzzle.start.fen}"]\n\n${movePrefix} ${makeSan(position, move)} *`;

  return {
    href: `https://lichess.org/analysis/pgn/${encodeURIComponent(pgn)}`,
    label: 'Analyze position on Lichess',
  };
}
