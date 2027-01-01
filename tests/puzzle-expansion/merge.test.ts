import { describe, expect, it } from 'vitest';
import { mergePuzzleSets } from '../../scripts/puzzle-expansion/merge-puzzles';
import { puzzles } from '../../src/data/puzzles';

describe('puzzle merge', () => {
  it('keeps existing order and rejects duplicate ids', () => {
    const existing = puzzles.slice(0, 2);
    const duplicate = existing[0]!;
    const extra = {
      ...existing[0]!,
      id: 'new01',
      rating: 1234,
    };
    const merged = mergePuzzleSets(existing, [extra, duplicate]);
    expect(merged.slice(0, 2)).toEqual(existing);
    expect(merged.map((puzzle) => puzzle.id)).toEqual([existing[0]!.id, existing[1]!.id, 'new01']);
  });
});
