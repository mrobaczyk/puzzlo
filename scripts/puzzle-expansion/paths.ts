import { join } from 'node:path';
import type { ExpansionConfig } from './config';

export const candidatePath = (config: ExpansionConfig) =>
  join(config.workDir, 'candidates.jsonl');
export const themeCountsPath = (config: ExpansionConfig) =>
  join(config.workDir, 'theme-counts.json');
export const quickPassPath = (config: ExpansionConfig) =>
  join(config.workDir, 'quick-pass.jsonl');
export const quickFailuresPath = (config: ExpansionConfig) =>
  join(config.workDir, 'quick-failures.jsonl');
export const verifyFailuresPath = (config: ExpansionConfig) =>
  join(config.workDir, 'verify-failures.jsonl');
export const verifiedPath = (config: ExpansionConfig) =>
  join(config.workDir, 'verified.jsonl');
export const withLinesPath = (config: ExpansionConfig) =>
  join(config.workDir, 'with-lines.jsonl');
export const historyFailuresPath = (config: ExpansionConfig) =>
  join(config.workDir, 'history-failures.jsonl');
export const mergedDraftsPath = (config: ExpansionConfig) =>
  join(config.workDir, 'merged-drafts.jsonl');
export const reportPath = (config: ExpansionConfig) => join(config.workDir, 'report.json');
export const existingAuditPath = (config: ExpansionConfig) =>
  join(config.workDir, 'existing-audit.json');
export const gamesCacheDir = (config: ExpansionConfig) => join(config.workDir, 'games');
