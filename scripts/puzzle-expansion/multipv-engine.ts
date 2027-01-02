import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { EngineLimit, MultiPvAnalysis, PvLine } from './types';

export interface MultiPvEngineOptions {
  path: string;
  threads?: number;
  hashMb?: number;
  limit: EngineLimit;
  multipv: number;
  timeoutMs?: number;
}

interface Waiter {
  matches: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

function scoreToCp(scoreType: string, value: number): { cp: number; mateIn?: number } {
  if (scoreType === 'mate') {
    return { cp: Math.sign(value) * (100_000 - Math.abs(value)), mateIn: value };
  }
  return { cp: value };
}

export function parseMultiPvInfo(lines: readonly string[], fen: string): PvLine[] {
  const byMulti = new Map<number, { depth: number; line: PvLine }>();
  for (const line of lines) {
    if (!line.startsWith('info ')) continue;
    if (/\b(?:lowerbound|upperbound)\b/.test(line)) continue;
    const depthMatch = /\bdepth (\d+)\b/.exec(line);
    const scoreMatch = /\bscore (cp|mate) (-?\d+)\b/.exec(line);
    const pvMatch = /\bpv (.+)$/.exec(line);
    if (!depthMatch || !scoreMatch || !pvMatch) continue;
    const multiMatch = /\bmultipv (\d+)\b/.exec(line);
    const multipv = multiMatch ? Number(multiMatch[1]) : 1;
    const depth = Number(depthMatch[1]);
    const { cp, mateIn } = scoreToCp(scoreMatch[1]!, Number(scoreMatch[2]));
    const pv = pvMatch[1]!.trim().split(/\s+/).filter(Boolean);
    if (pv.length === 0) continue;
    const existing = byMulti.get(multipv);
    if (existing && existing.depth > depth) continue;
    byMulti.set(multipv, {
      depth,
      line: {
        move: pv[0]!,
        scoreForMoverCp: cp,
        ...(mateIn !== undefined ? { mateIn } : {}),
        pv,
      },
    });
  }
  return [...byMulti.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, entry]) => entry.line);
}

function limitCommand(limit: EngineLimit): string {
  return limit.kind === 'depth' ? `go depth ${limit.depth}` : `go movetime ${limit.movetimeMs}`;
}

export class MultiPvEngine {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiters: Waiter[] = [];
  private readonly threads: number;
  private readonly hashMb: number;
  private readonly limit: EngineLimit;
  private readonly multipv: number;
  private engineName = 'Stockfish';
  private analysisLines: string[] | undefined;
  private stderr = '';
  private initialized = false;
  private closed = false;
  private initPromise: Promise<void> | undefined;

  constructor(private readonly options: MultiPvEngineOptions) {
    this.threads = options.threads ?? 1;
    this.hashMb = options.hashMb ?? 128;
    this.limit = options.limit;
    this.multipv = options.multipv;
    this.child = spawn(options.path, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.handleLine(line));
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-2000);
    });
    this.child.on('error', (error: Error) => this.rejectWaiters(error));
    this.child.on('exit', (code, signal) => {
      if (this.closed) return;
      this.rejectWaiters(
        new Error(
          `Stockfish exited (code ${code ?? 'none'}, signal ${signal ?? 'none'}). ${this.stderr.trim()}`,
        ),
      );
    });
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      this.write('uci\n');
      await this.waitFor((line) => {
        if (line.startsWith('id name ')) this.engineName = line.slice('id name '.length).trim();
        return line === 'uciok';
      }, 'UCI initialization');
      this.write(`setoption name Threads value ${this.threads}\n`);
      this.write(`setoption name Hash value ${this.hashMb}\n`);
      this.write(`setoption name MultiPV value ${this.multipv}\n`);
      await this.ready();
      this.initialized = true;
    })();
    return this.initPromise;
  }

  async analyze(fen: string): Promise<MultiPvAnalysis> {
    await this.initialize();
    await this.resetPosition();
    const lines: string[] = [];
    this.analysisLines = lines;
    try {
      const bestMove = this.waitFor(
        (line) => line.startsWith('bestmove '),
        'position analysis',
        this.options.timeoutMs ?? 90_000,
      );
      this.write(`position fen ${fen}\n`);
      this.write(`${limitCommand(this.limit)}\n`);
      await bestMove;
      const pvs = parseMultiPvInfo(lines, fen);
      if (pvs.length === 0) {
        throw new Error(`Stockfish returned no PV lines for ${fen}`);
      }
      const maxDepth = Math.max(
        ...lines
          .map((line) => /\bdepth (\d+)\b/.exec(line)?.[1])
          .filter((value): value is string => value !== undefined)
          .map(Number),
        this.limit.kind === 'depth' ? this.limit.depth : 0,
      );
      return { fen, depth: maxDepth, pvs };
    } finally {
      this.analysisLines = undefined;
    }
  }

  async analyzeCached(
    fen: string,
    cache: Map<string, Promise<MultiPvAnalysis>>,
  ): Promise<MultiPvAnalysis> {
    const key = `${fen}|${this.multipv}|${JSON.stringify(this.limit)}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = this.analyze(fen);
      cache.set(key, pending);
    }
    return pending;
  }

  describeEngine() {
    return {
      name: this.engineName,
      options: {
        threads: this.threads,
        hashMb: this.hashMb,
        multipv: this.multipv,
        limit: this.limit,
      },
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const exited = this.child.exitCode !== null || this.child.signalCode !== null;
    if (!exited) {
      const done = new Promise<void>((resolve) => this.child.once('exit', () => resolve()));
      try {
        this.write('quit\n');
      } catch {
        this.child.kill();
      }
      const timer = setTimeout(() => this.child.kill(), 2000);
      await done;
      clearTimeout(timer);
    }
    this.rejectWaiters(new Error('Stockfish engine closed.'));
  }

  private async resetPosition(): Promise<void> {
    this.write('ucinewgame\n');
    await this.ready();
  }

  private async ready(): Promise<void> {
    const ready = this.waitFor((line) => line === 'readyok', 'engine readiness');
    this.write('isready\n');
    await ready;
  }

  private write(command: string): void {
    if (this.child.stdin.destroyed) throw new Error('Stockfish input stream is closed.');
    this.child.stdin.write(command);
  }

  private waitFor(
    matches: (line: string) => boolean,
    operation: string,
    timeoutMs = 30_000,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        matches,
        resolve,
        reject,
        timeout: setTimeout(() => {
          this.removeWaiter(waiter);
          reject(new Error(`Timed out waiting for Stockfish ${operation}.`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  private handleLine(line: string): void {
    this.analysisLines?.push(line);
    const index = this.waiters.findIndex((waiter) => waiter.matches(line));
    if (index < 0) return;
    const [waiter] = this.waiters.splice(index, 1);
    if (!waiter) return;
    clearTimeout(waiter.timeout);
    waiter.resolve(line);
  }

  private rejectWaiters(error: Error): void {
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timeout);
      waiter.reject(error);
    }
  }

  private removeWaiter(waiter: Waiter): void {
    const index = this.waiters.indexOf(waiter);
    if (index >= 0) this.waiters.splice(index, 1);
  }
}
