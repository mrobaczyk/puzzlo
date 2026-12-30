import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Dests, Key } from '@lichess-org/chessground/types';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { makeSan } from 'chessops/san';
import { makeFen } from 'chessops/fen';
import { makeSquare, opposite, parseSquare, parseUci } from 'chessops/util';
import { compat } from 'chessops';
import { puzzles } from './data/puzzles';
import {
  isTestPuzzle,
  testPuzzleForPath,
  testPuzzleIndex,
  testPuzzleUrlPath,
  testPuzzles,
} from './data/test-puzzles';
import { chooseRandomPuzzle } from './data/filter-puzzles';
import { hintScope, type Diagnosis, type HintType, type Puzzle } from './domain/puzzle';
import { lichessLink } from './chess/lichess-link';
import {
  boardGlyphPosition,
  boardGlyphShapes,
  boardGlyphSvg,
  glyphKindForMove,
  glyphKindsForMove,
  notationForGlyph,
  type BoardGlyph,
  type BoardGlyphKind,
} from './chess/board-glyph';
import { applyUci, INITIAL_FEN, positionFromFen, replayMoves } from './chess/position';
import { validatePuzzleSet } from './chess/validate-puzzles';
import { StockfishAnalysis, type StockfishInfo } from './engine/stockfish-wasm';
import { povChances, povDiff, type EvalScore } from './engine/winning-chances';
import {
  answerDiagnosis,
  createSession,
  giveUp,
  giveUpTree,
  migrateHintState,
  nextLineToSolve,
  revealProphylaxisSolution,
  revealedMoveCount,
  selectLine,
  startProphylaxis,
  startTree,
  submitProphylaxis,
  submitTreeMove,
  useHint,
  usedHintCount,
  availableHintCount,
  type AssessmentStage,
  type SessionState,
} from './session/session-machine';
import {
  IndexedDbProgressStore,
  InMemoryProgressStore,
  ResilientProgressStore,
  type PuzzleProgress,
} from './storage/progress-store';
import { moveHistory, type MoveFrame, type MoveTokenRef } from './session/move-history';
import { progressStatusFor, puzzleFingerprint, resolveSavedSession } from './session/resume';
import { buildVariationTree, type VariationTreeChild, type VariationTreeNode } from './session/variation-tree';
import './styles.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Missing #app element');
const root: HTMLDivElement = app;

const BOARD_SIZE_STORAGE_KEY = 'puzzlo.boardSize';
const DEFAULT_BOARD_SIZE = 580;
const MIN_BOARD_SIZE = 320;
const MAX_BOARD_SIZE = 750;

function clampBoardSize(width: number): number {
  const shellWidth = Math.min(window.innerWidth - 40, 1200);
  const availableMax = Math.max(
    MIN_BOARD_SIZE,
    shellWidth - 24 - 420,
  );
  const max = Math.min(MAX_BOARD_SIZE, availableMax);
  return Math.max(MIN_BOARD_SIZE, Math.min(max, width));
}

function applyBoardSize(width: number): void {
  root.style.setProperty('--board-size', `${Math.round(clampBoardSize(width))}px`);
}

function currentBoardSize(): number {
  const value = Number.parseFloat(getComputedStyle(root).getPropertyValue('--board-size'));
  return clampBoardSize(Number.isFinite(value) ? value : DEFAULT_BOARD_SIZE);
}

function saveBoardSize(width: number): void {
  const clamped = clampBoardSize(width);
  applyBoardSize(clamped);
  try {
    localStorage.setItem(BOARD_SIZE_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage failures; resizing still works for the current session.
  }
}

function restoreBoardSize(): void {
  try {
    const saved = Number(localStorage.getItem(BOARD_SIZE_STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) {
      applyBoardSize(saved);
      return;
    }
  } catch {
    // Ignore storage failures.
  }
  applyBoardSize(DEFAULT_BOARD_SIZE);
}

restoreBoardSize();

const store = new ResilientProgressStore(
  new IndexedDbProgressStore(),
  new InMemoryProgressStore(),
  (error: unknown) => {
    storageFallback = true;
    console.warn(
      'IndexedDB is unavailable. Progress will not be saved after this tab closes.',
      error,
    );
    if (root.querySelector('.topbar')) render();
  },
);
let ground: Api | undefined;
let puzzle: Puzzle | undefined;
let session: SessionState | undefined;
let position: ReturnType<typeof positionFromFen> | undefined;
let progressMap = new Map<string, PuzzleProgress>();
let lastError = '';
let topbarNotice = '';
let topbarNoticeTimer: ReturnType<typeof setTimeout> | undefined;
let storageFallback = false;
let hintsCollapsed = false;
let hintEntries: Array<{ text: string; highlightedSquare?: Key; type?: HintType }> = [];
let lastMoveUci: string | undefined;
let failedMove:
  | {
      phase: 'tree' | 'prophylaxis';
      notation: string;
      kind: BoardGlyphKind;
      retryFen: string;
      retryLastMove: string | undefined;
      retryGlyph: BoardGlyph[] | undefined;
    }
  | undefined;
let boardGlyph: BoardGlyph[] | undefined;
type AssessmentFeedback =
  | { kind: 'diagnosis'; answer: Diagnosis; correct: boolean }
  | { kind: 'outcome'; answer: 'win' | 'draw'; correct: boolean };
let diagnosisFeedback: AssessmentFeedback | undefined;
let boardConfigKey: string | undefined;
let historyIndex: number | null = null;
const GAME_HISTORY_COLLAPSED_HEAD = 6;
const GAME_HISTORY_COLLAPSED_TAIL = 6;
let gameHistoryExpanded = false;
let treePreview:
  | { fen: string; lastMove?: string; glyph?: BoardGlyph[]; token: MoveTokenRef }
  | undefined;
let pendingPromotion: { origin: Key; destination: Key; color: 'white' | 'black' } | undefined;
let keyboardCursor: Key | undefined;
let keyboardSelected: Key | undefined;
let boardCanMove = false;
let hadRetryButton = false;
let hadNextButton = false;
let hadPromotionDialog = false;
let globalShortcutsBound = false;
let lineTransitionInProgress = false;
let lineTransitionToken = 0;
let lastCompletedLineIndex: number | null = null;
let lastPlayedTreeToken: MoveTokenRef | undefined;
let branchMoveArrows: DrawShape[] = [];
let prophylaxisMoveAttempted = false;
let nextMoveRevealed = false;
let boardNotice = '';
let boardNoticeTimer: ReturnType<typeof setTimeout> | undefined;
interface AnalysisEntry {
  fen: string;
  lastMove?: string;
  notation?: string;
  token?: MoveTokenRef;
  treeToken?: MoveTokenRef;
}

let analysisMode = false;
let analysisPaths: AnalysisEntry[][] = [];
let analysisHistory: AnalysisEntry[] = [];
let analysisIndex = 0;
let analysisPvs: Array<StockfishInfo | undefined> = [];
let analysisOutcome: 'white' | 'black' | 'draw' | undefined;
let analysisStatus = '';
let analysisBestMove: string | undefined;
let analysisEngine: StockfishAnalysis | undefined;
const ANALYSIS_TIME_MS = 5_000;
let analysisSearching = false;
let analysisPositionFen = '';
let analysisUiFrame: number | undefined;
const analysisLineCache = new WeakMap<StockfishInfo, string>();

const PHASE_STEPS = [
  { phase: 'diagnosis', label: 'Assess', description: 'Assess the position' },
  { phase: 'tree', label: 'Solve', description: 'Solve every line' },
  { phase: 'prophylaxis', label: 'Prevent', description: 'Find the best move for the position before the blunder' },
] as const;

const HINT_TYPE_LABELS: Record<HintType, string> = {
  goal: 'GOAL',
  themes: 'THEMES',
  moveKind: 'TYPE',
  pieceType: 'PIECE TYPE',
  piece: 'PIECE',
  nextMove: 'FINAL HINT',
};

const PROMOTION_OPTIONS = [
  { code: 'q', role: 'queen', label: 'Queen' },
  { code: 'n', role: 'knight', label: 'Knight' },
  { code: 'r', role: 'rook', label: 'Rook' },
  { code: 'b', role: 'bishop', label: 'Bishop' },
] as const;

function isSafari(): boolean {
  return /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);
}

function clearTopbarNotice(): void {
  if (topbarNoticeTimer !== undefined) {
    clearTimeout(topbarNoticeTimer);
    topbarNoticeTimer = undefined;
  }
  topbarNotice = '';
}

function showTopbarNotice(message: string, durationMs = 3500): void {
  clearTopbarNotice();
  topbarNotice = message;
  topbarNoticeTimer = setTimeout(() => {
    topbarNotice = '';
    topbarNoticeTimer = undefined;
    if (root.isConnected) render();
  }, durationMs);
}

function clearBoardNotice(): void {
  if (boardNoticeTimer !== undefined) {
    clearTimeout(boardNoticeTimer);
    boardNoticeTimer = undefined;
  }
  boardNotice = '';
}

function showBoardNotice(message: string, durationMs = 2400): void {
  clearBoardNotice();
  boardNotice = message;
  boardNoticeTimer = setTimeout(() => {
    boardNotice = '';
    boardNoticeTimer = undefined;
    if (root.isConnected) render();
  }, durationMs);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character] ?? character;
  });
}

function showFeedback(
  message: string,
  tone: 'neutral' | 'error' | 'success' = 'neutral',
): void {
  lastError = tone === 'error' ? message : '';
  const existing = document.querySelector<HTMLDivElement>('#error-toast');
  if (!lastError) {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.textContent = lastError;
    return;
  }
  const toast = document.createElement('div');
  toast.id = 'error-toast';
  toast.className = 'error-toast';
  toast.setAttribute('role', 'alert');
  toast.textContent = lastError;
  document.body.appendChild(toast);
}

