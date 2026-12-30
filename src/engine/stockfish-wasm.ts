export interface StockfishInfo {
  fen: string;
  depth: number;
  multipv: number;
  scoreType: 'cp' | 'mate';
  scoreValue: number;
  pv: string[];
}

export interface StockfishCallbacks {
  onStart: (fen: string) => void;
  onInfo: (info: StockfishInfo) => void;
  onDone: (fen: string, bestMove?: string) => void;
  onError: (message: string) => void;
}

export function parseStockfishInfo(line: string, fen: string): StockfishInfo | undefined {
  const depthMatch = /^info\s+depth\s+(\d+)\b/.exec(line);
  if (!depthMatch) return undefined;
  const multipvMatch = /\bmultipv\s+(\d+)\b/.exec(line);
  if (/\b(lowerbound|upperbound)\b/.test(line)) return undefined;
  const scoreMatch = /\bscore\s+(cp|mate)\s+(-?\d+)\b/.exec(line);
  const pvMatch = /\bpv\s+(.+)$/.exec(line);
  if (!scoreMatch || !pvMatch) return undefined;
  const pv = pvMatch[1]!.trim().split(/\s+/).filter(Boolean);
  if (pv.length === 0) return undefined;
  return {
    fen,
    depth: Number(depthMatch[1]),
    multipv: Number(multipvMatch?.[1] ?? 1),
    scoreType: scoreMatch[1] as 'cp' | 'mate',
    scoreValue: Number(scoreMatch[2]),
    pv,
  };
}

export type AnalysisLimit = number | 'infinite' | { movetimeMs: number };

interface AnalysisRequest {
  fen: string;
  limit: AnalysisLimit;
}

function requestIsCoveredBy(request: AnalysisLimit, current: AnalysisLimit): boolean {
  if (current === 'infinite') return true;
  if (request === 'infinite') return false;
  if (typeof request === 'number' && typeof current === 'number') {
    return request <= current;
  }
  if (typeof request === 'object' && typeof current === 'object') {
    return request.movetimeMs <= current.movetimeMs;
  }
  return false;
}

function goCommand(limit: AnalysisLimit): string {
  if (limit === 'infinite') return 'go infinite';
  if (typeof limit === 'number') return `go depth ${limit}`;
  return `go movetime ${limit.movetimeMs}`;
}

export class StockfishAnalysis {
  private worker: Worker | undefined;
  private ready = false;
  private searching = false;
  private stopping = false;
  private pendingRequest: AnalysisRequest | undefined;
  private currentFen: string | undefined;
  private currentLimit: AnalysisLimit = 0;

  constructor(private readonly callbacks: StockfishCallbacks) {}

  analyze(fen: string, limit: AnalysisLimit = { movetimeMs: 5000 }): void {
    const request: AnalysisRequest = { fen, limit };
    this.ensureWorker();
    if (this.searching) {
      if (
        this.currentFen === fen &&
        requestIsCoveredBy(limit, this.currentLimit) &&
        !this.stopping
      ) {
        this.pendingRequest = undefined;
        return;
      }
      this.pendingRequest = request;
      if (!this.stopping) {
        this.stopping = true;
        this.worker?.postMessage('stop');
      }
      return;
    }
    this.pendingRequest = request;
    if (this.ready) this.startPending();
  }

  stop(): void {
    this.pendingRequest = undefined;
    if (this.searching && !this.stopping) {
      this.stopping = true;
      this.worker?.postMessage('stop');
    }
  }

  dispose(): void {
    this.pendingRequest = undefined;
    this.ready = false;
    this.searching = false;
    this.stopping = false;
    this.currentFen = undefined;
    this.currentLimit = 0;
    this.worker?.terminate();
    this.worker = undefined;
  }

  private ensureWorker(): void {
    if (this.worker) return;
    const url = `${import.meta.env.BASE_URL}stockfish/stockfish.wasm.js`;
    const worker = new Worker(url);
    this.worker = worker;
    worker.addEventListener('message', (event) => this.handleMessage(String(event.data)));
    worker.addEventListener('error', (event) => {
      this.callbacks.onError(event.message || 'Could not load Stockfish');
    });
    worker.postMessage('uci');
    worker.postMessage('setoption name MultiPV value 3');
    worker.postMessage('isready');
  }

  private startPending(): void {
    if (!this.pendingRequest || !this.worker) return;
    const request = this.pendingRequest;
    this.pendingRequest = undefined;
    this.currentFen = request.fen;
    this.currentLimit = request.limit;
    this.searching = true;
    this.stopping = false;
    this.callbacks.onStart(request.fen);
    this.worker.postMessage(`position fen ${request.fen}`);
    this.worker.postMessage(goCommand(request.limit));
  }

  private handleMessage(line: string): void {
    if (line === 'readyok') {
      this.ready = true;
      if (!this.searching && this.pendingRequest) this.startPending();
      return;
    }
    if (line.startsWith('info ')) {
      if (!this.currentFen) return;
      const info = parseStockfishInfo(line, this.currentFen);
      if (info) this.callbacks.onInfo(info);
      return;
    }
    if (!line.startsWith('bestmove ')) return;
    const best = /^bestmove\s+(\S+)/.exec(line)?.[1];
    const finishedFen = this.currentFen;
    this.searching = false;
    this.stopping = false;
    this.currentFen = undefined;
    this.currentLimit = 0;
    if (finishedFen) {
      this.callbacks.onDone(finishedFen, best && best !== '(none)' ? best : undefined);
    }
    if (this.pendingRequest !== undefined) this.startPending();
  }
}
