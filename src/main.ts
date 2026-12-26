import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Dests, Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import { makeSan } from 'chessops/san';
import { makeFen } from 'chessops/fen';
import { makeSquare, opposite, parseUci } from 'chessops/util';
import { compat } from 'chessops';
import { puzzles } from './data/puzzles';
import { chooseRandomPuzzle, filterPuzzles, type PuzzleFilters } from './data/filter-puzzles';
import type { Diagnosis, Puzzle } from './domain/puzzle';
import { lichessLink } from './chess/lichess-link';
import { boardGlyphPosition, type BoardGlyph } from './chess/board-glyph';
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
import './styles.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Missing #app element');
const root: HTMLDivElement = app;

const store = new IndexedDbProgressStore();
const defaultFilters: PuzzleFilters = {
  ratingMin: 0,
  ratingMax: 3000,
  goal: 'all',
  themes: [],
  themeMode: 'or',
  excludeCompleted: true,
};
let filters = defaultFilters;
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
let failedMove: { phase: 'tree' | 'prophylaxis'; notation: string } | undefined;
let boardGlyph: BoardGlyph | undefined;
let diagnosisFeedback: { answer: Diagnosis; correct: boolean } | undefined;
let awaitingFeedback = false;
let solutionVisible = false;
let boardConfigKey: string | undefined;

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

function currentFilters(): PuzzleFilters {
  const selectedThemes = document.querySelector<HTMLSelectElement>('#theme-filter');
  return {
    ratingMin: Number(document.querySelector<HTMLInputElement>('#rating-min')?.value ?? 0),
    ratingMax: Number(document.querySelector<HTMLInputElement>('#rating-max')?.value ?? 3000),
    goal: (document.querySelector<HTMLSelectElement>('#goal-filter')?.value ??
      'all') as PuzzleFilters['goal'],
    themes: selectedThemes
      ? Array.from(selectedThemes.selectedOptions, (option) => option.value)
      : [],
    themeMode: (document.querySelector<HTMLSelectElement>('#theme-mode')?.value ??
      'or') as 'and' | 'or',
    excludeCompleted:
      document.querySelector<HTMLInputElement>('#exclude-completed')?.checked ?? false,
  };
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

function glyphForMove(moveUci: string, kind: BoardGlyph['kind']): BoardGlyph {
  const destination = chessgroundLastMove(moveUci)[1];
  if (!destination) throw new Error(`Missing destination for move ${moveUci}`);
  return { square: destination, kind };
}

function resumedGlyph(selected: Puzzle, state: SessionState): BoardGlyph | undefined {
  if (state.phase === 'given-up' || (state.phase === 'tree' && (state.activeLine === null || state.nextPly === 0))) {
    return glyphForMove(selected.start.blunderUci, 'blunder');
  }
  if (state.phase === 'complete') return glyphForMove(selected.prophylaxisUci, 'correct');
  if (state.phase === 'tree' && state.activeLine !== null && state.nextPly % 2 === 1) {
    const move = selected.tree.lines[state.activeLine]?.moves[state.nextPly - 1];
    if (move) return glyphForMove(move, 'correct');
  }
  return undefined;
}

function glyphMarkup(kind: BoardGlyph['kind']): string {
  const glyphs = {
    blunder: { symbol: '??', label: 'Blunder' },
    correct: { symbol: '✓', label: 'Correct' },
    incorrect: { symbol: '✕', label: 'Incorrect' },
  };
  const glyph = glyphs[kind];
  return `<span class="move-glyph is-${kind}" aria-label="${glyph.label}">${glyph.symbol}</span>`;
}

function renderBoardGlyph(): string {
  if (!boardGlyph || !puzzle) return '';
  const { column, row } = boardGlyphPosition(boardGlyph.square, solvingSide());
  return `<div class="board-glyph is-${boardGlyph.kind}" style="--column:${column};--row:${row}" role="img" aria-label="${boardGlyph.kind === 'blunder' ? 'Blunder' : boardGlyph.kind === 'correct' ? 'Correct move' : 'Incorrect move'} on ${boardGlyph.square}">${boardGlyph.kind === 'blunder' ? '??' : boardGlyph.kind === 'correct' ? '✓' : '✕'}</div>`;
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
  force = false,
): void {
  position = nextPosition;
  if (!ground) return;
  const fen = makeFen(nextPosition.toSetup());
  const orientation = solvingSide();
  const lastMove = chessgroundLastMove(lastMoveUci);
  const nextConfigKey = `${fen}|${orientation}|${movable}|${lastMove.join(',')}`;
  if (!force && boardConfigKey === nextConfigKey) return;

  ground.set({
    fen,
    orientation: puzzle ? orientation : 'white',
    turnColor: nextPosition.turn,
    check: nextPosition.isCheck() ? nextPosition.turn : false,
    lastMove,
    movable: {
      free: false,
      color: movable ? nextPosition.turn : 'both',
      dests: movable ? compat.chessgroundDests(nextPosition) : new Map(),
      events: { after: onBoardMove },
    },
    selectable: { enabled: movable },
    draggable: { enabled: movable },
    premovable: { enabled: false },
  });
  boardConfigKey = nextConfigKey;
}

function onBoardMove(origin: string, destination: string): void {
  void handleBoardMove(origin, destination).catch((error: unknown) =>
    reportError('Could not handle the move', error),
  );
}

function setPuzzle(selected: Puzzle, saved?: PuzzleProgress): void {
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
  boardGlyph = resumedGlyph(selected, session);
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
      const glyph =
        index < playedCount && index % 2 === 0
          ? glyphMarkup('correct')
          : '';
      return `<span class="move-token">${escapeHtml(notation)}${glyph}</span>`;
    })
    .join('');
}

