import { describe, expect, it } from 'vitest';
import { UPGRADES, emptyLevels, fmt, isMaxed, stats, upgradeCost } from './upgrades';

describe('upgrades', () => {
  it('costs grow with level', () => {
    for (const u of UPGRADES) {
      expect(upgradeCost(u, 0)).toBe(Math.ceil(u.baseCost));
      expect(upgradeCost(u, 5)).toBeGreaterThan(upgradeCost(u, 4));
    }
  });

  it('every upgrade improves its stat', () => {
    const base = stats(emptyLevels());
    for (const u of UPGRADES) {
      const lv = { ...emptyLevels(), [u.id]: 3 };
      expect(stats(lv)).not.toEqual(base);
      expect(u.describe(3)).toBeTruthy();
    }
  });

  it('particle collisions beat wall hits at the start', () => {
    const s = stats(emptyLevels());
    expect(s.collisionPoints).toBeGreaterThan(s.wallPoints * s.placedWallMultiplier);
  });

  it('respects max levels', () => {
    const p = UPGRADES.find((u) => u.id === 'stability')!;
    expect(isMaxed(p, p.max!)).toBe(true);
    expect(isMaxed(p, 0)).toBe(false);
  });
});

describe('fmt', () => {
  it('formats big numbers', () => {
    expect(fmt(5)).toBe('5');
    expect(fmt(2.5)).toBe('2.5');
    expect(fmt(999)).toBe('999');
    expect(fmt(1234)).toBe('1.23K');
    expect(fmt(45_600_000)).toBe('45.6M');
  });
});
