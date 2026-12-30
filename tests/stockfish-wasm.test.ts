import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StockfishAnalysis, parseStockfishInfo } from '../src/engine/stockfish-wasm';

class FakeWorker {
  static instances: FakeWorker[] = [];
  readonly messages: string[] = [];
  private readonly listeners = new Map<string, Array<(event: { data?: unknown }) => void>>();

  constructor(readonly url: string) {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  postMessage(message: string): void {
    this.messages.push(message);
  }

  terminate(): void {}

  emit(data: string): void {
    for (const listener of this.listeners.get('message') ?? []) listener({ data });
  }
}

describe('Stockfish WASM worker lifecycle', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('waits for readyok before starting a search and queues deeper search after stop', () => {
    const events: string[] = [];
    const engine = new StockfishAnalysis({
      onStart: (fen) => events.push(`start:${fen}`),
      onInfo: () => {},
      onDone: (fen, best) => events.push(`done:${fen}:${best ?? ''}`),
      onError: (message) => events.push(`error:${message}`),
    });

    engine.analyze('fen-a', 16);
    const worker = FakeWorker.instances[0]!;
    expect(worker.messages).toEqual(['uci', 'setoption name MultiPV value 3', 'isready']);
    expect(worker.messages.some((message) => message.startsWith('go '))).toBe(false);

    worker.emit('readyok');
    expect(worker.messages).toContain('position fen fen-a');
    expect(worker.messages).toContain('go depth 16');
    expect(events).toEqual(['start:fen-a']);

    engine.analyze('fen-a', 'infinite');
    expect(worker.messages.filter((message) => message === 'stop')).toHaveLength(1);
    expect(worker.messages).not.toContain('go infinite');

    worker.emit('bestmove e2e4');
    expect(worker.messages).toContain('go infinite');
    expect(events).toEqual(['start:fen-a', 'done:fen-a:e2e4', 'start:fen-a']);
  });

  it('supports time-limited searches and ignores duplicate weaker requests for the same FEN', () => {
    const events: string[] = [];
    const engine = new StockfishAnalysis({
      onStart: (fen) => events.push(`start:${fen}`),
      onInfo: () => {},
      onDone: (fen, best) => events.push(`done:${fen}:${best ?? ''}`),
      onError: (message) => events.push(`error:${message}`),
    });

    engine.analyze('fen-a', { movetimeMs: 5000 });
    const worker = FakeWorker.instances[0]!;
    worker.emit('readyok');
    expect(worker.messages).toContain('go movetime 5000');

    engine.analyze('fen-a', { movetimeMs: 5000 });
    expect(worker.messages.filter((message) => message === 'stop')).toHaveLength(0);
    expect(events).toEqual(['start:fen-a']);

    engine.analyze('fen-b', { movetimeMs: 5000 });
    expect(worker.messages.filter((message) => message === 'stop')).toHaveLength(1);
    worker.emit('bestmove e2e4');
    expect(worker.messages).toContain('position fen fen-b');
    expect(events).toEqual(['start:fen-a', 'done:fen-a:e2e4', 'start:fen-b']);
  });
});

describe('Stockfish WASM info parsing', () => {
  it('parses depth, score and principal variation for multipv 1', () => {
    expect(
      parseStockfishInfo(
        'info depth 14 seldepth 18 multipv 1 score cp 45 nodes 1000 pv e2e4 e7e5 g1f3',
        'fen',
      ),
    ).toEqual({
      fen: 'fen',
      depth: 14,
      multipv: 1,
      scoreType: 'cp',
      scoreValue: 45,
      pv: ['e2e4', 'e7e5', 'g1f3'],
    });
  });

  it('parses additional multipv lines and ignores bound scores', () => {
    expect(
      parseStockfishInfo('info depth 8 multipv 2 score cp 10 pv d2d4', 'fen'),
    ).toMatchObject({ multipv: 2, scoreValue: 10, pv: ['d2d4'] });
    expect(
      parseStockfishInfo(
        'info depth 8 multipv 1 score cp 10 lowerbound pv d2d4',
        'fen',
      ),
    ).toBeUndefined();
  });

  it('parses mate scores', () => {
    expect(
      parseStockfishInfo(
        'info depth 12 multipv 1 score mate -3 nodes 500 pv h7h8',
        'fen',
      ),
    ).toMatchObject({ scoreType: 'mate', scoreValue: -3, pv: ['h7h8'] });
  });
});
