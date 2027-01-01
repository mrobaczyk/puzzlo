import { isGenericOnly, normalizeTheme } from './themes';
import { hasLegalPrefix, parseLichessRow } from './lichess-db';
import type { CandidateRow, LichessPuzzleRow } from './types';

export interface SelectionOptions {
  quotaPerTheme: number;
  genericQuota: number;
  ratingMin: number;
  ratingMax: number;
  maxLineLength?: number;
  maxRatingDeviation?: number;
  themeNames?: readonly string[];
  unlimitedThemes?: readonly string[];
}

export interface SelectionResult {
  candidates: CandidateRow[];
  themeCounts: Record<string, number>;
}

class MinHeap<T> {
  private readonly items: T[] = [];
  constructor(
    private readonly compare: (left: T, right: T) => number,
    private readonly capacity: number,
  ) {}

  get size(): number {
    return this.items.length;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  push(item: T): void {
    if (this.capacity <= 0) return;
    if (this.items.length < this.capacity) {
      this.items.push(item);
      this.up(this.items.length - 1);
      return;
    }
    if (this.compare(item, this.items[0]!) <= 0) return;
    this.items[0] = item;
    this.down(0);
  }

  values(): T[] {
    return [...this.items];
  }

  private up(index: number): void {
    let current = index;
    while (current > 0) {
      const parent = (current - 1) >> 1;
      if (this.compare(this.items[current]!, this.items[parent]!) >= 0) break;
      [this.items[current], this.items[parent]] = [this.items[parent]!, this.items[current]!];
      current = parent;
    }
  }

  private down(index: number): void {
    let current = index;
    for (;;) {
      const left = current * 2 + 1;
      const right = left + 1;
      let smallest = current;
      if (left < this.items.length && this.compare(this.items[left]!, this.items[smallest]!) < 0) {
        smallest = left;
      }
      if (right < this.items.length && this.compare(this.items[right]!, this.items[smallest]!) < 0) {
        smallest = right;
      }
      if (smallest === current) break;
      [this.items[current], this.items[smallest]] = [this.items[smallest]!, this.items[current]!];
      current = smallest;
    }
  }
}

export function qualityScore(row: LichessPuzzleRow): number {
  return row.popularity * 100 + Math.log1p(row.nbPlays) * 10 - row.ratingDeviation * 0.5;
}

const RATING_BANDS: ReadonlyArray<[number, number]> = [
  [800, 1199],
  [1200, 1599],
  [1600, 1999],
  [2000, 2600],
];

function ratingBandIndex(rating: number): number {
  for (let i = 0; i < RATING_BANDS.length; i++) {
    const [min, max] = RATING_BANDS[i]!;
    if (rating >= min && rating <= max) return i;
  }
  return -1;
}

interface HeapEntry {
  row: LichessPuzzleRow;
  score: number;
}

export async function selectCandidates(
  rows: Iterable<LichessPuzzleRow> | AsyncIterable<LichessPuzzleRow>,
  options: SelectionOptions,
): Promise<SelectionResult> {
  const ratingMin = options.ratingMin;
  const ratingMax = options.ratingMax;
  const maxLineLength = options.maxLineLength ?? 15;
  const maxRatingDeviation = options.maxRatingDeviation ?? 150;

  const unlimitedThemes = new Set(options.unlimitedThemes ?? []);
  const unlimitedSelected = new Map<string, LichessPuzzleRow>();
  const heaps = new Map<string, Array<MinHeap<HeapEntry> | undefined>>();
  const genericHeaps: Array<MinHeap<HeapEntry> | undefined> = Array.from(
    { length: RATING_BANDS.length },
    () => undefined,
  );
  const makeHeaps = () => Array.from({ length: RATING_BANDS.length }, () => undefined);
  const compareEntries = (left: HeapEntry, right: HeapEntry) =>
    left.score - right.score || left.row.id.localeCompare(right.row.id);
  const perBandQuota = (quota: number) => Math.max(1, Math.ceil(quota / RATING_BANDS.length));
  const themeBandQuota = perBandQuota(options.quotaPerTheme);
  const genericBandQuota = perBandQuota(options.genericQuota);

  const maybeLegalCache = new Map<string, boolean>();
  const isLegal = (row: LichessPuzzleRow): boolean => {
    const cached = maybeLegalCache.get(row.id);
    if (cached !== undefined) return cached;
    const legal = hasLegalPrefix(row);
    maybeLegalCache.set(row.id, legal);
    return legal;
  };

  for await (const row of rows) {
    if (row.rating < ratingMin || row.rating > ratingMax) continue;
    if (row.ratingDeviation > maxRatingDeviation) continue;
    // Lichess Moves includes the blunder; the tree line has moves.length - 1 plies.
    if (row.moves.length < 2 || row.moves.length > maxLineLength + 1) continue;
    if ((row.moves.length - 1) % 2 === 0) continue;
    if (row.themes.length === 0) continue;
    const band = ratingBandIndex(row.rating);
    if (band < 0) continue;
    const score = qualityScore(row);
    const entry: HeapEntry = { row, score };
    let legalChecked = false;
    const accept = () => {
      if (legalChecked) return true;
      legalChecked = true;
      return isLegal(row);
    };

    for (const rawTheme of row.themes) {
      if (unlimitedThemes.has(rawTheme)) {
        if (accept()) unlimitedSelected.set(row.id, row);
        continue;
      }
      let bands = heaps.get(rawTheme);
      if (!bands) {
        bands = makeHeaps();
        heaps.set(rawTheme, bands);
      }
      let heap = bands[band];
      if (!heap) {
        heap = new MinHeap<HeapEntry>(compareEntries, themeBandQuota);
        bands[band] = heap;
      }
      const shouldEnter = heap.size < themeBandQuota || compareEntries(entry, heap.peek()!) > 0;
      if (shouldEnter && accept()) heap.push(entry);
    }

    if (options.genericQuota > 0 && isGenericOnly(row.themes)) {
      let heap = genericHeaps[band];
      if (!heap) {
        heap = new MinHeap<HeapEntry>(compareEntries, genericBandQuota);
        genericHeaps[band] = heap;
      }
      const shouldEnter = heap.size < genericBandQuota || compareEntries(entry, heap.peek()!) > 0;
      if (shouldEnter && accept()) heap.push(entry);
    }
  }

  const selected = new Map<string, LichessPuzzleRow>();
  const themeCounts: Record<string, number> = {};
  for (const [theme, bands] of heaps) {
    const entries = bands.flatMap((heap) => heap?.values() ?? []);
    if (entries.length > 0) themeCounts[theme] = entries.length;
    for (const entry of entries) selected.set(entry.row.id, entry.row);
  }
  for (const heap of genericHeaps) {
    for (const entry of heap?.values() ?? []) selected.set(entry.row.id, entry.row);
  }
  for (const [id, row] of unlimitedSelected) {
    selected.set(id, row);
  }
  for (const theme of unlimitedThemes) {
    let count = 0;
    for (const row of unlimitedSelected.values()) {
      if (row.themes.includes(theme)) count++;
    }
    if (count > 0) themeCounts[theme] = count;
  }

  const candidates: CandidateRow[] = [...selected.values()]
    .map((row) => ({
      ...row,
      matchedThemes: [...row.themes],
    }))
    .sort((left, right) => right.rating - left.rating || left.id.localeCompare(right.id));

  return { candidates, themeCounts };
}

export function parseCandidateLine(line: string): CandidateRow | undefined {
  const row = parseLichessRow(line);
  if (!row) return undefined;
  return { ...row, matchedThemes: row.themes.map((theme) => normalizeTheme(theme)) };
}
