import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { puzzles as existingPuzzles } from '../../src/data/puzzles';
import type { Diagnosis, PuzzleGoal } from '../../src/domain/puzzle';
import type { ExpansionConfig } from './config';
import { readLichessDb } from './lichess-db';
import { selectCandidates } from './candidates';
import { deriveThemes, mergeThemes } from './derive-themes';
import { LichessHistoryResolver, sourceUrlForGame } from './lichess-history';
import { MultiPvEngine } from './multipv-engine';
import {
  candidatePath,
  existingAuditPath,
  gamesCacheDir,
  historyFailuresPath,
  mergedDraftsPath,
  quickFailuresPath,
  quickPassPath,
  reportPath,
  themeCountsPath,
  verifyFailuresPath,
  verifiedPath,
  withLinesPath,
} from './paths';
import { buildSideLines } from './side-lines';
import { isGenericOnly, normalizeTheme } from './themes';
import type {
  AnalyzeAtFen,
  CandidateRow,
  EngineLimit,
  ExpandedPuzzleDraft,
  LichessPuzzleRow,
  MultiPvAnalysis,
} from './types';
import { verifyCandidate } from './verify';

interface QuickPassRecord extends CandidateRow {
  goal: PuzzleGoal;
  diagnosis: Diagnosis;
  prophylaxisUci: string;
}

interface VerifiedRecord extends ExpandedPuzzleDraft {
  rejectionReasons?: string[];
}

interface WithLinesRecord extends VerifiedRecord {}

interface MergedDraftRecord extends WithLinesRecord {
  historyUci: string[];
  sourceGameUrl: string;
  themes: string[];
  derivedThemes: string[];
}

async function readJsonl<T>(path: string): Promise<T[]> {
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch {
    return [];
  }
  const rows: T[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    rows.push(JSON.parse(line) as T);
  }
  return rows;
}

async function readDoneIds(...paths: string[]): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const path of paths) {
    try {
      const content = await readFile(path, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as { id?: string };
          if (parsed.id) ids.add(parsed.id);
        } catch {
          // Ignore a truncated trailing JSONL line after interruption.
        }
      }
    } catch {
      // Missing output file is an empty done set.
    }
  }
  return ids;
}

class JsonlWriter {
  private chain = Promise.resolve();
  private count = 0;

  constructor(private readonly path: string) {}

  async init(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
  }

  async append(record: unknown): Promise<void> {
    const line = `${JSON.stringify(record)}\n`;
    this.count++;
    this.chain = this.chain.then(() => appendFile(this.path, line, 'utf8'));
    await this.chain;
  }

  async flush(): Promise<void> {
    await this.chain;
  }

  get written(): number {
    return this.count;
  }
}

function deadlineExpired(config: ExpansionConfig): boolean {
  if (!config.deadline) return false;
  const time = Date.parse(config.deadline);
  return Number.isFinite(time) && Date.now() >= time;
}

interface WorkerEngineSet {
  engineFor(multipv: number): Promise<MultiPvEngine>;
  analyzeAt: AnalyzeAtFen;
  describe(): {
    name: string;
    options: { threads: number; hashMb: number; multipv: number; limit: EngineLimit };
  };
  close(): Promise<void>;
}

