import { readFileSync } from 'node:fs';
import { readConfig } from './puzzle-expansion/config';
import { runCorpusAudit } from './puzzle-expansion/audit-corpus';
import type { EngineLimit } from './puzzle-expansion/types';
import {
  runAll,
  runAudit,
  runCandidates,
  runHistory,
  runQuickPass,
  runReport,
  runSideLines,
  runVerify,
} from './puzzle-expansion/pipeline';
import { runMerge } from './puzzle-expansion/merge-puzzles';

async function main(): Promise<void> {
  const stage = process.argv[2] ?? 'all';
  if (stage === 'merge') {
    await runMerge({
      ...(process.argv[3] ? { inputPath: process.argv[3] } : {}),
      ...(process.argv[4] ? { outputPath: process.argv[4] } : {}),
      ...(process.argv[5] ? { maxTotal: Number(process.argv[5]) } : {}),
    });
    return;
  }
  const config = readConfig(process.env);
  switch (stage) {
    case 'candidates':
      await runCandidates(config);
      break;
    case 'quick':
      await runQuickPass(config);
      break;
    case 'verify':
      await runVerify(config);
      break;
    case 'lines':
      await runSideLines(config);
      break;
    case 'history':
      await runHistory(config);
      break;
    case 'report':
      await runReport(config);
      break;
    case 'audit':
      await runAudit(config);
      break;
    case 'audit-corpus': {
      const limitKind = process.env.PUZZLO_AUDIT_LIMIT_KIND ?? 'movetime';
      const limit: EngineLimit =
        limitKind === 'depth'
          ? { kind: 'depth', depth: Number(process.env.PUZZLO_AUDIT_DEPTH ?? 22) }
          : {
              kind: 'movetime',
              movetimeMs: Number(process.env.PUZZLO_AUDIT_MOVETIME ?? 3000),
            };
      const failedFrom = process.env.PUZZLO_AUDIT_ONLY_FAILED_FROM;
      const onlyIds = failedFrom
        ? (JSON.parse(readFileSync(failedFrom, 'utf8')) as {
            failures: Array<{ id: string }>;
          }).failures.map((failure) => failure.id)
        : undefined;
      await runCorpusAudit({
        stockfishPath: config.stockfishPath,
        concurrency: Number(process.env.PUZZLO_AUDIT_CONCURRENCY ?? 12),
        limit,
        multipv: Number(process.env.PUZZLO_AUDIT_MULTIPV ?? 2),
        ...(onlyIds ? { onlyIds } : {}),
        ...(process.env.PUZZLO_AUDIT_WORKDIR
          ? { workDir: process.env.PUZZLO_AUDIT_WORKDIR }
          : {}),
        ...(process.env.PUZZLO_AUDIT_TIMEOUT_MS
          ? { timeoutMs: Number(process.env.PUZZLO_AUDIT_TIMEOUT_MS) }
          : {}),
        ...(process.env.EXPANSION_DEADLINE ? { deadline: process.env.EXPANSION_DEADLINE } : {}),
      });
      break;
    }
    case 'all':
      await runAll(config);
      break;
    default:
      throw new Error(`Unknown expansion stage: ${stage}`);
  }
}

void main().catch((error: unknown) => {
  console.error(`Puzzle expansion failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