function renderBlunderMove(selectedPuzzle: Puzzle): string {
  const start = positionFromFen(selectedPuzzle.start.fen);
  return `
    <div class="blunder-move">
      <span class="move-token">${escapeHtml(moveNotation(start, selectedPuzzle.start.blunderUci))}</span>
      ${glyphMarkup('blunder')}
    </div>
  `;
}

function renderFailedMove(currentPhase: SessionState['phase']): string {
  if (!failedMove || failedMove.phase !== currentPhase) return '';
  return `
    ${currentPhase === 'prophylaxis' ? `<div class="failed-move">
      <span class="move-token">${escapeHtml(failedMove.notation)}</span>
      ${glyphMarkup('incorrect')}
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
            ? `<span class="move-token">${escapeHtml(failedMove.notation)}${glyphMarkup('incorrect')}</span>`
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
      <button class="primary-button" id="next-puzzle">Choose another puzzle</button>
    `;
  }

  return `
    <p class="phase-kicker">PUZZLE COMPLETE</p>
    <h2>Well done!</h2>
    <p>You solved every branch and found the preventive move.</p>
    <p>${analysisLink}</p>
    <button class="primary-button" id="next-puzzle">Choose another puzzle</button>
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
  if (document.querySelector('#rating-min')) filters = currentFilters();
  const previousBoard = document.querySelector<HTMLDivElement>('#board');
  const puzzleTitle = puzzle ? 'Puzzle' : 'No puzzle available';
  const completedCount = [...progressMap.values()].filter(
    (record) => record.status === 'completed',
  ).length;
  const isActive =
    session?.phase === 'prophylaxis' ||
    (session?.phase === 'tree' && session.activeLine !== null);
  const canMove = Boolean(isActive && position && !awaitingFeedback);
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
        <section class="filters-panel" aria-label="Puzzle filters" ${awaitingFeedback ? 'inert' : ''}>
          <div class="filter-heading">
            <div>
              <p class="eyebrow">PUZZLE LIBRARY</p>
              <h2>Choose a puzzle</h2>
            </div>
            <p id="available-count" class="muted"></p>
          </div>
          <div class="filter-grid">
            <label>Rating from
              <input id="rating-min" type="number" min="0" max="3000" value="${filters.ratingMin}" />
            </label>
            <label>Rating to
              <input id="rating-max" type="number" min="0" max="3000" value="${filters.ratingMax}" />
            </label>
            <label>Goal
              <select id="goal-filter">
                <option value="all" ${filters.goal === 'all' ? 'selected' : ''}>Any</option>
                <option value="win" ${filters.goal === 'win' ? 'selected' : ''}>Win</option>
                <option value="draw" ${filters.goal === 'draw' ? 'selected' : ''}>Draw</option>
              </select>
            </label>
            <label class="check-label">
              <input id="exclude-completed" type="checkbox" ${filters.excludeCompleted ? 'checked' : ''} />
              Exclude completed
            </label>
            <button class="secondary-button filter-button" id="load-puzzle">Pick a puzzle</button>
          </div>
          <details class="theme-filters">
            <summary>Filter by themes</summary>
            <div class="filter-grid">
              <label>Theme matching
                <select id="theme-mode">
                  <option value="or" ${filters.themeMode === 'or' ? 'selected' : ''}>Any selected (OR)</option>
                  <option value="and" ${filters.themeMode === 'and' ? 'selected' : ''}>All selected (AND)</option>
                </select>
              </label>
              <label class="theme-label">Themes
                <select id="theme-filter" multiple size="2" aria-label="Select themes"></select>
              </label>
            </div>
          </details>
        </section>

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
              ${renderBoardGlyph()}
            </div>
            <p class="demo-disclaimer">${puzzle?.source === 'lichess-game' ? 'Based on a Lichess game and reviewed with Stockfish. Rating is illustrative.' : 'Handcrafted demos reviewed with Stockfish. Ratings are illustrative; these are not Lichess source puzzles.'}</p>
          </div>

          <aside class="session-card" ${awaitingFeedback ? 'inert' : ''}>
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

  const themeSelect = document.querySelector<HTMLSelectElement>('#theme-filter');
  if (themeSelect) {
    const current = new Set(filters.themes);
    const themes = [...new Set(puzzles.flatMap((item) => item.themes))].sort((a, b) =>
      a.localeCompare(b, 'en'),
    );
    themeSelect.innerHTML = themes
      .map((theme) => `<option value="${escapeHtml(theme)}" ${current.has(theme) ? 'selected' : ''}>${escapeHtml(theme)}</option>`)
      .join('');
  }

  const completedIds = new Set(
    [...progressMap.values()]
      .filter((record) => record.status === 'completed')
      .map((record) => record.puzzleId),
  );
  const matching = filterPuzzles(puzzles, filters, completedIds);
  const availableCount = document.querySelector<HTMLParagraphElement>('#available-count');
  if (availableCount) availableCount.textContent = `${matching.length} of ${puzzles.length} puzzles`;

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
      animation: { enabled: true, duration: 180 },
      movable: {
        free: false,
        color: canMove && position ? position.turn : 'both',
        dests: canMove ? destinations : new Map(),
        events: { after: onBoardMove },
      },
      selectable: { enabled: canMove },
      draggable: { enabled: canMove },
      premovable: { enabled: false },
    });
  }

  if (position) setBoard(position, canMove);
  ground?.setAutoShapes(
    hintedSquare ? [{ orig: hintedSquare, brush: 'yellow', modifiers: { hilite: true } }] : [],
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
  document.querySelector<HTMLButtonElement>('#load-puzzle')?.addEventListener('click', () => {
    void handleLoadPuzzle().catch((error: unknown) => reportError('Could not load a puzzle', error));
  });
  document.querySelector<HTMLButtonElement>('#next-puzzle')?.addEventListener('click', () => {
    void handleLoadPuzzle().catch((error: unknown) => reportError('Could not load a puzzle', error));
  });
  for (const id of ['rating-min', 'rating-max', 'goal-filter', 'theme-mode', 'theme-filter', 'exclude-completed']) {
    document.querySelector(`#${id}`)?.addEventListener('change', () => {
      filters = currentFilters();
      render();
    });
  }
}

