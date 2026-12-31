import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeSquare, opposite, parseUci } from 'chessops/util';
import {
  glyphKindsForMove,
  type BoardGlyph,
  type BoardGlyphKind,
} from '../chess/board-glyph';
import { applyUci, INITIAL_FEN, positionFromFen, replayMoves } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import type { MoveFrame, MoveTokenRef } from '../session/move-history';
import type { AssessmentStage, SessionState } from '../session/session-machine';

export interface FailedMove {
  phase: 'tree' | 'prophylaxis';
  notation: string;
  kind: BoardGlyphKind;
  retryFen: string;
  retryLastMove: string | undefined;
  retryGlyph: BoardGlyph[] | undefined;
}

export function assessmentStage(state: SessionState): AssessmentStage {
  return state.assessmentStage ?? 'before';
}

export function solvingSideFor(selectedPuzzle: Puzzle): 'white' | 'black' {
  return opposite(positionFromFen(selectedPuzzle.start.fen).turn);
}

export function solverWasLosingBeforeBlunder(selectedPuzzle: Puzzle): boolean {
  const blunderer = positionFromFen(selectedPuzzle.start.fen).turn;
  const blundererAdvantage =
    blunderer === 'white' ? 'white-advantage' : 'black-advantage';
  return selectedPuzzle.diagnosis === blundererAdvantage;
}

export function goalOutcomeText(selectedPuzzle: Puzzle): string {
  return selectedPuzzle.goal === 'draw'
    ? 'You can now <strong>draw</strong>.'
    : 'You are now <strong>winning</strong>.';
}

export function positionAfterBlunderFor(selected: Puzzle) {
  const next = positionFromFen(selected.start.fen);
  applyUci(next, selected.start.blunderUci);
  return next;
}

export function nextMoveForSession(selected: Puzzle, state: SessionState): string | undefined {
  if (state.phase === 'prophylaxis') return selected.prophylaxisUci;
  if (state.phase !== 'tree' || state.activeLine === null) return undefined;
  return selected.tree.lines[state.activeLine]?.moves[state.nextPly];
}

export function nextTokenForSession(state: SessionState): MoveTokenRef | undefined {
  if (state.phase === 'prophylaxis') return { kind: 'preventive' };
  if (state.phase !== 'tree' || state.activeLine === null) return undefined;
  return { kind: 'line', lineIndex: state.activeLine, index: state.nextPly };
}

export function nextMoveBeforePosition(selected: Puzzle, state: SessionState) {
  if (state.phase === 'prophylaxis') return positionFromFen(selected.start.fen);
  if (state.phase !== 'tree' || state.activeLine === null) return undefined;
  const line = selected.tree.lines[state.activeLine];
  if (!line || state.nextPly >= line.moves.length) return undefined;
  const afterBlunder = positionAfterBlunderFor(selected);
  return replayMoves(makeFen(afterBlunder.toSetup()), line.moves.slice(0, state.nextPly));
}

export function nextMoveSan(selected: Puzzle, state: SessionState): string | undefined {
  const moveUci = nextMoveForSession(selected, state);
  const before = nextMoveBeforePosition(selected, state);
  const move = moveUci ? parseUci(moveUci) : undefined;
  if (!move || !before) return undefined;
  return makeSan(before, move);
}

export function resumedPosition(selected: Puzzle, state: SessionState) {
  if (state.phase === 'diagnosis') {
    return assessmentStage(state) === 'before'
      ? positionFromFen(selected.start.fen)
      : positionAfterBlunderFor(selected);
  }
  if (state.phase === 'tree') {
    const afterBlunder = positionAfterBlunderFor(selected);
    if (state.activeLine === null) return afterBlunder;
    const line = selected.tree.lines[state.activeLine];
    if (!line) throw new Error('Saved line was not found');
    return replayMoves(makeFen(afterBlunder.toSetup()), line.moves.slice(0, state.nextPly));
  }
  const start = positionFromFen(selected.start.fen);
  if (state.phase === 'complete' || state.phase === 'given-up') {
    applyUci(start, selected.prophylaxisUci);
  }
  return start;
}

export function lastMoveForSession(selected: Puzzle, state: SessionState): string | undefined {
  if (state.phase === 'diagnosis') {
    return assessmentStage(state) === 'before'
      ? selected.start.historyUci?.at(-1)
      : selected.start.blunderUci;
  }
  if (state.phase === 'tree') {
    if (state.activeLine === null || state.nextPly === 0) return selected.start.blunderUci;
    const line = selected.tree.lines[state.activeLine];
    return line?.moves[state.nextPly - 1] ?? selected.start.blunderUci;
  }
  if (state.phase === 'prophylaxis') return selected.start.historyUci?.at(-1);
  return state.phase === 'complete' || state.phase === 'given-up'
    ? selected.prophylaxisUci
    : undefined;
}

