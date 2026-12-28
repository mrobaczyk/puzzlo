import { Chess } from 'chessops/chess';
import { parseFen, makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';

export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function positionFromFen(fen: string): Chess {
  const setup = parseFen(fen);
  if (!setup.isOk) throw new Error(`Invalid FEN: ${fen}`);

  const position = Chess.fromSetup(setup.unwrap());
  if (!position.isOk) throw new Error(`Invalid chess position: ${fen}`);
  return position.unwrap();
}

export function applyUci(position: Chess, uci: string): void {
  const move = parseUci(uci);
  if (!move || !position.isLegal(move)) {
    throw new Error(`Illegal move ${uci} in position ${makeFen(position.toSetup())}`);
  }
  position.play(move);
}

export function replayMoves(fen: string, moves: string[]): Chess {
  const position = positionFromFen(fen);
  for (const move of moves) applyUci(position, move);
  return position;
}