async function handleGiveUp(): Promise<void> {
  if (!puzzle || !session) return;
  const next = giveUp(session);
  if (next === session) return;
  session = next;
  position = positionAfterBlunder();
  lastMoveUci = puzzle.start.blunderUci;
  failedMove = undefined;
  boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder');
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
  boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder');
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
  position = positionAfterBlunder();
  lastMoveUci = puzzle.start.blunderUci;
  failedMove = undefined;
  boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder');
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
  filters = currentFilters();
  if (filters.ratingMin > filters.ratingMax) {
    showFeedback('Minimum rating cannot be higher than maximum rating.', 'error');
    return;
  }

  const completedIds = filters.excludeCompleted
    ? await store.listCompletedIds()
    : new Set<string>();
  const matching = filterPuzzles(puzzles, filters, completedIds);
  const selected = chooseRandomPuzzle(
    matching,
    matching.length > 1 ? puzzle?.id : undefined,
  );
  if (!selected) {
    showFeedback('No puzzles match these filters. Change your criteria.', 'error');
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
      failedMove = { phase: 'tree', notation: moveNotation(beforeMove, moveUci) };
      boardGlyph = glyphForMove(moveUci, 'incorrect');
      setBoard(beforeMove, true, true);
      showFeedback('That move is not part of the solution. Try again.', 'error');
      await persistAction('tree', false, moveUci);
      render();
      return;
    }

    applyUci(nextPosition, moveUci);
    position = nextPosition.clone();
    lastMoveUci = moveUci;
    boardGlyph = glyphForMove(moveUci, 'correct');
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
      position = positionAfterBlunder();
      lastMoveUci = puzzle.start.blunderUci;
      boardGlyph = glyphForMove(puzzle.start.blunderUci, 'blunder');
      showFeedback('Variation complete. Explore another branch.', 'success');
    } else if (result.allLinesComplete) {
      position = positionFromFen(puzzle.start.fen);
      lastMoveUci = undefined;
      boardGlyph = undefined;
      showFeedback('All branches are solved. Now find the preventive move.', 'success');
    } else {
      position = nextPosition;
      if (result.opponentMove) boardGlyph = undefined;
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
      failedMove = { phase: 'prophylaxis', notation: moveNotation(beforeMove, moveUci) };
      boardGlyph = glyphForMove(moveUci, 'incorrect');
      setBoard(beforeMove, true, true);
      showFeedback('This move does not prevent the blunder. Try again.', 'error');
      await persistAction('prophylaxis', false, moveUci);
      render();
      return;
    }
    applyUci(nextPosition, moveUci);
    position = nextPosition;
    lastMoveUci = moveUci;
    boardGlyph = glyphForMove(moveUci, 'correct');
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
  const selected = chooseRandomPuzzle(remaining);
  if (!selected) {
    showFeedback('You have completed every demo puzzle. Disable "Exclude completed" to replay one.', 'success');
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
