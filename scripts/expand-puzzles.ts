import { readConfig } from './puzzle-expansion/config';
import { runCorpusAudit } from './puzzle-expansion/audit-corpus';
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
    case 'audit-corpus':
      await runCorpusAudit({
        stockfishPath: config.stockfishPath,
        concurrency: Number(process.env.PUZZLO_AUDIT_CONCURRENCY ?? 12),
        movetimeMs: Number(process.env.PUZZLO_AUDIT_MOVETIME ?? 3000),
        ...(process.env.EXPANSION_DEADLINE ? { deadline: process.env.EXPANSION_DEADLINE } : {}),
      });
      break;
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
