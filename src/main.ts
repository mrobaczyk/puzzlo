import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Dests, Key } from '@lichess-org/chessground/types';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { makeFen } from 'chessops/fen';
import { parseSquare, parseUci } from 'chessops/util';
import { compat } from 'chessops';
import { puzzles } from './data/puzzles';
import {
  isTestPuzzle,
  testPuzzleForPath,
  testPuzzleIndex,
  testPuzzleUrlPath,
  testPuzzles,
} from './data/test-puzzles';
import { chooseRandomPuzzle, filterPuzzles } from './data/filter-puzzles';
import { loadActiveSet } from './data/custom-sets';
import { renderThemeSelector } from './ui/theme-selector';
import { hintScope, type Diagnosis, type HintType, type Puzzle } from './domain/puzzle';
import { boardGlyphShapes, type BoardGlyph } from './chess/board-glyph';
import { applyUci, positionFromFen } from './chess/position';
import { validatePuzzleSet } from './chess/validate-puzzles';
import {
  answerDiagnosis,
  createSession,
  giveUp,
  giveUpTree,
  migrateHintState,
  nextLineToSolve,
  revealProphylaxisSolution,
  selectLine,
  startProphylaxis,
  startTree,
  submitProphylaxis,
  submitTreeMove,
  useHint,
  usedHintCount,
  availableHintCount,
  type SessionState,
} from './session/session-machine';
import {
  IndexedDbProgressStore,
  InMemoryProgressStore,
  ResilientProgressStore,
  type PuzzleProgress,
} from './storage/progress-store';
import { moveHistory, type MoveTokenRef } from './session/move-history';
import { progressStatusFor, puzzleFingerprint, resolveSavedSession } from './session/resume';
import {
  currentBoardSize,
  restoreBoardSize,
  saveBoardSize,
} from './ui/board-size';
import {
  diagnosisLabel,
  renderBoardActions,
  renderBoardAnswers,
  renderNextButton,
  renderPhaseInstruction,
  renderPhaseSteps,
  renderPhaseTree,
  renderPuzzleMeta,
  renderSummaryActions,
  type AssessmentFeedback,
} from './ui/phase-view';
import {
  createAnalysisController,
  type AnalysisEntry,
} from './ui/analysis';
import {
  escapeHtml,
  errorMessage,
  reportError,
  showFeedback,
} from './ui/feedback';
import {
  branchArrowsForDifference,
  branchDifferenceBetween,
  branchDifferenceForLine,
  branchDifferenceNotice,
  commonPrefixLength,
} from './ui/branch-arrows';
import {
  arrowShapeForMove,
  assessmentStage,
  chessgroundLastMove,
  frameIndexForToken,
  glyphForFrame,
  glyphForMove,
  glyphForPlayedMove,
  lastMoveForSession,
  moveNotation,
  nextMoveForSession,
  nextMoveSan,
  nextTokenForSession,
  parseMoveToken,
  positionAfterBlunderFor,
  previewForToken,
  resumedGlyph,
  resumedPosition,
  sameMoveToken,
  solverWasLosingBeforeBlunder,
  solvingSideFor,
  tokenWasPlayedByUser,
  type FailedMove,
} from './ui/puzzle-view';
import './styles.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Missing #app element');
const root: HTMLDivElement = app;

restoreBoardSize(root);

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
let topbarNotice = '';
let topbarNoticeTimer: ReturnType<typeof setTimeout> | undefined;
let storageFallback = false;
let hintsCollapsed = false;
let hintEntries: Array<{ text: string; highlightedSquare?: Key; type?: HintType }> = [];
let lastMoveUci: string | undefined;
let failedMove: FailedMove | undefined;
let boardGlyph: BoardGlyph[] | undefined;
let diagnosisFeedback: AssessmentFeedback | undefined;
let boardConfigKey: string | undefined;
let historyIndex: number | null = null;
const gameHistoryState = { expanded: false };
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
let nextMoveHintedUci: string | undefined;


