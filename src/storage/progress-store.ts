import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { SessionPhase, SessionState } from '../session/session-machine';

export const DB_NAME = 'puzzlo_db';
const DB_VERSION = 1;

export type ProgressStatus = 'in-progress' | 'completed' | 'given-up';

export interface PuzzleProgress {
  puzzleId: string;
  rating: number;
  status: ProgressStatus;
  phase: SessionPhase;
  attempts: number;
  hintsUsed: number;
  updatedAt: number;
  session: SessionState;
  puzzleFingerprint?: string;
}

export interface PuzzleAttempt {
  attemptId: string;
  puzzleId: string;
  timestamp: number;
  phase: SessionPhase;
  correct: boolean;
  moveUci?: string;
}

export interface ProgressStore {
  getProgress(puzzleId: string): Promise<PuzzleProgress | undefined>;
  getProgressMap(): Promise<Map<string, PuzzleProgress>>;
  upsertProgress(progress: PuzzleProgress): Promise<void>;
  listCompletedIds(): Promise<Set<string>>;
  recordAttempt(attempt: Omit<PuzzleAttempt, 'attemptId' | 'timestamp'>): Promise<void>;
  listRecentAttempts(limit?: number): Promise<PuzzleAttempt[]>;
}

interface FilterPreset {
  id: string;
  updatedAt: number;
  filters: Record<string, unknown>;
}

interface MetaRecord {
  key: string;
  value: unknown;
}

interface PuzzloDatabase extends DBSchema {
  puzzle_progress: {
    key: string;
    value: PuzzleProgress;
    indexes: {
      by_status: ProgressStatus;
      by_updated_at: number;
      by_rating: number;
    };
  };
  attempts: {
    key: string;
    value: PuzzleAttempt;
    indexes: {
      by_puzzle_id: string;
      by_timestamp: number;
    };
  };
  filter_presets: {
    key: string;
    value: FilterPreset;
    indexes: {
      by_updated_at: number;
    };
  };
  meta: {
    key: string;
    value: MetaRecord;
  };
}

function isProgressStatus(value: unknown): value is ProgressStatus {
  return value === 'in-progress' || value === 'completed' || value === 'given-up';
}

function isPuzzleProgressRecord(value: unknown): value is PuzzleProgress {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<PuzzleProgress>;
  return (
    typeof record.puzzleId === 'string' &&
    typeof record.rating === 'number' &&
    isProgressStatus(record.status) &&
    typeof record.phase === 'string' &&
    typeof record.attempts === 'number' &&
    typeof record.hintsUsed === 'number' &&
    typeof record.updatedAt === 'number' &&
    record.session !== null &&
    typeof record.session === 'object'
  );
}

function isPuzzleAttemptRecord(value: unknown): value is PuzzleAttempt {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<PuzzleAttempt>;
  return (
    typeof record.attemptId === 'string' &&
    typeof record.puzzleId === 'string' &&
    typeof record.timestamp === 'number' &&
    typeof record.phase === 'string' &&
    typeof record.correct === 'boolean'
  );
}

function newAttemptRecord(
  attempt: Omit<PuzzleAttempt, 'attemptId' | 'timestamp'>,
): PuzzleAttempt {
  return {
    ...attempt,
    attemptId: crypto.randomUUID(),
    timestamp: Date.now(),
  };
}

export class IndexedDbProgressStore implements ProgressStore {
  private databasePromise: Promise<IDBPDatabase<PuzzloDatabase>> | undefined;

  constructor(private readonly databaseName = DB_NAME) {}

  async getProgress(puzzleId: string): Promise<PuzzleProgress | undefined> {
    const record = await (await this.database()).get('puzzle_progress', puzzleId);
    return isPuzzleProgressRecord(record) ? record : undefined;
  }

  async getProgressMap(): Promise<Map<string, PuzzleProgress>> {
    const records = await (await this.database()).getAll('puzzle_progress');
    return new Map(
      records
        .filter(isPuzzleProgressRecord)
        .map((record) => [record.puzzleId, record]),
    );
  }

  async upsertProgress(progress: PuzzleProgress): Promise<void> {
    await (await this.database()).put('puzzle_progress', progress);
  }

  async listCompletedIds(): Promise<Set<string>> {
    const records = await (await this.database()).getAllFromIndex(
      'puzzle_progress',
      'by_status',
      'completed',
    );
    return new Set(
      records.filter(isPuzzleProgressRecord).map((record) => record.puzzleId),
    );
  }

  async recordAttempt(attempt: Omit<PuzzleAttempt, 'attemptId' | 'timestamp'>): Promise<void> {
    const database = await this.database();
    await database.add('attempts', newAttemptRecord(attempt));
  }

  async listRecentAttempts(limit = 20): Promise<PuzzleAttempt[]> {
    const attempts = await (await this.database()).getAllFromIndex(
      'attempts',
      'by_timestamp',
    );
    return attempts
      .filter(isPuzzleAttemptRecord)
      .sort((left, right) => right.timestamp - left.timestamp)
      .slice(0, limit);
  }

