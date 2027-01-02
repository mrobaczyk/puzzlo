import { describe, expect, it } from 'vitest';
import {
  pruneDuplicateSolverSequences,
  pruneInterpositionDuplicates,
} from '../src/chess/variation-lines';
import { puzzles } from '../src/data/puzzles';

describe('variation line pruning', () => {
  it('removes variations that repeat a continuation after an opponent interposition', () => {
    const puzzle = puzzles.find((item) => item.id === 'bFV4j')!;
    expect(puzzle.tree.lines.map((line) => line.id)).toEqual(['queen-mate', 'short-mate']);
  });

  it('keeps only the longest variation for the same final mating move', () => {
    const puzzle = puzzles.find((item) => item.id === 'MgCEe')!;
    expect(puzzle.tree.lines.map((line) => line.id)).toEqual(['line-1']);
  });

  it('keeps only the longest variation for the same final drawing move', () => {
    const puzzle = puzzles.find((item) => item.id === 'I5OkL')!;
    expect(puzzle.tree.lines.map((line) => line.id)).toEqual(['main', 'branch-2']);
  });

  it('keeps non-mating branches that share the same final move', () => {
    const puzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
    expect(puzzle.tree.lines.map((line) => line.id)).toEqual([
      'main',
      'branch-3',
      'branch-4',
    ]);
    expect(puzzle.tree.lines.find((line) => line.id === 'branch-4')?.moves.slice(-2)).toEqual([
      'c7c8q',
      'd7c8',
    ]);
  });

  it('keeps genuinely distinct branches', () => {
    const lines = [
      { id: 'first', moves: ['a2a3', 'a7a6', 'b2b3'] },
      { id: 'second', moves: ['a2a3', 'b7b6', 'b2b3'] },
      { id: 'third', moves: ['a2a3', 'a7a6', 'c2c3'] },
    ];
    expect(pruneInterpositionDuplicates(lines).map((line) => line.id)).toEqual([
      'first',
      'second',
      'third',
    ]);
  });

  it('drops shorter lines whose solver moves are a prefix of a longer line, ignoring check status', () => {
    const lines = [
      { id: 'main', moves: ['b2b1n', 'c3b2', 'b1a3', 'b2a3', 'b5c4'] },
      { id: 'branch-2', moves: ['b2b1n', 'c3c2', 'b1a3'] },
    ];
    expect(pruneDuplicateSolverSequences(lines).map((line) => line.id)).toEqual(['main']);
  });

  it('keeps the longer line and drops the interposition-free duplicate', () => {
    const lines = [
      { id: 'plain', moves: ['a2a3', 'a7a6', 'b2b3'] },
      { id: 'blocked', moves: ['a2a3', 'b7b5', 'b2b4', 'a7a6', 'b2b3'] },
    ];
    expect(pruneInterpositionDuplicates(lines).map((line) => line.id)).toEqual(['blocked']);
  });
});