const analysis = createAnalysisController({
  getPuzzle: () => puzzle,
  getSession: () => session,
  getPosition: () => position,
  getBoardGlyph: () => boardGlyph,
  getGround: () => ground,
  getBoardCanMove: () => boardCanMove,
  getKeyboardCursor: () => keyboardCursor,
  getKeyboardSelected: () => keyboardSelected,
  getFailedMove: () => failedMove,
  getHistoryState: () => gameHistoryState,
  onEnter: (entry: AnalysisEntry, glyph: BoardGlyph[] | undefined) => {
    position = positionFromFen(entry.fen);
    lastMoveUci = entry.lastMove;
    boardGlyph = glyph;
    failedMove = undefined;
    hintEntries = [];
    historyIndex = null;
    treePreview = undefined;
    nextMoveRevealed = false;
    pendingPromotion = undefined;
    keyboardSelected = undefined;
    keyboardCursor = undefined;
  },
  onNavigate: (entry: AnalysisEntry, glyph: BoardGlyph[] | undefined) => {
    position = positionFromFen(entry.fen);
    lastMoveUci = entry.lastMove;
    boardGlyph = glyph;
    failedMove = undefined;
    pendingPromotion = undefined;
    keyboardSelected = undefined;
  },
  onPlay: (
    entry: AnalysisEntry,
    nextPosition: ReturnType<typeof positionFromFen>,
    glyph: BoardGlyph[] | undefined,
  ) => {
    position = nextPosition;
    lastMoveUci = entry.lastMove;
    boardGlyph = glyph;
    failedMove = undefined;
    pendingPromotion = undefined;
    keyboardSelected = undefined;
  },
  onExit: () => {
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
  },
  render: () => render(),
});


