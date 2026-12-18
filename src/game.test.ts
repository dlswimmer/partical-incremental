import { describe, expect, it } from 'vitest';
import { Game, chainBonus } from './game';

function particle(g: Game, x: number, vx: number, tier = 0) {
  return {
    x, y: 400, vx, vy: 0, r: g.radiusFor(tier), tier, age: 0, life: 10, hits: 0,
    flash: 0, shard: false, fuse: -1, dead: false, trail: [],
  };
}

describe('fusion', () => {
  it('fuses two same-tier particles into the next tier and pays out', () => {
    const g = new Game();
    g.particles.push(particle(g, 380, 200), particle(g, 420, -200));
    for (let i = 0; i < 10; i++) g.update(1 / 60);
    expect(g.particles).toHaveLength(1);
    expect(g.particles[0].tier).toBe(1);
    expect(g.particles[0].vx).toBeCloseTo(0);
    expect(g.discovered).toBe(1);
    expect(g.points).toBeGreaterThan(0);
  });

  it('bounces particles of different tiers', () => {
    const g = new Game();
    g.particles.push(particle(g, 380, 200, 0), particle(g, 425, -200, 1));
    for (let i = 0; i < 10; i++) g.update(1 / 60);
    expect(g.particles).toHaveLength(2);
  });

  it('reaching the unstable tier goes supernova and spawns shards', () => {
    const g = new Game();
    const t = g.s.unstableTier - 1;
    g.particles.push(particle(g, 370, 200, t), particle(g, 430, -200, t));
    for (let i = 0; i < 120; i++) g.update(1 / 60);
    expect(g.supernovas).toBe(1);
    expect(g.particles.filter((p) => p.shard).length).toBeGreaterThan(0);
  });

  it('chain bonus grows with chain length', () => {
    expect(chainBonus(1)).toBe(1);
    expect(chainBonus(5)).toBeGreaterThan(chainBonus(2));
  });
});

describe('save', () => {
  it('round-trips wells, walls and discoveries', () => {
    const g = new Game();
    g.levels.wells = 2;
    g.levels.walls = 1;
    g.recompute();
    g.addWell(200, 200);
    g.addWall({ x1: 100, y1: 100, x2: 200, y2: 120 });
    g.discovered = 3;
    const g2 = new Game();
    g2.load(JSON.parse(JSON.stringify(g.toSave())));
    expect(g2.wells).toHaveLength(1);
    expect(g2.walls).toHaveLength(1);
    expect(g2.discovered).toBe(3);
  });

  it('loads a v1 save without crashing', () => {
    const g = new Game();
    g.load({ points: 50, totalEarned: 80, levels: { particles: 2, split: 3 } as never, walls: [] } as never);
    expect(g.levels.particles).toBe(2);
    expect(g.wells).toHaveLength(0);
  });
});