function clearLocalHintEntries(): void {
  hintEntries = hintEntries.filter(
    (entry) => entry.type !== undefined && hintScope(entry.type) === 'global',
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportError(action: string, error: unknown): void {
  showFeedback(`${action}: ${errorMessage(error)}`, 'error');
}

function solvingSide(): 'white' | 'black' {
  if (!puzzle) throw new Error('No puzzle selected');
  return opposite(positionFromFen(puzzle.start.fen).turn);
}

function assessmentStage(state: SessionState): AssessmentStage {
  return state.assessmentStage ?? 'before';
}

function solverWasLosingBeforeBlunder(selectedPuzzle: Puzzle): boolean {
  const blunderer = positionFromFen(selectedPuzzle.start.fen).turn;
  const blundererAdvantage =
    blunderer === 'white' ? 'white-advantage' : 'black-advantage';
  return selectedPuzzle.diagnosis === blundererAdvantage;
}

function goalOutcomeText(selectedPuzzle: Puzzle): string {
  return selectedPuzzle.goal === 'draw'
    ? 'You can now <strong>draw</strong>.'
    : 'You are now <strong>winning</strong>.';
}

function positionAfterBlunderFor(selected: Puzzle) {
  const next = positionFromFen(selected.start.fen);
  applyUci(next, selected.start.blunderUci);
  return next;
}

function positionAfterBlunder() {
  if (!puzzle) throw new Error('No puzzle selected');
  return positionAfterBlunderFor(puzzle);
}

function nextMoveForSession(selected: Puzzle, state: SessionState): string | undefined {
  if (state.phase === 'prophylaxis') return selected.prophylaxisUci;
  if (state.phase !== 'tree' || state.activeLine === null) return undefined;
  return selected.tree.lines[state.activeLine]?.moves[state.nextPly];
}

function nextTokenForSession(selected: Puzzle, state: SessionState): MoveTokenRef | undefined {
  if (state.phase === 'prophylaxis') return { kind: 'preventive' };
  if (state.phase !== 'tree' || state.activeLine === null) return undefined;
  return { kind: 'line', lineIndex: state.activeLine, index: state.nextPly };
}

function nextMoveBeforePosition(selected: Puzzle, state: SessionState) {
  if (state.phase === 'prophylaxis') return positionFromFen(selected.start.fen);
  if (state.phase !== 'tree' || state.activeLine === null) return undefined;
  const line = selected.tree.lines[state.activeLine];
  if (!line || state.nextPly >= line.moves.length) return undefined;
  const afterBlunder = positionAfterBlunderFor(selected);
  return replayMoves(makeFen(afterBlunder.toSetup()), line.moves.slice(0, state.nextPly));
}

function nextMoveSan(selected: Puzzle, state: SessionState): string | undefined {
  const moveUci = nextMoveForSession(selected, state);
  const before = nextMoveBeforePosition(selected, state);
  const move = moveUci ? parseUci(moveUci) : undefined;
  if (!move || !before) return undefined;
  return makeSan(before, move);
}

function nextMoveGlyph(selected: Puzzle, state: SessionState): BoardGlyph[] | undefined {
  const moveUci = nextMoveForSession(selected, state);
  const before = nextMoveBeforePosition(selected, state);
  if (!moveUci || !before) return undefined;
  const after = before.clone();
  try {
    applyUci(after, moveUci);
  } catch {
    return undefined;
  }
  return glyphForMove(moveUci, 'correct', after);
}

function resumedPosition(selected: Puzzle, state: SessionState) {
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

function lastMoveForSession(selected: Puzzle, state: SessionState): string | undefined {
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

function moveNotation(position: ReturnType<typeof positionFromFen>, moveUci: string): string {
  const move = parseUci(moveUci);
  if (!move) throw new Error(`Invalid move ${moveUci}`);
  const moveNumber = Number(makeFen(position.toSetup()).split(' ')[5] ?? 1);
  const prefix = position.turn === 'white' ? `${moveNumber}.` : `${moveNumber}...`;
  return `${prefix} ${makeSan(position, move)}`;
}

function chessgroundLastMove(moveUci: string | undefined): Key[] {
  if (!moveUci) return [];
  const move = parseUci(moveUci);
  if (!move || !('from' in move) || !('to' in move)) {
    throw new Error(`Invalid last move ${moveUci}`);
  }
  return [makeSquare(move.from), makeSquare(move.to)];
}

function glyphForMove(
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

function resumedGlyph(
  selected: Puzzle,
  state: SessionState,
  displayedPosition: ReturnType<typeof positionFromFen>,
): BoardGlyph[] | undefined {
  if (state.phase === 'diagnosis') {
    if (assessmentStage(state) === 'before') return undefined;
    return glyphForMove(selected.start.blunderUci, 'blunder', displayedPosition);
  }
  if (state.solutionRevealed) return nextMoveGlyph(selected, state);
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

function glyphForFrame(frame: MoveFrame): BoardGlyph[] | undefined {
  if (!frame.glyph || !frame.lastMove) return undefined;
  const isSolverMove = frame.token?.kind === 'line' && frame.token.index % 2 === 0;
  const baseKind = isSolverMove ? 'correct' : frame.glyph;
  return glyphForMove(frame.lastMove, baseKind, positionFromFen(frame.fen));
}

function arrowShapeForMove(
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

interface BranchDifference {
  oldMove: string;
  newMove: string;
  moveIndex: number;
  prefixMoves: string[];
  oldLineIndex: number;
  newLineIndex: number;
}

function branchDifferenceBetween(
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

function branchDifferenceForLine(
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

function branchLineIndicesForMove(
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

function formatLineNumberRange(indices: readonly number[]): string {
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

function branchArrowsForDifference(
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

function branchDifferenceNotice(
  selectedPuzzle: Puzzle,
  difference: BranchDifference | undefined,
): string | undefined {
  if (!difference) return undefined;
  const position = positionAfterBlunderFor(selectedPuzzle);
  for (const move of difference.prefixMoves) applyUci(position, move);
  const oldMove = parseUci(difference.oldMove);
  const newMove = parseUci(difference.newMove);
  if (!oldMove || !newMove) return undefined;
  const moverSide =
    difference.moveIndex % 2 === 0 ? solvingSide() : opposite(solvingSide());
  const color = moverSide === 'white' ? 'White' : 'Black';
  const movePrefix =
    position.turn === 'white' ? `${position.fullmoves}. ` : `${position.fullmoves}... `;
  return `${color} plays ${movePrefix}${makeSan(position, newMove)} instead of ${makeSan(position, oldMove)}.`;
}

function commonPrefixLength(left: readonly string[], right: readonly string[]): number {
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) {
    shared++;
  }
  return shared;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const TRANSITION_ANIMATION_MS = 130;
const TRANSITION_FRAME_PAUSE_MS = 50;

async function waitForBoardIdle(token: number, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (
    token === lineTransitionToken &&
    ground?.state?.animation?.current &&
    Date.now() - started < timeoutMs
  ) {
    await wait(16);
  }
}

async function animateLineTransition(
  selectedPuzzle: Puzzle,
  previousMoves: readonly string[],
  nextMoves: readonly string[],
  token: number,
): Promise<boolean> {
  const shared = commonPrefixLength(previousMoves, nextMoves);
  const frames: Array<{ position: ReturnType<typeof positionFromFen>; move?: string }> = [];
  for (let count = previousMoves.length - 1; count >= shared; count--) {
    const position = positionAfterBlunderFor(selectedPuzzle);
    for (const move of previousMoves.slice(0, count)) applyUci(position, move);
    frames.push({
      position,
      move:
        count === 0
          ? selectedPuzzle.start.blunderUci
          : (previousMoves[count - 1] ?? selectedPuzzle.start.blunderUci),
    });
  }
  if (shared % 2 === 1 && nextMoves[shared]) {
    const position = positionAfterBlunderFor(selectedPuzzle);
    for (const move of nextMoves.slice(0, shared + 1)) applyUci(position, move);
    frames.push({ position, move: nextMoves[shared] });
  }
  for (const frame of frames) {
    if (token !== lineTransitionToken) return false;
    setBoard(frame.position, false, frame.move, true, TRANSITION_ANIMATION_MS);
    await waitForBoardIdle(token, 1000);
    await wait(TRANSITION_FRAME_PAUSE_MS);
  }
  return token === lineTransitionToken;
}

function glyphMarkup(kind: BoardGlyphKind): string {
  if (kind === 'stalemate') {
    return '<span class="move-glyph is-stalemate" aria-label="Stalemate">=</span>';
  }
  if (kind === 'good') {
    return '<span class="move-glyph is-good" aria-label="Good move">!</span>';
  }
  if (kind === 'white-better') {
    return '<span class="move-glyph is-eval is-eval-white-better" aria-label="White is better">\u00b1</span>';
  }
  if (kind === 'black-better') {
    return '<span class="move-glyph is-eval is-eval-black-better" aria-label="Black is better">\u2213</span>';
  }
  if (kind === 'equal') {
    return '<span class="move-glyph is-eval is-eval-equal" aria-label="Equal position">=</span>';
  }
  const glyphs = {
    blunder: { symbol: '??', label: 'Blunder' },
    correct: { symbol: '✓', label: 'Correct' },
    incorrect: { symbol: '✕', label: 'Incorrect' },
    checkmate: { symbol: '#', label: 'Checkmate' },
  };
  const glyph = glyphs[kind];
  return `<span class="move-glyph is-${kind}" aria-label="${glyph.label}">${glyph.symbol}</span>`;
}

function analysisWhiteScore(info: StockfishInfo): { type: 'cp' | 'mate'; value: number } {
  const sign = info.fen.split(' ')[1] === 'w' ? 1 : -1;
  return { type: info.scoreType, value: info.scoreValue * sign };
}

function analysisEvalScore(info: StockfishInfo): EvalScore {
  const score = analysisWhiteScore(info);
  return score.type === 'cp' ? { cp: score.value } : { mate: score.value };
}

function formatAnalysisScore(info: StockfishInfo): string {
  const score = analysisWhiteScore(info);
  if (score.type === 'mate') {
    return score.value > 0 ? `#${score.value}` : `-#${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function analysisWhitePercent(info: StockfishInfo): number {
  const chances = povChances('white', analysisEvalScore(info));
  return Math.max(2, Math.min(98, (chances + 1) * 50));
}

function formatAnalysisLine(info: StockfishInfo): string {
  const pos = positionFromFen(info.fen);
  let moveNumber = Number(info.fen.split(' ')[5] ?? 1);
  const parts: string[] = [];
  for (const uci of info.pv.slice(0, 8)) {
    const move = parseUci(uci);
    if (!move) break;
    const prefix =
      pos.turn === 'white' ? `${moveNumber}. ` : parts.length === 0 ? `${moveNumber}... ` : '';
    parts.push(`${prefix}${makeSan(pos, move)}`);
    applyUci(pos, uci);
    if (pos.turn === 'white') moveNumber += 1;
  }
  return parts.join(' ');
}

function formatAnalysisLineCached(info: StockfishInfo): string {
  const cached = analysisLineCache.get(info);
  if (cached !== undefined) return cached;
  const line = formatAnalysisLine(info);
  analysisLineCache.set(info, line);
  return line;
}

function sortedAnalysisPvs(): StockfishInfo[] {
  return analysisPvs
    .filter((info): info is StockfishInfo => info !== undefined)
    .sort((left, right) => left.multipv - right.multipv);
}

function analysisPvsMarkup(): string {
  return sortedAnalysisPvs()
    .slice(0, 3)
    .map((info, index) => {
      const line = formatAnalysisLineCached(info);
      return `<div class="analysis-pv${index === 0 ? ' is-best' : ''}">
          <span class="analysis-pv-score">${escapeHtml(formatAnalysisScore(info))}</span>
          <span class="analysis-pv-line" title="${escapeHtml(line)}">${escapeHtml(line)}</span>
        </div>`;
    })
    .join('');
}

function analysisAddedMovesMarkup(): string {
  return analysisHistory
    .map((entry, index) => ({ entry, index }))
    .filter(
      ({ entry, index }) =>
        index > 0 && !entry.token && !entry.treeToken && entry.notation,
    )
    .map(({ entry, index }) => {
      const classes = `move-token is-solver${index === analysisIndex ? ' is-current' : ''}${index > analysisIndex ? ' is-future' : ''}`;
      return `<span class="${classes}">${escapeHtml(entry.notation ?? '')}</span>`;
    })
    .join('');
}

function analysisGaugePercent(): number {
  if (analysisOutcome === 'white') return 0;
  if (analysisOutcome === 'black') return 100;
  if (analysisOutcome === 'draw') return 50;
  const primary = sortedAnalysisPvs()[0];
  return primary ? 100 - analysisWhitePercent(primary) : 50;
}

function analysisHasGaugeValue(): boolean {
  return analysisOutcome !== undefined || sortedAnalysisPvs().length > 0;
}

function renderEvalGauge(): string {
  const percent = analysisGaugePercent();
  const reversed = solvingSide() === 'black' ? ' reverse' : '';
  const ticks = Array.from(
    { length: 7 },
    (_, index) =>
      `<span class="eval-tick${index === 3 ? ' is-zero' : ''}" style="height:${(index + 1) * 12.5}%"></span>`,
  ).join('');
  return `<div id="analysis-eval-gauge" class="eval-gauge${analysisHasGaugeValue() ? '' : ' is-empty'}${reversed}" aria-hidden="true" style="--eval-percent: ${percent}%">${ticks}</div>`;
}

function formatAnalysisDepth(info: StockfishInfo | undefined): string {
  return info ? `depth ${info.depth}` : '';
}

function renderAnalysisPanel(): string {
  const pvs = sortedAnalysisPvs();
  const primary = pvs[0];
  const score = primary ? formatAnalysisScore(primary) : '...';
  const depth = formatAnalysisDepth(primary);
  const addedMovesMarkup = analysisAddedMovesMarkup();
  const currentEntry = analysisHistory[analysisIndex];
  const currentToken = currentEntry?.token ?? currentEntry?.treeToken;
  const treeMarkup =
    puzzle && session ? renderMoveTree(puzzle, session, true, currentToken) : '';
  const canGoBack = analysisIndex > 0;
  const canGoForward = analysisIndex < analysisHistory.length - 1;
  const canDeepen = analysisCanDeepen();
  return `<section class="analysis-panel" aria-label="Engine analysis">
    <div class="analysis-controls">
      <div class="analysis-nav">
        <button class="secondary-button" id="analysis-prev" aria-label="Previous move" ${canGoBack ? '' : 'disabled'}>◀</button>
        <button class="secondary-button" id="analysis-next" aria-label="Next move" ${canGoForward ? '' : 'disabled'}>▶</button>
      </div>
      <button class="secondary-button" id="analysis-back">Back</button>
      <button class="primary-button" id="next-puzzle">Next puzzle</button>
    </div>
    <div class="analysis-eval-row">
      <span id="analysis-score" class="analysis-score">${escapeHtml(score)}</span>
      <span id="analysis-depth" class="analysis-depth">${escapeHtml(depth)}</span>
      <div class="analysis-engine-controls">
        <button class="secondary-button analysis-icon-button" id="analysis-deepen" aria-label="Analyze deeper" title="Analyze deeper until stopped" ${canDeepen && !analysisSearching ? '' : 'hidden'}>+</button>
        <button class="secondary-button analysis-icon-button" id="analysis-stop" aria-label="Stop analysis" title="Stop analysis" ${canDeepen && analysisSearching ? '' : 'hidden'}><span class="analysis-stop-square" aria-hidden="true"></span></button>
      </div>
    </div>
    <div id="analysis-pvs" class="analysis-pvs">${analysisPvsMarkup()}</div>
    <p id="analysis-status" class="analysis-status">${escapeHtml(analysisStatus)}</p>
    <div class="analysis-tree">${treeMarkup}</div>
    ${addedMovesMarkup ? `<div class="analysis-moves" aria-label="Analysis moves">${addedMovesMarkup}</div>` : ''}
  </section>`;
}

function updateAnalysisPanelDom(): void {
  const scoreElement = document.querySelector<HTMLSpanElement>('#analysis-score');
  if (!scoreElement) return;
  const primary = sortedAnalysisPvs()[0];
  scoreElement.textContent = primary ? formatAnalysisScore(primary) : '...';
  const depthElement = document.querySelector<HTMLSpanElement>('#analysis-depth');
  if (depthElement) depthElement.textContent = formatAnalysisDepth(primary);
  const pvsElement = document.querySelector<HTMLDivElement>('#analysis-pvs');
  if (pvsElement) pvsElement.innerHTML = analysisPvsMarkup();
  const gaugeElement = document.querySelector<HTMLDivElement>('#analysis-eval-gauge');
  if (gaugeElement) {
    gaugeElement.classList.toggle('is-empty', !analysisHasGaugeValue());
    gaugeElement.style.setProperty('--eval-percent', `${analysisGaugePercent()}%`);
  }
  const statusElement = document.querySelector<HTMLParagraphElement>('#analysis-status');
  if (statusElement) statusElement.textContent = analysisStatus;
  const canDeepen = analysisCanDeepen();
  const deepenButton = document.querySelector<HTMLButtonElement>('#analysis-deepen');
  if (deepenButton) deepenButton.hidden = !canDeepen || analysisSearching;
  const stopButton = document.querySelector<HTMLButtonElement>('#analysis-stop');
  if (stopButton) stopButton.hidden = !canDeepen || !analysisSearching;
}

function moveArrowShapes(
  moverColor: 'white' | 'black',
  brush: string,
  uci: string | undefined,
  modifiers?: { lineWidth?: number },
): DrawShape[] {
  if (!uci || !position) return [];
  const move = parseUci(uci);
  if (!move || !('from' in move) || !('to' in move)) return [];
  if (!position.isLegal(move)) return [];
  const orig = makeSquare(move.from);
  const dest = makeSquare(move.to);
  const shapes: DrawShape[] = [
    {
      orig,
      dest,
      brush,
      ...(modifiers ? { modifiers } : {}),
    },
  ];
  if ('promotion' in move && move.promotion) {
    shapes.push({
      orig: dest,
      piece: { color: moverColor, role: move.promotion, scale: 0.8 },
      brush: 'green',
    });
  }
  return shapes;
}

function analysisEngineShapes(): DrawShape[] {
  if (!analysisMode || !position) return [];
  const pvs = sortedAnalysisPvs();
  const primary = pvs[0];
  const bestMove = primary?.pv[0] ?? analysisBestMove;
  if (!primary || !bestMove) return [];
  const mover = position.turn;
  const shapes = moveArrowShapes(mover, 'paleBlue', bestMove);
  const primaryEval = analysisEvalScore(primary);
  for (const pv of pvs.slice(1)) {
    const first = pv.pv[0];
    if (!first || first === bestMove) continue;
    const shift = povDiff(mover, primaryEval, analysisEvalScore(pv));
    if (shift >= 0 && shift < 0.2) {
      shapes.push(
        ...moveArrowShapes(mover, 'paleGrey', first, {
          lineWidth: Math.round(12 - shift * 50),
        }),
      );
    }
  }
  return shapes;
}

function refreshAnalysisBoardShapes(): void {
  if (!ground || !analysisMode) return;
  const shapes = [...boardGlyphShapes(boardGlyph ?? []), ...analysisEngineShapes()];
  if (keyboardCursor && boardCanMove) {
    shapes.push({
      orig: keyboardCursor,
      brush: keyboardSelected === keyboardCursor ? 'green' : 'blue',
    });
  }
  ground.setAutoShapes(shapes);
}

function cancelScheduledAnalysisUiUpdate(): void {
  if (analysisUiFrame === undefined) return;
  cancelAnimationFrame(analysisUiFrame);
  analysisUiFrame = undefined;
}

function scheduleAnalysisUiUpdate(): void {
  if (analysisUiFrame !== undefined) return;
  analysisUiFrame = requestAnimationFrame(() => {
    analysisUiFrame = undefined;
    updateAnalysisPanelDom();
    refreshAnalysisBoardShapes();
  });
}

function analysisCanDeepen(): boolean {
  return (
    analysisMode &&
    position !== undefined &&
    !position.isCheckmate() &&
    !position.isStalemate() &&
    !position.isInsufficientMaterial()
  );
}

function deepenAnalysis(): void {
  if (!analysisCanDeepen() || analysisSearching || !position || !analysisEngine) return;
  const fen = makeFen(position.toSetup());
  analysisSearching = true;
  cancelScheduledAnalysisUiUpdate();
  updateAnalysisPanelDom();
  analysisEngine.analyze(fen, 'infinite');
}

function stopAnalysis(): void {
  if (!analysisMode) return;
  analysisSearching = false;
  analysisEngine?.stop();
  cancelScheduledAnalysisUiUpdate();
  updateAnalysisPanelDom();
}

function requestAnalysis(): void {
  if (!analysisMode || !position) return;
  cancelScheduledAnalysisUiUpdate();
  const fen = makeFen(position.toSetup());
  analysisPositionFen = fen;
  if (position.isCheckmate() || position.isStalemate() || position.isInsufficientMaterial()) {
    analysisEngine?.stop();
    analysisSearching = false;
    analysisPvs = [];
    analysisBestMove = undefined;
    analysisOutcome = position.isCheckmate()
      ? position.turn === 'white'
        ? 'black'
        : 'white'
      : 'draw';
    analysisStatus = position.isCheckmate()
      ? 'Checkmate'
      : position.isStalemate()
        ? 'Stalemate'
        : 'Insufficient material';
    updateAnalysisPanelDom();
    refreshAnalysisBoardShapes();
    return;
  }
  if (!analysisEngine) {
    analysisEngine = new StockfishAnalysis({
      onStart: () => {
        if (!analysisMode) return;
        analysisSearching = true;
        analysisStatus = '';
        cancelScheduledAnalysisUiUpdate();
        updateAnalysisPanelDom();
      },
      onInfo: (info) => {
        if (!analysisMode || !position) return;
        if (info.fen !== analysisPositionFen) return;
        const index = info.multipv - 1;
        if (index < 0 || index >= 3) return;
        const existing = analysisPvs[index];
        if (existing && existing.depth > info.depth) return;
        const next = [...analysisPvs];
        next[index] = info;
        analysisPvs = next;
        analysisBestMove = sortedAnalysisPvs()[0]?.pv[0];
        scheduleAnalysisUiUpdate();
      },
      onDone: (doneFen, bestMove) => {
        if (!analysisMode || !position) return;
        if (doneFen !== analysisPositionFen) return;
        analysisSearching = false;
        if (bestMove) analysisBestMove = bestMove;
        analysisStatus = '';
        cancelScheduledAnalysisUiUpdate();
        updateAnalysisPanelDom();
        refreshAnalysisBoardShapes();
      },
      onError: (message) => {
        if (!analysisMode) return;
        analysisSearching = false;
        analysisStatus = `Engine error: ${message}`;
        cancelScheduledAnalysisUiUpdate();
        updateAnalysisPanelDom();
      },
    });
  }
  analysisPvs = [];
  analysisOutcome = undefined;
  analysisBestMove = undefined;
  analysisStatus = 'Loading engine…';
  analysisSearching = true;
  updateAnalysisPanelDom();
  refreshAnalysisBoardShapes();
  analysisEngine.analyze(fen, { movetimeMs: ANALYSIS_TIME_MS });
}

function analysisEntryFor(frame: MoveFrame, previousFen?: string): AnalysisEntry {
  let notation: string | undefined;
  if (frame.lastMove) {
    if (previousFen) {
      try {
        notation = moveNotation(positionFromFen(previousFen), frame.lastMove);
      } catch {
        notation = frame.lastMove;
      }
    } else {
      notation = frame.lastMove;
    }
  }
  return {
    fen: frame.fen,
    ...(frame.lastMove ? { lastMove: frame.lastMove } : {}),
    ...(notation ? { notation } : {}),
    ...(frame.token ? { token: frame.token } : {}),
  };
}

function analysisGlyphForEntry(entry: AnalysisEntry): BoardGlyph[] | undefined {
  if (!entry.lastMove) return undefined;
  const token = entry.token ?? entry.treeToken;
  if (token?.kind === 'blunder') {
    return glyphForMove(entry.lastMove, 'blunder', positionFromFen(entry.fen));
  }
  if (token?.kind === 'preventive') {
    return glyphForMove(entry.lastMove, 'good', positionFromFen(entry.fen));
  }
  return undefined;
}

function buildAnalysisPath(historyFrames: MoveFrame[], suffix: MoveFrame[]): AnalysisEntry[] {
  const sequence = [...historyFrames, ...suffix];
  return sequence.map((frame, index) => analysisEntryFor(frame, sequence[index - 1]?.fen));
}

function buildAnalysisPaths(
  selectedPuzzle: Puzzle,
  currentSession: SessionState,
): AnalysisEntry[][] {
  const frames = moveHistory(selectedPuzzle, currentSession);
  const blunderIndex = frames.findIndex((frame) => frame.token?.kind === 'blunder');
  const blunderFrame = blunderIndex >= 0 ? frames[blunderIndex] : undefined;
  const historyFrames = blunderIndex >= 0 ? frames.slice(0, blunderIndex) : [];
  const preventiveFrame = frames.find((frame) => frame.token?.kind === 'preventive');
  const paths: AnalysisEntry[][] = [];
  for (const lineIndex of selectedPuzzle.tree.lines.keys()) {
    if (!blunderFrame) break;
    const lineFrames = frames
      .filter(
        (frame): frame is MoveFrame & {
          token: { kind: 'line'; lineIndex: number; index: number };
        } => frame.token?.kind === 'line' && frame.token.lineIndex === lineIndex,
      )
      .sort((left, right) => left.token.index - right.token.index);
    if (lineFrames.length > 0) {
      paths.push(buildAnalysisPath(historyFrames, [blunderFrame, ...lineFrames]));
    }
  }
  if (preventiveFrame) {
    paths.push(buildAnalysisPath(historyFrames, [preventiveFrame]));
  }
  return paths;
}

function analysisTokenForMove(beforeFen: string, moveUci: string): MoveTokenRef | undefined {
  for (const path of analysisPaths) {
    for (let index = 1; index < path.length; index++) {
      const entry = path[index];
      if (!entry?.token || entry.lastMove !== moveUci) continue;
      if (path[index - 1]?.fen === beforeFen) return entry.token;
    }
  }
  return undefined;
}

function jumpAnalysisToToken(token: MoveTokenRef): boolean {
  if (!analysisMode) return false;
  const path = analysisPaths.find((candidate) =>
    candidate.some((entry) => entry.token && sameMoveToken(entry.token, token)),
  );
  if (!path) return false;
  const index = path.findIndex(
    (entry) => entry.token && sameMoveToken(entry.token, token),
  );
  if (index < 0) return false;
  analysisHistory = path.slice();
  analysisIndex = index;
  const entry = analysisHistory[index];
  if (!entry) return false;
  position = positionFromFen(entry.fen);
  lastMoveUci = entry.lastMove;
  boardGlyph = analysisGlyphForEntry(entry);
  pendingPromotion = undefined;
  keyboardSelected = undefined;
  render();
  requestAnalysis();
  return true;
}

function enterAnalysis(): void {
  if (!puzzle || !session || (session.phase !== 'complete' && session.phase !== 'given-up')) return;
  const paths = buildAnalysisPaths(puzzle, session);
  if (paths.length === 0) return;
  analysisMode = true;
  analysisPaths = paths;
  analysisHistory = paths[0]!.slice();
  const blunderEntryIndex = analysisHistory.findIndex((entry) => entry.token?.kind === 'blunder');
  analysisIndex =
    blunderEntryIndex > 0 ? blunderEntryIndex - 1 : Math.max(0, analysisHistory.length - 1);
  analysisPvs = [];
  analysisOutcome = undefined;
  analysisBestMove = undefined;
  analysisStatus = 'Loading engine…';
  analysisSearching = false;
  const current = analysisHistory[analysisIndex];
  if (!current) {
    analysisMode = false;
    return;
  }
  position = positionFromFen(current.fen);
  lastMoveUci = current.lastMove;
  boardGlyph = analysisGlyphForEntry(current);
  failedMove = undefined;
  hintEntries = [];
  historyIndex = null;
  treePreview = undefined;
  nextMoveRevealed = false;
  pendingPromotion = undefined;
  keyboardSelected = undefined;
  keyboardCursor = undefined;
  render();
  requestAnalysis();
}

function exitAnalysis(): void {
  if (!analysisMode) return;
  analysisMode = false;
  analysisEngine?.stop();
  analysisSearching = false;
  cancelScheduledAnalysisUiUpdate();
  analysisPvs = [];
  analysisOutcome = undefined;
  analysisBestMove = undefined;
  analysisStatus = '';
  analysisPaths = [];
  analysisHistory = [];
  analysisIndex = 0;
  pendingPromotion = undefined;
  historyIndex = null;
  treePreview = undefined;
  lastPlayedTreeToken = undefined;
  nextMoveRevealed = false;
  failedMove = undefined;
  keyboardSelected = undefined;
  keyboardCursor = undefined;
  if (puzzle && session) {
    position = resumedPosition(puzzle, session);
    lastMoveUci = lastMoveForSession(puzzle, session);
    boardGlyph = resumedGlyph(puzzle, session, position);
  }
  render();
}

function stepAnalysis(delta: number): void {
  if (!analysisMode) return;
  const nextIndex = analysisIndex + delta;
  if (nextIndex < 0 || nextIndex >= analysisHistory.length) return;
  analysisIndex = nextIndex;
  const entry = analysisHistory[analysisIndex];
  if (!entry) return;
  position = positionFromFen(entry.fen);
  lastMoveUci = entry.lastMove;
  boardGlyph = analysisGlyphForEntry(entry);
  pendingPromotion = undefined;
  keyboardSelected = undefined;
  render();
  requestAnalysis();
}

async function persistProgress(): Promise<void> {
  if (!puzzle || !session || isTestPuzzle(puzzle)) return;
  const previousStatus = progressMap.get(puzzle.id)?.status;
  const progress: PuzzleProgress = {
    puzzleId: puzzle.id,
    rating: puzzle.rating,
    status: progressStatusFor(session.phase, previousStatus),
    phase: session.phase,
    attempts: session.mistakes + session.diagnosisAttempts,
    hintsUsed:
      session.hintsUsed.length +
      session.positionHintsUsed.length +
      session.prophylaxisHintsUsed.length,
    updatedAt: Date.now(),
    session,
    puzzleFingerprint: puzzleFingerprint(puzzle),
  };
  await store.upsertProgress(progress);
  progressMap.set(puzzle.id, progress);
}

async function recordAttempt(
  phase: SessionState['phase'],
  correct: boolean,
  moveUci?: string,
): Promise<void> {
  if (!puzzle || isTestPuzzle(puzzle)) return;
  await store.recordAttempt({
    puzzleId: puzzle.id,
    phase,
    correct,
    ...(moveUci ? { moveUci } : {}),
  });
}

function setBoard(
  nextPosition: ReturnType<typeof positionFromFen>,
  movable: boolean,
  displayedMove: string | undefined,
  force = false,
  animationDuration = 180,
): void {
  if (!ground) return;
  const fen = makeFen(nextPosition.toSetup());
  const orientation = solvingSide();
  const lastMove = chessgroundLastMove(displayedMove);
  const nextConfigKey = `${fen}|${orientation}|${movable}|${lastMove.join(',')}`;
  if (!force && boardConfigKey === nextConfigKey) return;

  ground.set({
    fen,
    orientation: puzzle ? orientation : 'white',
    turnColor: nextPosition.turn,
    check: nextPosition.isCheck() ? nextPosition.turn : false,
    lastMove,
    animation: { enabled: true, duration: animationDuration },
    coordinates: true,
    coordinatesOnSquares: false,
    disableContextMenu: true,
    touchIgnoreRadius: 0,
    jsHover: isSafari(),
    highlight: { lastMove: true, check: true },
    movable: {
      free: false,
      color: movable ? nextPosition.turn : 'both',
      dests: movable ? compat.chessgroundDests(nextPosition) : new Map(),
      showDests: true,
      events: { after: onBoardMove },
    },
    selectable: { enabled: movable },
    draggable: { enabled: movable, showGhost: true },
    premovable: { enabled: false },
    drawable: { enabled: true, eraseOnMovablePieceClick: true, defaultSnapToValidMove: true },
  });
  boardConfigKey = nextConfigKey;
}

function onBoardMove(origin: string, destination: string): void {
  void handleBoardMove(origin, destination).catch((error: unknown) =>
    reportError('Could not handle the move', error),
  );
}

function syncBoardToSession(): void {
  if (!puzzle || !session) return;
  nextMoveRevealed = false;
  const nextPosition = resumedPosition(puzzle, session);
  position = nextPosition;
  lastMoveUci = lastMoveForSession(puzzle, session);
  boardGlyph = resumedGlyph(puzzle, session, nextPosition);
  failedMove = undefined;
  clearLocalHintEntries();
}

function parseMoveToken(value: string | undefined): MoveTokenRef | undefined {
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

function sameMoveToken(left: MoveTokenRef, right: MoveTokenRef): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'history' && right.kind === 'history') return left.index === right.index;
  if (left.kind === 'line' && right.kind === 'line') {
    return left.lineIndex === right.lineIndex && left.index === right.index;
  }
  return true;
}

function frameIndexForToken(frames: MoveFrame[], token: MoveTokenRef): number {
  return frames.findIndex((frame) => frame.token && sameMoveToken(frame.token, token));
}

function previewForToken(
  selectedPuzzle: Puzzle,
  token: MoveTokenRef,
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
      glyph: glyphForMove(selectedPuzzle.prophylaxisUci, 'correct', pos),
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
      ? glyphForMove(lastMove, 'correct', pos)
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

function setPuzzle(selected: Puzzle, saved?: PuzzleProgress): void {
  let nextSession = createSession(selected);
  let resetSavedSession = Boolean(saved);
  try {
    if (saved) {
      const migrated = migrateHintState(saved.session);
      const resolved = resolveSavedSession(selected, {
        session: migrated,
        ...(saved.puzzleFingerprint !== undefined
          ? { puzzleFingerprint: saved.puzzleFingerprint }
          : {}),
      });
      nextSession = resolved.session;
      resetSavedSession = resolved.reset;
    }
  } catch {
    nextSession = createSession(selected);
    resetSavedSession = true;
  }
  if (nextSession.phase === 'tree' && nextSession.activeLine === null) {
    const nextLine = nextLineToSolve(selected, nextSession);
    if (nextLine >= 0) nextSession = selectLine(nextSession, nextLine, selected);
  }
  let nextPosition: ReturnType<typeof positionFromFen>;
  let nextLastMove: string | undefined;
  let nextGlyph: BoardGlyph[] | undefined;
  try {
    nextPosition = resumedPosition(selected, nextSession);
    nextLastMove = lastMoveForSession(selected, nextSession);
    nextGlyph = resumedGlyph(selected, nextSession, nextPosition);
  } catch {
    nextSession = createSession(selected);
    resetSavedSession = Boolean(saved);
    nextPosition = resumedPosition(selected, nextSession);
    nextLastMove = lastMoveForSession(selected, nextSession);
    nextGlyph = resumedGlyph(selected, nextSession, nextPosition);
  }

  if (analysisMode || analysisEngine) {
    analysisEngine?.stop();
    analysisMode = false;
    analysisSearching = false;
    cancelScheduledAnalysisUiUpdate();
    analysisPaths = [];
    analysisHistory = [];
    analysisIndex = 0;
    analysisPvs = [];
    analysisOutcome = undefined;
    analysisBestMove = undefined;
    analysisStatus = '';
  }
  lineTransitionToken++;
  lineTransitionInProgress = false;
  historyIndex = null;
  treePreview = undefined;
  branchMoveArrows = [];
  prophylaxisMoveAttempted = false;
  nextMoveRevealed = false;
  lastCompletedLineIndex = null;
  lastPlayedTreeToken = undefined;
  clearBoardNotice();
  gameHistoryExpanded = false;
  clearTopbarNotice();
  puzzle = selected;
  session = nextSession;
  position = nextPosition;
  lastMoveUci = nextLastMove;
  failedMove = undefined;
  boardGlyph = nextGlyph;
  diagnosisFeedback = undefined;
  hintEntries = [];
  hintsCollapsed = false;
  pendingPromotion = undefined;
  keyboardCursor = undefined;
  keyboardSelected = undefined;
  if (saved) {
    if (resetSavedSession) {
      showTopbarNotice('Saved session was outdated and has been restarted.');
      void persistProgress().catch((error: unknown) =>
        reportError('Could not save progress', error),
      );
    } else {
      showTopbarNotice('Resumed your previous session.');
    }
  }
  const testIndex = testPuzzleIndex(selected);
  if (testIndex >= 0) {
    const url = new URL(window.location.href);
    url.pathname = testPuzzleUrlPath(testIndex);
    url.search = '';
    window.history.replaceState(null, '', url);
  } else {
    const puzzleNumber = puzzles.findIndex((item) => item.id === selected.id) + 1;
    if (puzzleNumber > 0) {
      const url = new URL(window.location.href);
      if (testPuzzleForPath(url.pathname)) {
        url.pathname = import.meta.env.BASE_URL;
      }
      url.searchParams.set('puzzle', selected.id);
      window.history.replaceState(null, '', url);
    }
  }
  showFeedback('', 'neutral');
  render();
}

function renderLineMoves(
  selectedPuzzle: Puzzle,
  line: Puzzle['tree']['lines'][number],
  lineIndex: number,
  currentSession: SessionState,
  revealAll: boolean,
  showShape: boolean,
  fromIndex = 0,
  toIndex = line.moves.length,
  highlightIndex?: number,
): string {
  const cursor = positionFromFen(selectedPuzzle.start.fen);
  applyUci(cursor, selectedPuzzle.start.blunderUci);
  for (let index = 0; index < fromIndex; index++) {
    const moveUci = line.moves[index];
    if (!moveUci) break;
    applyUci(cursor, moveUci);
  }
  const playedCount = revealedMoveCount(currentSession, lineIndex, line.moves.length);
  const revealedCount = revealAll ? line.moves.length : playedCount;
  const tokens: string[] = [];

  for (let index = fromIndex; index < Math.min(toIndex, line.moves.length); index++) {
    const moveUci = line.moves[index];
    if (!moveUci) continue;
    if (index >= revealedCount) {
      if (showShape) {
        tokens.push('<span class="move-token move-slot" aria-label="Unplayed move"></span>');
      }
      continue;
    }
    const move = parseUci(moveUci);
    if (!move) throw new Error(`Invalid move ${moveUci} in puzzle ${selectedPuzzle.id}`);
    const moveNumber = Number(makeFen(cursor.toSetup()).split(' ')[5] ?? 1);
    const prefix =
      cursor.turn === 'white'
        ? `${moveNumber}. `
        : index === 0
          ? `${moveNumber}... `
          : '';
    const notation = `${prefix}${makeSan(cursor, move)}`;
    applyUci(cursor, moveUci);
    let visibleGlyphKinds: BoardGlyphKind[] = [];
    if (index < playedCount) {
      if (index % 2 === 0) {
        visibleGlyphKinds = glyphKindsForMove('correct', cursor).filter(
          (kind) => kind !== 'correct',
        );
      } else if (cursor.isCheckmate()) visibleGlyphKinds = ['checkmate'];
      else if (cursor.isStalemate()) visibleGlyphKinds = ['stalemate'];
    }
    const glyph = visibleGlyphKinds.map(glyphMarkup).join('');
    const notationKind = visibleGlyphKinds.find(
      (kind) => kind === 'checkmate' || kind === 'stalemate',
    );
    const displayNotation = notationKind
      ? notationForGlyph(notation, notationKind)
      : notation;
    const isCurrent = highlightIndex === index;
    const moveClass = index % 2 === 0 ? ' is-solver' : '';
    tokens.push(
      `<span class="move-token${moveClass}${isCurrent ? ' is-current' : ''}" role="button" tabindex="0" data-move-token="line:${lineIndex}:${index}">${escapeHtml(displayNotation)}${glyph}</span>`,
    );
  }
  return tokens.join('');
}

function renderBlunderMove(selectedPuzzle: Puzzle, currentToken?: MoveTokenRef): string {
  const start = positionFromFen(selectedPuzzle.start.fen);
  const notation = moveNotation(start, selectedPuzzle.start.blunderUci);
  applyUci(start, selectedPuzzle.start.blunderUci);
  const kind = glyphKindForMove('blunder', start);
  const isCurrent = currentToken?.kind === 'blunder';
  return `<span class="move-token is-blunder${isCurrent ? ' is-current' : ''}" role="button" tabindex="0" data-move-token="blunder">${escapeHtml(notationForGlyph(notation, kind))}${glyphMarkup(kind)}</span>`;
}

function renderPreventiveMoveLine(
  selectedPuzzle: Puzzle,
  currentToken?: MoveTokenRef,
): string {
  const start = positionFromFen(selectedPuzzle.start.fen);
  const notation = moveNotation(start, selectedPuzzle.prophylaxisUci);
  const evaluation =
    selectedPuzzle.diagnosis === 'white-advantage'
      ? { symbol: '±', label: 'White is better', kind: 'white-better' }
      : selectedPuzzle.diagnosis === 'black-advantage'
        ? { symbol: '∓', label: 'Black is better', kind: 'black-better' }
        : { symbol: '=', label: 'Equal position', kind: 'equal' };
  const isCurrent = currentToken?.kind === 'preventive';
  return `<span class="move-token is-preventive${isCurrent ? ' is-current' : ''}" role="button" tabindex="0" data-move-token="preventive">${escapeHtml(notation)}<span class="move-glyph is-good" aria-label="Good move">!</span><span class="move-glyph is-eval is-eval-${evaluation.kind}" aria-label="${evaluation.label}">${evaluation.symbol}</span></span>`;
}

function renderFailedMove(currentPhase: SessionState['phase']): string {
  if (!failedMove || failedMove.phase !== currentPhase) return '';
  return currentPhase === 'prophylaxis'
    ? `<div class="failed-move">
      <span class="move-token is-wrong">${escapeHtml(notationForGlyph(failedMove.notation, failedMove.kind))}${glyphMarkup(failedMove.kind)}</span>
    </div>`
    : '';
}

function renderGameHistoryLine(
  selectedPuzzle: Puzzle,
  currentToken?: MoveTokenRef,
): string {
  const history = selectedPuzzle.start.historyUci ?? [];
  if (history.length === 0) return '';
  const cursor = positionFromFen(INITIAL_FEN);
  const tokens: string[] = [];
  for (const [index, moveUci] of history.entries()) {
    const move = parseUci(moveUci);
    if (!move) throw new Error(`Invalid history move ${moveUci} in puzzle ${selectedPuzzle.id}`);
    const moveNumber = cursor.fullmoves;
    const prefix =
      cursor.turn === 'white' ? `${moveNumber}. ` : index === 0 ? `${moveNumber}... ` : '';
    const notation = `${prefix}${makeSan(cursor, move)}`;
    applyUci(cursor, moveUci);
    const isCurrent = currentToken?.kind === 'history' && currentToken.index === index;
    tokens.push(
      `<span class="move-token${isCurrent ? ' is-current' : ''}" role="button" tabindex="0" data-move-token="history:${index}">${escapeHtml(notation)}</span>`,
    );
  }
  const tailPlies =
    history.length % 2 === 1
      ? GAME_HISTORY_COLLAPSED_TAIL - 1
      : GAME_HISTORY_COLLAPSED_TAIL;
  const hiddenStartIndex = GAME_HISTORY_COLLAPSED_HEAD;
  const hiddenEndIndex = history.length - tailPlies - 1;
  if (
    !gameHistoryExpanded &&
    currentToken?.kind === 'history' &&
    currentToken.index >= hiddenStartIndex &&
    currentToken.index <= hiddenEndIndex
  ) {
    gameHistoryExpanded = true;
  }
  const hiddenStartMove = Math.floor(GAME_HISTORY_COLLAPSED_HEAD / 2) + 1;
  const hiddenEndMove = Math.floor(hiddenEndIndex / 2) + 1;
  const hiddenRange =
    hiddenStartMove === hiddenEndMove
      ? `${hiddenStartMove}`
      : `${hiddenStartMove} - ${hiddenEndMove}`;
  const visibleTokens =
    gameHistoryExpanded || history.length <= GAME_HISTORY_COLLAPSED_HEAD + tailPlies
      ? tokens
      : [
          ...tokens.slice(0, GAME_HISTORY_COLLAPSED_HEAD),
          `<button type="button" class="game-history-expand" data-expand-history aria-label="Show moves ${hiddenRange}" title="Show moves ${hiddenRange}">${hiddenRange}</button>`,
          ...tokens.slice(-tailPlies),
        ];
  return `<div class="game-history" aria-label="Game moves"><span class="game-history-moves">${visibleTokens.join('')}</span></div>`;
}

function renderMoveTree(
  selectedPuzzle: Puzzle,
  currentSession: SessionState,
  revealAll: boolean,
  currentToken?: MoveTokenRef,
): string {
  const interactive = currentSession.phase === 'tree';
  const showShape = revealAll;
  const lines = selectedPuzzle.tree.lines;
  const tree = buildVariationTree(lines);

  function representativeIndex(indices: readonly number[]): number {
    if (
      currentSession.activeLine !== null &&
      indices.includes(currentSession.activeLine)
    ) {
      return currentSession.activeLine;
    }
    return indices.find((index) => currentSession.solvedLines[index]) ?? indices[0] ?? 0;
  }

  function edgeToken(child: VariationTreeChild, depth: number): string {
    const lineIndex = representativeIndex(child.node.lineIndices);
    const line = lines[lineIndex];
    if (!line) return '';
    const highlightIndex =
      currentToken?.kind === 'line' && child.node.lineIndices.includes(currentToken.lineIndex)
        ? currentToken.index
        : undefined;
    const token = renderLineMoves(
      selectedPuzzle,
      line,
      lineIndex,
      currentSession,
      revealAll,
      showShape,
      depth,
      depth + 1,
      highlightIndex,
    );
    return token || '<span class="move-token move-slot" aria-label="Unplayed move"></span>';
  }

  function leafButton(lineIndex: number, depth: number): string {
    const line = lines[lineIndex];
    if (!line) return '';
    const solved = currentSession.solvedLines[lineIndex];
    const active = currentSession.activeLine === lineIndex;
    const locked = currentSession.activeLine !== null && !active;
    const highlightIndex =
      currentToken?.kind === 'line' && currentToken.lineIndex === lineIndex
        ? currentToken.index
        : undefined;
    const suffixMoves = renderLineMoves(
      selectedPuzzle,
      line,
      lineIndex,
      currentSession,
      revealAll,
      showShape,
      depth,
      line.moves.length,
      highlightIndex,
    );
    const failed =
      active && failedMove?.phase === 'tree'
        ? `<span class="move-token is-wrong">${escapeHtml(notationForGlyph(failedMove.notation, failedMove.kind))}${glyphMarkup(failedMove.kind)}</span>`
        : '';
    const body = `${suffixMoves}${failed}` ||
      '<span class="move-token move-slot" aria-label="Unplayed line"></span>';
    const selectable = interactive && !solved && !active && !locked;
    return `
      <div
        class="branch-button${active ? ' is-active' : ''}${solved ? ' is-solved' : ''}"
        role="button"
        tabindex="${selectable ? 0 : -1}"
        data-line="${lineIndex}"
        aria-label="Line ${lineIndex + 1}"
        ${selectable ? '' : 'aria-disabled="true"'}
      >
        <span class="branch-moves">${body}</span>
      </div>
    `;
  }

  function joinBranchLine(token: string, nested: string): string {
    const prefix = '<div class="branch-line">';
    if (nested.startsWith(prefix)) {
      return `${prefix}${token}${nested.slice(prefix.length)}`;
    }
    return `${prefix}${token}</div>${nested}`;
  }

  function renderSubtree(node: VariationTreeNode, depth: number): string {
    if (node.children.length === 0) return '';
    const chainTokens: string[] = [];
    let current = node;
    let currentDepth = depth;
    while (current.children.length === 1) {
      const child = current.children[0]!;
      if (child.node.lineIndices.length === 1) {
        const prefix = chainTokens.length
          ? `<div class="branch-line">${chainTokens.join('')}</div>`
          : '';
        return `${prefix}${leafButton(child.node.lineIndices[0]!, currentDepth)}`;
      }
      chainTokens.push(edgeToken(child, currentDepth));
      current = child.node;
      currentDepth += 1;
    }
    const prefix = chainTokens.length
      ? `<div class="branch-line">${chainTokens.join('')}</div>`
      : '';
    if (current.children.length === 0) return prefix;
    const children = current.children
      .map((child) => {
        if (child.node.lineIndices.length === 1) {
          return leafButton(child.node.lineIndices[0]!, currentDepth);
        }
        const token = edgeToken(child, currentDepth);
        const nested = renderSubtree(child.node, currentDepth + 1);
        return `<div class="branch-fork">${joinBranchLine(token, nested)}</div>`;
      })
      .join('');
    return `${prefix}<div class="branch-list">${children}</div>`;
  }

  let treeMarkup = '';
  let prefixMarkup = '';
  if (lines.length === 1) {
    treeMarkup = leafButton(0, 0);
  } else {
    let node = tree;
    let depth = 0;
    const prefixTokens: string[] = [];
    while (node.children.length === 1) {
      const child = node.children[0]!;
      if (child.node.lineIndices.length === 1) break;
      prefixTokens.push(edgeToken(child, depth));
      node = child.node;
      depth += 1;
    }
    prefixMarkup = prefixTokens.join('');
    treeMarkup += renderSubtree(node, depth);
  }

  const preventiveLine = revealAll
    ? `<div class="branch-fork"><div class="branch-line preventive-line">${renderPreventiveMoveLine(selectedPuzzle, currentToken)}</div></div>`
    : currentSession.phase === 'prophylaxis'
      ? `<div class="branch-fork"><div class="branch-button is-active preventive-button" role="group" aria-label="Preventive move"><span class="branch-moves"><span class="move-token move-slot" aria-label="Unplayed preventive move"></span></span></div></div>`
      : '';
  const blunderTree = treeMarkup.startsWith('<button')
    ? `<div class="branch-list">${treeMarkup}</div>`
    : treeMarkup;

  return `
    <section class="move-tree" aria-label="Move tree">
      ${renderGameHistoryLine(selectedPuzzle, currentToken)}
      <div class="branch-list move-tree-root-list">
        <div class="branch-fork">
          <div class="branch-line blunder-line">${renderBlunderMove(selectedPuzzle, currentToken)}${prefixMarkup}</div>
          ${blunderTree}
        </div>
        ${preventiveLine}
      </div>
    </section>
  `;
}

function renderBoardAnswers(currentSession: SessionState | undefined): string {
  if (!puzzle || !currentSession || currentSession.phase !== 'diagnosis') return '';
  const stage = assessmentStage(currentSession);
  if (stage === 'before') {
    const solved = Boolean(currentSession.diagnosisSolved);
    const feedback =
      diagnosisFeedback?.kind === 'diagnosis' ? diagnosisFeedback : undefined;
    const answerButton = (answer: Diagnosis, label: string) => {
      const isCorrect = (solved && answer === puzzle!.diagnosis) ||
        (feedback?.answer === answer && feedback.correct);
      const isIncorrect = feedback?.answer === answer && !feedback.correct;
      const marker = isIncorrect
        ? glyphMarkup('incorrect')
        : isCorrect
          ? glyphMarkup('correct')
          : '';
      const classes = `secondary-button${isCorrect ? ' is-correct' : ''}${isIncorrect ? ' is-incorrect' : ''}`;
      return `<button class="${classes}" data-diagnosis="${answer}" ${solved ? 'disabled' : ''}><span>${label}</span>${marker}</button>`;
    };
    const playerSide = solvingSide();
    const losingAnswer: Diagnosis =
      playerSide === 'white' ? 'black-advantage' : 'white-advantage';
    return `<div class="answer-grid">
      ${answerButton('balanced', "It's equal")}
      ${answerButton(losingAnswer, "I'm losing")}
    </div>`;
  }
  if (stage === 'outcome' || stage === 'outcome-done') {
    const assessed = stage === 'outcome-done';
    const expected = puzzle.goal;
    const feedback = diagnosisFeedback?.kind === 'outcome' ? diagnosisFeedback : undefined;
    const answerButton = (answer: 'win' | 'draw', label: string) => {
      const isCorrect =
        (assessed && answer === expected) ||
        (feedback?.answer === answer && feedback.correct);
      const isIncorrect = feedback?.answer === answer && !feedback.correct;
      const marker = isIncorrect
        ? glyphMarkup('incorrect')
        : isCorrect
          ? glyphMarkup('correct')
          : '';
      const classes = `secondary-button${isCorrect ? ' is-correct' : ''}${isIncorrect ? ' is-incorrect' : ''}`;
      return `<button class="${classes}" data-outcome="${answer}" ${assessed ? 'disabled' : ''}><span>${label}</span>${marker}</button>`;
    };
    return `<div class="answer-grid">
      ${answerButton('win', "I'm winning")}
      ${answerButton('draw', 'I can draw')}
    </div>`;
  }
  return '';
}

function renderNextButton(): string {
  if (!puzzle || !session) return '';
  if (session.phase === 'diagnosis') {
    const stage = assessmentStage(session);
    if (stage === 'before') {
      return session.diagnosisSolved
        ? '<button class="primary-button" id="next-phase">Continue to Blunder</button>'
        : '';
    }
    if (stage === 'blunder') {
      const label = solverWasLosingBeforeBlunder(puzzle)
        ? 'Continue to Assess'
        : 'Continue to Solve';
      return `<button class="primary-button" id="next-phase">${label}</button>`;
    }
    if (stage === 'outcome-done') {
      return '<button class="primary-button" id="next-phase">Continue to Solve</button>';
    }
    return '';
  }
  if (session.phase === 'tree') {
    if (session.solutionRevealed) {
      return `<button class="primary-button" id="next-phase">Continue to ${prophylaxisPhaseLabel(puzzle)}</button>`;
    }
    if (session.activeLine === null) {
      const allSolved = session.solvedLines.every((solved) => solved);
      if (allSolved) {
        return `<button class="primary-button" id="next-phase">Continue to ${prophylaxisPhaseLabel(puzzle)}</button>`;
      }
      const nextLine = nextLineToSolve(puzzle, session, lastCompletedLineIndex);
      const total = puzzle.tree.lines.length;
      const label =
        total > 1 && nextLine >= 0 ? `Next line (${nextLine + 1}/${total})` : 'Next line';
      return `<button class="primary-button" id="next-phase">${label}</button>`;
    }
  }
  if (session.phase === 'prophylaxis' && session.solutionRevealed) {
    return '<button class="primary-button" id="finish-puzzle">Finish puzzle</button>';
  }
  return '';
}

function renderBoardActions(): string {
  if (
    !puzzle ||
    !session ||
    session.phase === 'complete' ||
    session.phase === 'given-up' ||
    session.solutionRevealed
  ) {
    return '';
  }
  const actions: string[] = [];
  const giveUpLabel = session.phase === 'diagnosis' ? 'Show answer' : 'Show solution';
  const giveUpButton = `<button class="secondary-button" id="give-up">${giveUpLabel}</button>`;
  if (session.phase === 'diagnosis') {
    const stage = assessmentStage(session);
    if ((stage === 'before' && !session.diagnosisSolved) || stage === 'outcome') {
      actions.push(giveUpButton);
    }
  } else if (session.phase === 'tree') {
    const allSolved = session.solvedLines.every((solved) => solved);
    if (!allSolved && session.activeLine !== null) {
      const usedHints = usedHintCount(session, puzzle);
      const totalHints = availableHintCount(puzzle, session);
      const hintsExhausted = usedHints >= totalHints;
      actions.push(`<button class="secondary-button" id="use-hint" ${hintsExhausted ? 'disabled' : ''}>
        Hint (${usedHints}/${totalHints})
      </button>`);
      actions.push(
        `<button class="secondary-button" id="show-next-move" ${hintsExhausted && !failedMove ? '' : 'disabled'}${!hintsExhausted ? ' title="Use all hints first"' : ''}>Show next move</button>`,
      );
    }
    actions.push(giveUpButton);
  } else if (session.phase === 'prophylaxis') {
    const usedHints = usedHintCount(session, puzzle);
    const totalHints = availableHintCount(puzzle, session);
    const hintsExhausted = usedHints >= totalHints;
    actions.push(`<button class="secondary-button" id="use-hint" ${hintsExhausted ? 'disabled' : ''}>
      Hint (${usedHints}/${totalHints})
    </button>`);
    actions.push(
      `<button class="secondary-button" id="show-next-move" ${hintsExhausted && !failedMove ? '' : 'disabled'}${!hintsExhausted ? ' title="Use all hints first"' : ''}>Show next move</button>`,
    );
    actions.push(giveUpButton);
  }
  return actions.join('');
}

function prophylaxisPhaseLabel(selectedPuzzle: Puzzle): string {
  if (selectedPuzzle.diagnosis === 'balanced') return 'Save draw';
  const blundererSide = positionFromFen(selectedPuzzle.start.fen).turn;
  const blundererAdvantage =
    blundererSide === 'white' ? 'white-advantage' : 'black-advantage';
  return selectedPuzzle.diagnosis === blundererAdvantage ? 'Keep advantage' : 'Prevent';
}

function renderPhaseInstruction(
  currentSession: SessionState | undefined = session,
  currentToken?: MoveTokenRef,
): string {
  const selectedPuzzle = puzzle;
  if (!selectedPuzzle || !currentSession) return '<p>Select a puzzle to begin.</p>';

  if (currentSession.phase === 'diagnosis') {
    const before = positionFromFen(selectedPuzzle.start.fen);
    const blunderMove = parseUci(selectedPuzzle.start.blunderUci);
    const blunderSan = blunderMove
      ? makeSan(before, blunderMove)
      : selectedPuzzle.start.blunderUci;
    const stage = assessmentStage(currentSession);
    if (stage === 'before') {
      const sideToMove = before.turn === 'white' ? 'White' : 'Black';
      const revealedEvaluation = currentSession.diagnosisSolved
        ? `<p class="solution-notice" role="status">Correct evaluation: <strong>${escapeHtml(diagnosisLabel(selectedPuzzle.diagnosis))}</strong>.</p>`
        : '';
      return `
        <p>It's <strong>${sideToMove}</strong> to move. How would you evaluate the position?</p>
        ${revealedEvaluation}
      `;
    }
    if (stage === 'blunder') {
      return `<p>Your opponent played <strong>${escapeHtml(blunderSan)}</strong> which is a blunder.</p>`;
    }
    if (stage === 'outcome') {
      return `<p>Your opponent played <strong>${escapeHtml(blunderSan)}</strong> which is a blunder. What can you get now?</p>`;
    }
    return `<p>${goalOutcomeText(selectedPuzzle)}</p>`;
  }

  if (currentSession.phase === 'tree') {
    const before = positionFromFen(selectedPuzzle.start.fen);
    const blunderMove = parseUci(selectedPuzzle.start.blunderUci);
    const blunderSan = blunderMove
      ? makeSan(before, blunderMove)
      : selectedPuzzle.start.blunderUci;
    const playerColor = solvingSide() === 'white' ? 'White' : 'Black';
    const solvePrompt =
      selectedPuzzle.tree.lines.length > 1
        ? 'Find the best move and explore every branch.'
        : 'Find the best move.';
    const solutionSan = currentSession.solutionRevealed
      ? nextMoveSan(selectedPuzzle, currentSession)
      : undefined;
    const nextMoveSanText =
      !currentSession.solutionRevealed && nextMoveRevealed
        ? nextMoveSan(selectedPuzzle, currentSession)
        : undefined;
    const revealedSolution = currentSession.solutionRevealed
      ? `<p class="solution-notice" role="status">Solution revealed.${solutionSan ? ` Correct next move: <strong>${escapeHtml(solutionSan)}</strong>.` : ''}</p>`
      : nextMoveSanText
        ? `<p class="solution-notice" role="status">Next move: <strong>${escapeHtml(nextMoveSanText)}</strong>.</p>`
        : '';
    return `
      <p>You play <strong>${playerColor}</strong>. Your opponent played <strong>${escapeHtml(blunderSan)}</strong> which is a blunder.</p>
      <p>${goalOutcomeText(selectedPuzzle)} ${solvePrompt}</p>
      ${revealedSolution}
    `;
  }

  if (currentSession.phase === 'prophylaxis') {
    const before = positionFromFen(selectedPuzzle.start.fen);
    const blunderMove = parseUci(selectedPuzzle.start.blunderUci);
    const blunderSan = blunderMove
      ? makeSan(before, blunderMove)
      : selectedPuzzle.start.blunderUci;
    const blundererSide = before.turn;
    const opponentColor = blundererSide === 'white' ? 'White' : 'Black';
    const blundererAdvantage =
      blundererSide === 'white' ? 'white-advantage' : 'black-advantage';
    const prophylaxisPrompt =
      selectedPuzzle.diagnosis === 'balanced'
        ? 'Find the move that saves the draw.'
        : selectedPuzzle.diagnosis === blundererAdvantage
          ? 'Find the move that keeps the advantage.'
          : 'Find the best move.';
    const solutionSan = currentSession.solutionRevealed
      ? nextMoveSan(selectedPuzzle, currentSession)
      : undefined;
    const nextMoveSanText =
      !currentSession.solutionRevealed && nextMoveRevealed
        ? nextMoveSan(selectedPuzzle, currentSession)
        : undefined;
    const revealedSolution =
      currentSession.solutionRevealed && solutionSan
        ? `<p class="solution-notice" role="status">Correct move: <strong>${escapeHtml(solutionSan)}</strong>.</p>`
        : nextMoveSanText
          ? `<p class="solution-notice" role="status">Next move: <strong>${escapeHtml(nextMoveSanText)}</strong>.</p>`
          : '';
    return `
      <p>You now play <strong>${opponentColor}</strong> - the side that blundered with <strong>${escapeHtml(blunderSan)}</strong>. ${prophylaxisPrompt}</p>
      ${revealedSolution}
    `;
  }

  if (currentSession.phase === 'given-up') {
    return '';
  }

  const blundererSide = positionFromFen(selectedPuzzle.start.fen).turn;
  const blundererAdvantage = blundererSide === 'white' ? 'white-advantage' : 'black-advantage';
  const completionPrefix =
    selectedPuzzle.tree.lines.length > 1
      ? 'You solved every branch and found'
      : 'You found';
  const completion =
    selectedPuzzle.diagnosis === 'balanced'
      ? `${completionPrefix} the move that saves the draw.`
      : selectedPuzzle.diagnosis === blundererAdvantage
        ? `${completionPrefix} the move that keeps the advantage.`
        : `${completionPrefix} the best move.`;
  return `<p>${completion}</p>`;
}

function renderPhaseTree(
  currentSession: SessionState | undefined = session,
  currentToken?: MoveTokenRef,
): string {
  const selectedPuzzle = puzzle;
  if (!selectedPuzzle || !currentSession) return '';
  if (currentSession.phase === 'diagnosis') {
    const historyLine = renderGameHistoryLine(selectedPuzzle, currentToken);
    if (assessmentStage(currentSession) === 'before') {
      return `<section class="move-tree" aria-label="Move tree">
        ${historyLine || '<p class="move-tree-empty">Game moves will appear here when available.</p>'}
      </section>`;
    }
    return `<section class="move-tree" aria-label="Move tree">
      ${historyLine}
      <div class="branch-list move-tree-root-list">
        <div class="branch-fork">
          <div class="branch-line blunder-line">${renderBlunderMove(selectedPuzzle, currentToken)}</div>
        </div>
      </div>
    </section>`;
  }
  const revealAll =
    currentSession.phase === 'complete' ||
    currentSession.phase === 'given-up' ||
    Boolean(currentSession.solutionRevealed);
  return `${renderMoveTree(selectedPuzzle, currentSession, revealAll, currentToken)}${renderFailedMove(currentSession.phase)}`;
}

function renderSummaryActions(): string {
  if (!session || (session.phase !== 'complete' && session.phase !== 'given-up')) return '';
  return `<div class="summary-actions">
    <button class="secondary-button" id="restart-puzzle">Restart</button>
    <button class="secondary-button" id="analyze-position">Analyze</button>
    <button class="primary-button" id="next-puzzle">Next puzzle</button>
  </div>`;
}

function renderPuzzleMeta(selectedPuzzle: Puzzle): string {
  const puzzleNumber = puzzles.findIndex((item) => item.id === selectedPuzzle.id) + 1;
  const testIndex = testPuzzleIndex(selectedPuzzle);
  const sourceLink = lichessLink(selectedPuzzle);
  const numberMarkup =
    testIndex >= 0
      ? `<span class="puzzle-number test-puzzle-label">Test ${testIndex + 1}/${testPuzzles.length}</span>`
      : `<label class="puzzle-number" for="puzzle-jump">Puzzle
        <input id="puzzle-jump" class="puzzle-jump-input" type="number" min="1" max="${puzzles.length}" value="${puzzleNumber}" inputmode="numeric" aria-label="Go to puzzle number" />/${puzzles.length}
      </label>`;
  return `
    <div class="puzzle-meta">
      ${numberMarkup}
      <span id="puzzle-rating" class="rating-pill">${selectedPuzzle.rating}</span>
      <a class="source-link" href="${escapeHtml(sourceLink.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceLink.label)} <span aria-hidden="true">↗</span></a>
    </div>
  `;
}

function phaseActiveIndex(currentSession: SessionState): number {
  return currentSession.phase === 'complete'
    ? PHASE_STEPS.length
    : PHASE_STEPS.findIndex((step) => step.phase === currentSession.phase);
}

function solveLineCounter(
  selectedPuzzle: Puzzle,
  currentSession: SessionState,
): { current: number; total: number } | undefined {
  if (
    currentSession.phase !== 'tree' &&
    currentSession.phase !== 'prophylaxis' &&
    currentSession.phase !== 'complete'
  ) {
    return undefined;
  }
  const total = selectedPuzzle.tree.lines.length;
  if (total === 0) return undefined;
  let currentLine = currentSession.activeLine;
  if (currentLine === null) {
    const lastSolved = currentSession.solvedLines.lastIndexOf(true);
    if (lastSolved >= 0) {
      currentLine = lastSolved;
    } else {
      const nextUnsolved = currentSession.solvedLines.findIndex((solved) => !solved);
      currentLine = nextUnsolved >= 0 ? nextUnsolved : total - 1;
    }
  }
  return { current: currentLine + 1, total };
}

function renderPhaseSteps(
  currentSession: SessionState | undefined,
  selectedPuzzle: Puzzle | undefined,
): string {
  if (!currentSession || currentSession.phase === 'given-up') return '';
  const activeIndex = phaseActiveIndex(currentSession);
  const complete = currentSession.phase === 'complete';
  const showAssessment = Boolean(
    currentSession.diagnosisSolved || currentSession.phase !== 'diagnosis',
  );
  const lineCounter =
    selectedPuzzle ? solveLineCounter(selectedPuzzle, currentSession) : undefined;
  const solveSegments =
    selectedPuzzle && lineCounter
      ? selectedPuzzle.tree.lines.map((_, lineIndex) => ({
          solved: Boolean(currentSession.solvedLines[lineIndex]),
          current:
            currentSession.phase === 'tree' && currentSession.activeLine === lineIndex,
        }))
      : [];
  const assessStepCount =
    selectedPuzzle
      ? solverWasLosingBeforeBlunder(selectedPuzzle)
        ? 3
        : 2
      : 0;
  const assessStage = assessmentStage(currentSession);
  const activeAssessSubstep =
    currentSession.phase !== 'diagnosis'
      ? assessStepCount
      : assessStage === 'before'
        ? 0
        : assessStage === 'blunder'
          ? 1
          : assessStage === 'outcome'
            ? 2
            : assessStepCount;
  const revealAssessSubsteps =
    currentSession.phase !== 'diagnosis' || Boolean(currentSession.diagnosisSolved);
  const evaluateSubsteps =
    selectedPuzzle && assessStepCount > 0 && revealAssessSubsteps
      ? Array.from({ length: assessStepCount }, (_, index) => ({
          done: index < activeAssessSubstep,
          current: index === activeAssessSubstep,
        }))
      : [];
  return `
    <ol class="phase-steps${complete ? ' is-complete' : ''}" aria-label="${complete ? 'Puzzle complete' : 'Puzzle phases'}">
      ${PHASE_STEPS.map((step, index) => {
        const current = index === activeIndex;
        const done = index < activeIndex;
        const classes = `phase-step${current ? ' is-current' : done ? ' is-done' : ''}`;
        const label =
          showAssessment && index === 2 && selectedPuzzle
            ? prophylaxisPhaseLabel(selectedPuzzle)
            : step.label;
        const counter =
          index === 1 && lineCounter
            ? ` <span class="phase-step-count" aria-label="Line ${lineCounter.current} of ${lineCounter.total}">${lineCounter.current}/${lineCounter.total}</span>`
            : '';
        const description =
          index === 1 && lineCounter
            ? `${step.description} (line ${lineCounter.current} of ${lineCounter.total})`
            : step.description;
        const bar =
          index === 0 && evaluateSubsteps.length > 0
            ? `<span class="phase-step-bar phase-step-bar-lines" aria-hidden="true">${evaluateSubsteps
                .map(
                  (segment) =>
                    `<span class="phase-step-line${segment.done ? ' is-done' : ''}${segment.current ? ' is-current' : ''}"></span>`,
                )
                .join('')}</span>`
            : index === 1 && solveSegments.length > 0
              ? `<span class="phase-step-bar phase-step-bar-lines" aria-hidden="true">${solveSegments
                  .map(
                    (segment) =>
                      `<span class="phase-step-line${segment.solved ? ' is-done' : ''}${segment.current ? ' is-current' : ''}"></span>`,
                  )
                  .join('')}</span>`
              : '<span class="phase-step-bar" aria-hidden="true"></span>';
        return `<li class="${classes}"${current ? ' aria-current="step"' : ''} title="${description}">
          ${bar}
          <span class="phase-step-label">${label}${counter}</span>
        </li>`;
      }).join('')}
    </ol>
  `;
}

function render(): void {
  if (hintEntries.length === 0) hintsCollapsed = false;
  const previousBoard = document.querySelector<HTMLDivElement>('#board');
  const completedCount = [...progressMap.values()].filter(
    (record) => record.status === 'completed',
  ).length;
  const isActive =
    session?.phase === 'prophylaxis' ||
    (session?.phase === 'tree' && session.activeLine !== null);
  const frames = puzzle && session ? moveHistory(puzzle, session) : [];
  const safeHistoryIndex =
    historyIndex !== null && historyIndex >= 0 && historyIndex < frames.length
      ? historyIndex
      : null;
  if (historyIndex !== null && safeHistoryIndex === null) historyIndex = null;
  const currentIndex = safeHistoryIndex ?? frames.length - 1;
  const previewIndex = treePreview ? frameIndexForToken(frames, treePreview.token) : -1;
  const navigationIndex = previewIndex >= 0 ? previewIndex : currentIndex;
  const reviewing = !analysisMode && safeHistoryIndex !== null;
  const frameToken = frames[currentIndex]?.token;
  const solutionToken =
    puzzle && session?.solutionRevealed ? nextTokenForSession(puzzle, session) : undefined;
  const currentToken = treePreview
    ? treePreview.token
    : reviewing
      ? frameToken
      : solutionToken ??
        (session?.phase === 'tree' ? (lastPlayedTreeToken ?? frameToken) : frameToken);
  const displayedFrame = reviewing ? frames[currentIndex] : undefined;
  if (reviewing && !displayedFrame) throw new Error('Move history position was not found');
  const displayedPosition = analysisMode
    ? position
    : treePreview
      ? positionFromFen(treePreview.fen)
      : displayedFrame
        ? positionFromFen(displayedFrame.fen)
        : position;
  const displayedMove = treePreview
    ? treePreview.lastMove
    : displayedFrame
      ? displayedFrame.lastMove
      : lastMoveUci;
  const displayedGlyph = treePreview
    ? treePreview.glyph
    : displayedFrame
      ? glyphForFrame(displayedFrame)
      : boardGlyph;
  const canMove = analysisMode
    ? Boolean(position && !pendingPromotion)
    : Boolean(
        isActive &&
          position &&
          !reviewing &&
          !failedMove &&
          !treePreview &&
          !pendingPromotion &&
          !session?.solutionRevealed,
      );
  boardCanMove = canMove;
  const preserveBoard = Boolean(ground && previousBoard);
  if (ground && !preserveBoard) {
    ground.destroy();
    ground = undefined;
    boardConfigKey = undefined;
  }
  const phaseTreeMarkup = analysisMode
    ? renderAnalysisPanel()
    : renderPhaseTree(session, currentToken);
  const phaseInstructionMarkup = analysisMode
    ? '<p>Free analysis. Play any legal moves to explore the position.</p>'
    : renderPhaseInstruction(session, currentToken);

  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <a class="brand" href="${import.meta.env.BASE_URL}" aria-label="Puzzlo home">
          <span class="brand-mark">P</span>
          <span>puzzlo</span>
        </a>
        <div class="topbar-meta">
          ${storageFallback ? '<span class="topbar-notice topbar-notice-warning" role="status" title="IndexedDB is unavailable. Progress and attempts are kept only in this tab until you close it.">Progress not saved</span>' : ''}
          ${topbarNotice ? `<span class="topbar-notice" role="status">${escapeHtml(topbarNotice)}</span>` : ''}
          <span class="completed-count">${completedCount} completed</span>
        </div>
      </header>

      <main>
        <section class="workbench" aria-label="Puzzle session">
          <div class="board-column">
            <div class="board-frame">
              ${analysisMode ? renderEvalGauge() : ''}
              ${boardNotice ? `<div class="board-notice" role="status">${escapeHtml(boardNotice)}</div>` : ''}
              <div
                id="board"
                class="cg-wrap"
                role="application"
                tabindex="0"
                aria-label="Interactive chessboard. Use arrow keys to move the cursor and Enter to select."
              ></div>
              <button
                class="board-resize-handle"
                id="board-resize-handle"
                type="button"
                aria-label="Resize chessboard"
                title="Drag to resize chessboard"
              ></button>
              ${pendingPromotion
                ? renderPromotionChoice(pendingPromotion, solvingSide())
                : ''}
            </div>
            ${analysisMode
              ? ''
              : `<section class="board-panel" aria-label="Puzzle controls">
                  ${renderPhaseSteps(session, puzzle)}
                  ${phaseInstructionMarkup ? `<div id="phase-content" class="phase-content">${phaseInstructionMarkup}</div>` : ''}
                  <nav class="board-navigation" aria-label="Move history">
                    <div class="board-nav-left">
                      <button class="secondary-button" id="previous-move" aria-label="Previous move" ${failedMove || navigationIndex <= 0 ? 'disabled' : ''}>◀</button>
                      <button class="secondary-button" id="next-move" aria-label="Next move" ${failedMove || navigationIndex >= frames.length - 1 ? 'disabled' : ''}>▶</button>
                    </div>
                    <div class="board-nav-right">
                      ${reviewing ? '<span class="history-notice" role="status">Return to the latest move to continue.</span>' : ''}
                      ${failedMove ? '<button class="secondary-button" id="retry-move">Retry</button>' : ''}
                      ${renderBoardActions()}
                      ${renderNextButton()}
                    </div>
                  </nav>
                  ${renderSummaryActions()}
                  <div class="answer-slot">${renderBoardAnswers(session)}</div>
                  ${hintEntries.length > 0
                    ? `<details class="hint-history"${hintsCollapsed ? '' : ' open'}>
                        <summary>Hints (${hintEntries.length})</summary>
                        <div class="hint-messages">${hintEntries
                          .map(
                            (entry) =>
                              `<p class="hint-message">${entry.type ? `<span class="hint-type">${HINT_TYPE_LABELS[entry.type]}</span>` : ''}${escapeHtml(entry.text)}</p>`,
                          )
                          .join('')}</div>
                      </details>`
                    : ''}
                </section>`}
          </div>

          <div class="side-column">
            <aside class="session-card meta-card">
              ${puzzle ? renderPuzzleMeta(puzzle) : ''}
            </aside>
            <section class="interaction-panel" aria-label="${analysisMode ? 'Engine analysis' : 'Move tree'}">
              ${phaseTreeMarkup}
            </section>
          </div>
        </section>
      </main>
    </div>
  `;

  const newBoard = document.querySelector<HTMLDivElement>('#board');
  if (!newBoard) throw new Error('Missing chessboard element');
  if (preserveBoard && previousBoard) newBoard.replaceWith(previousBoard);

  if (!ground) {
    const boardElement = document.querySelector<HTMLDivElement>('#board');
    if (!boardElement) throw new Error('Missing chessboard element');
    const destinations: Dests = position ? compat.chessgroundDests(position) : new Map();
    ground = Chessground(boardElement, {
      orientation: puzzle ? solvingSide() : 'white',
      coordinates: true,
      coordinatesOnSquares: false,
      disableContextMenu: true,
      touchIgnoreRadius: 0,
      jsHover: isSafari(),
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        color: canMove && position ? position.turn : 'both',
        dests: canMove ? destinations : new Map(),
        showDests: true,
        events: { after: onBoardMove },
      },
      selectable: { enabled: canMove },
      draggable: { enabled: canMove, showGhost: true },
      premovable: { enabled: false },
      drawable: {
        enabled: true,
        visible: true,
        eraseOnMovablePieceClick: true,
        defaultSnapToValidMove: true,
      },
    });
  }

  if (displayedPosition) setBoard(displayedPosition, canMove, displayedMove);
  const autoShapes = boardGlyphShapes(displayedGlyph ?? []);
  if (!reviewing) {
    for (const entry of hintEntries) {
      if (entry.highlightedSquare) {
        autoShapes.push({ orig: entry.highlightedSquare, brush: 'yellow' });
      }
    }
  }
  if (!analysisMode) autoShapes.push(...branchMoveArrows);
  if (
    !analysisMode &&
    puzzle &&
    session?.phase === 'prophylaxis' &&
    !session.solutionRevealed &&
    !nextMoveRevealed &&
    !prophylaxisMoveAttempted &&
    !treePreview &&
    !reviewing
  ) {
    const blunderArrow = arrowShapeForMove(puzzle.start.blunderUci, 'red');
    if (blunderArrow) autoShapes.push(blunderArrow);
  }
  if (
    !analysisMode &&
    puzzle &&
    session &&
    (session.solutionRevealed || nextMoveRevealed) &&
    !treePreview &&
    !reviewing
  ) {
    const solutionMove = nextMoveForSession(puzzle, session);
    if (solutionMove) {
      const solutionArrow = arrowShapeForMove(solutionMove, 'paleBlue');
      if (solutionArrow) autoShapes.push(solutionArrow);
    }
  }
  if (keyboardCursor && canMove) {
    autoShapes.push({
      orig: keyboardCursor,
      brush: keyboardSelected === keyboardCursor ? 'green' : 'blue',
    });
  }
  if (analysisMode) autoShapes.push(...analysisEngineShapes());
  ground?.setAutoShapes(autoShapes);
  bindEvents();
  const retryButton = document.querySelector<HTMLButtonElement>('#retry-move');
  const nextButton = document.querySelector<HTMLButtonElement>('#next-phase');
  if (retryButton && !hadRetryButton) retryButton.focus({ preventScroll: true });
  if (nextButton && !hadNextButton) nextButton.focus({ preventScroll: true });
  hadRetryButton = Boolean(retryButton);
  hadNextButton = Boolean(nextButton);
  if (pendingPromotion && !hadPromotionDialog) {
    document.querySelector<HTMLButtonElement>('[data-promotion="q"]')?.focus({ preventScroll: true });
  }
  hadPromotionDialog = Boolean(pendingPromotion);

  const boardElement = document.querySelector<HTMLDivElement>('#board');
  if (boardElement && boardElement.dataset.keyboardBound !== 'true') {
    boardElement.dataset.keyboardBound = 'true';
    boardElement.addEventListener('keydown', handleBoardKeydown);
  }
  const boardFrame = document.querySelector<HTMLElement>('.board-frame');
  if (boardFrame) {
    boardFrame.addEventListener(
      'pointerdown',
      (event) => {
        if (!treePreview) return;
        if ((event.target as HTMLElement).closest('.promotion-choice')) return;
        treePreview = undefined;
        historyIndex = null;
        render();
      },
      true,
    );
  }
}

function renderKeepingBoardFocus(): void {
  render();
  document.querySelector<HTMLDivElement>('#board')?.focus({ preventScroll: true });
}

function coordsFromSquare(square: Key): { file: number; rank: number } {
  return { file: square.charCodeAt(0) - 97, rank: Number(square[1]) - 1 };
}

function renderPromotionChoice(
  pending: { origin: Key; destination: Key; color: 'white' | 'black' },
  orientation: 'white' | 'black',
): string {
  const { file } = coordsFromSquare(pending.destination);
  const left = orientation === 'white' ? file * 12.5 : (7 - file) * 12.5;
  const fromTop = pending.color === orientation;
  return `<div class="promotion-choice cg-wrap" role="dialog" aria-label="Choose promotion piece">
    ${PROMOTION_OPTIONS.map((option, index) => {
      const top = (fromTop ? index : 7 - index) * 12.5;
      return `<button type="button" class="promotion-square" data-promotion="${option.code}" aria-label="Promote to ${option.label.toLowerCase()}" title="${option.label}" style="top:${top}%;left:${left}%;"><piece class="${option.role} ${pending.color}"></piece></button>`;
    }).join('')}
  </div>`;
}

function squareFromCoords(file: number, rank: number): Key {
  return `${'abcdefgh'[file] ?? 'a'}${rank + 1}` as Key;
}

function defaultKeyboardCursor(): Key {
  return solvingSide() === 'white' ? 'e2' : 'e7';
}

function handleBoardKeydown(event: KeyboardEvent): void {
  if (lineTransitionInProgress) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    keyboardSelected = undefined;
    if (treePreview || historyIndex !== null) {
      treePreview = undefined;
      historyIndex = null;
    }
    renderKeepingBoardFocus();
    return;
  }
  if (!boardCanMove || !position || !puzzle || !session) return;
  if (pendingPromotion) return;
  const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
  if (arrows.includes(event.key)) {
    event.preventDefault();
    const cursor = keyboardCursor ?? defaultKeyboardCursor();
    const { file, rank } = coordsFromSquare(cursor);
    const flipped = solvingSide() === 'black';
    let nextFile = file;
    let nextRank = rank;
    if (event.key === 'ArrowLeft') nextFile += flipped ? 1 : -1;
    else if (event.key === 'ArrowRight') nextFile += flipped ? -1 : 1;
    else if (event.key === 'ArrowUp') nextRank += flipped ? -1 : 1;
    else nextRank += flipped ? 1 : -1;
    nextFile = Math.max(0, Math.min(7, nextFile));
    nextRank = Math.max(0, Math.min(7, nextRank));
    keyboardCursor = squareFromCoords(nextFile, nextRank);
    renderKeepingBoardFocus();
    return;
  }
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const cursor = keyboardCursor ?? defaultKeyboardCursor();
  keyboardCursor = cursor;
  const square = parseSquare(cursor);
  const piece = square !== undefined ? position.board.get(square) : undefined;
  if (!keyboardSelected) {
    if (piece && piece.color === position.turn) {
      keyboardSelected = cursor;
    }
    renderKeepingBoardFocus();
    return;
  }
  if (keyboardSelected === cursor) {
    keyboardSelected = undefined;
    renderKeepingBoardFocus();
    return;
  }
  const dests = compat.chessgroundDests(position) as Map<string, readonly string[]>;
  const allowed = dests.get(keyboardSelected);
  if (allowed?.includes(cursor)) {
    const origin = keyboardSelected;
    keyboardSelected = undefined;
    void handleBoardMove(origin, cursor).catch((error: unknown) =>
      reportError('Could not handle the move', error),
    );
    return;
  }
  if (piece && piece.color === position.turn) {
    keyboardSelected = cursor;
  } else {
    keyboardSelected = undefined;
  }
  renderKeepingBoardFocus();
}

function bindGlobalShortcuts(): void {
  if (globalShortcutsBound) return;
  globalShortcutsBound = true;
  document.addEventListener('keydown', (event) => {
    if (lineTransitionInProgress) return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    const inBoard = Boolean(target?.closest('#board'));
    const key = event.key.toLowerCase();
    if (pendingPromotion) {
      if (event.key === 'Escape') {
        event.preventDefault();
        pendingPromotion = undefined;
        keyboardSelected = undefined;
        render();
        return;
      }
      if (['q', 'r', 'b', 'n'].includes(key)) {
        event.preventDefault();
        const pending = pendingPromotion;
        pendingPromotion = undefined;
        void handleBoardMove(pending.origin, pending.destination, key as 'q' | 'r' | 'b' | 'n').catch(
          (error: unknown) => reportError('Could not handle the move', error),
        );
      }
      return;
    }
    if (event.key === ' ') {
      if (
        target?.closest(
          'button, a, summary, input, textarea, select, [contenteditable="true"]',
        )
      ) {
        return;
      }
      const next = document.querySelector<HTMLButtonElement>('#next-phase');
      if (next && !next.disabled) {
        event.preventDefault();
        next.click();
      }
      return;
    }
    if (inBoard && (event.key.startsWith('Arrow') || event.key === 'Enter' || event.key === 'Escape')) {
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const id = event.key === 'ArrowLeft' ? 'previous-move' : 'next-move';
      const analysisId = event.key === 'ArrowLeft' ? 'analysis-prev' : 'analysis-next';
      const button = document.querySelector<HTMLButtonElement>(`#${id}, #${analysisId}`);
      if (button && !button.disabled) {
        event.preventDefault();
        button.click();
      }
      return;
    }
    if (key === 'n') {
      const next = document.querySelector<HTMLButtonElement>('#next-phase');
      if (next) {
        event.preventDefault();
        next.click();
      }
    } else if (key === 'r') {
      const restart = document.querySelector<HTMLButtonElement>('#restart-puzzle');
      if (restart) {
        event.preventDefault();
        restart.click();
      } else if (puzzle) {
        event.preventDefault();
        void handleRestartPuzzle().catch((error: unknown) =>
          reportError('Could not restart the puzzle', error),
        );
      }
    } else if (key === 'h') {
      const hint = document.querySelector<HTMLButtonElement>('#use-hint');
      if (hint && !hint.disabled) {
        event.preventDefault();
        hint.click();
      }
    } else if (event.key === 'Escape') {
      if (treePreview || historyIndex !== null) {
        event.preventDefault();
        treePreview = undefined;
        historyIndex = null;
        render();
      }
    }
  });
}

function bindEvents(): void {
  const resizeHandle = document.querySelector<HTMLButtonElement>('#board-resize-handle');
  if (resizeHandle) {
    resizeHandle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = currentBoardSize();
      resizeHandle.setPointerCapture(event.pointerId);
      const onMove = (moveEvent: PointerEvent) => {
        saveBoardSize(startWidth + (moveEvent.clientX - startX));
      };
      const onEnd = (endEvent: PointerEvent) => {
        resizeHandle.removeEventListener('pointermove', onMove);
        resizeHandle.removeEventListener('pointerup', onEnd);
        resizeHandle.removeEventListener('pointercancel', onEnd);
        if (resizeHandle.hasPointerCapture(endEvent.pointerId)) {
          resizeHandle.releasePointerCapture(endEvent.pointerId);
        }
      };
      resizeHandle.addEventListener('pointermove', onMove);
      resizeHandle.addEventListener('pointerup', onEnd);
      resizeHandle.addEventListener('pointercancel', onEnd);
    });
    resizeHandle.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        saveBoardSize(currentBoardSize() - 20);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        saveBoardSize(currentBoardSize() + 20);
      }
    });
  }
  for (const [id, delta] of [['previous-move', -1], ['next-move', 1]] as const) {
    document.querySelector<HTMLButtonElement>(`#${id}`)?.addEventListener('click', () => {
      if (!puzzle || !session) return;
      const frames = moveHistory(puzzle, session);
      const previewIndex = treePreview ? frameIndexForToken(frames, treePreview.token) : -1;
      const baseIndex = previewIndex >= 0 ? previewIndex : (historyIndex ?? frames.length - 1);
      treePreview = undefined;
      const index = Math.max(0, Math.min(frames.length - 1, baseIndex + delta));
      historyIndex = index === frames.length - 1 ? null : index;
      render();
      const currentButton = document.querySelector<HTMLButtonElement>(`#${id}`);
      const oppositeButton = document.querySelector<HTMLButtonElement>(delta < 0 ? '#next-move' : '#previous-move');
      (currentButton?.disabled ? oppositeButton : currentButton)?.focus({ preventScroll: true });
    });
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-diagnosis]')) {
    button.addEventListener('click', () => {
      void handleDiagnosis(button.dataset.diagnosis as Diagnosis).catch((error: unknown) =>
          reportError('Could not save your answer', error),
      );
    });
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-outcome]')) {
    button.addEventListener('click', () => {
      void handleOutcome(button.dataset.outcome as 'win' | 'draw').catch((error: unknown) =>
        reportError('Could not save your answer', error),
      );
    });
  }


  const hintHistory = document.querySelector<HTMLDetailsElement>('.hint-history');
  hintHistory?.addEventListener('toggle', () => {
    hintsCollapsed = !hintHistory.open;
  });
  document.querySelector<HTMLButtonElement>('[data-expand-history]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    gameHistoryExpanded = true;
    render();
  });
  const choosePromotion = (choice: 'q' | 'r' | 'b' | 'n') => {
    const pending = pendingPromotion;
    pendingPromotion = undefined;
    if (!pending) return;
    void handleBoardMove(pending.origin, pending.destination, choice)
      .catch((error: unknown) => reportError('Could not handle the move', error))
      .finally(() => {
        const active = document.activeElement;
        if (!active || active === document.body) {
          document.querySelector<HTMLDivElement>('#board')?.focus({ preventScroll: true });
        }
      });
  };
  const cancelPromotion = () => {
    pendingPromotion = undefined;
    keyboardSelected = undefined;
    render();
    document.querySelector<HTMLDivElement>('#board')?.focus({ preventScroll: true });
  };
  const promotionDialog = document.querySelector<HTMLElement>('.promotion-choice');
  promotionDialog?.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key.toLowerCase();
    if (key === 'q' || key === 'r' || key === 'b' || key === 'n') {
      event.preventDefault();
      choosePromotion(key);
    }
  });
  promotionDialog?.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('[data-promotion]')) return;
    cancelPromotion();
  });
  promotionDialog?.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    cancelPromotion();
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-promotion]')) {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      choosePromotion(button.dataset.promotion as 'q' | 'r' | 'b' | 'n');
    });
  }
  document.querySelector<HTMLButtonElement>('#next-phase')?.addEventListener('click', () => {
    void handleNextPhase().catch((error: unknown) =>
      reportError('Could not continue to the next phase', error),
    );
  });

  for (const button of document.querySelectorAll<HTMLElement>('[data-line]')) {
    const select = () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      void handleSelectLine(Number(button.dataset.line)).catch((error: unknown) =>
        reportError('Could not open the line', error),
      );
    };
    button.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('[data-move-token]')) return;
      select();
    });
    button.addEventListener('keydown', (event) => {
      const key = (event as KeyboardEvent).key;
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        select();
      }
    });
  }
  for (const tokenElement of document.querySelectorAll<HTMLElement>('[data-move-token]')) {
    const activate = (event: Event) => {
      event.stopPropagation();
      if (!puzzle) return;
      const token = parseMoveToken(tokenElement.dataset.moveToken);
      if (!token) return;
      if (analysisMode) {
        jumpAnalysisToToken(token);
        return;
      }
      if (treePreview && sameMoveToken(treePreview.token, token)) {
        treePreview = undefined;
        historyIndex = null;
        render();
        return;
      }
      const preview = previewForToken(puzzle, token);
      if (!preview) return;
      treePreview =
        preview.lastMove !== undefined
          ? {
              fen: preview.fen,
              lastMove: preview.lastMove,
              token,
              ...(preview.glyph ? { glyph: preview.glyph } : {}),
            }
          : { fen: preview.fen, token, ...(preview.glyph ? { glyph: preview.glyph } : {}) };
      historyIndex = null;
      render();
    };
    tokenElement.addEventListener('click', activate);
    tokenElement.addEventListener('keydown', (event) => {
      const key = (event as KeyboardEvent).key;
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        activate(event);
      }
    });
  }

  document.querySelector<HTMLButtonElement>('#retry-move')?.addEventListener('click', () => {
    if (!failedMove) return;
    const retry = failedMove;
    failedMove = undefined;
    treePreview = undefined;
    historyIndex = null;
    position = positionFromFen(retry.retryFen);
    lastMoveUci = retry.retryLastMove;
    boardGlyph = retry.retryGlyph;
    if (retry.phase === 'prophylaxis') prophylaxisMoveAttempted = false;
    showFeedback('Try again.', 'neutral');
    render();
  });
  document.querySelector<HTMLButtonElement>('#use-hint')?.addEventListener('click', () => {
    void handleUseHint().catch((error: unknown) => reportError('Could not save the hint', error));
  });
  document.querySelector<HTMLButtonElement>('#give-up')?.addEventListener('click', () => {
    void handleGiveUp().catch((error: unknown) => reportError('Could not save your progress', error));
  });
  document.querySelector<HTMLButtonElement>('#show-next-move')?.addEventListener('click', () => {
    handleShowNextMove();
  });
  document.querySelector<HTMLButtonElement>('#finish-puzzle')?.addEventListener('click', () => {
    void handleFinishPuzzle().catch((error: unknown) =>
      reportError('Could not save your progress', error),
    );
  });
  document.querySelector<HTMLButtonElement>('#next-puzzle')?.addEventListener('click', () => {
    void handleLoadPuzzle().catch((error: unknown) => reportError('Could not load a puzzle', error));
  });
  document.querySelector<HTMLInputElement>('#puzzle-jump')?.addEventListener('change', (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const number = Number.parseInt(input.value, 10);
    if (!Number.isInteger(number)) return;
    void handleJumpToPuzzle(number).catch((error: unknown) =>
      reportError('Could not load a puzzle', error),
    );
  });
  document.querySelector<HTMLButtonElement>('#restart-puzzle')?.addEventListener('click', () => {
    void handleRestartPuzzle().catch((error: unknown) =>
      reportError('Could not restart the puzzle', error),
    );
  });
  document.querySelector<HTMLButtonElement>('#analyze-position')?.addEventListener('click', () => {
    enterAnalysis();
  });
  document.querySelector<HTMLButtonElement>('#analysis-back')?.addEventListener('click', () => {
    exitAnalysis();
  });
  document.querySelector<HTMLButtonElement>('#analysis-prev')?.addEventListener('click', () => {
    stepAnalysis(-1);
  });
  document.querySelector<HTMLButtonElement>('#analysis-next')?.addEventListener('click', () => {
    stepAnalysis(1);
  });
  document.querySelector<HTMLButtonElement>('#analysis-deepen')?.addEventListener('click', () => {
    deepenAnalysis();
  });
  document.querySelector<HTMLButtonElement>('#analysis-stop')?.addEventListener('click', () => {
    stopAnalysis();
  });
}