const HINT_TYPE_LABELS: Record<HintType, string> = {
  goal: 'GOAL',
  themes: 'THEMES',
  moveKind: 'TYPE',
  pieceType: 'PIECE TYPE',
  piece: 'PIECE',
  nextMove: 'CORRECT MOVE',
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

function showBoardNotice(message: string, durationMs = 2400): void {
  showFeedback(message, 'info', durationMs);
}

function failedMoveMessage(move: FailedMove): string {
  return move.phase === 'prophylaxis'
    ? 'This move does not prevent the blunder.'
    : 'That move is not part of the solution.';
}

function assessmentFeedbackMessage(
  selectedPuzzle: Puzzle,
  feedback: AssessmentFeedback | undefined,
): string | undefined {
  if (!feedback || feedback.correct) return undefined;
  if (feedback.kind === 'diagnosis') {
    return `Incorrect. Correct answer: ${diagnosisLabel(selectedPuzzle.diagnosis, solvingSide())}.`;
  }
  return `Incorrect. Correct answer: ${
    selectedPuzzle.goal === 'win' ? "You're winning." : 'You can draw.'
  }`;
}

function clearLocalHintEntries(): void {
  hintEntries = hintEntries.filter(
    (entry) => entry.type !== undefined && hintScope(entry.type) === 'global',
  );
}

function solvingSide(): 'white' | 'black' {
  if (!puzzle) throw new Error('No puzzle selected');
  return solvingSideFor(puzzle);
}

function positionAfterBlunder() {
  if (!puzzle) throw new Error('No puzzle selected');
  return positionAfterBlunderFor(puzzle);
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
    ground?.setAutoShapes([]);
    setBoard(frame.position, false, frame.move, true, TRANSITION_ANIMATION_MS);
    await waitForBoardIdle(token, 1000);
    await wait(TRANSITION_FRAME_PAUSE_MS);
  }
  return token === lineTransitionToken;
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

  analysis.reset();
  lineTransitionToken++;
  lineTransitionInProgress = false;
  historyIndex = null;
  treePreview = undefined;
  branchMoveArrows = [];
  prophylaxisMoveAttempted = false;
  nextMoveRevealed = false;
  lastCompletedLineIndex = null;
  lastPlayedTreeToken = undefined;
  showFeedback('', 'neutral');
  gameHistoryState.expanded = false;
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
  const reviewing = !analysis.isActive() && safeHistoryIndex !== null;
  const frameToken = frames[currentIndex]?.token;
  const solutionToken =
    puzzle && session?.solutionRevealed ? nextTokenForSession(session) : undefined;
  const currentToken = treePreview
    ? treePreview.token
    : reviewing
      ? frameToken
      : solutionToken ??
        (session?.phase === 'tree' ? (lastPlayedTreeToken ?? frameToken) : frameToken);
  const displayedFrame = reviewing ? frames[currentIndex] : undefined;
  if (reviewing && !displayedFrame) throw new Error('Move history position was not found');
  const displayedPosition = analysis.isActive()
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
  const canMove = analysis.isActive()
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
  const phaseTreeMarkup = analysis.isActive()
    ? analysis.renderPanel()
    : renderPhaseTree(puzzle, session, currentToken, failedMove, gameHistoryState);
  const phaseInstructionMarkup = analysis.isActive()
    ? '<p>Play any legal moves to explore the position.</p>'
    : renderPhaseInstruction(puzzle, session);
  const inlineFeedback = failedMove
    ? failedMoveMessage(failedMove)
    : puzzle
      ? assessmentFeedbackMessage(puzzle, diagnosisFeedback)
      : undefined;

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
          <a class="topbar-link" href="${import.meta.env.BASE_URL}?select=themes">Choose themes</a>
        </div>
      </header>

      <main>
        <section class="workbench" aria-label="Puzzle session">
          <div class="board-column">
            <div class="board-frame">
              ${analysis.isActive() ? analysis.renderGauge() : ''}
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
            ${analysis.isActive()
              ? `<section class="board-panel analysis-board-panel" aria-label="Puzzle controls">
                  ${phaseInstructionMarkup ? `<div id="phase-content" class="phase-content">${phaseInstructionMarkup}</div>` : ''}
                  ${analysis.renderControls()}
                </section>`
              : `<section class="board-panel" aria-label="Puzzle controls">
                  ${renderPhaseSteps(session, puzzle)}
                  ${phaseInstructionMarkup ? `<div id="phase-content" class="phase-content">${phaseInstructionMarkup}</div>` : ''}
                  ${inlineFeedback ? `<p class="inline-feedback" role="alert">${escapeHtml(inlineFeedback)}</p>` : ''}
                  <nav class="board-navigation" aria-label="Move history">
                    <div class="board-nav-left">
                      <button class="secondary-button" id="previous-move" aria-label="Previous move" ${failedMove || navigationIndex <= 0 ? 'disabled' : ''}>◀</button>
                      <button class="secondary-button" id="next-move" aria-label="Next move" ${failedMove || navigationIndex >= frames.length - 1 ? 'disabled' : ''}>▶</button>
                    </div>
                    <div class="board-nav-right">
                      ${reviewing ? '<span class="history-notice" role="status">Return to the latest move to continue.</span>' : ''}
                      ${failedMove ? '<button class="secondary-button" id="retry-move">Retry</button>' : ''}
                      ${renderBoardActions(puzzle, session, failedMove)}
                      ${renderNextButton(puzzle, session, lastCompletedLineIndex)}
                    </div>
                  </nav>
                  ${renderSummaryActions(session)}
                  <div class="answer-slot">${renderBoardAnswers(puzzle, session, diagnosisFeedback)}</div>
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
              ${puzzle ? renderPuzzleMeta(puzzle, session) : ''}
            </aside>
            <section class="interaction-panel" aria-label="${analysis.isActive() ? 'Engine analysis' : 'Move tree'}">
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
  if (!analysis.isActive()) autoShapes.push(...branchMoveArrows);
  if (
    !analysis.isActive() &&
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
    !analysis.isActive() &&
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
  if (analysis.isActive()) autoShapes.push(...analysis.engineShapes());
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
      const startWidth = currentBoardSize(root);
      resizeHandle.setPointerCapture(event.pointerId);
      const onMove = (moveEvent: PointerEvent) => {
        saveBoardSize(root, startWidth + (moveEvent.clientX - startX));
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
        saveBoardSize(root, currentBoardSize(root) - 20);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        saveBoardSize(root, currentBoardSize(root) + 20);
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
    gameHistoryState.expanded = true;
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
      if (analysis.isActive()) {
        analysis.jumpToToken(token);
        return;
      }
      if (treePreview && sameMoveToken(treePreview.token, token)) {
        treePreview = undefined;
        historyIndex = null;
        render();
        return;
      }
      const preview = previewForToken(
        puzzle,
        token,
        session ? tokenWasPlayedByUser(session, token) : true,
      );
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
    analysis.enter();
  });
  document.querySelector<HTMLButtonElement>('#analysis-back')?.addEventListener('click', () => {
    analysis.exit();
  });
  document.querySelector<HTMLButtonElement>('#analysis-prev')?.addEventListener('click', () => {
    analysis.step(-1);
  });
  document.querySelector<HTMLButtonElement>('#analysis-next')?.addEventListener('click', () => {
    analysis.step(1);
  });
  document.querySelector<HTMLButtonElement>('#analysis-deepen')?.addEventListener('click', () => {
    analysis.deepen();
  });
  document.querySelector<HTMLButtonElement>('#analysis-stop')?.addEventListener('click', () => {
    analysis.stop();
  });
}

function handleShowNextMove(): void {
  if (
    !puzzle ||
    !session ||
    analysis.isActive() ||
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
  nextMoveHintedUci = moveUci;
  boardGlyph = undefined;
  hintsCollapsed = false;
  hintEntries = [
    ...hintEntries.filter((entry) => entry.type !== 'nextMove'),
    { text: `The correct move is ${san}.`, type: 'nextMove' },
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
    const failedTreeMove = failedMove?.phase === 'tree' ? failedMove : undefined;
    if (failedTreeMove) {
      position = positionFromFen(failedTreeMove.retryFen);
      lastMoveUci = failedTreeMove.retryLastMove;
      boardGlyph = failedTreeMove.retryGlyph;
    }
    const preservedGlyph = boardGlyph?.some((glyph) => glyph.kind === 'correct')
      ? boardGlyph
      : undefined;
    session = giveUpTree(session, puzzle);
    failedMove = undefined;
    hintEntries = [];
    boardGlyph = preservedGlyph;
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
    boardGlyph = undefined;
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
  boardGlyph = undefined;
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
  showFeedback('', 'neutral');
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
  showFeedback('', 'neutral');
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
    if (stage === 'before' || stage === 'blunder') {
      if (!session.diagnosisSolved) return;
      if (solverWasLosingBeforeBlunder(puzzle)) {
        session = { ...session, assessmentStage: 'outcome' };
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
    try {
      await persistProgress();
    } catch (error) {
      reportError('Could not save progress', error);
    }
    render();
    showFeedback('', 'neutral');
    showBoardNotice(
      `Line ${nextLine + 1} of ${selectedPuzzle.tree.lines.length} - ${
        differenceNotice ?? 'your move'
      }`.replace(/\.$/, ''),
      3200,
    );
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
  await persistAction('tree', true);
  render();
  showFeedback('', 'neutral');
  showBoardNotice(
    `Line ${index + 1} of ${puzzle.tree.lines.length} - ${
      differenceNotice ?? 'your move'
    }`.replace(/\.$/, ''),
    differenceNotice ? 3200 : 2400,
  );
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
  const activeFilters = loadActiveSet();
  let matching: typeof puzzles;
  if (activeFilters) {
    const scoped = filterPuzzles(puzzles, activeFilters, completedIds);
    const fallbackScoped = filterPuzzles(
      puzzles,
      { ...activeFilters, excludeCompleted: false },
      completedIds,
    );
    matching = scoped.length ? scoped : fallbackScoped;
  } else {
    const remaining = puzzles.filter((item) => !completedIds.has(item.id));
    matching = remaining.length ? remaining : puzzles;
  }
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
  const hintedUci = nextMoveRevealed ? nextMoveHintedUci : undefined;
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

  if (analysis.isActive()) {
    try {
      applyUci(nextPosition, moveUci);
    } catch {
      return;
    }
    analysis.playMove(beforeMove, nextPosition, moveUci);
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
      showFeedback('', 'neutral');
      await persistAction('tree', false, moveUci);
      render();
      return;
    }

    applyUci(nextPosition, moveUci);
    const solverGlyph = glyphForPlayedMove(moveUci, nextPosition, hintedUci === moveUci);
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
      showFeedback('', 'neutral');
      await persistAction('prophylaxis', false, moveUci);
      render();
      return;
    }
    applyUci(nextPosition, moveUci);
    position = nextPosition;
    lastMoveUci = moveUci;
    boardGlyph = glyphForPlayedMove(moveUci, nextPosition, hintedUci === moveUci);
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

  const searchParams = new URLSearchParams(window.location.search);
  if (searchParams.get('select') === 'themes') {
    const completedIds = new Set(
      [...progressMap.values()]
        .filter((record) => record.status === 'completed')
        .map((record) => record.puzzleId),
    );
    renderThemeSelector(root, {
      completedIds,
      baseUrl: import.meta.env.BASE_URL,
      onStartPuzzle: (puzzleId) => {
        const selected = puzzles.find((item) => item.id === puzzleId);
        if (!selected) return;
        const url = new URL(window.location.href);
        url.search = '';
        url.searchParams.set('puzzle', selected.id);
        window.history.replaceState(null, '', url);
        setPuzzle(selected, progressMap.get(selected.id));
        if (!progressMap.has(selected.id)) void persistProgress();
      },
    });
    return;
  }

  const requested = searchParams.get('puzzle');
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
