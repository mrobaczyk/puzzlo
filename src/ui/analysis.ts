import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeSquare, parseUci } from 'chessops/util';
import { boardGlyphShapes, type BoardGlyph } from '../chess/board-glyph';
import { applyUci, positionFromFen } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import { StockfishAnalysis, type StockfishInfo } from '../engine/stockfish-wasm';
import { povChances, povDiff, type EvalScore } from '../engine/winning-chances';
import { moveHistory, type MoveFrame, type MoveTokenRef } from '../session/move-history';
import type { SessionState } from '../session/session-machine';
import { escapeHtml } from './feedback';
import {
  glyphForMove,
  moveNotation,
  sameMoveToken,
  solvingSideFor,
  type FailedMove,
} from './puzzle-view';
import { renderMoveTree, type TreeHistoryState } from './tree-render';

export interface AnalysisEntry {
  fen: string;
  lastMove?: string;
  notation?: string;
  token?: MoveTokenRef;
  treeToken?: MoveTokenRef;
}

export interface AnalysisHost {
  getPuzzle(): Puzzle | undefined;
  getSession(): SessionState | undefined;
  getPosition(): ReturnType<typeof positionFromFen> | undefined;
  getBoardGlyph(): BoardGlyph[] | undefined;
  getGround(): Api | undefined;
  getBoardCanMove(): boolean;
  getKeyboardCursor(): Key | undefined;
  getKeyboardSelected(): Key | undefined;
  getFailedMove(): FailedMove | undefined;
  getHistoryState(): TreeHistoryState;
  onEnter(entry: AnalysisEntry, glyph: BoardGlyph[] | undefined): void;
  onNavigate(entry: AnalysisEntry, glyph: BoardGlyph[] | undefined): void;
  onPlay(
    entry: AnalysisEntry,
    nextPosition: ReturnType<typeof positionFromFen>,
    glyph: BoardGlyph[] | undefined,
  ): void;
  onExit(): void;
  render(): void;
}

export interface AnalysisController {
  isActive(): boolean;
  hasEngine(): boolean;
  renderGauge(): string;
  renderControls(): string;
  renderPanel(): string;
  updatePanelDom(): void;
  refreshBoardShapes(): void;
  engineShapes(): DrawShape[];
  enter(): void;
  exit(): void;
  step(delta: number): void;
  jumpToToken(token: MoveTokenRef): boolean;
  playMove(
    before: ReturnType<typeof positionFromFen>,
    nextPosition: ReturnType<typeof positionFromFen>,
    moveUci: string,
  ): void;
  deepen(): void;
  stop(): void;
  request(): void;
  reset(): void;
}

const ANALYSIS_TIME_MS = 3_000;

