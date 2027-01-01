import { describe, expect, it } from 'vitest';
import { readConfig } from '../../scripts/puzzle-expansion/config';

describe('expansion config', () => {
  it('uses depth 16 MultiPV 2 defaults and target 3000', () => {
    const config = readConfig({ STOCKFISH_PATH: 'stockfish.exe' });
    expect(config.quickLimit).toEqual({ kind: 'depth', depth: 16 });
    expect(config.verifyLimit).toEqual({ kind: 'depth', depth: 16 });
    expect(config.branchLimit).toEqual({ kind: 'depth', depth: 16 });
    expect(config.branchMultiPv).toBe(3);
    expect(config.targetCount).toBe(3000);
    expect(config.minTargetCount).toBe(1000);
    expect(config.stretchTargetCount).toBe(5000);
    expect(config.concurrency).toBe(12);
  });

  it('requires STOCKFISH_PATH', () => {
    expect(() => readConfig({})).toThrow('STOCKFISH_PATH');
  });
});