function diagnosisLabel(diagnosis: Diagnosis): string {
  if (diagnosis === 'balanced') return 'It\'s equal';
  const playerSide = solvingSide();
  const playerWinning =
    (playerSide === 'white' && diagnosis === 'white-advantage') ||
    (playerSide === 'black' && diagnosis === 'black-advantage');
  return playerWinning ? 'You are winning' : 'You are losing';
}

function handleShowNextMove(): void {
  if (
    !puzzle ||
    !session ||
    analysisMode ||
    lineTransitionInProgress ||
    failedMove ||
    session.solutionRevealed ||
    nextMoveRevealed
  ) {
    return;
  }
  if (session.phase !== 'tree' && session.phase !== 'prophylaxis') return;
  const usedHints = usedHintCount(session, puzzle);
  const totalHints = availableHintCount(puzzle, session);
  if (usedHints < totalHints) return;
  const moveUci = nextMoveForSession(puzzle, session);
  const san = nextMoveSan(puzzle, session);
  if (!moveUci || !san) return;
  treePreview = undefined;
  historyIndex = null;
  nextMoveRevealed = true;
  boardGlyph = nextMoveGlyph(puzzle, session);
  hintsCollapsed = false;
  hintEntries = [
    ...hintEntries.filter((entry) => entry.type !== 'nextMove'),
    { text: `Play the next move: ${san}.`, type: 'nextMove' },
  ];
  render();
}