export function createAnalysisController(host: AnalysisHost): AnalysisController {
  let active = false;
  let paths: AnalysisEntry[][] = [];
  let history: AnalysisEntry[] = [];
  let index = 0;
  let pvs: Array<StockfishInfo | undefined> = [];
  let outcome: 'white' | 'black' | 'draw' | undefined;
  let status = '';
  let bestMove: string | undefined;
  let engine: StockfishAnalysis | undefined;
  let searching = false;
  let positionFen = '';
  let uiFrame: number | undefined;
  const lineCache = new WeakMap<StockfishInfo, string>();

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
    const cached = lineCache.get(info);
    if (cached !== undefined) return cached;
    const line = formatAnalysisLine(info);
    lineCache.set(info, line);
    return line;
  }

  function sortedPvs(): StockfishInfo[] {
    return pvs
      .filter((info): info is StockfishInfo => info !== undefined)
      .sort((left, right) => left.multipv - right.multipv);
  }

  function pvsMarkup(): string {
    return sortedPvs()
      .slice(0, 3)
      .map((info, pvIndex) => {
        const line = formatAnalysisLineCached(info);
        return `<div class="analysis-pv${pvIndex === 0 ? ' is-best' : ''}">
          <span class="analysis-pv-score">${escapeHtml(formatAnalysisScore(info))}</span>
          <span class="analysis-pv-line" title="${escapeHtml(line)}">${escapeHtml(line)}</span>
        </div>`;
      })
      .join('');
  }

  function addedMovesMarkup(): string {
    return history
      .map((entry, entryIndex) => ({ entry, entryIndex }))
      .filter(
        ({ entry, entryIndex }) =>
          entryIndex > 0 && !entry.token && !entry.treeToken && entry.notation,
      )
      .map(({ entry, entryIndex }) => {
        const classes = `move-token is-solver${entryIndex === index ? ' is-current' : ''}${entryIndex > index ? ' is-future' : ''}`;
        return `<span class="${classes}">${escapeHtml(entry.notation ?? '')}</span>`;
      })
      .join('');
  }

  function gaugePercent(): number {
    if (outcome === 'white') return 0;
    if (outcome === 'black') return 100;
    if (outcome === 'draw') return 50;
    const primary = sortedPvs()[0];
    return primary ? 100 - analysisWhitePercent(primary) : 50;
  }

  function hasGaugeValue(): boolean {
    return outcome !== undefined || sortedPvs().length > 0;
  }

  function formatAnalysisDepth(info: StockfishInfo | undefined): string {
    return info ? `depth ${info.depth}` : '';
  }

  function renderGauge(): string {
    const percent = gaugePercent();
    const selectedPuzzle = host.getPuzzle();
    const reversed = selectedPuzzle && solvingSideFor(selectedPuzzle) === 'black' ? ' reverse' : '';
    const ticks = Array.from(
      { length: 7 },
      (_, tickIndex) =>
        `<span class="eval-tick${tickIndex === 3 ? ' is-zero' : ''}" style="height:${(tickIndex + 1) * 12.5}%"></span>`,
    ).join('');
    return `<div id="analysis-eval-gauge" class="eval-gauge${hasGaugeValue() ? '' : ' is-empty'}${reversed}" aria-hidden="true" style="--eval-percent: ${percent}%">${ticks}</div>`;
  }

  function canDeepen(): boolean {
    const position = host.getPosition();
    return (
      active &&
      position !== undefined &&
      !position.isCheckmate() &&
      !position.isStalemate() &&
      !position.isInsufficientMaterial()
    );
  }

  function renderControls(): string {
    const canGoBack = index > 0;
    const canGoForward = index < history.length - 1;
    return `<div class="analysis-controls">
      <div class="analysis-nav">
        <button class="secondary-button" id="analysis-prev" aria-label="Previous move" ${canGoBack ? '' : 'disabled'}>◀</button>
        <button class="secondary-button" id="analysis-next" aria-label="Next move" ${canGoForward ? '' : 'disabled'}>▶</button>
      </div>
      <button class="secondary-button" id="analysis-back">Back</button>
      <button class="primary-button" id="next-puzzle">Next puzzle</button>
    </div>`;
  }

  function renderPanel(): string {
    const sorted = sortedPvs();
    const primary = sorted[0];
    const score = primary ? formatAnalysisScore(primary) : '...';
    const depth = formatAnalysisDepth(primary);
    const addedMoves = addedMovesMarkup();
    const currentEntry = history[index];
    const currentToken = currentEntry?.token ?? currentEntry?.treeToken;
    const selectedPuzzle = host.getPuzzle();
    const selectedSession = host.getSession();
    const treeMarkup =
      selectedPuzzle && selectedSession
        ? renderMoveTree(selectedPuzzle, selectedSession, true, currentToken, {
            failedMove: host.getFailedMove(),
            history: host.getHistoryState(),
          })
        : '';
    const deepenVisible = canDeepen();
    return `<section class="analysis-panel" aria-label="Engine analysis">
    <div class="analysis-eval-row">
      <span id="analysis-score" class="analysis-score">${escapeHtml(score)}</span>
      <span id="analysis-depth" class="analysis-depth">${escapeHtml(depth)}</span>
      <div class="analysis-engine-controls">
        <button class="secondary-button analysis-icon-button" id="analysis-deepen" aria-label="Analyze deeper" title="Analyze deeper until stopped" ${deepenVisible && !searching ? '' : 'hidden'}>+</button>
        <button class="secondary-button analysis-icon-button" id="analysis-stop" aria-label="Stop analysis" title="Stop analysis" ${deepenVisible && searching ? '' : 'hidden'}><span class="analysis-stop-square" aria-hidden="true"></span></button>
      </div>
    </div>
    <div id="analysis-pvs" class="analysis-pvs">${pvsMarkup()}</div>
    <p id="analysis-status" class="analysis-status">${escapeHtml(status)}</p>
    <div class="analysis-tree">${treeMarkup}</div>
    ${addedMoves ? `<div class="analysis-moves" aria-label="Analysis moves">${addedMoves}</div>` : ''}
  </section>`;
  }

  function updatePanelDom(): void {
    const scoreElement = document.querySelector<HTMLSpanElement>('#analysis-score');
    if (!scoreElement) return;
    const primary = sortedPvs()[0];
    scoreElement.textContent = primary ? formatAnalysisScore(primary) : '...';
    const depthElement = document.querySelector<HTMLSpanElement>('#analysis-depth');
    if (depthElement) depthElement.textContent = formatAnalysisDepth(primary);
    const pvsElement = document.querySelector<HTMLDivElement>('#analysis-pvs');
    if (pvsElement) pvsElement.innerHTML = pvsMarkup();
    const gaugeElement = document.querySelector<HTMLDivElement>('#analysis-eval-gauge');
    if (gaugeElement) {
      gaugeElement.classList.toggle('is-empty', !hasGaugeValue());
      gaugeElement.style.setProperty('--eval-percent', `${gaugePercent()}%`);
    }
    const statusElement = document.querySelector<HTMLParagraphElement>('#analysis-status');
    if (statusElement) statusElement.textContent = status;
    const deepenVisible = canDeepen();
    const deepenButton = document.querySelector<HTMLButtonElement>('#analysis-deepen');
    if (deepenButton) deepenButton.hidden = !deepenVisible || searching;
    const stopButton = document.querySelector<HTMLButtonElement>('#analysis-stop');
    if (stopButton) stopButton.hidden = !deepenVisible || !searching;
  }

  function moveArrowShapes(
    currentPosition: ReturnType<typeof positionFromFen>,
    moverColor: 'white' | 'black',
    brush: string,
    uci: string | undefined,
    modifiers?: { lineWidth?: number },
  ): DrawShape[] {
    if (!uci) return [];
    const move = parseUci(uci);
    if (!move || !('from' in move) || !('to' in move)) return [];
    if (!currentPosition.isLegal(move)) return [];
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

  function engineShapes(): DrawShape[] {
    const position = host.getPosition();
    if (!active || !position) return [];
    const sorted = sortedPvs();
    const primary = sorted[0];
    const primaryBestMove = primary?.pv[0] ?? bestMove;
    if (!primary || !primaryBestMove) return [];
    const mover = position.turn;
    const shapes = moveArrowShapes(position, mover, 'paleBlue', primaryBestMove);
    const primaryEval = analysisEvalScore(primary);
    for (const pv of sorted.slice(1)) {
      const first = pv.pv[0];
      if (!first || first === primaryBestMove) continue;
      const shift = povDiff(mover, primaryEval, analysisEvalScore(pv));
      if (shift >= 0 && shift < 0.2) {
        shapes.push(
          ...moveArrowShapes(position, mover, 'paleGrey', first, {
            lineWidth: Math.round(12 - shift * 50),
          }),
        );
      }
    }
    return shapes;
  }

  function refreshBoardShapes(): void {
    const ground = host.getGround();
    if (!ground || !active) return;
    const shapes = [...boardGlyphShapes(host.getBoardGlyph() ?? []), ...engineShapes()];
    const keyboardCursor = host.getKeyboardCursor();
    if (keyboardCursor && host.getBoardCanMove()) {
      shapes.push({
        orig: keyboardCursor,
        brush: host.getKeyboardSelected() === keyboardCursor ? 'green' : 'blue',
      });
    }
    ground.setAutoShapes(shapes);
  }

  function cancelScheduledUiUpdate(): void {
    if (uiFrame === undefined) return;
    cancelAnimationFrame(uiFrame);
    uiFrame = undefined;
  }

  function scheduleUiUpdate(): void {
    if (uiFrame !== undefined) return;
    uiFrame = requestAnimationFrame(() => {
      uiFrame = undefined;
      updatePanelDom();
      refreshBoardShapes();
    });
  }

  function deepen(): void {
    const position = host.getPosition();
    if (!canDeepen() || searching || !position || !engine) return;
    const fen = makeFen(position.toSetup());
    searching = true;
    cancelScheduledUiUpdate();
    updatePanelDom();
    engine.analyze(fen, 'infinite');
  }

  function stop(): void {
    if (!active) return;
    searching = false;
    engine?.stop();
    cancelScheduledUiUpdate();
    updatePanelDom();
  }

  function requestAnalysis(): void {
    const position = host.getPosition();
    if (!active || !position) return;
    cancelScheduledUiUpdate();
    const fen = makeFen(position.toSetup());
    positionFen = fen;
    if (position.isCheckmate() || position.isStalemate() || position.isInsufficientMaterial()) {
      engine?.stop();
      searching = false;
      pvs = [];
      bestMove = undefined;
      outcome = position.isCheckmate()
        ? position.turn === 'white'
          ? 'black'
          : 'white'
        : 'draw';
      status = position.isCheckmate()
        ? 'Checkmate'
        : position.isStalemate()
          ? 'Stalemate'
          : 'Insufficient material';
      updatePanelDom();
      refreshBoardShapes();
      return;
    }
    if (!engine) {
      engine = new StockfishAnalysis({
        onStart: () => {
          if (!active) return;
          searching = true;
          status = '';
          cancelScheduledUiUpdate();
          updatePanelDom();
        },
        onInfo: (info) => {
          if (!active || !host.getPosition()) return;
          if (info.fen !== positionFen) return;
          const pvIndex = info.multipv - 1;
          if (pvIndex < 0 || pvIndex >= 3) return;
          const existing = pvs[pvIndex];
          if (existing && existing.depth > info.depth) return;
          const next = [...pvs];
          next[pvIndex] = info;
          pvs = next;
          bestMove = sortedPvs()[0]?.pv[0];
          scheduleUiUpdate();
        },
        onDone: (doneFen, doneBestMove) => {
          if (!active || !host.getPosition()) return;
          if (doneFen !== positionFen) return;
          searching = false;
          if (doneBestMove) bestMove = doneBestMove;
          status = '';
          cancelScheduledUiUpdate();
          updatePanelDom();
          refreshBoardShapes();
        },
        onError: (message) => {
          if (!active) return;
          searching = false;
          status = `Engine error: ${message}`;
          cancelScheduledUiUpdate();
          updatePanelDom();
        },
      });
    }
    pvs = [];
    outcome = undefined;
    bestMove = undefined;
    status = 'Loading engine…';
    searching = true;
    updatePanelDom();
    refreshBoardShapes();
    engine.analyze(fen, { movetimeMs: ANALYSIS_TIME_MS });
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
    return sequence.map((frame, frameIndex) =>
      analysisEntryFor(frame, sequence[frameIndex - 1]?.fen),
    );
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
    const result: AnalysisEntry[][] = [];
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
        result.push(buildAnalysisPath(historyFrames, [blunderFrame, ...lineFrames]));
      }
    }
    if (preventiveFrame) {
      result.push(buildAnalysisPath(historyFrames, [preventiveFrame]));
    }
    return result;
  }

  function tokenForMove(beforeFen: string, moveUci: string): MoveTokenRef | undefined {
    for (const path of paths) {
      for (let pathIndex = 1; pathIndex < path.length; pathIndex++) {
        const entry = path[pathIndex];
        if (!entry?.token || entry.lastMove !== moveUci) continue;
        if (path[pathIndex - 1]?.fen === beforeFen) return entry.token;
      }
    }
    return undefined;
  }

  function jumpToToken(token: MoveTokenRef): boolean {
    if (!active) return false;
    const path = paths.find((candidate) =>
      candidate.some((entry) => entry.token && sameMoveToken(entry.token, token)),
    );
    if (!path) return false;
    const entryIndex = path.findIndex(
      (entry) => entry.token && sameMoveToken(entry.token, token),
    );
    if (entryIndex < 0) return false;
    history = path.slice();
    index = entryIndex;
    const entry = history[index];
    if (!entry) return false;
    host.onNavigate(entry, analysisGlyphForEntry(entry));
    host.render();
    requestAnalysis();
    return true;
  }

  function enter(): void {
    const selectedPuzzle = host.getPuzzle();
    const selectedSession = host.getSession();
    if (
      !selectedPuzzle ||
      !selectedSession ||
      (selectedSession.phase !== 'complete' && selectedSession.phase !== 'given-up')
    ) {
      return;
    }
    const resultPaths = buildAnalysisPaths(selectedPuzzle, selectedSession);
    if (resultPaths.length === 0) return;
    active = true;
    paths = resultPaths;
    history = resultPaths[0]!.slice();
    const blunderEntryIndex = history.findIndex((entry) => entry.token?.kind === 'blunder');
    index = blunderEntryIndex > 0 ? blunderEntryIndex - 1 : Math.max(0, history.length - 1);
    pvs = [];
    outcome = undefined;
    bestMove = undefined;
    status = 'Loading engine…';
    searching = false;
    const current = history[index];
    if (!current) {
      active = false;
      return;
    }
    host.onEnter(current, analysisGlyphForEntry(current));
    host.render();
    requestAnalysis();
  }

  function exit(): void {
    if (!active) return;
    active = false;
    engine?.stop();
    searching = false;
    cancelScheduledUiUpdate();
    pvs = [];
    outcome = undefined;
    bestMove = undefined;
    status = '';
    paths = [];
    history = [];
    index = 0;
    host.onExit();
    host.render();
  }

  function step(delta: number): void {
    if (!active) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= history.length) return;
    index = nextIndex;
    const entry = history[index];
    if (!entry) return;
    host.onNavigate(entry, analysisGlyphForEntry(entry));
    host.render();
    requestAnalysis();
  }

  function playMove(
    before: ReturnType<typeof positionFromFen>,
    nextPosition: ReturnType<typeof positionFromFen>,
    moveUci: string,
  ): void {
    if (!active) return;
    const beforeFen = history[index]?.fen ?? makeFen(before.toSetup());
    const notation = moveNotation(before, moveUci);
    const matchedTreeToken = tokenForMove(beforeFen, moveUci);
    const entry: AnalysisEntry = {
      fen: makeFen(nextPosition.toSetup()),
      lastMove: moveUci,
      notation,
      ...(matchedTreeToken ? { treeToken: matchedTreeToken } : {}),
    };
    history = history.slice(0, index + 1);
    history.push(entry);
    index = history.length - 1;
    host.onPlay(entry, nextPosition, analysisGlyphForEntry(entry));
    host.render();
    requestAnalysis();
  }

  function reset(): void {
    active = false;
    engine?.stop();
    searching = false;
    cancelScheduledUiUpdate();
    pvs = [];
    outcome = undefined;
    bestMove = undefined;
    status = '';
    paths = [];
    history = [];
    index = 0;
    positionFen = '';
  }

  return {
    isActive: () => active,
    hasEngine: () => engine !== undefined,
    renderGauge,
    renderControls,
    renderPanel,
    updatePanelDom,
    refreshBoardShapes,
    engineShapes,
    enter,
    exit,
    step,
    jumpToToken,
    playMove,
    deepen,
    stop,
    request: requestAnalysis,
    reset,
  };
}
