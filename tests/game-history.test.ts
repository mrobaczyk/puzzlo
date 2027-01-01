import { describe, expect, it } from 'vitest';
import { puzzles } from '../src/data/puzzles';
import { renderGameHistoryLine } from '../src/ui/tree-render';

const basePuzzle = puzzles.find((item) => item.id === 'Rh3aa')!;
const fullHistory = basePuzzle.start.historyUci!;

function historyMarkup(length: number): string {
  const puzzle = {
    ...basePuzzle,
    start: { ...basePuzzle.start, historyUci: fullHistory.slice(0, length) },
  };
  return renderGameHistoryLine(puzzle, undefined, { expanded: false });
}

describe('game history collapsing', () => {
  it('does not collapse when fewer than four plies would be hidden', () => {
    for (const length of [13, 14]) {
      const markup = historyMarkup(length);
      expect(markup).not.toContain('game-history-expand');
      expect(markup.match(/data-move-token="history:/g)).toHaveLength(length);
    }
  });

  it('collapses at least four plies with a move range', () => {
    for (const length of [15, 16]) {
      const markup = historyMarkup(length);
      expect(markup).toContain('game-history-expand');
      expect(markup).toContain('aria-label="Show hidden moves 4 - 5"');
      expect(markup).toContain('>⋯</button>');
    }
  });
});
