import { describe, expect, it } from 'vitest';
import { cpWinningChances, povDiff, povChances } from '../src/engine/winning-chances';

describe('Lichess winning chances', () => {
  it('is symmetric around equal play', () => {
    expect(cpWinningChances(0)).toBe(0);
    expect(povChances('white', { cp: 0 })).toBeCloseTo(0);
    expect(povChances('black', { cp: 0 })).toBeCloseTo(0);
    expect(cpWinningChances(100)).toBeGreaterThan(0);
    expect(cpWinningChances(-100)).toBeLessThan(0);
  });

  it('measures positive advantage for the better side regardless of color', () => {
    expect(povDiff('white', { cp: 100 }, { cp: -100 })).toBeGreaterThan(0);
    expect(povDiff('black', { cp: -100 }, { cp: 100 })).toBeGreaterThan(0);
  });

  it('maps mate scores to extreme winning chances', () => {
    expect(povChances('white', { mate: 3 })).toBeGreaterThan(0.9);
    expect(povChances('white', { mate: -3 })).toBeLessThan(-0.9);
  });
});
