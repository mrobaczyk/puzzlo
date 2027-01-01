import { resolve } from 'node:path';
import type { EngineLimit } from './types';

export interface ExpansionConfig {
  stockfishPath: string;
  dbPath: string;
  workDir: string;
  quickLimit: EngineLimit;
  verifyLimit: EngineLimit;
  branchLimit: EngineLimit;
  auditMovetimeMs?: number;
  branchMultiPv: number;
  targetCount: number;
  minTargetCount: number;
  stretchTargetCount: number;
  deadline?: string;
  concurrency: number;
  candidateQuotaPerTheme: number;
  genericQuota: number;
}

function readInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

export function readConfig(env: NodeJS.ProcessEnv): ExpansionConfig {
  const stockfishPath = env.STOCKFISH_PATH?.trim();
  if (!stockfishPath) {
    throw new Error('Set STOCKFISH_PATH to the Stockfish executable before running expansion.');
  }
  const depth = readInteger(env, 'PUZZLO_EXPANSION_DEPTH', 16, 1, 99);
  const limit: EngineLimit = { kind: 'depth', depth };
  return {
    stockfishPath,
    dbPath: resolve(env.PUZZLO_LICHESS_DB ?? 'data/lichess_db_puzzle.csv.zst'),
    workDir: resolve(env.PUZZLO_EXPANSION_WORKDIR ?? 'build-data/expansion'),
    quickLimit: limit,
    verifyLimit: limit,
    branchLimit: limit,
    ...(env.PUZZLO_EXPANSION_AUDIT_MOVETIME
      ? {
          auditMovetimeMs: readInteger(
            env,
            'PUZZLO_EXPANSION_AUDIT_MOVETIME',
            3000,
            1,
            60000,
          ),
        }
      : {}),
    branchMultiPv: readInteger(env, 'PUZZLO_EXPANSION_BRANCH_MULTIPV', 3, 2, 5),
    targetCount: readInteger(env, 'PUZZLO_EXPANSION_TARGET', 3000, 1, 20000),
    minTargetCount: readInteger(env, 'PUZZLO_EXPANSION_MIN_TARGET', 1000, 1, 20000),
    stretchTargetCount: readInteger(env, 'PUZZLO_EXPANSION_STRETCH_TARGET', 5000, 1, 20000),
    ...(env.EXPANSION_DEADLINE ? { deadline: env.EXPANSION_DEADLINE } : {}),
    concurrency: readInteger(env, 'PUZZLO_EXPANSION_CONCURRENCY', 12, 1, 32),
    candidateQuotaPerTheme: readInteger(
      env,
      'PUZZLO_EXPANSION_THEME_QUOTA',
      1600,
      1,
      10000,
    ),
    genericQuota: readInteger(env, 'PUZZLO_EXPANSION_GENERIC_QUOTA', 8000, 0, 100000),
  };
}
