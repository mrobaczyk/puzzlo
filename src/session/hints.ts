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

function pieceHint(puzzle: Puzzle, state: SessionState): GeneratedHint {
  const next = nextHintMove(puzzle, state);
  const move = next ? parseUci(next.uci) : undefined;
  if (!next || !move || !('from' in move)) {
    throw new Error(`Cannot determine the next piece for puzzle ${puzzle.id}`);
  }

  const position = positionForHintMove(puzzle, state);
  const piece = position.board.get(move.from);
  if (!piece) throw new Error(`No piece on ${makeSquare(move.from)} for puzzle ${puzzle.id}`);
  const pieceName: Record<typeof piece.role, string> = {
    pawn: 'pawn',
    knight: 'knight',
    bishop: 'bishop',
    rook: 'rook',
    queen: 'queen',
    king: 'king',
  };
  const colorName = piece.color === 'white' ? 'white' : 'black';
  const square = makeSquare(move.from);
  return {
    text: `Look at the ${colorName} ${pieceName[piece.role]} on ${square}.`,
    highlightedSquare: square,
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

export function createHint(puzzle: Puzzle, state: SessionState, type: HintType): GeneratedHint {
  if (type === 'goal') {
    const text =
      state.phase === 'prophylaxis'
        ? 'Prevent the blunder and keep the position safe.'
        : puzzle.goal === 'draw'
          ? 'Find a way to save the draw.'
          : 'Find a winning continuation.';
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
  if (type === 'treeShape') {
    const branchCount = puzzle.tree.lines.length;
    const maxPlies = Math.max(...puzzle.tree.lines.map((line) => line.moves.length));
    const depthUnit = maxPlies === 1 ? 'half-move' : 'half-moves';
    return {
      text: `The solution has ${branchCount} ${branchCount === 1 ? 'branch' : 'branches'} and is up to ${maxPlies} ${depthUnit} deep.`,
    };
  }
  if (type === 'piece') return pieceHint(puzzle, state);
  return { text: moveKindHint(puzzle, state) };
}
