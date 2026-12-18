import { describe, expect, it } from 'vitest';
import { collideBodies, collideBodyBounds, collideBodySegment, distanceToSegment, SpatialHash } from './physics';

describe('collideBodySegment', () => {
  it('reflects a body moving into a horizontal wall', () => {
    const b = { x: 50, y: 95, vx: 10, vy: 100, r: 8 };
    const hit = collideBodySegment(b, { x1: 0, y1: 100, x2: 200, y2: 100 });
    expect(hit).not.toBeNull();
    expect(b.vy).toBeCloseTo(-100);
    expect(b.vx).toBeCloseTo(10);
    expect(b.y).toBeCloseTo(92);
  });

  it('ignores bodies moving away', () => {
    const b = { x: 50, y: 95, vx: 0, vy: -100, r: 8 };
    expect(collideBodySegment(b, { x1: 0, y1: 100, x2: 200, y2: 100 })).toBeNull();
  });

  it('bounces off segment endpoints', () => {
    const b = { x: 205, y: 100, vx: -50, vy: 0, r: 8 };
    expect(collideBodySegment(b, { x1: 0, y1: 100, x2: 200, y2: 100 })).not.toBeNull();
    expect(b.vx).toBeCloseTo(50);
  });
});

describe('collideBodies', () => {
  it('swaps velocities for equal masses head-on', () => {
    const a = { x: 0, y: 0, vx: 100, vy: 0, r: 10 };
    const b = { x: 15, y: 0, vx: -50, vy: 0, r: 10 };
    expect(collideBodies(a, b)).not.toBeNull();
    expect(a.vx).toBeCloseTo(-50);
    expect(b.vx).toBeCloseTo(100);
  });

  it('conserves momentum and energy for unequal masses', () => {
    const a = { x: 0, y: 0, vx: 120, vy: 30, r: 10 };
    const b = { x: 18, y: 4, vx: -40, vy: 0, r: 6 };
    const ma = 100, mb = 36;
    const p0 = [ma * a.vx + mb * b.vx, ma * a.vy + mb * b.vy];
    const e0 = ma * (a.vx ** 2 + a.vy ** 2) + mb * (b.vx ** 2 + b.vy ** 2);
    collideBodies(a, b);
    expect(ma * a.vx + mb * b.vx).toBeCloseTo(p0[0]);
    expect(ma * a.vy + mb * b.vy).toBeCloseTo(p0[1]);
    expect(ma * (a.vx ** 2 + a.vy ** 2) + mb * (b.vx ** 2 + b.vy ** 2)).toBeCloseTo(e0);
  });

  it('does nothing when apart', () => {
    const a = { x: 0, y: 0, vx: 1, vy: 0, r: 5 };
    const b = { x: 20, y: 0, vx: -1, vy: 0, r: 5 };
    expect(collideBodies(a, b)).toBeNull();
  });
});

describe('collideBodyBounds', () => {
  it('keeps bodies inside the box', () => {
    const b = { x: 2, y: 50, vx: -10, vy: 0, r: 5 };
    expect(collideBodyBounds(b, 100, 100)).not.toBeNull();
    expect(b.x).toBe(5);
    expect(b.vx).toBe(10);
  });
});

describe('SpatialHash', () => {
  it('finds nearby pairs once', () => {
    const bodies = [
      { x: 10, y: 10, vx: 0, vy: 0, r: 5 },
      { x: 18, y: 10, vx: 0, vy: 0, r: 5 },
      { x: 500, y: 500, vx: 0, vy: 0, r: 5 },
    ];
    const h = new SpatialHash(48);
    h.build(bodies);
    const pairs: string[] = [];
    h.forEachPair(bodies, (i, j) => pairs.push(`${i}-${j}`));
    expect(pairs).toEqual(['0-1']);
  });
});

it('distanceToSegment', () => {
  expect(distanceToSegment({ x1: 0, y1: 0, x2: 10, y2: 0 }, 5, 3)).toBeCloseTo(3);
  expect(distanceToSegment({ x1: 0, y1: 0, x2: 10, y2: 0 }, 13, 4)).toBeCloseTo(5);
});