export function moveNotation(position: ReturnType<typeof positionFromFen>, moveUci: string): string {
  const move = parseUci(moveUci);
  if (!move) throw new Error(`Invalid move ${moveUci}`);
  const moveNumber = Number(makeFen(position.toSetup()).split(' ')[5] ?? 1);
  const prefix = position.turn === 'white' ? `${moveNumber}.` : `${moveNumber}...`;
  return `${prefix} ${makeSan(position, move)}`;
}

export function chessgroundLastMove(moveUci: string | undefined): Key[] {
  if (!moveUci) return [];
  const move = parseUci(moveUci);
  if (!move || !('from' in move) || !('to' in move)) {
    throw new Error(`Invalid last move ${moveUci}`);
  }
  return [makeSquare(move.from), makeSquare(move.to)];
}

export function glyphForMove(
  moveUci: string,
  kind: BoardGlyphKind,
  positionAfterMove: ReturnType<typeof positionFromFen>,
  extraKinds: readonly BoardGlyphKind[] = [],
): BoardGlyph[] {
  const destination = chessgroundLastMove(moveUci)[1];
  if (!destination) throw new Error(`Missing destination for move ${moveUci}`);
  const kinds = glyphKindsForMove(kind, positionAfterMove, extraKinds);
  return kinds.map((resolvedKind) => {
    if (resolvedKind === 'checkmate' || resolvedKind === 'stalemate') {
      const king = positionAfterMove.board.kingOf(positionAfterMove.turn);
      if (king !== undefined) {
        return { square: makeSquare(king), kind: resolvedKind };
      }
    }
    return { square: destination, kind: resolvedKind };
  });
}

export function resumedGlyph(
  selected: Puzzle,
  state: SessionState,
  displayedPosition: ReturnType<typeof positionFromFen>,
): BoardGlyph[] | undefined {
  if (state.phase === 'diagnosis') {
    if (assessmentStage(state) === 'before') return undefined;
    return glyphForMove(selected.start.blunderUci, 'blunder', displayedPosition);
  }
  if (state.solutionRevealed) return undefined;
  if (state.phase === 'tree' && (state.activeLine === null || state.nextPly === 0)) {
    return glyphForMove(selected.start.blunderUci, 'blunder', displayedPosition);
  }
  if (state.phase === 'complete' || state.phase === 'given-up') {
    return glyphForMove(selected.prophylaxisUci, 'correct', displayedPosition);
  }
  if (state.phase === 'tree' && state.activeLine !== null && state.nextPly % 2 === 1) {
    const move = selected.tree.lines[state.activeLine]?.moves[state.nextPly - 1];
    if (move) return glyphForMove(move, 'correct', displayedPosition);
  }
  return undefined;
}

export function glyphForPlayedMove(
  moveUci: string,
  positionAfterMove: ReturnType<typeof positionFromFen>,
  wasHinted: boolean,
): BoardGlyph[] | undefined {
  if (!wasHinted) return glyphForMove(moveUci, 'correct', positionAfterMove);
  if (positionAfterMove.isCheckmate()) {
    return glyphForMove(moveUci, 'checkmate', positionAfterMove);
  }
  if (positionAfterMove.isStalemate()) {
    return glyphForMove(moveUci, 'stalemate', positionAfterMove);
  }
  return undefined;
}

export function glyphForFrame(frame: MoveFrame): BoardGlyph[] | undefined {
  if (!frame.glyph || !frame.lastMove) return undefined;
  const isSolverMove = frame.token?.kind === 'line' && frame.token.index % 2 === 0;
  const baseKind = isSolverMove ? 'correct' : frame.glyph;
  return glyphForMove(frame.lastMove, baseKind, positionFromFen(frame.fen));
}

export function arrowShapeForMove(
  moveUci: string,
  brush: string,
  lineLabel?: string,
): DrawShape | undefined {
  const move = parseUci(moveUci);
  if (!move || !('from' in move) || !('to' in move)) return undefined;
  const orig = makeSquare(move.from);
  const dest = makeSquare(move.to);
  const promotion = moveUci.length === 5 ? `=${moveUci[4]?.toUpperCase()}` : undefined;
  const labelParts = [
    ...(lineLabel !== undefined ? [lineLabel] : []),
    ...(promotion ? [promotion] : []),
  ];
  return {
    orig,
    dest,
    brush,
    ...(labelParts.length > 0 ? { label: { text: labelParts.join('') } } : {}),
  };
}