async function handleGiveUp(): Promise<void> {
  if (!puzzle || !session || lineTransitionInProgress || session.solutionRevealed) return;
  treePreview = undefined;
  historyIndex = null;
  lastPlayedTreeToken = undefined;
  branchMoveArrows = [];
  nextMoveRevealed = false;
  if (session.phase === 'diagnosis') {
    const stage = assessmentStage(session);
    if (stage === 'outcome') {
      session = { ...session, assessmentStage: 'outcome-done' };
      diagnosisFeedback = undefined;
      await persistProgress();
      render();
      return;
    }
    if (session.diagnosisSolved) return;
    session = { ...session, diagnosisSolved: true };
    diagnosisFeedback = undefined;
    await persistProgress();
    render();
    return;
  }
  if (session.phase === 'tree') {
    session = giveUpTree(session);
    failedMove = undefined;
    hintEntries = [];
    boardGlyph = nextMoveGlyph(puzzle, session);
    await persistProgress();
    render();
    return;
  }
  if (session.phase === 'prophylaxis') {
    session = revealProphylaxisSolution(session);
    position = positionFromFen(puzzle.start.fen);
    lastMoveUci = puzzle.start.historyUci?.at(-1);
    failedMove = undefined;
    prophylaxisMoveAttempted = false;
    boardGlyph = nextMoveGlyph(puzzle, session);
    hintEntries = [];
    await persistProgress();
    render();
  }
}