async function createWorkerEngineSet(
  config: ExpansionConfig,
  limit: EngineLimit,
): Promise<WorkerEngineSet> {
  const engines = new Map<number, Promise<MultiPvEngine>>();
  const cache = new Map<string, Promise<MultiPvAnalysis>>();
  let engineName = 'Stockfish';
  let lastOptions = {
    threads: 1,
    hashMb: 128,
    multipv: 2,
    limit,
  };

  const engineFor = (multipv: number): Promise<MultiPvEngine> => {
    let pending = engines.get(multipv);
    if (!pending) {
      pending = (async () => {
        const engine = new MultiPvEngine({
          path: config.stockfishPath,
          threads: 1,
          hashMb: 128,
          limit,
          multipv,
        });
        await engine.initialize();
        const description = engine.describeEngine();
        engineName = description.name;
        lastOptions = { ...description.options };
        return engine;
      })();
      engines.set(multipv, pending);
    }
    return pending;
  };

  const analyzeAt: AnalyzeAtFen = async (fen, multipv) => {
    const key = `${fen}|${multipv}|${JSON.stringify(limit)}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = (async () => {
        const engine = await engineFor(multipv);
        return engine.analyze(fen);
      })();
      cache.set(key, pending);
    }
    return pending;
  };

  return {
    engineFor,
    analyzeAt,
    describe: () => ({ name: engineName, options: lastOptions }),
    close: async () => {
      const list = await Promise.allSettled(engines.values());
      await Promise.allSettled(
        list.map((entry) => (entry.status === 'fulfilled' ? entry.value.close() : Promise.resolve())),
      );
    },
  };
}

async function runEngineWorkers<T>(
  items: T[],
  config: ExpansionConfig,
  limit: EngineLimit,
  handler: (
    item: T,
    analyzeAt: AnalyzeAtFen,
    worker: WorkerEngineSet,
  ) => Promise<void>,
  progressLabel: string,
): Promise<{
  engineName: string;
  options: { threads: number; hashMb: number; multipv: number; limit: EngineLimit };
}> {
  if (items.length === 0) {
    return {
      engineName: 'Stockfish',
      options: { threads: 1, hashMb: 128, multipv: 2, limit },
    };
  }
  const workerCount = Math.max(1, Math.min(config.concurrency, items.length));
  let cursor = 0;
  let processed = 0;
  let engineName = 'Stockfish';
  let options = { threads: 1, hashMb: 128, multipv: 2, limit };
  const startedAt = Date.now();
  const workers = Array.from({ length: workerCount }, async () => {
    const worker = await createWorkerEngineSet(config, limit);
    try {
      for (;;) {
        if (deadlineExpired(config)) break;
        const index = cursor++;
        if (index >= items.length) break;
        await handler(items[index]!, worker.analyzeAt, worker);
        processed++;
        const description = worker.describe();
        engineName = description.name;
        options = description.options;
        if (processed % 200 === 0 || processed === items.length) {
          const elapsed = ((Date.now() - startedAt) / 1000).toFixed(0);
          console.log(`[${progressLabel}] ${processed}/${items.length} (${elapsed}s)`);
        }
      }
    } finally {
      await worker.close();
    }
  });
  await Promise.all(workers);
  return { engineName, options };
}

export async function runCandidates(config: ExpansionConfig): Promise<void> {
  await mkdir(config.workDir, { recursive: true });
  const topic = config.workDir;
  await mkdir(topic, { recursive: true });
  console.log('[candidates] scanning full Lichess database...');
  let rowCount = 0;
  async function* countedRows(): AsyncGenerator<LichessPuzzleRow> {
    for await (const row of readLichessDb(config.dbPath)) {
      rowCount++;
      yield row;
    }
  }
  const { candidates, themeCounts } = await selectCandidates(countedRows(), {
    quotaPerTheme: config.candidateQuotaPerTheme,
    genericQuota: config.genericQuota,
    ratingMin: 800,
    ratingMax: 2600,
    unlimitedThemes: ['equality'],
  });
  console.log(`[candidates] scanned ${rowCount} rows, selected ${candidates.length}`);
  const writer = new JsonlWriter(candidatePath(config));
  await writer.init();
  await writeFile(candidatePath(config), '', 'utf8');
  const ordered = [...candidates].sort((left, right) => left.id.localeCompare(right.id));
  for (const candidate of ordered) await writer.append(candidate);
  await writer.flush();
  await mkdir(dirname(themeCountsPath(config)), { recursive: true });
  await writeFile(themeCountsPath(config), JSON.stringify(themeCounts, null, 2), 'utf8');
  console.log(`[candidates] wrote ${candidates.length} candidates; themes: ${Object.keys(themeCounts).length}`);
}

export async function runQuickPass(config: ExpansionConfig): Promise<void> {
  await mkdir(config.workDir, { recursive: true });
  const candidates = await readJsonl<CandidateRow>(candidatePath(config));
  const done = await readDoneIds(quickPassPath(config), quickFailuresPath(config));
  const pending = candidates.filter((row) => !done.has(row.id));
  console.log(`[quick] ${pending.length} pending of ${candidates.length}`);
  const passWriter = new JsonlWriter(quickPassPath(config));
  const failWriter = new JsonlWriter(quickFailuresPath(config));
  await passWriter.init();
  await failWriter.init();
  await runEngineWorkers(
    pending,
    config,
    config.quickLimit,
    async (row, analyzeAt, worker) => {
      const result = await verifyCandidate(row, analyzeAt, { quick: true });
      if (result.ok) {
        const record: QuickPassRecord = {
          ...row,
          goal: result.goal,
          diagnosis: result.diagnosis,
          prophylaxisUci: result.prophylaxisUci,
        };
        await passWriter.append(record);
      } else {
        await failWriter.append({ id: row.id, reason: result.reason });
      }
      void worker;
    },
    'quick',
  );
  await Promise.all([passWriter.flush(), failWriter.flush()]);
}

export async function runVerify(config: ExpansionConfig): Promise<void> {
  await mkdir(config.workDir, { recursive: true });
  const rows = await readJsonl<QuickPassRecord>(quickPassPath(config));
  const done = await readDoneIds(verifiedPath(config), verifyFailuresPath(config));
  const pending = rows.filter((row) => !done.has(row.id));
  console.log(`[verify] ${pending.length} pending of ${rows.length}`);
  const passWriter = new JsonlWriter(verifiedPath(config));
  const failWriter = new JsonlWriter(verifyFailuresPath(config));
  await passWriter.init();
  await failWriter.init();
  await runEngineWorkers(
    pending,
    config,
    config.verifyLimit,
    async (row, analyzeAt) => {
      const result = await verifyCandidate(row, analyzeAt, { quick: false });
      if (result.ok) {
        const record: VerifiedRecord = {
          id: row.id,
          rating: row.rating,
          rawThemes: [...row.themes],
          gameUrl: row.gameUrl,
          diagnosis: result.diagnosis,
          goal: result.goal,
          startFen: row.fen,
          blunderUci: row.moves[0]!,
          prophylaxisUci: result.prophylaxisUci,
          lines: [{ id: 'main', moves: result.line }],
        };
        await passWriter.append(record);
      } else {
        await failWriter.append({ id: row.id, reason: result.reason });
      }
    },
    'verify',
  );
  await Promise.all([passWriter.flush(), failWriter.flush()]);
}

export async function runSideLines(config: ExpansionConfig): Promise<void> {
  await mkdir(config.workDir, { recursive: true });
  const rows = await readJsonl<VerifiedRecord>(verifiedPath(config));
  const done = await readDoneIds(withLinesPath(config));
  const pending = rows.filter((row) => !done.has(row.id));
  console.log(`[lines] ${pending.length} pending of ${rows.length}`);
  const writer = new JsonlWriter(withLinesPath(config));
  await writer.init();
  await runEngineWorkers(
    pending,
    config,
    config.branchLimit,
    async (row, analyzeAt) => {
      const mainLine = row.lines[0]?.moves ?? [];
      const built = await buildSideLines(
        {
          startFen: row.startFen,
          blunderUci: row.blunderUci,
          goal: row.goal,
          mainLine,
        },
        analyzeAt,
      );
      const record: WithLinesRecord = {
        ...row,
        lines: built.lines,
        rejectionReasons: built.rejected.map((entry) => `${entry.lineId}:${entry.reason}`),
      };
      await writer.append(record);
    },
    'lines',
  );
  await writer.flush();
}

export async function runHistory(config: ExpansionConfig): Promise<void> {
  await mkdir(config.workDir, { recursive: true });
  const rows = await readJsonl<WithLinesRecord>(withLinesPath(config));
  const done = await readDoneIds(mergedDraftsPath(config));
  const pending = rows.filter((row) => !done.has(row.id));
  console.log(`[history] ${pending.length} pending of ${rows.length}`);
  const writer = new JsonlWriter(mergedDraftsPath(config));
  const failWriter = new JsonlWriter(historyFailuresPath(config));
  await writer.init();
  await failWriter.init();
  await writeFile(historyFailuresPath(config), '', 'utf8');
  const resolver = new LichessHistoryResolver({
    cacheDir: gamesCacheDir(config),
    delayMs: 350,
  });
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(4, pending.length));
  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      if (deadlineExpired(config)) break;
      const index = cursor++;
      if (index >= pending.length) break;
      const row = pending[index]!;
      const history = await resolver.resolve(row.gameUrl, row.startFen);
      if (!history) {
        await failWriter.append({ id: row.id, gameUrl: row.gameUrl });
        continue;
      }
      const normalizedThemes = [...new Set(row.rawThemes.map((theme) => normalizeTheme(theme)))];
      const derived = deriveThemes({
        startFen: row.startFen,
        blunderUci: row.blunderUci,
        lines: row.lines,
        goal: row.goal,
      });
      const themes = mergeThemes(normalizedThemes, derived);
      const sourceGameUrl = sourceUrlForGame(row.gameUrl) ?? row.gameUrl;
      const record: MergedDraftRecord = {
        ...row,
        historyUci: history.historyUci,
        sourceGameUrl,
        themes,
        derivedThemes: derived,
      };
      await writer.append(record);
      if ((writer.written + failWriter.written) % 100 === 0) {
        console.log(`[history] ${writer.written + failWriter.written}/${pending.length}`);
      }
    }
  });
  await Promise.all(workers);
  await Promise.all([writer.flush(), failWriter.flush()]);
}

export async function runReport(config: ExpansionConfig): Promise<void> {
  const candidates = await readJsonl<CandidateRow>(candidatePath(config));
  const quickPass = await readJsonl<QuickPassRecord>(quickPassPath(config));
  const verified = await readJsonl<VerifiedRecord>(verifiedPath(config));
  const withLines = await readJsonl<WithLinesRecord>(withLinesPath(config));
  const merged = await readJsonl<MergedDraftRecord>(mergedDraftsPath(config));
  const quickFailures = await readJsonl<{ reason: string }>(quickFailuresPath(config));
  const verifyFailures = await readJsonl<{ reason: string }>(verifyFailuresPath(config));
  const historyFailures = await readJsonl<{ id: string }>(historyFailuresPath(config));

  const rejectedByReason: Record<string, number> = {};
  for (const failure of [...quickFailures, ...verifyFailures]) {
    rejectedByReason[failure.reason] = (rejectedByReason[failure.reason] ?? 0) + 1;
  }
  const themesCovered = new Set<string>();
  for (const row of merged) {
    for (const theme of row.rawThemes) themesCovered.add(theme);
  }
  const allThemes = new Set<string>();
  for (const row of candidates) for (const theme of row.themes) allThemes.add(theme);
  const missingThemes = [...allThemes].filter((theme) => !themesCovered.has(theme));
  const multiLine = withLines.filter((row) => row.lines.length > 1).length;
  const report = {
    generatedAt: new Date().toISOString(),
    engine: {
      name: 'Stockfish (configured via STOCKFISH_PATH)',
      limit: config.verifyLimit,
      threads: 1,
      hashMb: 128,
      multipv: 2,
      branchMultiPv: config.branchMultiPv,
    },
    targetCount: config.targetCount,
    minTargetCount: config.minTargetCount,
    stretchTargetCount: config.stretchTargetCount,
    existingCount: existingPuzzles.length,
    counts: {
      candidates: candidates.length,
      quickPass: quickPass.length,
      verified: verified.length,
      withLines: withLines.length,
      merged: merged.length,
      multiLinePuzzles: multiLine,
      totalWithExisting: existingPuzzles.length + merged.length,
    },
    themesCovered: [...themesCovered].sort(),
    missingThemes,
    genericOnlyAccepted: merged.filter((row) => isGenericOnly(row.rawThemes)).length,
    rejectedByReason,
    quarantined: historyFailures.map((row) => row.id),
    sideLineRejections: withLines.flatMap((row) => row.rejectionReasons ?? []).length,
  };
  await mkdir(config.workDir, { recursive: true });
  await writeFile(reportPath(config), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
}

export async function runAudit(config: ExpansionConfig): Promise<void> {
  const { buildCandidateFromExisting } = await import('./audit-existing');
  const rows = existingPuzzles.map((puzzle) => buildCandidateFromExisting(puzzle));
  const results: Array<{ id: string; ok: boolean; reason?: string }> = [];
  await runEngineWorkers(
    rows,
    config,
    config.verifyLimit,
    async (row, analyzeAt) => {
      const result = await verifyCandidate(row, analyzeAt, { quick: false });
      results.push(result.ok ? { id: row.id, ok: true } : { id: row.id, ok: false, reason: result.reason });
    },
    'audit',
  );
  await mkdir(config.workDir, { recursive: true });
  await writeFile(
    existingAuditPath(config),
    JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
    'utf8',
  );
  console.log(
    `[audit] passed ${results.filter((entry) => entry.ok).length}/${results.length}`,
  );
}

export async function runAll(config: ExpansionConfig): Promise<void> {
  await runCandidates(config);
  await runQuickPass(config);
  await runVerify(config);
  await runSideLines(config);
  await runHistory(config);
  await runReport(config);
}
