import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeFen } from 'chessops/fen';
import { puzzles } from '../../src/data/puzzles';
import { applyUci, positionFromFen } from '../../src/chess/position';
import { classifyWhiteScore } from '../../src/engine/evaluation';
import type { Puzzle } from '../../src/domain/puzzle';
import { MultiPvEngine } from './multipv-engine';
import { isDrawAnalysis, isWinningAnalysis } from './verify';
import type { EngineLimit, MultiPvAnalysis, PvLine } from './types';

const DIAGNOSIS_THRESHOLD_CP = 150;
const WIN_THRESHOLD_CP = 300;
const DRAW_THRESHOLD_CP = 50;
const UNIQUE_GAP_CP = 250;
const BLUNDER_DROP_CP = 150;

export interface CorpusAuditPaths {
  dir: string;
  analysesPath: string;
  reportPath: string;
}

export function corpusAuditPaths(workDir = 'build-data/expansion/movetime-audit'): CorpusAuditPaths {
  return {
    dir: workDir,
    analysesPath: join(workDir, 'analyses.jsonl'),
    reportPath: join(workDir, 'report.json'),
  };
}

function secondScore(pvs: readonly PvLine[]): number {
  return pvs[1]?.scoreForMoverCp ?? Number.NEGATIVE_INFINITY;
}

function collectAuditFens(puzzleList: readonly Puzzle[]): string[] {
  const fens = new Set<string>();
  for (const puzzle of puzzleList) {
    fens.add(puzzle.start.fen);
    for (const line of puzzle.tree.lines) {
      const position = positionFromFen(puzzle.start.fen);
      applyUci(position, puzzle.start.blunderUci);
      for (let index = 0; index < line.moves.length; index++) {
        if (index % 2 === 0) fens.add(makeFen(position.toSetup()));
        applyUci(position, line.moves[index]!);
      }
      if (
        !position.isCheckmate() &&
        !position.isStalemate() &&
        !position.isInsufficientMaterial()
      ) {
        fens.add(makeFen(position.toSetup()));
      }
    }
  }
  return [...fens];
}

async function readAnalyses(path: string): Promise<Map<string, MultiPvAnalysis>> {
  const map = new Map<string, MultiPvAnalysis>();
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch {
    return map;
  }
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as MultiPvAnalysis;
      if (parsed.fen && parsed.pvs?.length > 0) map.set(parsed.fen, parsed);
    } catch {
      // Ignore a truncated trailing line after interruption.
    }
  }
  return map;
}

