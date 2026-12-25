import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { parseUciAnalysis, type EngineAnalysis } from './evaluation';

interface Waiter {
  matches: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export class UciEngine {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiters: Waiter[] = [];
  private analysisLines: string[] | undefined;
  private stderr = '';

  constructor(executablePath: string) {
    this.child = spawn(executablePath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.handleLine(line));
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-2_000);
    });
    this.child.on('error', (error: Error) => this.rejectWaiters(error));
    this.child.on('exit', (code, signal) => {
      this.rejectWaiters(
        new Error(
          `Stockfish exited (code ${code ?? 'none'}, signal ${signal ?? 'none'}). ${this.stderr.trim()}`,
        ),
      );
    });
  }

  async initialize(): Promise<void> {
    const uciReady = this.waitFor((line) => line === 'uciok', 'UCI initialization');
    this.write('uci\n');
    await uciReady;

    this.write('setoption name Threads value 1\n');
    this.write('setoption name Hash value 128\n');
    await this.ready();
  }

  async analyze(fen: string, depth: number): Promise<EngineAnalysis> {
    const sideToMove = fen.split(' ')[1];
    if (sideToMove !== 'w' && sideToMove !== 'b') {
      throw new Error(`Invalid side to move in FEN: ${fen}`);
    }

    const ready = this.waitFor((line) => line === 'readyok', 'engine readiness');
    this.write('ucinewgame\nisready\n');
    await ready;

    const lines: string[] = [];
    this.analysisLines = lines;
    try {
      const bestMove = this.waitFor((line) => line.startsWith('bestmove '), 'position analysis');
      this.write(`position fen ${fen}\ngo depth ${depth}\n`);
      const bestMoveLine = await bestMove;
      return parseUciAnalysis(lines, sideToMove, bestMoveLine);
    } finally {
      this.analysisLines = undefined;
    }
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => this.child.once('exit', () => resolve()));
    this.child.stdin.end('quit\n');
    const timeout = setTimeout(() => this.child.kill(), 2_000);
    await exited;
    clearTimeout(timeout);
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

  private waitFor(matches: (line: string) => boolean, operation: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        matches,
        resolve,
        reject,
        timeout: setTimeout(() => {
          this.removeWaiter(waiter);
          reject(new Error(`Timed out waiting for Stockfish ${operation}.`));
        }, 30_000),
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
