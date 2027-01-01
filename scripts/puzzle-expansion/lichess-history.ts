import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeFen } from 'chessops/fen';
import { parsePgn, startingPosition } from 'chessops/pgn';
import { parseSan } from 'chessops/san';
import { makeUci } from 'chessops/util';

export interface HistoryFetchResult {
  historyUci: string[];
  sourceGameUrl: string;
}

export interface LichessHistoryResolverOptions {
  cacheDir: string;
  fetchImpl?: typeof fetch;
  delayMs?: number;
}

export function gameIdFromUrl(url: string): string | undefined {
  const match = /lichess\.org\/(?:game\/)?([A-Za-z0-9]{8})(?:[/#?]|$)/.exec(url);
  return match?.[1];
}

export function sourceUrlForGame(gameUrl: string): string | undefined {
  const gameId = gameIdFromUrl(gameUrl);
  if (!gameId) return undefined;
  const plyMatch = /#(\d+)/.exec(gameUrl);
  const ply = plyMatch ? Number(plyMatch[1]) : undefined;
  const sourcePly = ply !== undefined && Number.isFinite(ply) ? Math.max(0, ply - 1) : undefined;
  return sourcePly === undefined
    ? `https://lichess.org/${gameId}`
    : `https://lichess.org/${gameId}#${sourcePly}`;
}

export function historyUciFromPgn(pgn: string, startFen: string): string[] | undefined {
  const games = parsePgn(pgn);
  if (games.length === 0) return undefined;
  const game = games[0]!;
  const initial = startingPosition(game.headers);
  if (!initial.isOk) return undefined;
  const position = initial.unwrap();
  const history: string[] = [];
  if (makeFen(position.toSetup()) === startFen) return history;
  for (const node of game.moves.mainline()) {
    const move = parseSan(position, node.san);
    if (!move) return undefined;
    position.play(move);
    history.push(makeUci(move));
    if (makeFen(position.toSetup()) === startFen) return history;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LichessHistoryResolver {
  private readonly cacheDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly delayMs: number;
  private readonly inFlight = new Map<string, Promise<string | undefined>>();
  private lastRequestAt = 0;
  private requestGate = Promise.resolve();

  constructor(options: LichessHistoryResolverOptions) {
    this.cacheDir = options.cacheDir;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.delayMs = options.delayMs ?? 1000;
  }

  async resolve(gameUrl: string, startFen: string): Promise<HistoryFetchResult | undefined> {
    const gameId = gameIdFromUrl(gameUrl);
    if (!gameId) return undefined;
    const sourceGameUrl = sourceUrlForGame(gameUrl);
    if (!sourceGameUrl) return undefined;
    const pgn = await this.loadPgn(gameId);
    if (!pgn) return undefined;
    const historyUci = historyUciFromPgn(pgn, startFen);
    if (!historyUci) return undefined;
    return { historyUci, sourceGameUrl };
  }

  private async loadPgn(gameId: string): Promise<string | undefined> {
    const existing = this.inFlight.get(gameId);
    if (existing) return existing;
    const pending = this.loadPgnUncached(gameId);
    this.inFlight.set(gameId, pending);
    try {
      return await pending;
    } finally {
      this.inFlight.delete(gameId);
    }
  }

  private async loadPgnUncached(gameId: string): Promise<string | undefined> {
    await mkdir(this.cacheDir, { recursive: true });
    const cachePath = join(this.cacheDir, `${gameId}.pgn`);
    try {
      return await readFile(cachePath, 'utf8');
    } catch {
      // Cache miss: fetch below.
    }

    const url = `https://lichess.org/game/export/${gameId}.pgn?evals=false&clocks=false&literate=false`;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await this.waitForRequestSlot();
      try {
        const response = await this.fetchImpl(url, {
          headers: { Accept: 'application/x-chess-pgn' },
        });
        if (response.ok) {
          const pgn = await response.text();
          await writeFile(cachePath, pgn, 'utf8');
          return pgn;
        }
        if (response.status === 404) return undefined;
        if (response.status !== 429 && response.status < 500) return undefined;
      } catch {
        // Retry network errors with backoff.
      }
      await sleep(1000 * attempt);
    }
    return undefined;
  }

  private async waitForRequestSlot(): Promise<void> {
    const previous = this.requestGate;
    let release!: () => void;
    this.requestGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.delayMs) await sleep(this.delayMs - elapsed);
    this.lastRequestAt = Date.now();
    release();
  }
}