async function handleFinishPuzzle(): Promise<void> {
  if (!puzzle || !session || session.phase !== 'prophylaxis' || !session.solutionRevealed) return;
  const next = giveUp(session);
  if (next === session) return;
  treePreview = undefined;
  historyIndex = null;
  branchMoveArrows = [];
  nextMoveRevealed = false;
  session = next;
  const preventivePosition = positionFromFen(puzzle.start.fen);
  applyUci(preventivePosition, puzzle.prophylaxisUci);
  position = preventivePosition;
  lastMoveUci = puzzle.prophylaxisUci;
  failedMove = undefined;
  boardGlyph = glyphForMove(puzzle.prophylaxisUci, 'correct', preventivePosition);
  hintEntries = [];
  render();
  await persistProgress();
}

async function handleDiagnosis(answer: Diagnosis): Promise<void> {
  if (
    !puzzle ||
    !session ||
    session.phase !== 'diagnosis' ||
    assessmentStage(session) !== 'before' ||
    session.diagnosisSolved
  ) return;
  treePreview = undefined;
  historyIndex = null;
  const previousPhase = session.phase;
  const next = answerDiagnosis(session, answer, puzzle.diagnosis);
  const correct = Boolean(next.diagnosisSolved);
  diagnosisFeedback = { kind: 'diagnosis', answer, correct };
  showFeedback(
    correct
      ? 'Correct. Continue to the blunder.'
      : `Incorrect. Correct answer: ${diagnosisLabel(puzzle.diagnosis)}.`,
    correct ? 'success' : 'error',
  );
  session = correct ? next : { ...next, diagnosisSolved: true };
  render();
  await persistAction(previousPhase, correct);
}

