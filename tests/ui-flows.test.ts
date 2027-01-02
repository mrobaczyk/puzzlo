// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { makeFen } from 'chessops/fen';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyUci, positionFromFen } from '../src/chess/position';
import { boardGlyphSvg } from '../src/chess/board-glyph';
import { puzzles } from '../src/data/puzzles';
import { testPuzzles } from '../src/data/test-puzzles';
import { filterPuzzles } from '../src/data/filter-puzzles';
import { defaultPuzzleFilters } from '../src/data/custom-sets';
import { answerDiagnosis, createSession, startTree } from '../src/session/session-machine';
import { puzzleFingerprint } from '../src/session/resume';

interface FakeGround {
  element: HTMLElement;
  config: Record<string, any>;
  lastFen?: string;
  autoShapes: any[];
  destroyed: boolean;
  set(next: Record<string, any>): void;
  destroy(): void;
  setAutoShapes(shapes: any[]): void;
}

const harness = vi.hoisted(() => ({
  grounds: [] as FakeGround[],
  engines: [] as Array<{ callbacks: any; fen?: string; limit?: unknown }>,
}));

vi.mock('@lichess-org/chessground', () => ({
  Chessground: (element: HTMLElement, config: Record<string, any>) => {
    const ground: FakeGround = {
      element,
      config,
      autoShapes: [],
      destroyed: false,
      set(next) {
        ground.config = { ...ground.config, ...next };
        if (typeof next.fen === 'string') ground.lastFen = next.fen;
      },
      destroy() {
        ground.destroyed = true;
      },
      setAutoShapes(shapes) {
        ground.autoShapes = shapes;
      },
    };
    harness.grounds.push(ground);
    return ground;
  },
}));

vi.mock('../src/engine/stockfish-wasm', () => ({
  StockfishAnalysis: class {
    callbacks: any;
    fen?: string;
    limit?: unknown;
    constructor(callbacks: any) {
      this.callbacks = callbacks;
      harness.engines.push(this);
    }
    analyze(fen: string, limit?: unknown) {
      this.fen = fen;
      this.limit = limit;
      this.callbacks.onStart(fen);
    }
    stop() {}
    dispose() {}
  },
}));

function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error('Timed out waiting for UI condition'));
        return;
      }
      setTimeout(check, 10);
    };
    check();
  });
}

async function seedCompletedPuzzle(puzzleId: string): Promise<void> {
  const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
  const store = new IndexedDbProgressStore();
  const puzzle = puzzles.find((item) => item.id === puzzleId)!;
  let session = startTree(
    answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis),
  );
  session = {
    ...session,
    phase: 'complete',
    solvedLines: puzzle.tree.lines.map(() => true),
    activeLine: null,
    nextPly: 0,
  };
  await store.upsertProgress({
    puzzleId: puzzle.id,
    rating: puzzle.rating,
    status: 'completed',
    phase: 'complete',
    attempts: 0,
    hintsUsed: 0,
    updatedAt: Date.now(),
    session,
    puzzleFingerprint: (await import('../src/session/resume')).puzzleFingerprint(puzzle),
  });
}

async function boot(url: string): Promise<void> {
  document.body.innerHTML = '<div id="app"></div>';
  window.history.replaceState(null, '', url);
  await import('../src/main');
  await waitFor(() => Boolean(document.querySelector('.topbar')));
}

function currentFen(): string | undefined {
  return harness.grounds[harness.grounds.length - 1]?.lastFen;
}

