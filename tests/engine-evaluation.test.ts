import { describe, expect, it } from 'vitest';
import {
  classifyWhiteScore,
  formatEngineScore,
  parseUciAnalysis,
} from '../src/engine/evaluation';

describe('Stockfish evaluation parsing', () => {
  it('uses the deepest score and converts it to White perspective', () => {
    const result = parseUciAnalysis(
      [
        'info depth 10 score cp 220 nodes 100',
        'info depth 14 score cp 180 nodes 500',
      ],
      'b',
      'bestmove e2e4',
    );

    expect(result).toEqual({ depth: 14, bestMove: 'e2e4', scoreWhiteCp: -180 });
  });

  it('converts mate scores and classifies them by advantage', () => {
    const result = parseUciAnalysis(
      ['info depth 12 score mate 3 nodes 200'],
      'w',
      'bestmove d8h4',
    );

    expect(result.scoreWhiteCp).toBe(99_997);
    expect(classifyWhiteScore(result.scoreWhiteCp)).toBe('white-advantage');
    expect(formatEngineScore(result.scoreWhiteCp)).toBe('+MATE');
  });

  it('uses the documented 1.5-pawn threshold for position assessments', () => {
    expect(classifyWhiteScore(149)).toBe('balanced');
    expect(classifyWhiteScore(150)).toBe('white-advantage');
    expect(classifyWhiteScore(-150)).toBe('black-advantage');
  });

  it('rejects missing evaluations and terminal positions without a best move', () => {
    expect(() => parseUciAnalysis([], 'w', 'bestmove e2e4')).toThrow(
      'no centipawn or mate evaluation',
    );
    expect(() =>
      parseUciAnalysis(['info depth 1 score cp 0'], 'w', 'bestmove (none)'),
    ).toThrow('invalid best move');
  });
});