async function handleOutcome(answer: 'win' | 'draw'): Promise<void> {
  if (
    !puzzle ||
    !session ||
    session.phase !== 'diagnosis' ||
    assessmentStage(session) !== 'outcome'
  ) return;
  treePreview = undefined;
  historyIndex = null;
  const previousPhase = session.phase;
  const expected = puzzle.goal;
  const correct = answer === expected;
  diagnosisFeedback = { kind: 'outcome', answer, correct };
  showFeedback(
    correct
      ? 'Correct. Continue to Solve.'
      : `Incorrect. Correct answer: ${expected === 'win' ? "You're winning." : 'You can draw.'}`,
    correct ? 'success' : 'error',
  );
  session = {
    ...session,
    assessmentStage: 'outcome-done',
    outcomeAttempts: (session.outcomeAttempts ?? 0) + (correct ? 0 : 1),
  };
  render();
  await persistAction(previousPhase, correct);
}

async function handleNextPhase(): Promise<void> {
  if (!puzzle || !session) return;
  const selectedPuzzle = puzzle;
  treePreview = undefined;
  historyIndex = null;
  lastPlayedTreeToken = undefined;
  nextMoveRevealed = false;
  if (session.phase === 'diagnosis') {
    const stage = assessmentStage(session);
    const afterBlunder = positionAfterBlunder();
    const enterSolve = async () => {
      session = startTree(session!);
      position = afterBlunder;
      lastMoveUci = puzzle!.start.blunderUci;
      failedMove = undefined;
      boardGlyph = glyphForMove(puzzle!.start.blunderUci, 'blunder', afterBlunder);
      diagnosisFeedback = undefined;
      hintEntries = [];
      showFeedback('', 'neutral');
      try {
        await persistProgress();
      } catch (error) {
        reportError('Could not save progress', error);
      }
      render();
    };
    if (stage === 'before') {
      if (!session.diagnosisSolved) return;
      session = { ...session, assessmentStage: 'blunder' };
      position = afterBlunder;
      lastMoveUci = puzzle.start.blunderUci;
      failedMove = undefined;
      boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder', afterBlunder);
      diagnosisFeedback = undefined;
      hintEntries = [];
      showFeedback('', 'neutral');
      try {
        await persistProgress();
      } catch (error) {
        reportError('Could not save progress', error);
      }
      render();
      return;
    }
    if (stage === 'blunder') {
      if (solverWasLosingBeforeBlunder(puzzle)) {
        session = { ...session, assessmentStage: 'outcome' };
        diagnosisFeedback = undefined;
        try {
          await persistProgress();
        } catch (error) {
          reportError('Could not save progress', error);
        }
        render();
        return;
      }
      await enterSolve();
      return;
    }
    if (stage === 'outcome-done') {
      await enterSolve();
      return;
    }
    return;
  }
  if (session.phase === 'tree') {
    const enterProphylaxis = async () => {
      const solvedSession: SessionState = {
        ...session!,
        solvedLines: selectedPuzzle.tree.lines.map(() => true),
        activeLine: null,
        nextPly: 0,
        solutionRevealed: false,
      };
      session = startProphylaxis(solvedSession);
      position = positionFromFen(selectedPuzzle.start.fen);
      lastMoveUci = selectedPuzzle.start.historyUci?.at(-1);
      failedMove = undefined;
      boardGlyph = undefined;
      hintEntries = [];
      branchMoveArrows = [];
      prophylaxisMoveAttempted = false;
      lastCompletedLineIndex = null;
      showFeedback('', 'neutral');
      try {
        await persistProgress();
      } catch (error) {
        reportError('Could not save progress', error);
      }
      render();
    };
    if (session.solutionRevealed) {
      await enterProphylaxis();
      return;
    }
    if (session.activeLine === null) {
      const nextLine = nextLineToSolve(puzzle, session, lastCompletedLineIndex);
      if (nextLine >= 0) {
        await startNextLine(nextLine);
        return;
      }
      if (session.solvedLines.every((solved) => solved)) {
        await enterProphylaxis();
      }
    }
  }
}

