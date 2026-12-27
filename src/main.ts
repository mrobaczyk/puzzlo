import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Dests, Key } from '@lichess-org/chessground/types';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { makeSan } from 'chessops/san';
import { makeFen } from 'chessops/fen';
import { makeSquare, opposite, parseUci } from 'chessops/util';
import { compat } from 'chessops';
import { puzzles } from './data/puzzles';
import { chooseRandomPuzzle } from './data/filter-puzzles';
import type { Diagnosis, Puzzle } from './domain/puzzle';
import { lichessLink } from './chess/lichess-link';
import {
  boardGlyphShapes,
  glyphKindForMove,
  type BoardGlyph,
  type BoardGlyphKind,
} from './chess/board-glyph';
import { applyUci, positionFromFen, replayMoves } from './chess/position';
import { validatePuzzleSet } from './chess/validate-puzzles';
import {
  answerDiagnosis,
  createSession,
  giveUp,
  migrateHintState,
  playBlunder,
  revealedMoveCount,
  selectLine,
  submitProphylaxis,
  submitTreeMove,
  useHint,
  type SessionState,
} from './session/session-machine';
import { IndexedDbProgressStore, type PuzzleProgress } from './storage/progress-store';
import { moveHistory } from './session/move-history';
import './styles.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Missing #app element');
const root: HTMLDivElement = app;

const store = new IndexedDbProgressStore();
let ground: Api | undefined;
let puzzle: Puzzle | undefined;
let session: SessionState | undefined;
let position: ReturnType<typeof positionFromFen> | undefined;
let progressMap = new Map<string, PuzzleProgress>();
let feedback = '';
let feedbackTone: 'neutral' | 'error' | 'success' = 'neutral';
let hintMessage = '';
let hintedSquare: Key | undefined;
let lastMoveUci: string | undefined;
let failedMove: { phase: 'tree' | 'prophylaxis'; notation: string; kind: BoardGlyphKind } | undefined;
let boardGlyph: BoardGlyph | undefined;
let diagnosisFeedback: { answer: Diagnosis; correct: boolean } | undefined;
let awaitingFeedback = false;
let solutionVisible = false;
let boardConfigKey: string | undefined;
let historyIndex: number | null = null;

function isSafari(): boolean {
  return /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);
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

function showFeedback(message: string, tone: typeof feedbackTone = 'neutral'): void {
  feedback = message;
  feedbackTone = tone;
  const element = document.querySelector<HTMLParagraphElement>('#feedback');
  if (element) {
    element.textContent = message;
    element.dataset.tone = tone;
  }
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

function positionAfterBlunder() {
  if (!puzzle) throw new Error('No puzzle selected');
  const next = positionFromFen(puzzle.start.fen);
  applyUci(next, puzzle.start.blunderUci);
  return next;
}

function resumedPosition(selected: Puzzle, state: SessionState) {
  if (state.phase === 'given-up') return positionAfterBlunder();
  if (state.phase === 'tree') {
    const afterBlunder = positionAfterBlunder();
    if (state.activeLine === null) return afterBlunder;
    const line = selected.tree.lines[state.activeLine];
    if (!line) throw new Error('Saved variation was not found');
    return replayMoves(makeFen(afterBlunder.toSetup()), line.moves.slice(0, state.nextPly));
  }
  const start = positionFromFen(selected.start.fen);
  if (state.phase === 'complete') applyUci(start, selected.prophylaxisUci);
  return start;
}

function lastMoveForSession(selected: Puzzle, state: SessionState): string | undefined {
  if (state.phase === 'tree') {
    if (state.activeLine === null || state.nextPly === 0) return selected.start.blunderUci;
    const line = selected.tree.lines[state.activeLine];
    return line?.moves[state.nextPly - 1] ?? selected.start.blunderUci;
  }
  if (state.phase === 'given-up') return selected.start.blunderUci;
  return state.phase === 'complete' ? selected.prophylaxisUci : undefined;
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
): BoardGlyph {
  const destination = chessgroundLastMove(moveUci)[1];
  if (!destination) throw new Error(`Missing destination for move ${moveUci}`);
  return { square: destination, kind: glyphKindForMove(kind, positionAfterMove) };
}

function glyphForAttempt(
  beforeMove: ReturnType<typeof positionFromFen>,
  moveUci: string,
  kind: BoardGlyphKind,
): BoardGlyph {
  const afterMove = beforeMove.clone();
  applyUci(afterMove, moveUci);
  return glyphForMove(moveUci, kind, afterMove);
}

function resumedGlyph(
  selected: Puzzle,
  state: SessionState,
  displayedPosition: ReturnType<typeof positionFromFen>,
): BoardGlyph | undefined {
  if (state.phase === 'given-up' || (state.phase === 'tree' && (state.activeLine === null || state.nextPly === 0))) {
    return glyphForMove(selected.start.blunderUci, 'blunder', displayedPosition);
  }
  if (state.phase === 'complete') {
    return glyphForMove(selected.prophylaxisUci, 'correct', displayedPosition);
  }
  if (state.phase === 'tree' && state.activeLine !== null && state.nextPly % 2 === 1) {
    const move = selected.tree.lines[state.activeLine]?.moves[state.nextPly - 1];
    if (move) return glyphForMove(move, 'correct', displayedPosition);
  }
  return undefined;
}

function glyphMarkup(kind: BoardGlyphKind): string {
  const glyphs = {
    blunder: { symbol: '??', label: 'Blunder' },
    correct: { symbol: '✓', label: 'Correct' },
    incorrect: { symbol: '✕', label: 'Incorrect' },
    checkmate: { symbol: '#', label: 'Checkmate' },
  };
  const glyph = glyphs[kind];
  return `<span class="move-glyph is-${kind}" aria-label="${glyph.label}">${glyph.symbol}</span>`;
}

function feedbackPause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 800));
}

