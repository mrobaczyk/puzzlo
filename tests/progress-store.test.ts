import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  InMemoryProgressStore,
  IndexedDbProgressStore,
  ResilientProgressStore,
  type ProgressStore,
  type PuzzleProgress,
} from '../src/storage/progress-store';
import { createSession } from '../src/session/session-machine';
import { puzzles } from '../src/data/puzzles';

class FlakyProgressStore implements ProgressStore {
  readonly inner = new InMemoryProgressStore();
  fail = false;

  private check(): void {
    if (this.fail) throw new Error('IndexedDB unavailable');
  }

  async getProgress(puzzleId: string) {
    this.check();
    return this.inner.getProgress(puzzleId);
  }

  async getProgressMap() {
    this.check();
    return this.inner.getProgressMap();
  }

  async upsertProgress(progress: PuzzleProgress) {
    this.check();
    await this.inner.upsertProgress(progress);
  }

  async listCompletedIds() {
    this.check();
    return this.inner.listCompletedIds();
  }

  async recordAttempt(attempt: Parameters<ProgressStore['recordAttempt']>[0]) {
    this.check();
    await this.inner.recordAttempt(attempt);
  }

  async listRecentAttempts(limit?: number) {
    this.check();
    return this.inner.listRecentAttempts(limit);
  }
}

describe('IndexedDbProgressStore', () => {
  it('persists session progress and returns completed IDs', async () => {
    const store = new IndexedDbProgressStore(`puzzlo-test-${crypto.randomUUID()}`);
    const puzzle = puzzles[0]!;
    const session = { ...createSession(puzzle), phase: 'complete' as const };

    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'completed',
      phase: 'complete',
      attempts: 2,
      hintsUsed: 1,
      updatedAt: 123,
      session,
    });
    await store.recordAttempt({
      puzzleId: puzzle.id,
      phase: 'tree',
      correct: false,
      moveUci: 'e2e4',
    });

    expect((await store.getProgress(puzzle.id))?.session.phase).toBe('complete');
    expect(await store.listCompletedIds()).toEqual(new Set([puzzle.id]));
    expect(await store.listRecentAttempts()).toMatchObject([
      { puzzleId: puzzle.id, phase: 'tree', correct: false, moveUci: 'e2e4' },
    ]);
  });

  it('does not count a surrendered puzzle as completed', async () => {
    const store = new IndexedDbProgressStore(`puzzlo-test-${crypto.randomUUID()}`);
    const puzzle = puzzles[0]!;
    const session = { ...createSession(puzzle), phase: 'given-up' as const };
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'given-up',
      phase: 'given-up',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: 123,
      session,
    });

    expect((await store.getProgress(puzzle.id))?.session.phase).toBe('given-up');
    expect(await store.listCompletedIds()).toEqual(new Set());
  });

  it('ignores corrupt progress records instead of failing reads', async () => {
    const databaseName = `puzzlo-test-${crypto.randomUUID()}`;
    const store = new IndexedDbProgressStore(databaseName);
    const puzzle = puzzles[0]!;
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'diagnosis',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: 123,
      session: createSession(puzzle),
    });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction('puzzle_progress', 'readwrite');
        transaction
          .objectStore('puzzle_progress')
          .put({ puzzleId: 'corrupt', status: 'completed' });
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });

    const progressMap = await store.getProgressMap();
    expect([...progressMap.keys()]).toEqual([puzzle.id]);
    expect(await store.getProgress('corrupt')).toBeUndefined();
    expect(await store.listCompletedIds()).toEqual(new Set());
  });
});

describe('ResilientProgressStore', () => {
  it('falls back to memory when IndexedDB is unavailable at startup', async () => {
    const primary = new FlakyProgressStore();
    primary.fail = true;
    const errors: unknown[] = [];
    const store = new ResilientProgressStore(
      primary,
      new InMemoryProgressStore(),
      (error) => errors.push(error),
    );
    const puzzle = puzzles[0]!;
    const session = { ...createSession(puzzle), phase: 'complete' as const };

    expect(await store.getProgressMap()).toEqual(new Map());
    expect(store.usingFallback).toBe(true);
    expect(errors).toHaveLength(1);

    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'completed',
      phase: 'complete',
      attempts: 1,
      hintsUsed: 0,
      updatedAt: 456,
      session,
    });
    await store.recordAttempt({ puzzleId: puzzle.id, phase: 'tree', correct: true });

    expect((await store.getProgressMap()).get(puzzle.id)?.status).toBe('completed');
    expect(await store.listCompletedIds()).toEqual(new Set([puzzle.id]));
    expect(await store.listRecentAttempts()).toMatchObject([
      { puzzleId: puzzle.id, phase: 'tree', correct: true },
    ]);
    expect(errors).toHaveLength(1);
  });

  it('keeps previously loaded progress when a later write fails', async () => {
    const puzzle = puzzles[0]!;
    const session = createSession(puzzle);
    const primary = new FlakyProgressStore();
    await primary.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'in-progress',
      phase: 'diagnosis',
      attempts: 0,
      hintsUsed: 0,
      updatedAt: 100,
      session,
    });
    const errors: unknown[] = [];
    const store = new ResilientProgressStore(
      primary,
      new InMemoryProgressStore(),
      (error) => errors.push(error),
    );

    expect((await store.getProgressMap()).get(puzzle.id)?.status).toBe('in-progress');
    primary.fail = true;
    await store.upsertProgress({
      puzzleId: puzzle.id,
      rating: puzzle.rating,
      status: 'completed',
      phase: 'complete',
      attempts: 2,
      hintsUsed: 1,
      updatedAt: 200,
      session: { ...session, phase: 'complete' },
    });

    expect(store.usingFallback).toBe(true);
    expect(errors).toHaveLength(1);
    expect((await store.getProgress(puzzle.id))?.status).toBe('completed');
    expect(await store.listCompletedIds()).toEqual(new Set([puzzle.id]));
  });
});