describe('UI flows', () => {
  const trackedDocumentListeners: Array<{
    type: string;
    listener: EventListenerOrEventListenerObject;
    options: boolean | AddEventListenerOptions | undefined;
  }> = [];
  const originalAddEventListener = document.addEventListener.bind(document);

  beforeEach(() => {
    vi.resetModules();
    harness.grounds.length = 0;
    harness.engines.length = 0;
    trackedDocumentListeners.length = 0;
    document.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      trackedDocumentListeners.push({ type, listener, options });
      return originalAddEventListener(type, listener, options);
    }) as typeof document.addEventListener;
    vi.stubGlobal('indexedDB', new IDBFactory());
    document.body.innerHTML = '<div id="app"></div>';
  });

  afterEach(() => {
    for (const entry of trackedDocumentListeners) {
      document.removeEventListener(entry.type, entry.listener, entry.options);
    }
    document.addEventListener = originalAddEventListener;
    vi.unstubAllGlobals();
  });

  it('navigates from a selected tree-history preview with both buttons and keyboard arrows', async () => {
    await boot('http://localhost:3000/?puzzle=VGmF0');
    const historyTokens = [...document.querySelectorAll<HTMLElement>('[data-move-token^="history:"]')];
    expect(historyTokens.length).toBeGreaterThan(3);
    const token = historyTokens[2]!;
    token.click();
    const previous = document.querySelector<HTMLButtonElement>('#previous-move')!;
    const next = document.querySelector<HTMLButtonElement>('#next-move')!;
    expect(previous.disabled).toBe(false);
    expect(next.disabled).toBe(false);
    const beforeFen = currentFen();
    next.click();
    await waitFor(() => currentFen() !== beforeFen);
    const afterButtonFen = currentFen();

    const anotherToken = [...document.querySelectorAll<HTMLElement>('[data-move-token^="history:"]')][2]!;
    anotherToken.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await waitFor(() => currentFen() !== afterButtonFen);
  });

  it('shows head and tail game moves with an inline expand that cannot collapse', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const historyLength = puzzle.start.historyUci?.length ?? 0;
    expect(document.querySelector('.game-history-details')).toBeNull();
    expect(document.querySelector('.game-history-last')).toBeNull();
    const historyBox = document.querySelector<HTMLElement>('.game-history')!;
    const visibleTokens = [...historyBox.querySelectorAll<HTMLElement>('[data-move-token^="history:"]')];
    expect(visibleTokens).toHaveLength(12);
    const expand = historyBox.querySelector<HTMLButtonElement>('.game-history-expand')!;
    expect(expand).toBeTruthy();
    expect(expand.textContent).toBe('…');
    expect(expand.getAttribute('aria-label')).toBe('Show hidden moves 4 - 46');
    expect(historyBox.contains(expand)).toBe(true);
    expect(
      historyBox.contains(document.querySelector(`[data-move-token="history:${historyLength - 1}"]`)),
    ).toBe(true);
    expand.click();
    expect(document.querySelector('.game-history-expand')).toBeNull();
    expect(document.querySelectorAll('[data-move-token^="history:"]')).toHaveLength(historyLength);
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    expect(document.querySelector<HTMLElement>('.interaction-panel')!.inert).toBe(false);
    expect(document.querySelector('.game-history-expand')).toBeNull();
    expect(document.querySelectorAll('[data-move-token^="history:"]')).toHaveLength(historyLength);
  });

  it('starts analysis from the last game move position with a three-second default search', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    expect(currentFen()).toBe(puzzle.start.fen);
    expect(document.querySelector<HTMLButtonElement>('#analysis-next')!.disabled).toBe(false);
    expect(document.querySelector('#analysis-prev')?.closest('.board-panel')).toBeTruthy();
    expect(document.querySelector('#analysis-back')?.closest('.analysis-panel')).toBeNull();
    expect(document.querySelector('#phase-content')?.textContent).toBe(
      'Play any legal moves to explore the position.',
    );
    const engine = harness.engines[harness.engines.length - 1]!;
    expect(engine.limit).toEqual({ movetimeMs: 3000 });
    engine.callbacks.onDone(engine.fen);
    await waitFor(
      () => document.querySelector<HTMLButtonElement>('#analysis-deepen')?.hidden === false,
    );
    document.querySelector<HTMLButtonElement>('#analysis-deepen')!.click();
    expect(engine.limit).toBe('infinite');
  });

  it('keeps the first solver move inline with the blunder and connects the single line frame', async () => {
    await seedCompletedPuzzle('0FAkv');
    await boot('http://localhost:3000/?puzzle=0FAkv');
    const blunderLine = document.querySelector<HTMLElement>('.blunder-line')!;
    expect(blunderLine.querySelector('[data-move-token="line:0:0"]')).toBeTruthy();
    const branchList = blunderLine.nextElementSibling as HTMLElement | null;
    expect(branchList?.classList.contains('branch-list')).toBe(true);
    const lineFrame = branchList?.querySelector<HTMLElement>('.branch-button[data-line="0"]');
    expect(lineFrame).toBeTruthy();
    expect(lineFrame?.querySelector('[data-move-token="line:0:0"]')).toBeNull();
    expect(lineFrame?.querySelector('[data-move-token="line:0:1"]')).toBeTruthy();
  });

  it('omits move numbers and ellipses for black moves following white moves in the tree', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const blunderLine = document.querySelector<HTMLElement>('.blunder-line')!;
    expect(blunderLine.textContent).toContain('Kxg6');
    expect(blunderLine.textContent).toContain('c6');
    expect(document.querySelector('.move-tree-prefix')).toBeNull();
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    const lines = [...document.querySelectorAll<HTMLElement>('.branch-line')].map(
      (element) => element.textContent ?? '',
    );
    expect(lines.some((text) => text.includes('51. Kf5') && text.includes('cxd5'))).toBe(true);
    expect(lines.some((text) => text.includes('51... cxd5'))).toBe(false);
  });

  it('lets tree moves be clicked while reviewing earlier game positions', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    const before = currentFen();
    document.querySelector<HTMLElement>('[data-move-token="line:0:0"]')!.click();
    await waitFor(() => currentFen() !== before);
    expect(document.querySelector('.history-notice')).toBeNull();
  });

  it('keeps the tree interactive after answering while reviewing history', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => document.querySelector('.history-notice') === null);
    const before = currentFen();
    document.querySelector<HTMLElement>('[data-move-token^="history:"]')!.click();
    await waitFor(() => currentFen() !== before);
  });

  it('keeps Assess history highlight aligned with the board after stepping back and forward', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-outcome="draw"]')));
    const blunderFen = currentFen();
    const currentTokens = () =>
      [...document.querySelectorAll<HTMLElement>('.move-tree .move-token.is-current')].map(
        (element) => element.dataset.moveToken,
      );
    expect(currentTokens()).toEqual(['blunder']);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await waitFor(() => currentFen() !== blunderFen);
    expect(document.querySelector('.history-notice')).toBeTruthy();
    expect(currentTokens()).toEqual(['history:105']);
    expect(currentFen()).not.toBe(blunderFen);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await waitFor(() => document.querySelector('.history-notice') === null);
    expect(currentFen()).toBe(blunderFen);
    expect(currentTokens()).toEqual(['blunder']);
  });

  it('keeps the tree interactive after giving up or using a hint while reviewing', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#use-hint')!.click();
    await waitFor(() => document.querySelector('.history-notice') === null);
    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(() => document.querySelector('#give-up') === null);
    expect(document.querySelector('.history-notice')).toBeNull();
    const before = currentFen();
    document.querySelector<HTMLElement>('[data-move-token="line:0:0"]')!.click();
    await waitFor(() => currentFen() !== before);
  });

  it('keeps move tree tokens clickable after returning from analysis', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    document.querySelector<HTMLButtonElement>('#analysis-back')!.click();
    await waitFor(() => document.querySelector('.analysis-panel') === null);
    expect(document.querySelector<HTMLElement>('.interaction-panel')!.inert).toBe(false);
    const before = currentFen();
    const historyLength = puzzles.find((item) => item.id === 'Rh3aa')!.start.historyUci!.length;
    document
      .querySelector<HTMLElement>(`[data-move-token="history:${historyLength - 1}"]`)!
      .click();
    await waitFor(() => currentFen() !== before);
    const afterHistory = currentFen();
    document.querySelector<HTMLElement>('[data-move-token="line:0:0"]')!.click();
    await waitFor(() => currentFen() !== afterHistory);
    const afterLine = currentFen();
    document.querySelector<HTMLElement>('[data-move-token="blunder"]')!.click();
    await waitFor(() => currentFen() !== afterLine);
  });

  it('keeps line moves clickable after stepping back to the last game move in analysis', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    document.querySelector<HTMLButtonElement>('#analysis-next')!.click();
    await waitFor(() => Boolean(document.querySelector('#analysis-prev:not([disabled])')));
    document.querySelector<HTMLButtonElement>('#analysis-prev')!.click();
    const before = currentFen();
    document.querySelector<HTMLElement>('[data-move-token="line:0:0"]')!.click();
    await waitFor(() => currentFen() !== before);
  });

  it('expands hidden game moves when analysis navigates into the middle', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    expect(document.querySelector('.game-history-expand')).toBeTruthy();
    for (let step = 0; step < 6; step++) {
      document.querySelector<HTMLButtonElement>('#analysis-prev')!.click();
    }
    await waitFor(() => document.querySelector('.game-history-expand') === null);
    expect(document.querySelectorAll('[data-move-token^="history:"]')).toHaveLength(98);
  });

  it('loads hidden test puzzles only by URL path and renders a stalemate line', async () => {
    await boot('http://localhost:3000/test1');
    expect(document.querySelector('.test-puzzle-label')?.textContent).toBe('Test 1/8');
    expect(document.querySelector('#puzzle-jump')).toBeNull();
    expect(window.location.pathname).toBe('/test1');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('e4', 'g6');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Save draw',
    );
    expect(document.querySelector('#give-up')).toBeNull();
    const glyphHtmls = ground.autoShapes
      .map((shape) => shape.customSvg?.html)
      .filter((html): html is string => typeof html === 'string');
    expect(glyphHtmls).toContain(boardGlyphSvg('correct', 0));
    expect(glyphHtmls).toContain(boardGlyphSvg('stalemate', 0));
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'h8' && shape.customSvg?.html === boardGlyphSvg('stalemate', 0),
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) => shape.orig === 'g6' && shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(true);
    expect(
      document.querySelector('[data-move-token="line:0:0"] .move-glyph.is-stalemate')?.textContent,
    ).toBe('=');
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    expect(await new IndexedDbProgressStore().getProgress('test1')).toBeUndefined();
  });

  it('places the checkmate glyph on the mated king in the mate test puzzle', async () => {
    await boot('http://localhost:3000/test2');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    expect(document.querySelector('.phase-content')?.textContent).toContain('Find the best move.');
    expect(document.querySelector('.phase-content')?.textContent).not.toContain('every branch');
    expect(document.querySelector('.phase-content')?.textContent).not.toContain('You play');
    expect(document.querySelector('.phase-content')?.textContent).toContain('which is a blunder');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('d8', 'h4');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Save draw',
    );
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'e1' && shape.customSvg?.html === boardGlyphSvg('checkmate', 0),
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) => shape.orig === 'h4' && shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(true);
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.preventive-button')));
    ground.config.movable.events.after('e2', 'e3');
    await waitFor(
      () =>
        document.querySelector('.phase-content')?.textContent ===
        'You found the move that saves the draw.',
    );
  });

  it('requires underpromotion to a rook in the Saavedra test puzzle', async () => {
    await boot('http://localhost:3000/test7');
    expect(document.querySelector('.test-puzzle-label')?.textContent).toBe('Test 7/8');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="black-advantage"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-outcome="win"]')));
    document.querySelector<HTMLButtonElement>('[data-outcome="win"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('c7', 'c8');
    await waitFor(() => Boolean(document.querySelector('[data-promotion="q"]')));
    document.querySelector<HTMLButtonElement>('[data-promotion="q"]')!.click();
    await waitFor(() => Boolean(document.querySelector('#retry-move')));
    document.querySelector<HTMLButtonElement>('#retry-move')!.click();
    await waitFor(() => document.querySelector('#retry-move') === null);
    ground.config.movable.events.after('c7', 'c8');
    await waitFor(() => Boolean(document.querySelector('[data-promotion="r"]')));
    document.querySelector<HTMLButtonElement>('[data-promotion="r"]')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-move-token="line:0:1"]')));
    expect(document.querySelector('[data-move-token="line:0:0"]')?.textContent).toContain('c8=R');
    ground.config.movable.events.after('c2', 'b3');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Keep advantage',
    );
  });

  it('uses a single labelled arrow when lines differ only by promotion piece', async () => {
    await boot('http://localhost:3000/test8');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('e4', 'd5');
    await waitFor(() =>
      Boolean(document.querySelector('[data-move-token="line:0:1"]')),
    );
    ground.config.movable.events.after('a1', 'a2');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Next line (2/2)',
    );
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.app-toast')), 2000);
    const notice = document.querySelector('.app-toast')?.textContent ?? '';
    expect(notice).toContain('Line 2 of 2');
    expect(notice).toContain('c1=R');
    expect(notice).toContain('c1=Q');
    const arrows = ground.autoShapes.filter((shape) => shape.brush === 'blue' || shape.brush === 'yellow');
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toMatchObject({
      orig: 'c2',
      dest: 'c1',
      brush: 'blue',
      label: { text: '2=R' },
    });
  });

  it('shows the good-move glyph on the board for the preventive move in analysis', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    document.querySelector<HTMLElement>('[data-move-token="preventive"]')!.click();
    await waitFor(() =>
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('good', 0),
      ),
    );
  });

  it('shows the blunder glyph on the board when analysis reaches the blunder move', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    document.querySelector<HTMLButtonElement>('#analysis-next')!.click();
    await waitFor(() =>
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('blunder', 0),
      ),
    );
    document.querySelector<HTMLButtonElement>('#analysis-next')!.click();
    await waitFor(() =>
      !ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('blunder', 0),
      ),
    );
  });

  it('jumps to a tree line move in analysis and navigates with buttons and keyboard', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    const branchToken = document.querySelector<HTMLElement>('[data-move-token="line:1:3"]')!;
    branchToken.click();
    await waitFor(() => document.querySelector('#analysis-prev') !== null);
    const prev = document.querySelector<HTMLButtonElement>('#analysis-prev')!;
    const next = document.querySelector<HTMLButtonElement>('#analysis-next')!;
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(false);
    const before = currentFen();
    next.click();
    await waitFor(() => currentFen() !== before);
    const afterNext = currentFen();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await waitFor(() => currentFen() !== afterNext);
  });

  it('opens the promotion picker in analysis and plays the chosen promotion', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    const token = document.querySelector<HTMLElement>('[data-move-token="line:2:4"]')!;
    token.click();
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('c7', 'c8');
    await waitFor(() => Boolean(document.querySelector('.promotion-choice')));
    document.querySelector<HTMLButtonElement>('[data-promotion="q"]')!.click();
    await waitFor(
      () =>
        document.querySelector('.analysis-tree [data-move-token="line:2:5"]')?.classList.contains('is-current') === true,
    );
    expect(document.querySelector('.analysis-moves')).toBeNull();
  });

  it('highlights matching tree moves played manually in analysis without duplicating them', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    document.querySelector<HTMLButtonElement>('#analysis-next')!.click();
    await waitFor(
      () => document.querySelector('.analysis-tree [data-move-token="blunder"]')?.classList.contains('is-current') === true,
    );
    const ground = harness.grounds[harness.grounds.length - 1]!;

    ground.config.movable.events.after('c7', 'c6');
    await waitFor(
      () =>
        document.querySelector('.analysis-tree [data-move-token="line:0:0"]')?.classList.contains('is-current') === true,
    );
    expect(document.querySelector('.analysis-moves')).toBeNull();

    ground.config.movable.events.after('g6', 'f5');
    await waitFor(
      () =>
        document.querySelector('.analysis-tree [data-move-token="line:0:1"]')?.classList.contains('is-current') === true,
    );
    expect(
      document.querySelector('.analysis-tree [data-move-token="line:0:0"]')?.classList.contains('is-current'),
    ).toBe(false);
    expect(document.querySelector('.analysis-moves')).toBeNull();

    ground.config.movable.events.after('c6', 'c5');
    await waitFor(() =>
      Boolean(document.querySelector('.analysis-moves')?.textContent?.includes('c5')),
    );
  });

  it('starts in temporary mode when IndexedDB is unavailable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('indexedDB', {
      open() {
        throw new Error('IndexedDB is blocked');
      },
    });
    try {
      await boot('http://localhost:3000/?puzzle=VGmF0');
      expect(document.querySelector('.fatal-error')).toBeNull();
      expect(document.querySelector('.topbar-notice-warning')?.textContent).toBe(
        'Progress not saved',
      );
      expect(document.querySelector('[data-diagnosis="balanced"]')).toBeTruthy();
      document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
      await waitFor(
        () => document.querySelector('#next-phase')?.textContent === 'Continue to Solve',
      );
      expect(document.querySelector('#app-toast')).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('resets an incompatible saved session instead of showing a fatal error', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'VGmF0')!;
    const session = { ...createSession(puzzle), phase: 'tree' as const, activeLine: 99, nextPly: 0 };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: 'stale',
    });
    await boot('http://localhost:3000/?puzzle=VGmF0');
    expect(document.querySelector('.fatal-error')).toBeNull();
    expect(document.querySelector('[data-diagnosis="balanced"]')).toBeTruthy();
    expect(document.querySelector('.topbar-notice')?.textContent).toContain('restarted');
  });

  it('resumes a compatible saved tree session at the right board position', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'VGmF0')!;
    const session = startTree(
      answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis),
    );
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=VGmF0');
    expect(document.querySelector('.topbar-notice')?.textContent).toContain('Resumed');
    expect(document.querySelector('[data-diagnosis="balanced"]')).toBeNull();
    const afterBlunder = positionFromFen(puzzle.start.fen);
    applyUci(afterBlunder, puzzle.start.blunderUci);
    expect(currentFen()).toBe(makeFen(afterBlunder.toSetup()));
  });

  it('does not clear completed status when replaying a completed puzzle', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    expect(document.querySelector('.completed-count')?.textContent).toBe('1 completed');
    document.querySelector<HTMLButtonElement>('#restart-puzzle')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-diagnosis="balanced"]')));
    expect(document.querySelector('.completed-count')?.textContent).toBe('1 completed');
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const progress = await new IndexedDbProgressStore().getProgress('Rh3aa');
    expect(progress?.status).toBe('completed');
  });

  it('shows the blunder arrow in prophylaxis and labels a promotion blunder', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'I5OkL')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      phase: 'prophylaxis' as const,
      solvedLines: puzzle.tree.lines.map(() => true),
      activeLine: null,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'prophylaxis',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=I5OkL');
    expect(document.querySelector('.phase-content')?.textContent).toContain('keeps the advantage');
    expect(document.querySelector('.phase-content')?.textContent).toContain('blundered with');
    expect(document.querySelector('.phase-step-count')?.textContent).toBe('2/2');
    const assessLines = [...document.querySelectorAll('.phase-step:nth-child(1) .phase-step-line')];
    expect(assessLines).toHaveLength(2);
    expect(assessLines.every((line) => line.classList.contains('is-done'))).toBe(true);
    const solveLines = [...document.querySelectorAll('.phase-step:nth-child(2) .phase-step-line')];
    expect(solveLines).toHaveLength(2);
    expect(solveLines.every((line) => line.classList.contains('is-done'))).toBe(true);
    expect(document.querySelector('.preventive-button .move-slot')).toBeTruthy();
    const ground = harness.grounds[harness.grounds.length - 1]!;
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'b7' &&
          shape.dest === 'b8' &&
          shape.brush === 'red' &&
          shape.label?.text === '=Q',
      ),
    ).toBe(true);
    document.querySelector<HTMLElement>('[data-move-token="blunder"]')!.click();
    expect(ground.autoShapes.some((shape) => shape.brush === 'red')).toBe(false);
    document
      .querySelector<HTMLElement>('#board')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await waitFor(() => ground.autoShapes.some((shape) => shape.brush === 'red'));
    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(ground.autoShapes.some((shape) => shape.brush === 'red')).toBe(false);
    document.querySelector<HTMLButtonElement>('#next-move')!.click();
    await waitFor(() => ground.autoShapes.some((shape) => shape.brush === 'red'));
    ground.config.movable.events.after('e2', 'f2');
    await waitFor(
      () => !ground.autoShapes.some((shape) => shape.brush === 'red'),
    );
    document.querySelector<HTMLButtonElement>('#retry-move')!.click();
    await waitFor(
      () => ground.autoShapes.some((shape) => shape.brush === 'red'),
    );
  });

  it('stacks the checkmark and good-move glyph after a correct preventive move', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'I5OkL')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      phase: 'prophylaxis' as const,
      solvedLines: puzzle.tree.lines.map(() => true),
      activeLine: null,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'prophylaxis',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=I5OkL');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('e2', 'd2');
    await waitFor(() => document.querySelector('.phase-content')?.textContent?.includes('solved every branch') === true);
    const glyphHtmls = ground.autoShapes
      .map((shape) => shape.customSvg?.html)
      .filter((html): html is string => typeof html === 'string');
    expect(glyphHtmls).toEqual([boardGlyphSvg('correct', 0)]);
    expect(document.querySelector('.move-tree .move-glyph.is-correct')).toBeNull();
    expect(document.querySelector('[data-move-token="preventive"] .move-glyph.is-good')?.textContent).toBe('!');
    expect(document.querySelector('[data-move-token="preventive"] .move-glyph.is-eval')).toBeTruthy();
  });

  it('lets the player continue after previewing a move in a solve line', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    expect(ground.config.movable.dests.size).toBeGreaterThan(0);
    document.querySelector<HTMLElement>('[data-move-token="blunder"]')!.click();
    expect(ground.config.movable.dests.size).toBe(0);
    document
      .querySelector<HTMLElement>('#board')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await waitFor(() => ground.config.movable.dests.size > 0);
  });

  it('shows only valid Assess buttons, disables them, and reveals Continue after answering', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    const equal = document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!;
    const losing = document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!;
    expect(equal).toBeTruthy();
    expect(losing).toBeTruthy();
    expect(document.querySelector('[data-diagnosis="black-advantage"]')).toBeNull();
    expect(equal.disabled).toBe(false);
    expect(losing.disabled).toBe(false);
    expect(document.querySelector('#next-phase')).toBeNull();
    const giveUp = document.querySelector<HTMLButtonElement>('#give-up')!;
    expect(giveUp).toBeTruthy();
    expect(giveUp.disabled).toBe(false);
    losing.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    expect(document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.disabled).toBe(true);
    expect(
      document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.disabled,
    ).toBe(true);
    expect(document.querySelector('#give-up')).toBeNull();
  });

  it('shows Show answer in Assess, then replaces it with Continue after revealing the evaluation', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    expect(document.querySelector('#give-up')?.textContent).toBe('Show answer');
    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    expect(document.querySelector('#give-up')).toBeNull();
    expect(
      document.querySelector('[data-diagnosis="white-advantage"]')?.classList.contains('is-correct'),
    ).toBe(true);
    expect(document.querySelector('.solution-notice')).toBeNull();
    expect(
      [...document.querySelectorAll<HTMLButtonElement>('[data-diagnosis]')].every(
        (button) => button.disabled,
      ),
    ).toBe(true);
  });

  it('shows outcome buttons only in the second Assess and disables them after answering', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    expect(document.querySelectorAll('[data-outcome]')).toHaveLength(0);
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-outcome="draw"]')));
    const win = document.querySelector<HTMLButtonElement>('[data-outcome="win"]')!;
    const draw = document.querySelector<HTMLButtonElement>('[data-outcome="draw"]')!;
    expect(win.textContent).toContain("I'm winning");
    expect(draw.textContent).toContain('I can draw');
    expect(win.disabled).toBe(false);
    expect(draw.disabled).toBe(false);
    draw.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    const winAfter = document.querySelector<HTMLButtonElement>('[data-outcome="win"]')!;
    const drawAfter = document.querySelector<HTMLButtonElement>('[data-outcome="draw"]')!;
    expect(winAfter.disabled).toBe(true);
    expect(drawAfter.disabled).toBe(true);
    expect(drawAfter.classList.contains('is-correct')).toBe(true);
    expect(winAfter.classList.contains('is-correct')).toBe(false);
  });

  it('shows Show answer for the second Assess outcome question', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-outcome="draw"]')));
    expect(document.querySelector('#give-up')?.textContent).toBe('Show answer');

    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    expect(document.querySelector('#give-up')).toBeNull();
    const win = document.querySelector<HTMLButtonElement>('[data-outcome="win"]')!;
    const draw = document.querySelector<HTMLButtonElement>('[data-outcome="draw"]')!;
    expect(win.disabled).toBe(true);
    expect(draw.disabled).toBe(true);
    expect(draw.classList.contains('is-correct')).toBe(true);
    expect(win.classList.contains('is-correct')).toBe(false);
    expect(document.querySelector('.phase-content')?.textContent).toContain('What can you get now?');
    expect(document.querySelector('.phase-content')?.textContent).not.toContain('You can now draw');
  });

  it('shows Retry after a wrong Solve move and restores the position after clicking it', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    expect(document.querySelector('#retry-move')).toBeNull();
    expect(document.querySelector('#next-phase')).toBeNull();
    expect(document.querySelector('#use-hint')).toBeTruthy();
    expect(document.querySelector('#give-up')).toBeTruthy();
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('a7', 'a6');
    await waitFor(() => Boolean(document.querySelector('#retry-move')));
    document.querySelector<HTMLButtonElement>('#retry-move')!.click();
    await waitFor(() => document.querySelector('#retry-move') === null);
    expect(document.querySelector<HTMLButtonElement>('#next-phase')).toBeNull();
  });

  it('shows summary actions after completion, returns from analysis, and restarts into Assess', async () => {
    await seedCompletedPuzzle('Rh3aa');
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    expect(document.querySelector('#restart-puzzle')).toBeTruthy();
    expect(document.querySelector('#analyze-position')).toBeTruthy();
    expect(document.querySelector('#next-puzzle')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#analyze-position')!.click();
    await waitFor(() => Boolean(document.querySelector('.analysis-panel')));
    expect(document.querySelector('#analysis-back')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#analysis-back')!.click();
    await waitFor(() => document.querySelector('.analysis-panel') === null);
    expect(document.querySelector('#restart-puzzle')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#restart-puzzle')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-diagnosis="white-advantage"]')));
    expect(document.querySelector('.summary-actions')).toBeNull();
    expect(document.querySelector('[data-diagnosis="balanced"]')).toBeTruthy();
  });

  it('disables the hint button after all available hints are used', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    for (let attempt = 0; attempt < 8; attempt++) {
      const button = document.querySelector<HTMLButtonElement>('#use-hint');
      if (!button || button.disabled) break;
      const before = button.textContent;
      button.click();
      await waitFor(() => {
        const current = document.querySelector<HTMLButtonElement>('#use-hint');
        if (!current) return Boolean(document.querySelector('#show-next-move'));
        return current.textContent !== before || current.disabled;
      });
    }
    expect(document.querySelector('#use-hint')).toBeNull();
    expect(document.querySelector('#show-next-move')?.textContent).toBe('Show correct move');
    expect(document.querySelectorAll('.hint-message').length).toBeGreaterThan(0);
  });

  it('replaces Hint with Show correct move after all hints and keeps the board playable', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    expect(document.querySelector('#show-next-move')).toBeNull();
    expect(document.querySelector('#use-hint')).toBeTruthy();
    for (let attempt = 0; attempt < 8; attempt++) {
      const button = document.querySelector<HTMLButtonElement>('#use-hint');
      if (!button || button.disabled) break;
      const before = button.textContent;
      button.click();
      await waitFor(() => {
        const current = document.querySelector<HTMLButtonElement>('#use-hint');
        if (!current) return Boolean(document.querySelector('#show-next-move'));
        return current.textContent !== before || current.disabled;
      });
    }
    await waitFor(
      () => document.querySelector<HTMLButtonElement>('#show-next-move')?.disabled === false,
    );
    expect(document.querySelector('#use-hint')).toBeNull();
    expect(document.querySelector('#show-next-move')?.textContent).toBe('Show correct move');
    document.querySelector<HTMLButtonElement>('#show-next-move')!.click();
    await waitFor(() =>
      [...document.querySelectorAll('.hint-message')].some((element) =>
        element.textContent?.includes('CORRECT MOVE'),
      ),
    );
    const ground = harness.grounds[harness.grounds.length - 1]!;
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'c7' && shape.dest === 'c6' && shape.brush === 'paleBlue',
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
    expect(ground.config.movable.dests.size).toBeGreaterThan(0);
    const finalHint = [...document.querySelectorAll('.hint-message')].find((element) =>
      element.textContent?.includes('CORRECT MOVE'),
    );
    expect(finalHint?.textContent).toContain('The correct move is');
    expect(finalHint?.textContent).toContain('c6');
    expect(document.querySelector('.solution-notice')).toBeNull();
    expect(document.querySelector('[data-move-token="line:0:4"]')).toBeNull();

    const finalHints = () =>
      [...document.querySelectorAll('.hint-type')].filter(
        (element) => element.textContent === 'CORRECT MOVE',
      );
    expect(finalHints()).toHaveLength(1);
    expect(document.querySelector('#use-hint')).toBeNull();
    expect(document.querySelector('#show-next-move')?.textContent).toBe('Show correct move');
    document.querySelector<HTMLButtonElement>('#show-next-move')!.click();
    expect(finalHints()).toHaveLength(1);

    ground.config.movable.events.after('c7', 'c6');
    await waitFor(
      () =>
        document.querySelector('[data-move-token="line:0:0"]')?.classList.contains('is-current') ===
        true,
    );
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'c7' && shape.dest === 'c6' && shape.brush === 'paleBlue',
      ),
    ).toBe(false);
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
    expect(finalHints()).toHaveLength(0);

    for (let attempt = 0; attempt < 8; attempt++) {
      const button = document.querySelector<HTMLButtonElement>('#use-hint');
      if (!button || button.disabled) break;
      const before = button.textContent;
      button.click();
      await waitFor(() => {
        const current = document.querySelector<HTMLButtonElement>('#use-hint');
        if (!current) return Boolean(document.querySelector('#show-next-move'));
        return current.textContent !== before || current.disabled;
      });
    }
    await waitFor(
      () => document.querySelector<HTMLButtonElement>('#show-next-move')?.disabled === false,
    );
    expect(document.querySelector('#use-hint')).toBeNull();
    expect(document.querySelector('#show-next-move')?.textContent).toBe('Show correct move');
    document.querySelector<HTMLButtonElement>('#show-next-move')!.click();
    await waitFor(() =>
      [...document.querySelectorAll('.hint-message')].some((element) =>
        element.textContent?.includes('CORRECT MOVE'),
      ),
    );
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'c6' && shape.dest === 'd5' && shape.brush === 'paleBlue',
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
    ground.config.movable.events.after('c6', 'd5');
    await waitFor(
      () =>
        document.querySelector('[data-move-token="line:0:2"]')?.classList.contains('is-current') ===
        true,
    );
  });

  it('shows the Preventive correct move after hints and still lets the player play it', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'I5OkL')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      phase: 'prophylaxis' as const,
      solvedLines: puzzle.tree.lines.map(() => true),
      activeLine: null,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'prophylaxis',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=I5OkL');
    expect(document.querySelector('#show-next-move')).toBeNull();
    expect(document.querySelector('#use-hint')).toBeTruthy();
    for (let attempt = 0; attempt < 8; attempt++) {
      const button = document.querySelector<HTMLButtonElement>('#use-hint');
      if (!button || button.disabled) break;
      const before = button.textContent;
      button.click();
      await waitFor(() => {
        const current = document.querySelector<HTMLButtonElement>('#use-hint');
        if (!current) return Boolean(document.querySelector('#show-next-move'));
        return current.textContent !== before || current.disabled;
      });
    }
    await waitFor(
      () => document.querySelector<HTMLButtonElement>('#show-next-move')?.disabled === false,
    );
    expect(document.querySelector('#use-hint')).toBeNull();
    expect(document.querySelector('#show-next-move')?.textContent).toBe('Show correct move');
    document.querySelector<HTMLButtonElement>('#show-next-move')!.click();
    await waitFor(() =>
      [...document.querySelectorAll('.hint-message')].some((element) =>
        element.textContent?.includes('CORRECT MOVE'),
      ),
    );
    const ground = harness.grounds[harness.grounds.length - 1]!;
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'e2' && shape.dest === 'd2' && shape.brush === 'paleBlue',
      ),
    ).toBe(true);
    expect(ground.autoShapes.some((shape) => shape.brush === 'red')).toBe(false);
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
    expect(ground.config.movable.dests.size).toBeGreaterThan(0);
    expect(document.querySelector('.preventive-button')).toBeTruthy();
    expect(
      [...document.querySelectorAll('.hint-message')].find((element) =>
        element.textContent?.includes('CORRECT MOVE'),
      )?.textContent,
    ).toContain('The correct move is');

    ground.config.movable.events.after('e2', 'd2');
    await waitFor(() => Boolean(document.querySelector('.summary-actions')));
    expect(document.querySelector('.phase-content')?.textContent).toContain(
      'You solved every branch and found the move that keeps the advantage.',
    );
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
  });

  it('runs two Assess questions before Solve for a losing start', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    expect(document.querySelector('.phase-step-label')?.textContent).toBe('Assess');
    expect(document.querySelectorAll('.phase-step-line')).toHaveLength(0);
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    expect(document.querySelectorAll('.phase-step-line')).toHaveLength(2);
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-outcome="draw"]')));
    expect(document.querySelector('.phase-content')?.textContent).toContain('which is a blunder');
    expect(document.querySelector('.phase-content')?.textContent).toContain('What can you get now?');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('blunder', 0),
      ),
    ).toBe(true);
    document.querySelector<HTMLButtonElement>('[data-outcome="draw"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    expect(document.querySelector('.phase-content')?.textContent).toContain('What can you get now?');
    expect(document.querySelector('.phase-content')?.textContent).not.toContain('You can now draw');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    expect(document.querySelector('.phase-step-label')?.textContent).toBe('Assess');
    expect(document.querySelector('.phase-content')?.textContent).toContain('You can now draw');
    expect(document.querySelector('.phase-content')?.textContent).not.toContain('which is a blunder');
  });

  it('skips the second Assess for an equal starting position', async () => {
    const puzzle = puzzles.find((item) => item.diagnosis === 'balanced')!;
    expect(puzzle.goal).toBe('win');
    await boot(`http://localhost:3000/?puzzle=${puzzle.id}`);
    expect(document.querySelectorAll('.phase-step-line')).toHaveLength(0);
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    expect(document.querySelectorAll('.phase-step-line')).toHaveLength(1);
    expect(document.querySelector('[data-outcome]')).toBeNull();
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    expect(document.querySelector('.phase-content')?.textContent).toContain('You are now winning');
  });

  it('moves the tree highlight with manually played moves', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const currentTokens = () =>
      [...document.querySelectorAll<HTMLElement>('.move-tree .move-token.is-current')].map(
        (element) => element.dataset.moveToken,
      );
    expect(currentTokens()).toEqual(['blunder']);
    expect(document.querySelector('[data-line="0"]')?.classList.contains('is-active')).toBe(false);
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('c7', 'c6');
    await waitFor(() => currentTokens()[0] === 'line:0:0');
    expect(document.querySelector('[data-line="0"]')?.classList.contains('is-active')).toBe(true);
    ground.config.movable.events.after('c6', 'd5');
    await waitFor(() => currentTokens()[0] === 'line:0:2');
  });

  it('triggers the primary next action with Space even when the board has focus', async () => {
    await boot('http://localhost:3000/?puzzle=I5OkL');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    const board = document.querySelector<HTMLDivElement>('#board')!;
    board.focus();
    board.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await waitFor(() => Boolean(document.querySelector('[data-outcome="draw"]')));
    document.querySelector<HTMLButtonElement>('[data-outcome="draw"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    board.focus();
    board.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
  });

  it('labels branch arrows with ranges when several lines share a differing move', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'vUQlu')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      solvedLines: [true, true, false, false],
      activeLine: 2,
      nextPly: 6,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=vUQlu');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('b6', 'a6');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Next line (4/4)',
    );
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.app-toast')), 2000);
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'a5' &&
          shape.dest === 'b6' &&
          shape.brush === 'blue' &&
          shape.label?.text === '4',
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'a5' &&
          shape.dest === 'a4' &&
          shape.brush === 'yellow' &&
          shape.label?.text === '1-3',
      ),
    ).toBe(true);
  });

  it('clears board glyphs while rewinding moves for the next line', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    const play = async (from: string, to: string) => {
      ground.config.movable.events.after(from, to);
      await new Promise((resolve) => setTimeout(resolve, 15));
    };
    await play('c7', 'c6');
    await play('c6', 'd5');
    await play('d5', 'd4');
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(true);

    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
    await waitFor(() => Boolean(document.querySelector('.app-toast')), 2000);
  });

  it('labels and transitions to the next line with a notice and branch arrow', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    expect(document.querySelector('.phase-step-count')?.textContent).toBe('1/3');
    const assessLines = [...document.querySelectorAll('.phase-step:nth-child(1) .phase-step-line')];
    expect(assessLines).toHaveLength(2);
    expect(assessLines.every((line) => line.classList.contains('is-done'))).toBe(true);
    expect(document.querySelectorAll('.phase-step:nth-child(2) .phase-step-line')).toHaveLength(3);
    const play = async (from: string, to: string) => {
      const ground = harness.grounds[harness.grounds.length - 1]!;
      ground.config.movable.events.after(from, to);
      await new Promise((resolve) => setTimeout(resolve, 15));
    };
    await play('c7', 'c6');
    await play('c6', 'd5');
    await play('d5', 'd4');
    const nextButton = document.querySelector<HTMLButtonElement>('#next-phase')!;
    expect(nextButton.textContent).toBe('Next line (2/3)');
    expect(document.querySelector('.phase-step-count')?.textContent).toBe('1/3');
    expect(document.querySelectorAll('.phase-step:nth-child(2) .phase-step-line')[0]?.classList.contains('is-done')).toBe(true);
    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.app-toast')), 2000);
    expect(document.querySelector('.history-notice')).toBeNull();
    expect(document.querySelector('.phase-step-count')?.textContent).toBe('2/3');
    expect(document.querySelectorAll('.phase-step:nth-child(2) .phase-step-line')[1]?.classList.contains('is-current')).toBe(true);
    const notice = document.querySelector('.app-toast')?.textContent ?? '';
    expect(notice).toContain('Line 2 of 3');
    expect(notice).toMatch(/White plays \d+\. .+ instead of /);
    expect(document.querySelector('.analysis-panel')).toBeNull();
    const ground = harness.grounds[harness.grounds.length - 1]!;
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'b4' &&
          shape.dest === 'b5' &&
          shape.brush === 'blue' &&
          shape.label?.text === '2',
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'f5' &&
          shape.dest === 'e5' &&
          shape.brush === 'yellow' &&
          shape.label?.text === '1',
      ),
    ).toBe(true);
  });

  it('steps back through Solve history and returns to the live position with Escape', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    const currentTokens = () =>
      [...document.querySelectorAll<HTMLElement>('.move-tree .move-token.is-current')].map(
        (element) => element.dataset.moveToken,
      );
    ground.config.movable.events.after('c7', 'c6');
    await waitFor(() => Boolean(document.querySelector('[data-move-token="line:0:1"]')));
    const liveFen = currentFen();
    expect(document.querySelector<HTMLButtonElement>('#previous-move')!.disabled).toBe(false);
    expect(document.querySelector<HTMLButtonElement>('#next-move')!.disabled).toBe(true);

    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    await waitFor(() => currentFen() !== liveFen);
    const afterSolverFen = currentFen();
    expect(ground.config.movable.dests.size).toBe(0);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await waitFor(() => currentFen() !== afterSolverFen);
    expect(currentTokens()).toEqual(['blunder']);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await waitFor(() => currentFen() === afterSolverFen);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await waitFor(() => document.querySelector('.history-notice') === null);
    expect(currentFen()).toBe(liveFen);
    expect(ground.config.movable.dests.size).toBeGreaterThan(0);
    expect(currentTokens()).toEqual(['line:0:0']);

    document.querySelector<HTMLButtonElement>('#previous-move')!.click();
    expect(document.querySelector('.history-notice')).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => document.querySelector('.history-notice') === null);
    expect(currentFen()).toBe(liveFen);
    expect(ground.config.movable.dests.size).toBeGreaterThan(0);
  });

  it('cancels and confirms a promotion choice in Solve', async () => {
    await boot('http://localhost:3000/test4');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    const beforePromotionFen = currentFen();

    ground.config.movable.events.after('b7', 'b8');
    await waitFor(() => Boolean(document.querySelector('.promotion-choice')));
    expect(document.querySelectorAll('[data-promotion]')).toHaveLength(4);
    expect(document.activeElement).toBe(document.querySelector('[data-promotion="q"]'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => document.querySelector('.promotion-choice') === null);
    expect(currentFen()).toBe(beforePromotionFen);
    expect(ground.config.movable.dests.size).toBeGreaterThan(0);

    ground.config.movable.events.after('b7', 'b8');
    await waitFor(() => Boolean(document.querySelector('.promotion-choice')));
    document.querySelector<HTMLElement>('.promotion-choice')!.click();
    await waitFor(() => document.querySelector('.promotion-choice') === null);
    expect(currentFen()).toBe(beforePromotionFen);

    ground.config.movable.events.after('b7', 'b8');
    await waitFor(() => Boolean(document.querySelector('.promotion-choice')));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
    await waitFor(
      () =>
        document.querySelector('[data-move-token="line:0:0"]')?.textContent?.includes('b8=Q') ===
        true,
    );
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Save draw',
    );
    expect(document.querySelector('.promotion-choice')).toBeNull();
    const puzzle = testPuzzles.find((item) => item.id === 'test4')!;
    const expected = positionFromFen(puzzle.start.fen);
    applyUci(expected, puzzle.start.blunderUci);
    applyUci(expected, 'b7b8q');
    expect(currentFen()).toBe(makeFen(expected.toSetup()));
  });

  it('promotes a pawn during Prevent and completes the puzzle', async () => {
    await boot('http://localhost:3000/test8');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;

    ground.config.movable.events.after('e4', 'd5');
    await waitFor(() => Boolean(document.querySelector('[data-move-token="line:0:1"]')));
    ground.config.movable.events.after('a1', 'a2');
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Next line (2/2)');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.app-toast')), 2000);

    ground.config.movable.events.after('a1', 'a2');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Save draw',
    );
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.preventive-button')));
    expect(document.querySelector('.phase-content')?.textContent).toContain(
      'Find the move that saves the draw.',
    );

    ground.config.movable.events.after('c2', 'c1');
    await waitFor(() => Boolean(document.querySelector('.promotion-choice')));
    document.querySelector<HTMLButtonElement>('[data-promotion="q"]')!.click();
    await waitFor(() => Boolean(document.querySelector('.summary-actions')));
    expect(document.querySelector('.phase-content')?.textContent).toContain(
      'You solved every branch and found the move that saves the draw.',
    );
    expect(document.querySelector('[data-move-token="preventive"]')?.textContent).toContain(
      'c1=Q',
    );
  });

  it('reveals solutions in place in Assess, Solve, and Prevent', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'I5OkL')!;
    await boot('http://localhost:3000/?puzzle=I5OkL');

    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Assess');
    expect(
      document.querySelector('[data-diagnosis="white-advantage"]')?.classList.contains('is-correct'),
    ).toBe(true);
    expect(document.querySelector('.solution-notice')).toBeNull();
    expect(document.querySelector('#give-up')).toBeNull();

    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-outcome="draw"]')));
    document.querySelector<HTMLButtonElement>('[data-outcome="draw"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));

    const ground = harness.grounds[harness.grounds.length - 1]!;
    const solveFen = currentFen();
    expect(document.querySelector('#give-up')?.textContent).toBe('Show solution');
    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Keep advantage',
    );
    expect(currentFen()).toBe(solveFen);
    expect(document.querySelector('.solution-notice')).toBeNull();
    expect(document.querySelector('.phase-step-count')).toBeTruthy();
    expect(document.querySelector('.preventive-button')).toBeNull();
    expect(document.querySelector('#give-up')).toBeNull();
    expect(document.querySelector('#use-hint')).toBeNull();
    expect(document.querySelector('#next-phase')?.textContent).toBe('Continue to Keep advantage');
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'c2' &&
          shape.dest === 'c1' &&
          shape.brush === 'paleBlue' &&
          shape.label?.text === '=Q',
      ),
    ).toBe(true);
    expect(
      document
        .querySelector('[data-move-token="line:0:0"]')
        ?.classList.contains('is-current'),
    ).toBe(true);
    expect(document.querySelector('[data-move-token="line:1:2"]')).toBeTruthy();
    expect(document.querySelector('[data-move-token="preventive"]')).toBeNull();
    expect(document.querySelector('.preventive-line')).toBeNull();
    expect((await store.getProgress(puzzle.id))?.phase).toBe('tree');
    expect((await store.getProgress(puzzle.id))?.session.solutionRevealed).toBe(true);

    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.preventive-button')));
    expect(document.querySelector('.phase-content')?.textContent).toContain('You now play');
    expect(document.querySelector('.phase-content')?.textContent).toContain(
      'the side that blundered with',
    );
    expect((await store.getProgress(puzzle.id))?.phase).toBe('prophylaxis');
    expect((await store.getProgress(puzzle.id))?.session.solutionRevealed).toBe(false);

    const preventFen = currentFen();
    expect(document.querySelector('.preventive-button')).toBeTruthy();
    expect(document.querySelector('[data-move-token="preventive"]')).toBeNull();
    expect(document.querySelector('#give-up')?.textContent).toBe('Show solution');
    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(() => Boolean(document.querySelector('#finish-puzzle')));
    expect(currentFen()).toBe(preventFen);
    expect(document.querySelector('.solution-notice')).toBeNull();
    expect(document.querySelector('.summary-actions')).toBeNull();
    expect(document.querySelector('#give-up')).toBeNull();
    expect(document.querySelector('#finish-puzzle')?.textContent).toBe('Finish puzzle');
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'e2' &&
          shape.dest === 'd2' &&
          shape.brush === 'paleBlue',
      ),
    ).toBe(true);
    expect(ground.autoShapes.some((shape) => shape.brush === 'red')).toBe(false);
    expect(
      document
        .querySelector('[data-move-token="preventive"]')
        ?.classList.contains('is-current'),
    ).toBe(true);
    expect((await store.getProgress(puzzle.id))?.phase).toBe('prophylaxis');
    expect((await store.getProgress(puzzle.id))?.session.solutionRevealed).toBe(true);

    document.querySelector<HTMLButtonElement>('#finish-puzzle')!.click();
    await waitFor(() => Boolean(document.querySelector('.summary-actions')));
    expect(document.querySelector('#give-up')).toBeNull();
    expect(document.querySelector('#finish-puzzle')).toBeNull();
    expect(document.querySelector('#restart-puzzle')).toBeTruthy();
    const expectedPosition = positionFromFen(puzzle.start.fen);
    applyUci(expectedPosition, puzzle.prophylaxisUci);
    expect(currentFen()).toBe(makeFen(expectedPosition.toSetup()));
    const progress = await store.getProgress(puzzle.id);
    expect(progress?.status).toBe('given-up');
    expect(progress?.phase).toBe('given-up');
    expect(progress?.session.solutionRevealed).toBe(false);
  });

  it('reveals the next Solve move in the current position without skipping ahead', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 2,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    const before = currentFen();
    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Keep advantage',
    );
    expect(currentFen()).toBe(before);
    expect(ground.config.movable.dests.size).toBe(0);
    expect(
      ground.autoShapes.some(
        (shape) =>
          shape.orig === 'c6' && shape.dest === 'd5' && shape.brush === 'paleBlue',
      ),
    ).toBe(true);
    expect(
      ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(false);
    expect(
      document
        .querySelector('[data-move-token="line:0:2"]')
        ?.classList.contains('is-current'),
    ).toBe(true);
    expect(document.querySelector('[data-move-token="line:2:6"]')).toBeTruthy();
    expect(document.querySelector('[data-move-token="preventive"]')).toBeNull();
    expect(document.querySelector('.preventive-line')).toBeNull();
    expect(document.querySelector('#next-phase')?.textContent).toBe('Continue to Keep advantage');

    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.preventive-button')));
    expect((await store.getProgress(puzzle.id))?.phase).toBe('prophylaxis');
    expect((await store.getProgress(puzzle.id))?.session.solvedLines).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('keeps checkmarks and solver colors only for moves played before Show solution', async () => {
    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const store = new IndexedDbProgressStore();
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    const session = {
      ...startTree(answerDiagnosis(createSession(puzzle), puzzle.diagnosis, puzzle.diagnosis)),
      activeLine: 0,
      nextPly: 0,
    };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'tree',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: Date.now(),
      session,
      puzzleFingerprint: puzzleFingerprint(puzzle),
    });
    await boot('http://localhost:3000/?puzzle=Rh3aa');
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('c7', 'c6');
    await waitFor(() => Boolean(document.querySelector('[data-move-token="line:0:1"]')));
    document.querySelector<HTMLButtonElement>('#give-up')!.click();
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Keep advantage',
    );

    expect(
      ground.autoShapes.some(
        (shape) => shape.orig === 'c6' && shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    ).toBe(true);
    expect(
      document.querySelector('[data-move-token="line:0:0"]')?.classList.contains('is-solver'),
    ).toBe(true);
    expect(
      document.querySelector('[data-move-token="line:0:2"]')?.classList.contains('is-solver'),
    ).toBe(false);
    expect(
      document.querySelector('[data-move-token="line:2:2"]')?.classList.contains('is-solver'),
    ).toBe(false);

    document.querySelector<HTMLElement>('[data-move-token="line:0:0"]')!.click();
    await waitFor(() =>
      ground.autoShapes.some(
        (shape) => shape.orig === 'c6' && shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    );
    document.querySelector<HTMLElement>('[data-move-token="line:0:2"]')!.click();
    await waitFor(() =>
      !ground.autoShapes.some(
        (shape) => shape.customSvg?.html === boardGlyphSvg('correct', 0),
      ),
    );

    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.preventive-button')));
    expect(
      document.querySelector('[data-move-token="line:0:0"]')?.classList.contains('is-solver'),
    ).toBe(true);
    expect(
      document.querySelector('[data-move-token="line:0:2"]')?.classList.contains('is-solver'),
    ).toBe(false);
    expect(
      document.querySelector('[data-move-token="line:2:2"]')?.classList.contains('is-solver'),
    ).toBe(false);
  });

  it('restarts a completed puzzle and lets the player complete it again', async () => {
    await seedCompletedPuzzle('VGmF0');
    const puzzle = puzzles.find((item) => item.id === 'VGmF0')!;
    await boot('http://localhost:3000/?puzzle=VGmF0');
    expect(document.querySelector('.completed-count')?.textContent).toBe('1 completed');
    expect(document.querySelector('#restart-puzzle')).toBeTruthy();
    expect(document.querySelector('#give-up')).toBeNull();

    document.querySelector<HTMLButtonElement>('#restart-puzzle')!.click();
    await waitFor(() => Boolean(document.querySelector('[data-diagnosis="balanced"]')));
    expect(document.querySelector('.summary-actions')).toBeNull();
    expect(document.querySelector('#restart-puzzle')).toBeNull();
    expect(document.querySelector('#give-up')).toBeTruthy();
    expect(currentFen()).toBe(puzzle.start.fen);
    expect(document.querySelector('.completed-count')?.textContent).toBe('1 completed');

    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('e7', 'b4');
    await waitFor(
      () => document.querySelector('#next-phase')?.textContent === 'Continue to Save draw',
    );
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.preventive-button')));
    ground.config.movable.events.after('f1', 'b5');
    await waitFor(() => Boolean(document.querySelector('.summary-actions')));
    expect(document.querySelector('.phase-content')?.textContent).toContain(
      'You found the move that saves the draw.',
    );
    expect(document.querySelector('#give-up')).toBeNull();
    expect(document.querySelector('.completed-count')?.textContent).toBe('1 completed');

    const { IndexedDbProgressStore } = await import('../src/storage/progress-store');
    const progress = await new IndexedDbProgressStore().getProgress(puzzle.id);
    expect(progress?.status).toBe('completed');
    expect(progress?.phase).toBe('complete');
    expect(progress?.session.solvedLines).toEqual([true]);
    expect(progress?.session.activeLine).toBeNull();
  });

  it('shows failed move feedback inline near the retry button', async () => {
    await boot('http://localhost:3000/?puzzle=VGmF0');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="balanced"]')!.click();
    await waitFor(() => document.querySelector('#next-phase')?.textContent === 'Continue to Solve');
    document.querySelector<HTMLButtonElement>('#next-phase')!.click();
    await waitFor(() => Boolean(document.querySelector('.phase-step-count')));
    const ground = harness.grounds[harness.grounds.length - 1]!;
    ground.config.movable.events.after('a7', 'a6');
    await waitFor(() => Boolean(document.querySelector('#retry-move')));
    const feedback = document.querySelector<HTMLElement>('.inline-feedback');
    expect(feedback?.textContent).toBe('That move is not part of the solution.');
    expect(document.querySelector('.app-toast')).toBeNull();
    document.querySelector<HTMLButtonElement>('#retry-move')!.click();
    await waitFor(() => document.querySelector('.inline-feedback') === null);
  });

  it('shows incorrect assessment feedback inline under the instruction', async () => {
    await boot('http://localhost:3000/?puzzle=VGmF0');
    document.querySelector<HTMLButtonElement>('[data-diagnosis="white-advantage"]')!.click();
    await waitFor(() => Boolean(document.querySelector('.inline-feedback')));
    expect(document.querySelector('.inline-feedback')?.textContent).toBe(
      "Incorrect. Correct answer: It's equal.",
    );
    expect(document.querySelector('.app-toast')).toBeNull();
  });

  it('shows puzzle themes in the puzzle meta card after completion', async () => {
    const puzzle = puzzles.find((item) => item.id === 'VGmF0')!;
    await seedCompletedPuzzle('VGmF0');
    await boot('http://localhost:3000/?puzzle=VGmF0');
    const themes = document.querySelector<HTMLElement>('.meta-card .puzzle-themes');
    expect(themes).toBeTruthy();
    for (const theme of puzzle.themes) {
      expect(themes?.textContent).toContain(theme);
    }
  });

  it('renders the theme selector with dynamic counts and OR/AND matching', async () => {
    localStorage.clear();
    await boot('http://localhost:3000/?select=themes');
    await waitFor(() => Boolean(document.querySelector('.selector-layout')));
    expect(document.querySelector('.topbar-title')?.textContent).toBe('Puzzle selector');
    expect(document.querySelectorAll('.theme-group')).toHaveLength(9);

    const baseFilters = defaultPuzzleFilters();
    const allCount = filterPuzzles(puzzles, baseFilters, new Set()).length;
    expect(document.querySelector('#selector-count')?.textContent).toBe(String(allCount));

    const checkmates = [
      ...document.querySelectorAll<HTMLButtonElement>('.theme-option[data-theme="checkmate"]'),
    ];
    expect(checkmates).toHaveLength(2);
    checkmates[0]!.click();
    expect(checkmates.every((button) => button.classList.contains('is-selected'))).toBe(true);
    expect(checkmates[0]!.querySelector('.theme-count')?.textContent).toBe(
      checkmates[1]!.querySelector('.theme-count')?.textContent,
    );
    checkmates[0]!.click();
    expect(checkmates.every((button) => !button.classList.contains('is-selected'))).toBe(true);

    const forkButton = document.querySelector<HTMLButtonElement>(
      '.theme-option[data-theme="fork"]',
    )!;
    const forkCount = filterPuzzles(
      puzzles,
      { ...baseFilters, themes: ['fork'], themeMode: 'or' },
      new Set(),
    ).length;
    expect(forkButton.querySelector('.theme-count')?.textContent).toBe(String(forkCount));
    forkButton.click();
    expect(forkButton.classList.contains('is-selected')).toBe(true);
    expect(document.querySelector('#selector-count')?.textContent).toBe(String(forkCount));

    document.querySelector<HTMLButtonElement>('[data-theme-mode="and"]')!.click();
    const pinButton = document.querySelector<HTMLButtonElement>(
      '.theme-option[data-theme="pin"]',
    )!;
    const forkAndPinCount = filterPuzzles(
      puzzles,
      { ...baseFilters, themes: ['fork', 'pin'], themeMode: 'and' },
      new Set(),
    ).length;
    expect(pinButton.querySelector('.theme-count')?.textContent).toBe(String(forkAndPinCount));
    pinButton.click();
    expect(document.querySelector('#selector-count')?.textContent).toBe(String(forkAndPinCount));
    const zeroButton = [...document.querySelectorAll<HTMLButtonElement>('.theme-option')].find(
      (button) =>
        button.dataset.theme !== 'fork' &&
        button.dataset.theme !== 'pin' &&
        button.querySelector('.theme-count')?.textContent === '0',
    );
    if (zeroButton) {
      expect(zeroButton.disabled).toBe(true);
      expect(zeroButton.classList.contains('is-disabled')).toBe(true);
    }

    const minInput = document.querySelector<HTMLInputElement>('#rating-min')!;
    const maxInput = document.querySelector<HTMLInputElement>('#rating-max')!;
    minInput.value = '2600';
    maxInput.value = '800';
    minInput.dispatchEvent(new Event('input', { bubbles: true }));
    maxInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.querySelector('#selector-count')?.textContent).toBe('0');
    expect(document.querySelector<HTMLButtonElement>('#start-selected-set')!.disabled).toBe(true);
    expect(document.querySelector<HTMLElement>('#selector-empty')?.hidden).toBe(false);
  });

  it('saves a custom set and starts training from the selected set', async () => {
    localStorage.clear();
    await boot('http://localhost:3000/?select=themes');
    await waitFor(() => Boolean(document.querySelector('.selector-layout')));
    document.querySelector<HTMLButtonElement>('.theme-option[data-theme="fork"]')!.click();
    const nameInput = document.querySelector<HTMLInputElement>('#custom-set-name')!;
    nameInput.value = 'Fork set';
    document.querySelector<HTMLButtonElement>('#save-custom-set')!.click();
    expect(document.querySelector('#custom-sets')?.textContent).toContain('Fork set');
    expect(localStorage.getItem('puzzlo.customSets')).toContain('Fork set');
    const savedItem = document.querySelector('.custom-set-item');
    const pinButton = document.querySelector<HTMLButtonElement>(
      '.theme-option[data-theme="pin"]',
    )!;
    pinButton.click();
    pinButton.click();
    expect(document.querySelector('.custom-set-item')).toBe(savedItem);

    document.querySelector<HTMLButtonElement>('#start-selected-set')!.click();
    await waitFor(() => Boolean(document.querySelector('.workbench')));
    const selectedId = new URLSearchParams(window.location.search).get('puzzle');
    const selected = puzzles.find((puzzle) => puzzle.id === selectedId);
    expect(selected?.themes).toContain('fork');
  });
});
