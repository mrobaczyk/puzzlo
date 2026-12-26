import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { IndexedDbProgressStore } from '../src/storage/progress-store';
import { createSession } from '../src/session/session-machine';
import { puzzles } from '../src/data/puzzles';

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
});