  private database(): Promise<IDBPDatabase<PuzzloDatabase>> {
    this.databasePromise ??= openDB<PuzzloDatabase>(this.databaseName, DB_VERSION, {
      upgrade(database) {
        const progress = database.createObjectStore('puzzle_progress', { keyPath: 'puzzleId' });
        progress.createIndex('by_status', 'status');
        progress.createIndex('by_updated_at', 'updatedAt');
        progress.createIndex('by_rating', 'rating');

        const attempts = database.createObjectStore('attempts', { keyPath: 'attemptId' });
        attempts.createIndex('by_puzzle_id', 'puzzleId');
        attempts.createIndex('by_timestamp', 'timestamp');

        const presets = database.createObjectStore('filter_presets', { keyPath: 'id' });
        presets.createIndex('by_updated_at', 'updatedAt');
        database.createObjectStore('meta', { keyPath: 'key' });
      },
    });
    return this.databasePromise;
  }
}

export class InMemoryProgressStore implements ProgressStore {
  private readonly progress = new Map<string, PuzzleProgress>();
  private attempts: PuzzleAttempt[] = [];

  async getProgress(puzzleId: string): Promise<PuzzleProgress | undefined> {
    return this.progress.get(puzzleId);
  }

  async getProgressMap(): Promise<Map<string, PuzzleProgress>> {
    return new Map(this.progress);
  }

  async upsertProgress(progress: PuzzleProgress): Promise<void> {
    this.progress.set(progress.puzzleId, progress);
  }

  async listCompletedIds(): Promise<Set<string>> {
    return new Set(
      [...this.progress.values()]
        .filter((record) => record.status === 'completed')
        .map((record) => record.puzzleId),
    );
  }

  async recordAttempt(attempt: Omit<PuzzleAttempt, 'attemptId' | 'timestamp'>): Promise<void> {
    this.attempts.push(newAttemptRecord(attempt));
  }

  async listRecentAttempts(limit = 20): Promise<PuzzleAttempt[]> {
    return [...this.attempts]
      .sort((left, right) => right.timestamp - left.timestamp)
      .slice(0, limit);
  }

  replaceProgress(records: Iterable<PuzzleProgress>): void {
    this.progress.clear();
    for (const record of records) {
      if (isPuzzleProgressRecord(record)) this.progress.set(record.puzzleId, record);
    }
  }
}

/**
 * Keeps a complete in-memory mirror of the primary store. Any IndexedDB
 * failure (unavailable API, blocked/deleted database, quota errors, corrupt
 * schema) permanently switches this tab to the in-memory fallback instead of
 * failing the application.
 */
export class ResilientProgressStore implements ProgressStore {
  private fallbackActive = false;

  constructor(
    private readonly primary: ProgressStore,
    private readonly fallback: InMemoryProgressStore,
    private readonly onFallback?: (error: unknown) => void,
  ) {}

  get usingFallback(): boolean {
    return this.fallbackActive;
  }

  async getProgress(puzzleId: string): Promise<PuzzleProgress | undefined> {
    if (!this.fallbackActive) {
      try {
        const progress = await this.primary.getProgress(puzzleId);
        if (progress) await this.fallback.upsertProgress(progress);
        return progress;
      } catch (error) {
        this.activateFallback(error);
      }
    }
    return this.fallback.getProgress(puzzleId);
  }

  async getProgressMap(): Promise<Map<string, PuzzleProgress>> {
    if (!this.fallbackActive) {
      try {
        const progressMap = await this.primary.getProgressMap();
        this.fallback.replaceProgress(progressMap.values());
        return progressMap;
      } catch (error) {
        this.activateFallback(error);
      }
    }
    return this.fallback.getProgressMap();
  }

  async upsertProgress(progress: PuzzleProgress): Promise<void> {
    if (!this.fallbackActive) {
      try {
        await this.primary.upsertProgress(progress);
      } catch (error) {
        this.activateFallback(error);
      }
    }
    await this.fallback.upsertProgress(progress);
  }

  async listCompletedIds(): Promise<Set<string>> {
    if (!this.fallbackActive) {
      try {
        return await this.primary.listCompletedIds();
      } catch (error) {
        this.activateFallback(error);
      }
    }
    return this.fallback.listCompletedIds();
  }

  async recordAttempt(attempt: Omit<PuzzleAttempt, 'attemptId' | 'timestamp'>): Promise<void> {
    if (!this.fallbackActive) {
      try {
        await this.primary.recordAttempt(attempt);
        await this.fallback.recordAttempt(attempt);
        return;
      } catch (error) {
        this.activateFallback(error);
      }
    }
    await this.fallback.recordAttempt(attempt);
  }

  async listRecentAttempts(limit = 20): Promise<PuzzleAttempt[]> {
    if (!this.fallbackActive) {
      try {
        return await this.primary.listRecentAttempts(limit);
      } catch (error) {
        this.activateFallback(error);
      }
    }
    return this.fallback.listRecentAttempts(limit);
  }

  private activateFallback(error: unknown): void {
    if (this.fallbackActive) return;
    this.fallbackActive = true;
    try {
      this.onFallback?.(error);
    } catch {
      // Fallback notification must never break storage operations.
    }
  }
}