async function startNextLine(nextLine: number): Promise<void> {
  if (!puzzle || !session || lineTransitionInProgress) return;
  treePreview = undefined;
  historyIndex = null;
  lastPlayedTreeToken = undefined;
  nextMoveRevealed = false;
  const selectedPuzzle = puzzle;
  const nextLineMoves = selectedPuzzle.tree.lines[nextLine]?.moves;
  if (!nextLineMoves) return;
  const previousLineIndex = lastCompletedLineIndex;
  const previousMoves =
    previousLineIndex !== null
      ? selectedPuzzle.tree.lines[previousLineIndex]?.moves
      : undefined;
  const nextSession = selectLine(session, nextLine, selectedPuzzle);
  if (nextSession === session) return;
  const token = ++lineTransitionToken;
  lineTransitionInProgress = true;
  boardCanMove = false;
  try {
    if (previousMoves && previousMoves.length > 0) {
      const completed = await animateLineTransition(
        selectedPuzzle,
        previousMoves,
        nextLineMoves,
        token,
      );
      if (!completed) return;
    }
    if (token !== lineTransitionToken || puzzle !== selectedPuzzle || !session) return;
    session = nextSession;
    lastCompletedLineIndex = null;
    const difference =
      (previousMoves && previousLineIndex !== null
        ? branchDifferenceBetween(
            previousMoves,
            nextLineMoves,
            previousLineIndex,
            nextLine,
          )
        : undefined) ?? branchDifferenceForLine(selectedPuzzle, nextLine);
    branchMoveArrows = branchArrowsForDifference(selectedPuzzle, difference);
    syncBoardToSession();
    const differenceNotice = branchDifferenceNotice(selectedPuzzle, difference);
    showBoardNotice(
      `Line ${nextLine + 1} of ${selectedPuzzle.tree.lines.length} - ${
        differenceNotice ?? 'your move'
      }`.replace(/\.$/, ''),
      3200,
    );
    showFeedback('', 'neutral');
    try {
      await persistProgress();
    } catch (error) {
      reportError('Could not save progress', error);
    }
    render();
  } finally {
    if (token === lineTransitionToken) lineTransitionInProgress = false;
  }
}

