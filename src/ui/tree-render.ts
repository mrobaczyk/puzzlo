import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import {
  glyphKindForMove,
  glyphKindsForMove,
  notationForGlyph,
  type BoardGlyphKind,
} from '../chess/board-glyph';
import { applyUci, INITIAL_FEN, positionFromFen } from '../chess/position';
import type { Puzzle } from '../domain/puzzle';
import type { MoveTokenRef } from '../session/move-history';
import {
  movesPlayedByUser,
  revealedMoveCount,
  type SessionState,
} from '../session/session-machine';
import {
  buildVariationTree,
  type VariationTreeChild,
  type VariationTreeNode,
} from '../session/variation-tree';
import { escapeHtml } from './feedback';
import { moveNotation, type FailedMove } from './puzzle-view';

const GAME_HISTORY_COLLAPSED_HEAD = 6;
const GAME_HISTORY_COLLAPSED_TAIL = 6;
const MIN_HIDDEN_GAME_HISTORY_PLIES = 4;

export interface TreeHistoryState {
  expanded: boolean;
}

export interface TreeRenderOptions {
  failedMove?: FailedMove | undefined;
  history: TreeHistoryState;
}

export function glyphMarkup(kind: BoardGlyphKind): string {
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
  const playedCount = movesPlayedByUser(currentSession, lineIndex, line.moves.length);
  const revealedCount = revealAll
    ? line.moves.length
    : revealedMoveCount(currentSession, lineIndex, line.moves.length);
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
    const moveClass = index % 2 === 0 && index < playedCount ? ' is-solver' : '';
    tokens.push(
      `<span class="move-token${moveClass}${isCurrent ? ' is-current' : ''}" role="button" tabindex="0" data-move-token="line:${lineIndex}:${index}">${escapeHtml(displayNotation)}${glyph}</span>`,
    );
  }
  return tokens.join('');
}

export function renderBlunderMove(selectedPuzzle: Puzzle, currentToken?: MoveTokenRef): string {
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
      ? { symbol: '\u00b1', label: 'White is better', kind: 'white-better' }
      : selectedPuzzle.diagnosis === 'black-advantage'
        ? { symbol: '\u2213', label: 'Black is better', kind: 'black-better' }
        : { symbol: '=', label: 'Equal position', kind: 'equal' };
  const isCurrent = currentToken?.kind === 'preventive';
  return `<span class="move-token is-preventive${isCurrent ? ' is-current' : ''}" role="button" tabindex="0" data-move-token="preventive">${escapeHtml(notation)}<span class="move-glyph is-good" aria-label="Good move">!</span><span class="move-glyph is-eval is-eval-${evaluation.kind}" aria-label="${evaluation.label}">${evaluation.symbol}</span></span>`;
}

export function renderFailedMove(currentPhase: SessionState['phase'], failedMove?: FailedMove): string {
  if (!failedMove || failedMove.phase !== currentPhase) return '';
  return currentPhase === 'prophylaxis'
    ? `<div class="failed-move">
      <span class="move-token is-wrong">${escapeHtml(notationForGlyph(failedMove.notation, failedMove.kind))}${glyphMarkup(failedMove.kind)}</span>
    </div>`
    : '';
}

export function renderGameHistoryLine(
  selectedPuzzle: Puzzle,
  currentToken: MoveTokenRef | undefined,
  historyState: TreeHistoryState,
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
  const hiddenPlies = history.length - tailPlies - GAME_HISTORY_COLLAPSED_HEAD;
  const shouldCollapse = hiddenPlies >= MIN_HIDDEN_GAME_HISTORY_PLIES;
  if (
    shouldCollapse &&
    !historyState.expanded &&
    currentToken?.kind === 'history' &&
    currentToken.index >= hiddenStartIndex &&
    currentToken.index <= hiddenEndIndex
  ) {
    historyState.expanded = true;
  }
  const hiddenStartMove = Math.floor(GAME_HISTORY_COLLAPSED_HEAD / 2) + 1;
  const hiddenEndMove = Math.floor(hiddenEndIndex / 2) + 1;
  const hiddenRange = `${hiddenStartMove} - ${hiddenEndMove}`;
  const visibleTokens =
    historyState.expanded || !shouldCollapse
      ? tokens
      : [
          ...tokens.slice(0, GAME_HISTORY_COLLAPSED_HEAD),
          `<button type="button" class="game-history-expand" data-expand-history aria-label="Show hidden moves ${hiddenRange}" title="Show hidden moves ${hiddenRange}">⋯</button>`,
          ...tokens.slice(-tailPlies),
        ];
  return `<div class="game-history" aria-label="Game moves"><span class="game-history-moves">${visibleTokens.join('')}</span></div>`;
}

