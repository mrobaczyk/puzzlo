import type { DrawShape } from '@lichess-org/chessground/draw';
import { makeSan } from 'chessops/san';
import { opposite, parseUci } from 'chessops/util';
import { applyUci } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import { arrowShapeForMove, positionAfterBlunderFor, solvingSideFor } from './puzzle-view';

export interface BranchDifference {
  oldMove: string;
  newMove: string;
  moveIndex: number;
  prefixMoves: string[];
  oldLineIndex: number;
  newLineIndex: number;
}

export function commonPrefixLength(left: readonly string[], right: readonly string[]): number {
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) {
    shared++;
  }
  return shared;
}

export function branchDifferenceBetween(
  previousMoves: readonly string[],
  nextMoves: readonly string[],
  oldLineIndex: number,
  newLineIndex: number,
): BranchDifference | undefined {
  const shared = commonPrefixLength(previousMoves, nextMoves);
  if (
    shared >= previousMoves.length ||
    shared >= nextMoves.length ||
    shared % 2 !== 1
  ) {
    return undefined;
  }
  const oldMove = previousMoves[shared];
  const newMove = nextMoves[shared];
  if (!oldMove || !newMove || oldMove === newMove) return undefined;
  return {
    oldMove,
    newMove,
    moveIndex: shared,
    prefixMoves: nextMoves.slice(0, shared),
    oldLineIndex,
    newLineIndex,
  };
}

export function branchDifferenceForLine(
  selectedPuzzle: Puzzle,
  lineIndex: number,
): BranchDifference | undefined {
  const moves = selectedPuzzle.tree.lines[lineIndex]?.moves;
  if (!moves) return undefined;
  let best: BranchDifference | undefined;
  for (const [otherIndex, other] of selectedPuzzle.tree.lines.entries()) {
    if (otherIndex === lineIndex) continue;
    const difference = branchDifferenceBetween(other.moves, moves, otherIndex, lineIndex);
    if (difference && (!best || difference.moveIndex > best.moveIndex)) best = difference;
  }
  return best;
}

export function branchLineIndicesForMove(
  selectedPuzzle: Puzzle,
  difference: BranchDifference,
  move: string,
  fallbackLineIndex: number,
): number[] {
  const indices: number[] = [];
  for (const [lineIndex, line] of selectedPuzzle.tree.lines.entries()) {
    if (line.moves.length <= difference.moveIndex) continue;
    const prefixMatches = difference.prefixMoves.every(
      (prefixMove, index) => line.moves[index] === prefixMove,
    );
    if (!prefixMatches) continue;
    if (line.moves[difference.moveIndex] === move) indices.push(lineIndex);
  }
  return indices.length > 0 ? indices : [fallbackLineIndex];
}

export function formatLineNumberRange(indices: readonly number[]): string {
  const numbers = [...new Set(indices)]
    .map((index) => index + 1)
    .sort((left, right) => left - right);
  const parts: string[] = [];
  let start = numbers[0];
  let previous = numbers[0];
  for (const value of numbers.slice(1)) {
    if (previous !== undefined && value === previous + 1) {
      previous = value;
      continue;
    }
    if (start !== undefined && previous !== undefined) {
      parts.push(start === previous ? `${start}` : `${start}-${previous}`);
    }
    start = value;
    previous = value;
  }
  if (start !== undefined && previous !== undefined) {
    parts.push(start === previous ? `${start}` : `${start}-${previous}`);
  }
  return parts.join(', ');
}

export function branchArrowsForDifference(
  selectedPuzzle: Puzzle,
  difference: BranchDifference | undefined,
): DrawShape[] {
  if (!difference) return [];
  const oldLabel = formatLineNumberRange(
    branchLineIndicesForMove(
      selectedPuzzle,
      difference,
      difference.oldMove,
      difference.oldLineIndex,
    ),
  );
  const newLabel = formatLineNumberRange(
    branchLineIndicesForMove(
      selectedPuzzle,
      difference,
      difference.newMove,
      difference.newLineIndex,
    ),
  );
  if (difference.oldMove.slice(0, 4) === difference.newMove.slice(0, 4)) {
    const newArrow = arrowShapeForMove(difference.newMove, 'blue', newLabel);
    return newArrow ? [newArrow] : [];
  }
  const oldArrow = arrowShapeForMove(difference.oldMove, 'yellow', oldLabel);
  const newArrow = arrowShapeForMove(difference.newMove, 'blue', newLabel);
  return [...(oldArrow ? [oldArrow] : []), ...(newArrow ? [newArrow] : [])];
}

export function branchDifferenceNotice(
  selectedPuzzle: Puzzle,
  difference: BranchDifference | undefined,
): string | undefined {
  if (!difference) return undefined;
  const position = positionAfterBlunderFor(selectedPuzzle);
  for (const move of difference.prefixMoves) applyUci(position, move);
  const oldMove = parseUci(difference.oldMove);
  const newMove = parseUci(difference.newMove);
  if (!oldMove || !newMove) return undefined;
  const solver = solvingSideFor(selectedPuzzle);
  const moverSide = difference.moveIndex % 2 === 0 ? solver : opposite(solver);
  const color = moverSide === 'white' ? 'White' : 'Black';
  const movePrefix =
    position.turn === 'white' ? `${position.fullmoves}. ` : `${position.fullmoves}... `;
  return `${color} plays ${movePrefix}${makeSan(position, newMove)} instead of ${makeSan(position, oldMove)}.`;
}
