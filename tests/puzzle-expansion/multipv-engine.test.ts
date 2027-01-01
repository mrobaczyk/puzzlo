import { describe, expect, it } from 'vitest';
import { parseMultiPvInfo } from '../../scripts/puzzle-expansion/multipv-engine';

describe('MultiPV UCI parsing', () => {
  it('keeps the deepest line per multipv and its mate score', () => {
    const pvs = parseMultiPvInfo(
      [
        'info depth 10 multipv 1 score cp 40 pv e2e4 e7e5',
        'info depth 16 multipv 1 score mate 3 pv d1h5 g8f6',
        'info depth 16 multipv 2 score cp -120 pv e2e4 c7c5',
        'info depth 15 multipv 2 score cp -50 pv e2e4 c7c5',
      ],
      'fen',
    );
    expect(pvs).toHaveLength(2);
    expect(pvs[0]).toMatchObject({ move: 'd1h5', mateIn: 3 });
    expect(pvs[0]!.scoreForMoverCp).toBeGreaterThan(99_000);
    expect(pvs[1]).toMatchObject({ move: 'e2e4', scoreForMoverCp: -120 });
  });

  it('ignores bound scores and missing pv lines', () => {
    const pvs = parseMultiPvInfo(
      [
        'info depth 16 multipv 1 score cp 45 lowerbound pv e2e4',
        'info depth 16 multipv 1 score cp 30 pv d2d4',
        'info depth 16 multipv 2 score cp 10',
      ],
      'fen',
    );
    expect(pvs).toHaveLength(1);
    expect(pvs[0]!.move).toBe('d2d4');
    expect(pvs[0]!.scoreForMoverCp).toBe(30);
  });
});