export function renderMoveTree(
  selectedPuzzle: Puzzle,
  currentSession: SessionState,
  revealAll: boolean,
  currentToken: MoveTokenRef | undefined,
  options: TreeRenderOptions,
): string {
  const interactive = currentSession.phase === 'tree';
  const showShape = revealAll;
  const lines = selectedPuzzle.tree.lines;
  const tree = buildVariationTree(lines);
  const { failedMove, history } = options;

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
    const isActiveLine = currentSession.activeLine === lineIndex;
    const showFailed = isActiveLine && failedMove?.phase === 'tree';
    const active = isActiveLine && (currentSession.nextPly > 0 || showFailed);
    const locked = currentSession.activeLine !== null && !isActiveLine;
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
    const failed = showFailed
      ? `<span class="move-token is-wrong">${escapeHtml(notationForGlyph(failedMove.notation, failedMove.kind))}${glyphMarkup(failedMove.kind)}</span>`
      : '';
    const body = `${suffixMoves}${failed}` ||
      '<span class="move-token move-slot" aria-label="Unplayed line"></span>';
    const selectable = interactive && !solved && !isActiveLine && !locked;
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

  let node = tree;
  let depth = 0;
  const prefixTokens: string[] = [];

  // The unique first solver move is always shown inline with the blunder.
  if (node.children.length === 1) {
    const firstChild = node.children[0]!;
    prefixTokens.push(edgeToken(firstChild, 0));
    node = firstChild.node;
    depth = 1;
  }

  let treeMarkup = '';
  if (lines.length === 1) {
    const line = lines[0]!;
    if (depth < line.moves.length) {
      treeMarkup = `<div class="branch-list">${leafButton(0, depth)}</div>`;
    }
  } else {
    while (node.children.length === 1) {
      const child = node.children[0]!;
      if (child.node.lineIndices.length === 1) break;
      prefixTokens.push(edgeToken(child, depth));
      node = child.node;
      depth += 1;
    }
    treeMarkup = renderSubtree(node, depth);
    if (treeMarkup && !treeMarkup.trimStart().startsWith('<div class="branch-list"')) {
      treeMarkup = `<div class="branch-list">${treeMarkup}</div>`;
    }
  }
  const prefixMarkup = prefixTokens.join('');

  const showPreventiveSolution =
    currentSession.phase === 'complete' ||
    currentSession.phase === 'given-up' ||
    (currentSession.phase === 'prophylaxis' && revealAll);
  const preventiveLine = showPreventiveSolution
    ? `<div class="branch-fork"><div class="branch-line preventive-line">${renderPreventiveMoveLine(selectedPuzzle, currentToken)}</div></div>`
    : currentSession.phase === 'prophylaxis'
      ? `<div class="branch-fork"><div class="branch-button is-active preventive-button" role="group" aria-label="Preventive move"><span class="branch-moves"><span class="move-token move-slot" aria-label="Unplayed preventive move"></span></span></div></div>`
      : '';

  return `
    <section class="move-tree" aria-label="Move tree">
      ${renderGameHistoryLine(selectedPuzzle, currentToken, history)}
      <div class="branch-list move-tree-root-list">
        <div class="branch-fork">
          <div class="branch-line blunder-line">${renderBlunderMove(selectedPuzzle, currentToken)}${prefixMarkup}</div>
          ${treeMarkup}
        </div>
        ${preventiveLine}
      </div>
    </section>
  `;
}