async function handleSelectLine(index: number): Promise<void> {
  if (!puzzle || !session || lineTransitionInProgress || session.solutionRevealed) return;
  treePreview = undefined;
  historyIndex = null;
  lastPlayedTreeToken = undefined;
  nextMoveRevealed = false;
  const nextSession = selectLine(session, index, puzzle);
  if (nextSession === session) return;
  session = nextSession;
  lastCompletedLineIndex = null;
  const difference = branchDifferenceForLine(puzzle, index);
  branchMoveArrows = branchArrowsForDifference(puzzle, difference);
  syncBoardToSession();
  const differenceNotice = branchDifferenceNotice(puzzle, difference);
  showBoardNotice(
    `Line ${index + 1} of ${puzzle.tree.lines.length} - ${
      differenceNotice ?? 'your move'
    }`.replace(/\.$/, ''),
    differenceNotice ? 3200 : 2400,
  );
  showFeedback('', 'neutral');
  await persistAction('tree', true);
  render();
}

async function handleUseHint(): Promise<void> {
  if (!puzzle || !session || lineTransitionInProgress || session.solutionRevealed) return;
  treePreview = undefined;
  historyIndex = null;
  nextMoveRevealed = false;
  const previousCount = usedHintCount(session, puzzle);
  const result = useHint(session, puzzle);
  const nextCount = usedHintCount(result.state, puzzle);
  if (nextCount === previousCount || !result.hint || !result.hintType) {
    showFeedback('You have used all available hints.', 'error');
    return;
  }
  session = result.state;
  hintEntries.push({
    text: result.hint,
    type: result.hintType,
    ...(result.highlightedSquare ? { highlightedSquare: result.highlightedSquare } : {}),
  });
  await recordAttempt(session.phase, true);
  await persistProgress();
  render();
}

async function handleRestartPuzzle(): Promise<void> {
  if (!puzzle || lineTransitionInProgress) return;
  setPuzzle(puzzle);
  await persistProgress();
}

async function handleJumpToPuzzle(number: number): Promise<void> {
  const selected = puzzles[number - 1];
  if (!selected) {
    showFeedback(`Puzzle number must be between 1 and ${puzzles.length}.`, 'error');
    render();
    return;
  }
  if (selected.id === puzzle?.id) return;
  setPuzzle(selected, progressMap.get(selected.id));
  if (!progressMap.has(selected.id)) await persistProgress();
}

async function handleLoadPuzzle(): Promise<void> {
  const completedIds = await store.listCompletedIds();
  const remaining = puzzles.filter((item) => !completedIds.has(item.id));
  const matching = remaining.length ? remaining : puzzles;
  const selected = chooseRandomPuzzle(
    matching,
    matching.length > 1 ? puzzle?.id : undefined,
  );
  if (!selected) {
    showFeedback('No puzzles are available.', 'error');
    return;
  }
  setPuzzle(selected);
  await persistProgress();
  render();
}

async function handleBoardMove(
  origin: string,
  destination: string,
  promotion?: 'q' | 'r' | 'b' | 'n',
): Promise<void> {
  if (
    !puzzle ||
    !session ||
    !position ||
    lineTransitionInProgress ||
    failedMove ||
    treePreview ||
    pendingPromotion ||
    session.solutionRevealed
  ) return;
  treePreview = undefined;
  historyIndex = null;
  keyboardSelected = undefined;
  branchMoveArrows = [];
  nextMoveRevealed = false;
  if (session.phase === 'prophylaxis') prophylaxisMoveAttempted = true;
  const beforeMove = position;
  const baseMove = parseUci(`${origin}${destination}`);
  if (!baseMove || !('from' in baseMove) || !('to' in baseMove)) return;
  const movingPiece = beforeMove.board.get(baseMove.from);
  const isPromotion =
    movingPiece?.role === 'pawn' && ((baseMove.to >> 3) === 0 || (baseMove.to >> 3) === 7);
  if (isPromotion && !promotion) {
    if (!movingPiece) return;
    pendingPromotion = {
      origin: origin as Key,
      destination: destination as Key,
      color: movingPiece.color,
    };
    setBoard(beforeMove, true, lastMoveUci, true);
    render();
    return;
  }
  const moveUci = `${origin}${destination}${promotion ?? ''}`;
  const nextPosition = position.clone();

  if (analysisMode) {
    try {
      applyUci(nextPosition, moveUci);
    } catch {
      return;
    }
    const before = position;
    const beforeFen = analysisHistory[analysisIndex]?.fen ?? makeFen(before.toSetup());
    const notation = moveNotation(before, moveUci);
    const matchedTreeToken = analysisTokenForMove(beforeFen, moveUci);
    const entry: AnalysisEntry = {
      fen: makeFen(nextPosition.toSetup()),
      lastMove: moveUci,
      notation,
      ...(matchedTreeToken ? { treeToken: matchedTreeToken } : {}),
    };
    analysisHistory = analysisHistory.slice(0, analysisIndex + 1);
    analysisHistory.push(entry);
    analysisIndex = analysisHistory.length - 1;
    position = nextPosition;
    lastMoveUci = moveUci;
    boardGlyph = analysisGlyphForEntry(entry);
    failedMove = undefined;
    pendingPromotion = undefined;
    keyboardSelected = undefined;
    render();
    requestAnalysis();
    return;
  }

  if (session.phase === 'tree') {
    const activeLineBeforeMove = session.activeLine;
    const lineMoveIndexBeforeMove = session.nextPly;
    const result = submitTreeMove(session, puzzle, moveUci);
    if (result.kind === 'wrong') {
      session = result.state;
      const retry = {
        fen: makeFen(beforeMove.toSetup()),
        lastMove: lastMoveUci,
        glyph: boardGlyph,
      };
      applyUci(nextPosition, moveUci);
      position = nextPosition;
      lastMoveUci = moveUci;
      const glyphs = glyphForMove(moveUci, 'incorrect', nextPosition);
      failedMove = {
        phase: 'tree',
        notation: moveNotation(beforeMove, moveUci),
        kind: glyphs[0]?.kind ?? 'incorrect',
        retryFen: retry.fen,
        retryLastMove: retry.lastMove,
        retryGlyph: retry.glyph,
      };
      boardGlyph = glyphs;
      showFeedback('That move is not part of the solution. Click Retry to try again.', 'error');
      await persistAction('tree', false, moveUci);
      render();
      return;
    }

    applyUci(nextPosition, moveUci);
    const solverGlyph = glyphForMove(moveUci, 'correct', nextPosition);
    session = result.state;
    lastPlayedTreeToken =
      activeLineBeforeMove !== null
        ? { kind: 'line', lineIndex: activeLineBeforeMove, index: lineMoveIndexBeforeMove }
        : undefined;
    lastCompletedLineIndex =
      result.lineComplete && activeLineBeforeMove !== null ? activeLineBeforeMove : null;
    failedMove = undefined;
    lastMoveUci = result.opponentMove ?? moveUci;
    clearLocalHintEntries();
    if (result.opponentMove) applyUci(nextPosition, result.opponentMove);
    position = nextPosition;
    boardGlyph =
      result.opponentMove && nextPosition.isCheckmate()
        ? glyphForMove(result.opponentMove, 'checkmate', nextPosition)
        : result.opponentMove && nextPosition.isStalemate()
          ? glyphForMove(result.opponentMove, 'stalemate', nextPosition)
          : solverGlyph;
    showFeedback('', 'neutral');
    render();
    await persistAction('tree', true, moveUci);
    return;
  }

  if (session.phase === 'prophylaxis') {
    const result = submitProphylaxis(session, puzzle, moveUci);
    session = result.state;
    if (!result.correct) {
      const retry = {
        fen: makeFen(beforeMove.toSetup()),
        lastMove: lastMoveUci,
        glyph: boardGlyph,
      };
      applyUci(nextPosition, moveUci);
      position = nextPosition;
      lastMoveUci = moveUci;
      const glyphs = glyphForMove(moveUci, 'incorrect', nextPosition);
      failedMove = {
        phase: 'prophylaxis',
        notation: moveNotation(beforeMove, moveUci),
        kind: glyphs[0]?.kind ?? 'incorrect',
        retryFen: retry.fen,
        retryLastMove: retry.lastMove,
        retryGlyph: retry.glyph,
      };
      boardGlyph = glyphs;
      showFeedback('This move does not prevent the blunder. Click Retry to try again.', 'error');
      await persistAction('prophylaxis', false, moveUci);
      render();
      return;
    }
    applyUci(nextPosition, moveUci);
    position = nextPosition;
    lastMoveUci = moveUci;
    boardGlyph = glyphForMove(moveUci, 'correct', nextPosition);
    failedMove = undefined;
    hintEntries = [];
    showFeedback('Puzzle complete. Progress saved locally.', 'success');
    await persistAction('prophylaxis', true, moveUci);
    render();
  }
}

async function persistAction(
  phase: SessionState['phase'],
  correct: boolean,
  moveUci?: string,
): Promise<void> {
  try {
    await recordAttempt(phase, correct, moveUci);
  } catch (error) {
    reportError('Could not save progress', error);
  }
  try {
    await persistProgress();
  } catch (error) {
    reportError('Could not save progress', error);
  }
}

async function startApplication(): Promise<void> {
  if (import.meta.env.DEV) validatePuzzleSet(puzzles);
  progressMap = await store.getProgressMap();
  root.innerHTML = '<div class="loading-state">Loading Puzzlo…</div>';

  const testPuzzle = testPuzzleForPath(window.location.pathname);
  if (testPuzzle) {
    setPuzzle(testPuzzle);
    return;
  }

  const requested = new URLSearchParams(window.location.search).get('puzzle');
  if (requested) {
    const requestedNumber = Number(requested);
    const selected = Number.isInteger(requestedNumber)
      ? puzzles[requestedNumber - 1]
      : (puzzles.find((item) => item.id === requested) ??
        testPuzzles.find((item) => item.id === requested));
    if (selected) {
      setPuzzle(selected, progressMap.get(selected.id));
      if (!progressMap.has(selected.id)) await persistProgress();
      return;
    }
  }

  const incomplete = [...progressMap.values()]
    .filter((record) => record.status === 'in-progress' || record.status === 'given-up')
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .find((record) => puzzles.some((item) => item.id === record.puzzleId));

  if (incomplete) {
    const savedPuzzle = puzzles.find((item) => item.id === incomplete.puzzleId);
    if (savedPuzzle) {
      setPuzzle(savedPuzzle, incomplete);
      return;
    }
  }

  const completedIds = await store.listCompletedIds();
  const remaining = puzzles.filter((item) => !completedIds.has(item.id));
  const selected = chooseRandomPuzzle(remaining.length ? remaining : puzzles);
  if (!selected) {
    showFeedback('No puzzles are available.', 'error');
    render();
    return;
  }
  setPuzzle(selected);
  await persistProgress();
}

async function initialize(): Promise<void> {
  bindGlobalShortcuts();
  try {
    await startApplication();
  } catch (error) {
    root.innerHTML = `
      <main class="fatal-error">
        <p class="eyebrow">PUZZLO</p>
        <h1>Could not start Puzzlo</h1>
        <p>${escapeHtml(errorMessage(error))}</p>
        <p>Refresh the page. If the problem persists, check the browser console for details.</p>
      </main>
    `;
  }
}

void initialize();