export function parseMoveToken(value: string | undefined): MoveTokenRef | undefined {
  if (!value) return undefined;
  const [kind, first, second] = value.split(':');
  if (kind === 'history') {
    const index = Number(first);
    return Number.isInteger(index) ? { kind: 'history', index } : undefined;
  }
  if (kind === 'blunder') return { kind: 'blunder' };
  if (kind === 'preventive') return { kind: 'preventive' };
  if (kind === 'line') {
    const lineIndex = Number(first);
    const index = Number(second);
    return Number.isInteger(lineIndex) && Number.isInteger(index)
      ? { kind: 'line', lineIndex, index }
      : undefined;
  }
  return undefined;
}

export function sameMoveToken(left: MoveTokenRef, right: MoveTokenRef): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'history' && right.kind === 'history') return left.index === right.index;
  if (left.kind === 'line' && right.kind === 'line') {
    return left.lineIndex === right.lineIndex && left.index === right.index;
  }
  return true;
}

export function frameIndexForToken(frames: MoveFrame[], token: MoveTokenRef): number {
  return frames.findIndex((frame) => frame.token && sameMoveToken(frame.token, token));
}

export function tokenWasPlayedByUser(
  state: SessionState,
  token: MoveTokenRef,
): boolean {
  if (token.kind === 'line') {
    if (state.playedLinePlies) {
      return token.index < (state.playedLinePlies[token.lineIndex] ?? 0);
    }
    if (state.solvedLines[token.lineIndex]) return true;
    return (
      state.phase === 'tree' &&
      state.activeLine === token.lineIndex &&
      token.index < state.nextPly
    );
  }
  if (token.kind === 'preventive') return state.phase === 'complete';
  return true;
}

export function previewForToken(
  selectedPuzzle: Puzzle,
  token: MoveTokenRef,
  includeCorrectGlyph = true,
): { fen: string; lastMove?: string; glyph?: BoardGlyph[] } | undefined {
  const history = selectedPuzzle.start.historyUci ?? [];
  if (token.kind === 'history') {
    const move = history[token.index];
    if (!move) return undefined;
    const pos = positionFromFen(INITIAL_FEN);
    for (let index = 0; index <= token.index; index++) {
      applyUci(pos, history[index]!);
    }
    return { fen: makeFen(pos.toSetup()), lastMove: move };
  }
  if (token.kind === 'blunder') {
    const pos = positionFromFen(selectedPuzzle.start.fen);
    applyUci(pos, selectedPuzzle.start.blunderUci);
    return {
      fen: makeFen(pos.toSetup()),
      lastMove: selectedPuzzle.start.blunderUci,
      glyph: glyphForMove(selectedPuzzle.start.blunderUci, 'blunder', pos),
    };
  }
  if (token.kind === 'preventive') {
    const pos = positionFromFen(selectedPuzzle.start.fen);
    applyUci(pos, selectedPuzzle.prophylaxisUci);
    return {
      fen: makeFen(pos.toSetup()),
      lastMove: selectedPuzzle.prophylaxisUci,
      ...(includeCorrectGlyph
        ? { glyph: glyphForMove(selectedPuzzle.prophylaxisUci, 'correct', pos) }
        : {}),
    };
  }
  const line = selectedPuzzle.tree.lines[token.lineIndex];
  const lastMove = line?.moves[token.index];
  if (!line || !lastMove) return undefined;
  const pos = positionFromFen(selectedPuzzle.start.fen);
  applyUci(pos, selectedPuzzle.start.blunderUci);
  for (let index = 0; index <= token.index; index++) {
    applyUci(pos, line.moves[index]!);
  }
  const glyph =
    token.index % 2 === 0
      ? glyphForPlayedMove(lastMove, pos, !includeCorrectGlyph)
      : pos.isCheckmate()
        ? glyphForMove(lastMove, 'checkmate', pos)
        : pos.isStalemate()
          ? glyphForMove(lastMove, 'stalemate', pos)
          : undefined;
  return {
    fen: makeFen(pos.toSetup()),
    lastMove,
    ...(glyph ? { glyph } : {}),
  };
}

export function prophylaxisPhaseLabel(selectedPuzzle: Puzzle): string {
  if (selectedPuzzle.diagnosis === 'balanced') return 'Save draw';
  const blundererSide = positionFromFen(selectedPuzzle.start.fen).turn;
  const blundererAdvantage =
    blundererSide === 'white' ? 'white-advantage' : 'black-advantage';
  return selectedPuzzle.diagnosis === blundererAdvantage ? 'Keep advantage' : 'Prevent';
}
