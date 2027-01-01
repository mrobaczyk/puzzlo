import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { makeFen } from 'chessops/fen';
import { positionFromFen, applyUci } from '../../src/chess/position';
import type { LichessPuzzleRow } from './types';

export function parseLichessRow(line: string): LichessPuzzleRow | undefined {
  const fields = line.split(',', 9);
  if (fields.length < 9) return undefined;
  const id = fields[0]?.trim();
  const fen = fields[1]?.trim();
  const moves = fields[2]?.trim().split(/\s+/).filter(Boolean) ?? [];
  const rating = Number(fields[3]);
  const ratingDeviation = Number(fields[4]);
  const popularity = Number(fields[5]);
  const nbPlays = Number(fields[6]);
  const themes = fields[7]?.trim().split(/\s+/).filter(Boolean) ?? [];
  const gameUrl = fields[8]?.trim();
  if (!id || !fen || !gameUrl || moves.length === 0) return undefined;
  if (
    !Number.isFinite(rating) ||
    !Number.isFinite(ratingDeviation) ||
    !Number.isFinite(popularity) ||
    !Number.isFinite(nbPlays)
  ) {
    return undefined;
  }
  return {
    id,
    fen,
    moves,
    rating,
    ratingDeviation,
    popularity,
    nbPlays,
    themes,
    gameUrl,
  };
}

export async function* readLichessDb(path: string): AsyncGenerator<LichessPuzzleRow> {
  const stream = createReadStream(path).pipe(createZstdDecompress());
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let headerSeen = false;
  for await (const line of lines) {
    if (!headerSeen) {
      headerSeen = true;
      // Header is skipped; the first row follows it.
      continue;
    }
    if (!line.trim()) continue;
    const row = parseLichessRow(line);
    if (row) yield row;
  }
}

export function hasLegalPrefix(row: LichessPuzzleRow): boolean {
  try {
    const position = positionFromFen(row.fen);
    for (const move of row.moves) applyUci(position, move);
    return makeFen(position.toSetup()).length > 0;
  } catch {
    return false;
  }
}

export async function forEachLichessRow(
  path: string,
  callback: (row: LichessPuzzleRow) => void,
): Promise<void> {
  for await (const row of readLichessDb(path)) callback(row);
}
