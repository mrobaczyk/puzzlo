import type { Key } from '@lichess-org/chessground/types';
import { makeSquare, parseUci } from 'chessops/util';
import { applyUci, positionFromFen } from '../chess/position';
import type { HintType, Puzzle } from '../domain/puzzle';
import type { SessionState } from './session-machine';

interface HintMove {
  uci: string;
}

export interface GeneratedHint {
  text: string;
  highlightedSquare?: Key;
}

function lineIndexForHint(puzzle: Puzzle, state: SessionState): number {
  return state.activeLine ?? state.solvedLines.findIndex((solved) => !solved);
}

function nextHintMove(puzzle: Puzzle, state: SessionState): HintMove | undefined {
  if (state.phase === 'prophylaxis') {
    return { uci: puzzle.prophylaxisUci };
  }
  if (state.phase !== 'tree') return undefined;

  const lineIndex = lineIndexForHint(puzzle, state);
  if (lineIndex < 0) return undefined;

  const line = puzzle.tree.lines[lineIndex];
  if (!line) throw new Error(`Missing variation ${lineIndex} in puzzle ${puzzle.id}`);
  const moveIndex = state.activeLine === null ? 0 : state.nextPly;
  const uci = line.moves[moveIndex];
  if (!uci) return undefined;

  return { uci };
}

function positionForHintMove(puzzle: Puzzle, state: SessionState) {
  const position = positionFromFen(puzzle.start.fen);
  if (state.phase === 'tree') {
    applyUci(position, puzzle.start.blunderUci);
    const line = puzzle.tree.lines[lineIndexForHint(puzzle, state)];
    const priorMoves =
      state.activeLine === null ? [] : (line?.moves.slice(0, state.nextPly) ?? []);
    for (const priorMove of priorMoves) applyUci(position, priorMove);
  }
  return position;
}

const PIECE_NAMES = {
  pawn: 'pawn',
  knight: 'knight',
  bishop: 'bishop',
  rook: 'rook',
  queen: 'queen',
  king: 'king',
} as const;

function hintedPiece(puzzle: Puzzle, state: SessionState) {
  const next = nextHintMove(puzzle, state);
  const move = next ? parseUci(next.uci) : undefined;
  if (!next || !move || !('from' in move)) return undefined;
  const position = positionForHintMove(puzzle, state);
  const piece = position.board.get(move.from);
  if (!piece) return undefined;
  return {
    piece,
    position,
    square: makeSquare(move.from),
    colorName: piece.color === 'white' ? 'white' : 'black',
    pieceName: PIECE_NAMES[piece.role],
  };
}

function pieceHint(puzzle: Puzzle, state: SessionState): GeneratedHint {
  const hinted = hintedPiece(puzzle, state);
  if (!hinted) {
    throw new Error(`Cannot determine the next piece for puzzle ${puzzle.id}`);
  }
  return {
    text: `Look at the ${hinted.colorName} ${hinted.pieceName} on ${hinted.square}.`,
    highlightedSquare: hinted.square,
  };
}

function pieceTypeHint(puzzle: Puzzle, state: SessionState): GeneratedHint {
  const hinted = hintedPiece(puzzle, state);
  if (!hinted) {
    throw new Error(`Cannot determine the next piece type for puzzle ${puzzle.id}`);
  }
  return {
    text: `Look for a ${hinted.colorName} ${hinted.pieceName} move.`,
  };
}

function moveKindHint(puzzle: Puzzle, state: SessionState): string {
  const next = nextHintMove(puzzle, state);
  const move = next ? parseUci(next.uci) : undefined;
  if (!next || !move || !('from' in move && 'to' in move)) {
    throw new Error(`Cannot determine the next move type for puzzle ${puzzle.id}`);
  }

  const position = positionForHintMove(puzzle, state);
  const movingPiece = position.board.get(move.from);
  const isCapture =
    position.board.get(move.to) !== undefined ||
    (movingPiece?.role === 'pawn' && position.epSquare === move.to);
  applyUci(position, next.uci);
  const givesCheck = position.isCheck();

  if ('promotion' in move && move.promotion !== undefined) {
    return `The move promotes a pawn${givesCheck ? ' with check' : ''}.`;
  }
  if (isCapture && givesCheck) return 'The move is a capture that gives check.';
  if (isCapture) return 'The move is a capture.';
  if (givesCheck) return 'The move gives check.';
  return 'The move is quiet: it is neither a capture nor a check.';
}

export function isHintAvailable(
  puzzle: Puzzle,
  state: SessionState,
  type: HintType,
): boolean {
  if (type === 'pieceType') {
    const hinted = hintedPiece(puzzle, state);
    return Boolean(
      hinted &&
        hinted.position.board.pieces(hinted.piece.color, hinted.piece.role).size() > 1,
    );
  }
  if (type !== 'goal') return true;
  if (state.phase !== 'tree') return false;
  const blunderer = positionFromFen(puzzle.start.fen).turn;
  const losingDiagnosis = blunderer === 'white' ? 'white-advantage' : 'black-advantage';
  return puzzle.diagnosis === losingDiagnosis;
}

export function createHint(puzzle: Puzzle, state: SessionState, type: HintType): GeneratedHint {
  if (type === 'goal') {
    const text =
      state.phase === 'prophylaxis'
        ? 'Find the move that avoids the blunder.'
        : puzzle.goal === 'draw'
          ? 'You have a chance to draw now.'
          : 'You are winning now.';
    return { text };
  }
  if (type === 'themes') {
    return {
      text:
        puzzle.themes.length > 0
          ? `Look for these themes: ${puzzle.themes.join(', ')}.`
          : 'No theme labels are available for this puzzle.',
    };
  }
  if (type === 'pieceType') return pieceTypeHint(puzzle, state);
  if (type === 'piece') return pieceHint(puzzle, state);
  return { text: moveKindHint(puzzle, state) };
}