function deadlineExpired(deadline: string | undefined): boolean {
  if (!deadline) return false;
  const time = Date.parse(deadline);
  return Number.isFinite(time) && Date.now() >= time;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runCorpusAudit(options: {
  workDir?: string;
  stockfishPath?: string;
  concurrency?: number;
  movetimeMs?: number;
  limit?: EngineLimit;
  onlyIds?: readonly string[];
  timeoutMs?: number;
  deadline?: string;
}): Promise<void> {
  const stockfishPath = options.stockfishPath ?? process.env.STOCKFISH_PATH;
  if (!stockfishPath) throw new Error('Set STOCKFISH_PATH to run the corpus audit.');
  const paths = corpusAuditPaths(options.workDir);
  await mkdir(paths.dir, { recursive: true });
  const limit: EngineLimit =
    options.limit ?? { kind: 'movetime', movetimeMs: options.movetimeMs ?? 3000 };
  const concurrency = options.concurrency ?? 12;
  const onlySet = options.onlyIds ? new Set(options.onlyIds) : undefined;
  const puzzleList = onlySet ? puzzles.filter((puzzle) => onlySet.has(puzzle.id)) : puzzles;
  const fens = collectAuditFens(puzzleList);
  const existing = await readAnalyses(paths.analysesPath);
  const pending = fens.filter((fen) => !existing.has(fen));
  console.log(
    `[audit-corpus] puzzles=${puzzleList.length} uniqueFens=${fens.length} cached=${existing.size} pending=${pending.length} limit=${JSON.stringify(limit)} workers=${concurrency}`,
  );

  if (pending.length > 0) {
    let cursor = 0;
    let processed = 0;
    const startedAt = Date.now();
    let writeChain = Promise.resolve();
    const writeAnalysis = (analysis: MultiPvAnalysis) => {
      writeChain = writeChain.then(() =>
        appendFile(paths.analysesPath, `${JSON.stringify(analysis)}\n`, 'utf8'),
      );
      return writeChain;
    };
    const workerCount = Math.max(1, Math.min(concurrency, pending.length));
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        const engine = new MultiPvEngine({
          path: stockfishPath,
          threads: 1,
          hashMb: 128,
          limit,
          multipv: 2,
          ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        });
        try {
          await engine.initialize();
          for (;;) {
            if (deadlineExpired(options.deadline)) break;
            const index = cursor++;
            if (index >= pending.length) break;
            const analysis = await engine.analyze(pending[index]!);
            await writeAnalysis(analysis);
            processed++;
            if (processed % 100 === 0 || processed === pending.length) {
              const elapsed = ((Date.now() - startedAt) / 1000).toFixed(0);
              console.log(
                `[audit-corpus] analyzed ${processed}/${pending.length} (${elapsed}s, ${(processed / Math.max(1, Number(elapsed))).toFixed(2)}/s)`,
              );
            }
          }
        } finally {
          await engine.close();
        }
      }),
    );
    await writeChain;
    if (deadlineExpired(options.deadline) && processed < pending.length) {
      console.log(`[audit-corpus] deadline reached; analyzed ${processed}/${pending.length} in this run`);
      return;
    }
  }

  // Wait briefly for any concurrent cache writes from another process, if any.
  await sleep(1);
  const analyses = await readAnalyses(paths.analysesPath);
  const missing = fens.filter((fen) => !analyses.has(fen));
  if (missing.length > 0) {
    console.log(`[audit-corpus] ${missing.length} FEN analyses still missing; resume later`);
    return;
  }

  const failures: Array<{ id: string; reasons: string[] }> = [];
  let passed = 0;

  for (const puzzle of puzzleList) {
    const reasons: string[] = [];
    const start = analyses.get(puzzle.start.fen);
    if (!start) {
      failures.push({ id: puzzle.id, reasons: ['missing-start-analysis'] });
      continue;
    }
    const blunderer = puzzle.start.fen.split(' ')[1] === 'w' ? 'white' : 'black';
    const solver = blunderer === 'white' ? 'black' : 'white';
    const startFirst = start.pvs[0];
    if (!startFirst) {
      reasons.push('missing-start-pv');
    } else {
      const beforeWhiteScore =
        blunderer === 'white' ? startFirst.scoreForMoverCp : -startFirst.scoreForMoverCp;
      const diagnosis = classifyWhiteScore(beforeWhiteScore, DIAGNOSIS_THRESHOLD_CP);
      if (diagnosis !== puzzle.diagnosis) reasons.push(`diagnosis-mismatch:${puzzle.diagnosis}->${diagnosis}`);
      if (
        (diagnosis === 'white-advantage' && solver === 'white') ||
        (diagnosis === 'black-advantage' && solver === 'black')
      ) {
        reasons.push('solver-advantage-before-blunder');
      }
      if (startFirst.move !== puzzle.prophylaxisUci) {
        reasons.push(`prophylaxis-mismatch:${puzzle.prophylaxisUci}->${startFirst.move}`);
      }
      const second = secondScore(start.pvs);
      if (diagnosis === 'balanced') {
        if (startFirst.scoreForMoverCp < -DIAGNOSIS_THRESHOLD_CP) {
          reasons.push('prophylaxis-below-threshold');
        }
        if (startFirst.scoreForMoverCp - second < UNIQUE_GAP_CP) {
          reasons.push('prophylaxis-not-unique');
        }
      } else {
        if (startFirst.scoreForMoverCp < DIAGNOSIS_THRESHOLD_CP) {
          reasons.push('prophylaxis-below-threshold');
        }
        if (second > 0) reasons.push('prophylaxis-second-move-not-bad');
      }
    }

    const afterPosition = positionFromFen(puzzle.start.fen);
    applyUci(afterPosition, puzzle.start.blunderUci);
    const afterFen = makeFen(afterPosition.toSetup());
    const after = analyses.get(afterFen);
    if (!after) {
      failures.push({ id: puzzle.id, reasons: [...reasons, 'missing-after-analysis'] });
      continue;
    }
    const afterFirst = after.pvs[0];
    if (!afterFirst) reasons.push('missing-after-pv');
    else {
      if (startFirst) {
        const drop = startFirst.scoreForMoverCp + afterFirst.scoreForMoverCp;
        if (drop < BLUNDER_DROP_CP) reasons.push('blunder-too-small');
      }
      let inferredGoal: Puzzle['goal'] | undefined;
      if (afterFirst.mateIn !== undefined) {
        if (afterFirst.mateIn <= 0) inferredGoal = undefined;
        else if (isWinningAnalysis(after)) inferredGoal = 'win';
        else reasons.push('solver-move-not-unique');
      } else if (afterFirst.scoreForMoverCp >= WIN_THRESHOLD_CP) {
        if (isWinningAnalysis(after)) inferredGoal = 'win';
        else reasons.push('solver-move-not-unique');
      } else if (Math.abs(afterFirst.scoreForMoverCp) <= DRAW_THRESHOLD_CP) {
        if (isDrawAnalysis(after)) inferredGoal = 'draw';
        else reasons.push('draw-move-not-unique');
      } else {
        reasons.push('goal-ambiguous');
      }
      if (inferredGoal && inferredGoal !== puzzle.goal) {
        reasons.push(`goal-mismatch:${puzzle.goal}->${inferredGoal}`);
      }
    }

    for (const line of puzzle.tree.lines) {
      const position = positionFromFen(puzzle.start.fen);
      applyUci(position, puzzle.start.blunderUci);
      for (let index = 0; index < line.moves.length; index++) {
        const move = line.moves[index]!;
        if (index % 2 === 0) {
          const fen = makeFen(position.toSetup());
          const analysis = analyses.get(fen);
          if (!analysis) {
            reasons.push(`${line.id}:missing-solver-analysis:${index}`);
          } else {
            const first = analysis.pvs[0];
            if (!first) reasons.push(`${line.id}:missing-solver-pv:${index}`);
            else {
              if (first.move !== move) reasons.push(`${line.id}:move-mismatch:${index}`);
              if (puzzle.goal === 'win') {
                if (!isWinningAnalysis(analysis)) reasons.push(`${line.id}:solver-move-not-unique:${index}`);
              } else if (!isDrawAnalysis(analysis)) {
                reasons.push(`${line.id}:draw-move-not-unique:${index}`);
              }
            }
          }
        }
        try {
          applyUci(position, move);
        } catch {
          reasons.push(`${line.id}:illegal-move:${index}`);
          break;
        }
      }
      const finalFen = makeFen(position.toSetup());
      if (puzzle.goal === 'win') {
        if (!position.isCheckmate()) {
          if (position.isStalemate() || position.isInsufficientMaterial()) {
            reasons.push(`${line.id}:win-ended-in-draw-material`);
          } else {
            const finalAnalysis = analyses.get(finalFen);
            const first = finalAnalysis?.pvs[0];
            if (!first) reasons.push(`${line.id}:missing-final-analysis`);
            else if (-first.scoreForMoverCp < WIN_THRESHOLD_CP) {
              reasons.push(`${line.id}:final-eval-too-low`);
            }
          }
        }
      } else {
        if (position.isCheckmate()) reasons.push(`${line.id}:draw-ended-in-mate`);
        else if (!position.isStalemate() && !position.isInsufficientMaterial()) {
          const finalAnalysis = analyses.get(finalFen);
          const first = finalAnalysis?.pvs[0];
          if (!first) reasons.push(`${line.id}:missing-final-analysis`);
          else if (Math.abs(-first.scoreForMoverCp) > DRAW_THRESHOLD_CP) {
            reasons.push(`${line.id}:final-eval-out-of-range`);
          }
        }
      }
    }

    if (reasons.length === 0) passed++;
    else failures.push({ id: puzzle.id, reasons: [...new Set(reasons)] });
  }

  const reasonCounts: Record<string, number> = {};
  for (const failure of failures) {
    for (const reason of failure.reasons) {
      const parts = reason.split(':');
      let key: string;
      if (/^(main|branch-\d+|line-\d+)$/.test(parts[0] ?? '')) {
        key = parts[1] ?? reason;
      } else if (parts[0] === 'diagnosis-mismatch' || parts[0] === 'prophylaxis-mismatch' || parts[0] === 'goal-mismatch') {
        key = parts[0];
      } else {
        key = reason.replace(/:[0-9]+$/, '');
      }
      reasonCounts[key] = (reasonCounts[key] ?? 0) + 1;
    }
  }
  const report = {
    generatedAt: new Date().toISOString(),
    puzzles: puzzleList.length,
    analyzedPositions: fens.length,
    passed,
    failed: failures.length,
    passRate: puzzleList.length > 0 ? passed / puzzleList.length : 0,
    engine: {
      name: 'Stockfish (STOCKFISH_PATH)',
      limit,
      multipv: 2,
      threads: 1,
      hashMb: 128,
    },
    reasonCounts,
    failures,
  };
  await writeFile(paths.reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(
    `[audit-corpus] done: ${passed}/${puzzleList.length} passed, ${failures.length} failed; report=${paths.reportPath}`,
  );
}
