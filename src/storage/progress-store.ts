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

export class IndexedDbProgressStore {
  private databasePromise: Promise<IDBPDatabase<PuzzloDatabase>> | undefined;

  constructor(private readonly databaseName = DB_NAME) {}

  async getProgress(puzzleId: string): Promise<PuzzleProgress | undefined> {
    return (await this.database()).get('puzzle_progress', puzzleId);
  }

  async getProgressMap(): Promise<Map<string, PuzzleProgress>> {
    const records = await (await this.database()).getAll('puzzle_progress');
    return new Map(records.map((record) => [record.puzzleId, record]));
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
    return new Set(records.map((record) => record.puzzleId));
  }

  async recordAttempt(attempt: Omit<PuzzleAttempt, 'attemptId' | 'timestamp'>): Promise<void> {
    const database = await this.database();
    await database.add('attempts', {
      ...attempt,
      attemptId: crypto.randomUUID(),
      timestamp: Date.now(),
    });
  }

  async listRecentAttempts(limit = 20): Promise<PuzzleAttempt[]> {
    const attempts = await (await this.database()).getAllFromIndex(
      'attempts',
      'by_timestamp',
    );
    return attempts.sort((left, right) => right.timestamp - left.timestamp).slice(0, limit);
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