async function persistProgress(): Promise<void> {
  if (!puzzle || !session) return;
  const progress: PuzzleProgress = {
    puzzleId: puzzle.id,
    rating: puzzle.rating,
    status: session.phase === 'complete' ? 'completed' : session.phase === 'given-up' ? 'given-up' : 'in-progress',
    phase: session.phase,
    attempts: session.mistakes + session.diagnosisAttempts,
    hintsUsed: session.hintsUsed.length + session.prophylaxisHintsUsed.length,
    updatedAt: Date.now(),
    session,
  };
  await store.upsertProgress(progress);
  progressMap.set(puzzle.id, progress);
}

async function recordAttempt(
  phase: SessionState['phase'],
  correct: boolean,
  moveUci?: string,
): Promise<void> {
  if (!puzzle) return;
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

function setPuzzle(selected: Puzzle, saved?: PuzzleProgress): void {
  historyIndex = null;
  puzzle = selected;
  session = saved
    ? migrateHintState(saved.session)
    : createSession(selected);
  if (session.phase === 'tree' && session.activeLine === null) {
    const nextLine = session.solvedLines.findIndex((solved) => !solved);
    if (nextLine >= 0) session = selectLine(session, nextLine);
  }
  position = resumedPosition(selected, session);
  lastMoveUci = lastMoveForSession(selected, session);
  failedMove = undefined;
  boardGlyph = resumedGlyph(selected, session, position);
  diagnosisFeedback = undefined;
  hintMessage = '';
  hintedSquare = undefined;
  solutionVisible = session.phase === 'given-up';
  showFeedback(
    saved ? 'Resumed your previous session.' : 'Choose an evaluation to begin.',
    'neutral',
  );
  render();
}

function renderLineMoves(
  selectedPuzzle: Puzzle,
  line: Puzzle['tree']['lines'][number],
  lineIndex: number,
  currentSession: SessionState,
  revealAll: boolean,
  showShape: boolean,
): string {
  const cursor = positionFromFen(selectedPuzzle.start.fen);
  applyUci(cursor, selectedPuzzle.start.blunderUci);
  const playedCount = revealedMoveCount(currentSession, lineIndex, line.moves.length);
  const revealedCount = revealAll
    ? line.moves.length
    : playedCount;

  return line.moves
    .map((moveUci, index) => {
      if (index >= revealedCount) {
        return showShape
          ? '<span class="move-token move-slot" aria-label="Unplayed move"></span>'
          : '';
      }
      const move = parseUci(moveUci);
      if (!move) throw new Error(`Invalid move ${moveUci} in puzzle ${selectedPuzzle.id}`);
      const moveNumber = Number(makeFen(cursor.toSetup()).split(' ')[5] ?? 1);
      const prefix =
        cursor.turn === 'white' ? `${moveNumber}. ` : index === 0 ? `${moveNumber}... ` : '';
      const notation = `${prefix}${makeSan(cursor, move)}`;
      applyUci(cursor, moveUci);
      let glyphKind: BoardGlyphKind | undefined;
      if (index < playedCount) {
        if (index % 2 === 0) glyphKind = glyphKindForMove('correct', cursor);
        else if (cursor.isCheckmate()) glyphKind = 'checkmate';
      }
      const glyph = glyphKind ? glyphMarkup(glyphKind) : '';
      return `<span class="move-token">${escapeHtml(notation)}${glyph}</span>`;
    })
    .join('');
}

function renderBlunderMove(selectedPuzzle: Puzzle): string {
  const start = positionFromFen(selectedPuzzle.start.fen);
  const notation = moveNotation(start, selectedPuzzle.start.blunderUci);
  applyUci(start, selectedPuzzle.start.blunderUci);
  const kind = glyphKindForMove('blunder', start);
  return `
    <div class="blunder-move">
      <span class="move-token">${escapeHtml(notation)}</span>
      ${glyphMarkup(kind)}
    </div>
  `;
}

function renderFailedMove(currentPhase: SessionState['phase']): string {
  if (!failedMove || failedMove.phase !== currentPhase) return '';
  return `
    ${currentPhase === 'prophylaxis' ? `<div class="failed-move">
      <span class="move-token">${escapeHtml(failedMove.notation)}</span>
      ${glyphMarkup(failedMove.kind)}
    </div>` : ''}
    <button class="secondary-button" id="retry-move">Retry</button>
  `;
}

function renderMoveTree(
  selectedPuzzle: Puzzle,
  currentSession: SessionState,
  revealAll: boolean,
): string {
  const interactive = currentSession.phase === 'tree';
  const showShape =
    solutionVisible ||
    currentSession.hintsUsed.some((hintIndex) => selectedPuzzle.hints[hintIndex] === 'treeShape');
  const branches = selectedPuzzle.tree.lines
    .map((line, index) => {
      const solved = currentSession.solvedLines[index];
      const active = currentSession.activeLine === index;
      const locked = currentSession.activeLine !== null && !active;
      const status = solved ? 'Solved' : active ? 'In progress' : 'To explore';
      return `
        <button
          class="branch-button${active ? ' is-active' : ''}"
          data-line="${index}"
          ${!interactive || solved || active || locked ? 'disabled' : ''}
        >
          <span class="branch-heading">
            <span class="branch-name">Line ${index + 1}</span>
            <span class="branch-status">${status}</span>
          </span>
          <span class="branch-moves">${renderLineMoves(
            selectedPuzzle,
            line,
            index,
            currentSession,
            revealAll,
            showShape,
          )}${active && failedMove?.phase === 'tree'
            ? `<span class="move-token">${escapeHtml(failedMove.notation)}${glyphMarkup(failedMove.kind)}</span>`
            : ''}</span>
        </button>
      `;
    })
    .join('');

  return `
    <section class="move-tree" aria-label="Move tree">
      <h3 class="move-tree-heading">Move tree</h3>
      <p class="move-tree-root">${interactive ? 'After the blunder' : 'Solution branches'}</p>
      ${renderBlunderMove(selectedPuzzle)}
      <div class="branch-list">${branches}</div>
    </section>
  `;
}

function renderViewSolution(selectedPuzzle: Puzzle): string {
  const positionBeforeBlunder = positionFromFen(selectedPuzzle.start.fen);
  const preventiveMove = parseUci(selectedPuzzle.prophylaxisUci);
  if (!preventiveMove) throw new Error(`Invalid preventive move in puzzle ${selectedPuzzle.id}`);
  const preventiveSan = makeSan(positionBeforeBlunder, preventiveMove);
  return `
    <button class="secondary-button" id="toggle-solution">
      ${solutionVisible ? 'Hide solution' : 'View solution'}
    </button>
    ${solutionVisible ? `<p class="solution-reveal">Preventive move: <strong>${escapeHtml(preventiveSan)}</strong></p>` : ''}
  `;
}

function renderPhase(): string {
  const selectedPuzzle = puzzle;
  const currentSession = session;
  if (!selectedPuzzle || !currentSession) return '<p>Select a puzzle to begin.</p>';

  if (currentSession.phase === 'diagnosis') {
    const answerButton = (answer: Diagnosis, label: string) => {
      const marker = diagnosisFeedback?.answer === answer
        ? glyphMarkup(diagnosisFeedback.correct ? 'correct' : 'incorrect')
        : '';
      return `<button class="secondary-button" data-diagnosis="${answer}"><span>${label}</span>${marker}</button>`;
    };
    return `
      <p class="phase-kicker">PHASE 1 / 4</p>
      <h2>Position assessment</h2>
      <p>How would you evaluate the position before the blunder?</p>
      <div class="answer-grid">
        ${answerButton('white-advantage', 'White is better')}
        ${answerButton('balanced', 'Equal')}
        ${answerButton('black-advantage', 'Black is better')}
      </div>
      <p class="muted">This position assessment has been reviewed with Stockfish.</p>
    `;
  }

  if (currentSession.phase === 'blunder') {
    const before = positionFromFen(selectedPuzzle.start.fen);
    const move = parseUci(selectedPuzzle.start.blunderUci);
    const san = move ? makeSan(before, move) : selectedPuzzle.start.blunderUci;
    return `
      <p class="phase-kicker">PHASE 2 / 4</p>
      <h2>The blunder</h2>
      <p>The side to move played <strong>${escapeHtml(san)}</strong>.</p>
      <button class="primary-button" id="play-blunder">Play the blunder</button>
    `;
  }

  if (currentSession.phase === 'tree') {
    const lineInstruction =
      selectedPuzzle.goal === 'draw' ? 'Find a drawing line' : 'Find the punishment';
    const treeInstruction =
      selectedPuzzle.goal === 'draw'
        ? 'Play the drawing line and explore every branch.'
        : 'Play the winning line and explore every branch.';
    return `
      <p class="phase-kicker">PHASE 3 / 4</p>
      <h2>${lineInstruction}</h2>
      <p>${treeInstruction}</p>
      ${renderMoveTree(selectedPuzzle, currentSession, solutionVisible)}
      ${currentSession.activeLine !== null ? `<p class="muted">Active line: ${currentSession.activeLine + 1}</p>` : ''}
      ${renderFailedMove(currentSession.phase)}
      ${renderViewSolution(selectedPuzzle)}
      <button class="secondary-button" id="use-hint" ${currentSession.hintsUsed.length >= selectedPuzzle.hints.length ? 'disabled' : ''}>
        Hint (${currentSession.hintsUsed.length}/${selectedPuzzle.hints.length})
      </button>
      ${hintMessage ? `<p class="hint-message">${escapeHtml(hintMessage)}</p>` : ''}
    `;
  }

  if (currentSession.phase === 'prophylaxis') {
    return `
      <p class="phase-kicker">PHASE 4 / 4</p>
      <h2>Find the preventive move</h2>
      <p>Return to the position before the blunder and find the move that avoids it.</p>
      ${renderMoveTree(selectedPuzzle, currentSession, solutionVisible)}
      ${renderFailedMove(currentSession.phase)}
      ${renderViewSolution(selectedPuzzle)}
      <button class="secondary-button" id="use-hint" ${currentSession.prophylaxisHintsUsed.length >= selectedPuzzle.prophylaxisHints.length ? 'disabled' : ''}>
        Hint (${currentSession.prophylaxisHintsUsed.length}/${selectedPuzzle.prophylaxisHints.length})
      </button>
      ${hintMessage ? `<p class="hint-message">${escapeHtml(hintMessage)}</p>` : ''}
    `;
  }

  const sourceLink = lichessLink(selectedPuzzle);
  const analysisLink = `<a class="source-link" href="${escapeHtml(sourceLink.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceLink.label)} <span aria-hidden="true">↗</span></a>`;
  if (currentSession.phase === 'given-up') {
    return `
      <p class="phase-kicker">PUZZLE ENDED</p>
      <h2>Solution</h2>
      ${renderMoveTree(selectedPuzzle, currentSession, solutionVisible)}
      ${renderViewSolution(selectedPuzzle)}
      <p>${analysisLink}</p>
      <button class="primary-button" id="next-puzzle">Next puzzle</button>
    `;
  }

  return `
    <p class="phase-kicker">PUZZLE COMPLETE</p>
    <h2>Well done!</h2>
    <p>You solved every branch and found the preventive move.</p>
    <p>${analysisLink}</p>
    <button class="primary-button" id="next-puzzle">Next puzzle</button>
  `;
}

function renderPhaseSteps(currentSession: SessionState | undefined): string {
  if (!currentSession || currentSession.phase === 'given-up') return '';
  const steps = [
    { phase: 'diagnosis', label: 'Assessment' },
    { phase: 'blunder', label: 'Blunder' },
    { phase: 'tree', label: 'Calculate' },
    { phase: 'prophylaxis', label: 'Prevent' },
  ] as const;
  const activeIndex = currentSession.phase === 'complete'
    ? steps.length
    : steps.findIndex((step) => step.phase === currentSession.phase);
  return `
    <ol class="phase-steps" aria-label="Puzzle phases">
      ${steps.map((step, index) => {
        const current = index === activeIndex;
        const done = index < activeIndex;
        return `<li class="phase-step${current ? ' is-current' : done ? ' is-done' : ''}"${current ? ' aria-current="step"' : ''}>
          <span class="phase-step-number">${index + 1}</span>
          <span>${step.label}${current ? '<span class="phase-step-current">Current</span>' : ''}</span>
        </li>`;
      }).join('')}
    </ol>
  `;
}

function render(): void {
  const previousBoard = document.querySelector<HTMLDivElement>('#board');
  const puzzleTitle = puzzle ? 'Puzzle' : 'No puzzle available';
  const completedCount = [...progressMap.values()].filter(
    (record) => record.status === 'completed',
  ).length;
  const isActive =
    session?.phase === 'prophylaxis' ||
    (session?.phase === 'tree' && session.activeLine !== null);
  const frames = puzzle && session ? moveHistory(puzzle, session) : [];
  const currentIndex = historyIndex ?? frames.length - 1;
  const reviewing = historyIndex !== null;
  const displayedFrame = reviewing ? frames[currentIndex] : undefined;
  if (reviewing && !displayedFrame) throw new Error('Move history position was not found');
  const displayedPosition = displayedFrame ? positionFromFen(displayedFrame.fen) : position;
  const displayedMove = displayedFrame ? displayedFrame.lastMove : lastMoveUci;
  const displayedGlyph = displayedFrame
    ? displayedFrame.glyph && displayedFrame.lastMove
      ? glyphForMove(
          displayedFrame.lastMove,
          displayedFrame.glyph,
          positionFromFen(displayedFrame.fen),
        )
      : undefined
    : boardGlyph;
  const canMove = Boolean(isActive && position && !awaitingFeedback && !reviewing);
  const preserveBoard = Boolean(ground && previousBoard);
  if (ground && !preserveBoard) {
    ground.destroy();
    ground = undefined;
    boardConfigKey = undefined;
  }

  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <a class="brand" href="${import.meta.env.BASE_URL}" aria-label="Puzzlo home">
          <span class="brand-mark">P</span>
          <span>puzzlo</span>
        </a>
        <div class="topbar-meta">
          <span class="demo-badge">DEMO PUZZLES</span>
          <span class="completed-count">${completedCount} completed</span>
        </div>
      </header>

      <main>
        <section class="workbench" aria-label="Puzzle session">
          <div class="board-column">
            <div class="puzzle-heading">
              <div>
                <p class="eyebrow">CURRENT PUZZLE</p>
                <h2 id="puzzle-title">${puzzleTitle}</h2>
              </div>
              <span id="puzzle-rating" class="rating-pill">${puzzle ? puzzle.rating : '—'}</span>
            </div>
            <div class="board-frame">
              <div id="board" class="cg-wrap" role="img" aria-label="Interactive chessboard"></div>
            </div>
            <nav class="board-navigation" aria-label="Move history">
              <button class="secondary-button" id="previous-move" aria-label="Previous move" ${awaitingFeedback || currentIndex <= 0 ? 'disabled' : ''}>◀</button>
              <button class="secondary-button" id="next-move" aria-label="Next move" ${awaitingFeedback || currentIndex >= frames.length - 1 ? 'disabled' : ''}>▶</button>
              ${reviewing ? '<span class="history-notice" role="status">Return to the latest move to continue.</span>' : ''}
            </nav>
            <p class="demo-disclaimer">${puzzle?.source === 'lichess-game' ? 'Based on a Lichess game and reviewed with Stockfish. Rating is illustrative.' : 'Handcrafted demos reviewed with Stockfish. Ratings are illustrative; these are not Lichess source puzzles.'}</p>
          </div>

          <aside class="session-card" ${awaitingFeedback || reviewing ? 'inert' : ''}>
            <div class="session-card-heading">
              <div>
                <p class="eyebrow">YOUR SESSION</p>
                <h2>${session?.phase === 'complete' || session?.phase === 'given-up' ? 'Summary' : 'Calculate'}</h2>
              </div>
              <span class="phase-index">${phaseNumber(session?.phase)}</span>
            </div>
            ${renderPhaseSteps(session)}
            <div id="phase-content" class="phase-content">${renderPhase()}</div>
            ${session && session.phase !== 'complete' && session.phase !== 'given-up' ? '<button class="secondary-button" id="give-up">Give up</button>' : ''}
            <p id="feedback" class="feedback" data-tone="${feedbackTone}" aria-live="polite">${escapeHtml(feedback)}</p>
            <div class="session-stats">
              <span>Mistakes: <strong>${session?.mistakes ?? 0}</strong></span>
              <span>Hints: <strong>${(session?.hintsUsed.length ?? 0) + (session?.prophylaxisHintsUsed.length ?? 0)}</strong></span>
            </div>
          </aside>
        </section>
      </main>

      <footer>
        <span>Puzzlo · local prototype</span>
        <span>Progress is saved on this device.</span>
      </footer>
    </div>
  `;

  const newBoard = document.querySelector<HTMLDivElement>('#board');
  if (!newBoard) throw new Error('Missing chessboard element');
  if (preserveBoard && previousBoard) newBoard.replaceWith(previousBoard);

  const title = document.querySelector<HTMLHeadingElement>('#puzzle-title');
  if (title) title.textContent = puzzle ? 'Puzzle' : 'No puzzle available';
  const rating = document.querySelector<HTMLSpanElement>('#puzzle-rating');
  if (rating) rating.textContent = puzzle ? `${puzzle.rating}` : '—';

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
  ground?.setAutoShapes(
    boardGlyphShapes(
      displayedGlyph ? [displayedGlyph] : [],
      hintedSquare && !reviewing ? hintedSquare : undefined,
    ),
  );
  bindEvents();
}

function phaseNumber(phase: SessionState['phase'] | undefined): string {
  if (phase === 'diagnosis') return '01 / 04';
  if (phase === 'blunder') return '02 / 04';
  if (phase === 'tree') return '03 / 04';
  if (phase === 'prophylaxis') return '04 / 04';
  return phase === 'complete' ? '✓' : '—';
}

function bindEvents(): void {
  for (const [id, delta] of [['previous-move', -1], ['next-move', 1]] as const) {
    document.querySelector<HTMLButtonElement>(`#${id}`)?.addEventListener('click', () => {
      if (!puzzle || !session || awaitingFeedback) return;
      const frames = moveHistory(puzzle, session);
      const index = Math.max(0, Math.min(frames.length - 1, (historyIndex ?? frames.length - 1) + delta));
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

  document.querySelector<HTMLButtonElement>('#play-blunder')?.addEventListener('click', () => {
    void handlePlayBlunder().catch((error: unknown) => reportError('Could not play the blunder', error));
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-line]')) {
    button.addEventListener('click', () => {
      void handleSelectLine(Number(button.dataset.line)).catch((error: unknown) =>
        reportError('Could not open the variation', error),
      );
    });
  }

  document.querySelector<HTMLButtonElement>('#retry-move')?.addEventListener('click', () => {
    failedMove = undefined;
    boardGlyph = undefined;
    showFeedback('Try again.', 'neutral');
    render();
  });
  document.querySelector<HTMLButtonElement>('#use-hint')?.addEventListener('click', () => {
    void handleUseHint().catch((error: unknown) => reportError('Could not save the hint', error));
  });
  document.querySelector<HTMLButtonElement>('#toggle-solution')?.addEventListener('click', () => {
    solutionVisible = !solutionVisible;
    render();
  });
  document.querySelector<HTMLButtonElement>('#give-up')?.addEventListener('click', () => {
    void handleGiveUp().catch((error: unknown) => reportError('Could not save your progress', error));
  });
  document.querySelector<HTMLButtonElement>('#next-puzzle')?.addEventListener('click', () => {
    void handleLoadPuzzle().catch((error: unknown) => reportError('Could not load a puzzle', error));
  });
}

async function handleGiveUp(): Promise<void> {
  if (!puzzle || !session) return;
  const next = giveUp(session);
  if (next === session) return;
  session = next;
  const afterBlunder = positionAfterBlunder();
  position = afterBlunder;
  lastMoveUci = puzzle.start.blunderUci;
  failedMove = undefined;
  boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder', afterBlunder);
  hintMessage = '';
  hintedSquare = undefined;
  solutionVisible = true;
  showFeedback('You gave up this puzzle.', 'neutral');
  render();
  await persistProgress();
}

async function handleDiagnosis(answer: Diagnosis): Promise<void> {
  if (!puzzle || !session || awaitingFeedback || session.phase !== 'diagnosis') return;
  const previousPhase = session.phase;
  const next = answerDiagnosis(session, answer, puzzle.diagnosis);
  const correct = next.phase !== previousPhase;
  diagnosisFeedback = { answer, correct };
  showFeedback(
    correct ? 'Correct. Now replay the blunder.' : 'Try evaluating the position again.',
    correct ? 'success' : 'error',
  );
  if (correct) {
    awaitingFeedback = true;
    render();
    await feedbackPause();
    awaitingFeedback = false;
    diagnosisFeedback = undefined;
  }
  session = next;
  render();
  await persistAction(previousPhase, correct);
}

async function handlePlayBlunder(): Promise<void> {
  if (!puzzle || !session || session.phase !== 'blunder') return;
  const next = positionFromFen(puzzle.start.fen);
  const sanMove = parseUci(puzzle.start.blunderUci);
  if (!sanMove) throw new Error(`Invalid blunder ${puzzle.start.blunderUci}`);
  const san = makeSan(next, sanMove);
  applyUci(next, puzzle.start.blunderUci);
  position = next;
  lastMoveUci = puzzle.start.blunderUci;
  failedMove = undefined;
  boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder', next);
  session = playBlunder(session);
  showFeedback(
    `Played ${san}. ${puzzle.goal === 'draw' ? 'Find the drawing line.' : 'Find the best punishment.'}`,
    'neutral',
  );
  await persistAction('blunder', true, puzzle.start.blunderUci);
  render();
}

async function handleSelectLine(index: number): Promise<void> {
  if (!puzzle || !session) return;
  const nextSession = selectLine(session, index);
  if (nextSession === session) return;
  session = nextSession;
  const afterBlunder = positionAfterBlunder();
  position = afterBlunder;
  lastMoveUci = puzzle.start.blunderUci;
  failedMove = undefined;
  boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder', afterBlunder);
  showFeedback('Play the move shown by the position.', 'neutral');
  await persistAction('tree', true);
  render();
}

async function handleUseHint(): Promise<void> {
  if (!puzzle || !session) return;
  const treePhase = session.phase === 'tree';
  const previousCount = treePhase
    ? session.hintsUsed.length
    : session.prophylaxisHintsUsed.length;
  const result = useHint(session, puzzle);
  const nextCount = treePhase
    ? result.state.hintsUsed.length
    : result.state.prophylaxisHintsUsed.length;
  if (nextCount === previousCount || !result.hint) {
    showFeedback('You have used all available hints.', 'neutral');
    return;
  }
  session = result.state;
  hintMessage = result.hint;
  hintedSquare = result.highlightedSquare;
  await recordAttempt(session.phase, true);
  await persistProgress();
  render();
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

async function handleBoardMove(origin: string, destination: string): Promise<void> {
  if (!puzzle || !session || !position || awaitingFeedback) return;
  const moveUci = `${origin}${destination}`;
  const beforeMove = position;
  const nextPosition = position.clone();

  if (session.phase === 'tree') {
    const result = submitTreeMove(session, puzzle, moveUci);
    if (result.kind === 'wrong') {
      session = result.state;
      const glyph = glyphForAttempt(beforeMove, moveUci, 'incorrect');
      failedMove = { phase: 'tree', notation: moveNotation(beforeMove, moveUci), kind: glyph.kind };
      boardGlyph = glyph;
      setBoard(beforeMove, true, lastMoveUci, true);
      showFeedback('That move is not part of the solution. Try again.', 'error');
      await persistAction('tree', false, moveUci);
      render();
      return;
    }

    applyUci(nextPosition, moveUci);
    position = nextPosition.clone();
    lastMoveUci = moveUci;
    boardGlyph = glyphForMove(moveUci, 'correct', nextPosition);
    failedMove = undefined;
    awaitingFeedback = true;
    showFeedback('Correct move.', 'success');
    render();
    await feedbackPause();
    awaitingFeedback = false;
    if (result.opponentMove) applyUci(nextPosition, result.opponentMove);
    session = result.state;
    failedMove = undefined;
    lastMoveUci = result.opponentMove ?? moveUci;
    hintMessage = '';
    hintedSquare = undefined;
    if (result.lineComplete && !result.allLinesComplete) {
      const afterBlunder = positionAfterBlunder();
      position = afterBlunder;
      lastMoveUci = puzzle.start.blunderUci;
      boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder', afterBlunder);
      showFeedback('Variation complete. Explore another branch.', 'success');
    } else if (result.allLinesComplete) {
      position = positionFromFen(puzzle.start.fen);
      lastMoveUci = undefined;
      boardGlyph = undefined;
      showFeedback('All branches are solved. Now find the preventive move.', 'success');
    } else {
      position = nextPosition;
      if (result.opponentMove) {
        boardGlyph = nextPosition.isCheckmate()
          ? glyphForMove(result.opponentMove, 'checkmate', nextPosition)
          : undefined;
      }
      showFeedback(result.opponentMove ? 'Opponent replied. Continue the line.' : 'Good continuation.', 'success');
    }
    await persistAction('tree', true, moveUci);
    render();
    return;
  }

  if (session.phase === 'prophylaxis') {
    const result = submitProphylaxis(session, puzzle, moveUci);
    session = result.state;
    if (!result.correct) {
      const glyph = glyphForAttempt(beforeMove, moveUci, 'incorrect');
      failedMove = {
        phase: 'prophylaxis',
        notation: moveNotation(beforeMove, moveUci),
        kind: glyph.kind,
      };
      boardGlyph = glyph;
      setBoard(beforeMove, true, lastMoveUci, true);
      showFeedback('This move does not prevent the blunder. Try again.', 'error');
      await persistAction('prophylaxis', false, moveUci);
      render();
      return;
    }
    applyUci(nextPosition, moveUci);
    position = nextPosition;
    lastMoveUci = moveUci;
    boardGlyph = glyphForMove(moveUci, 'correct', nextPosition);
    failedMove = undefined;
    hintMessage = '';
    hintedSquare = undefined;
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
  validatePuzzleSet(puzzles);
  progressMap = await store.getProgressMap();
  root.innerHTML = '<div class="loading-state">Loading Puzzlo…</div>';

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
    showFeedback('No puzzles are available.', 'neutral');
    render();
    return;
  }
  setPuzzle(selected);
  await persistProgress();
}

async function initialize(): Promise<void> {
  try {
    await startApplication();
  } catch (error) {
    root.innerHTML = `
      <main class="fatal-error">
        <p class="eyebrow">PUZZLO</p>
        <h1>Could not start Puzzlo</h1>
        <p>${escapeHtml(errorMessage(error))}</p>
        <p>Refresh the page. If the problem persists, check whether IndexedDB is enabled in your browser.</p>
      </main>
    `;
  }
}

void initialize();
