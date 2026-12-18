// Pure physics helpers: no DOM, no game state. Covered by physics.test.ts.

export interface Vec {
  x: number;
  y: number;
}

export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Closest point on segment `s` to point (px, py). */
export function closestPointOnSegment(s: Segment, px: number, py: number): Vec {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: s.x1, y: s.y1 };
  let t = ((px - s.x1) * dx + (py - s.y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return { x: s.x1 + t * dx, y: s.y1 + t * dy };
}

export function distanceToSegment(s: Segment, px: number, py: number): number {
  const c = closestPointOnSegment(s, px, py);
  return Math.hypot(px - c.x, py - c.y);
}

/**
 * Resolve a circle against a segment (treated as a capsule of radius `thickness`).
 * Pushes the body out and reflects its velocity. Returns the contact point if a
 * bounce happened (body was moving into the wall), otherwise null.
 */
export function collideBodySegment(b: Body, s: Segment, thickness = 0, restitution = 1): Vec | null {
  const c = closestPointOnSegment(s, b.x, b.y);
  let nx = b.x - c.x;
  let ny = b.y - c.y;
  const dist = Math.hypot(nx, ny);
  const minDist = b.r + thickness;
  if (dist >= minDist) return null;

  if (dist === 0) {
    // Centre exactly on the wall: use the segment's normal.
    const sx = s.x2 - s.x1;
    const sy = s.y2 - s.y1;
    const len = Math.hypot(sx, sy) || 1;
    nx = -sy / len;
    ny = sx / len;
  } else {
    nx /= dist;
    ny /= dist;
  }

  // Push out of the wall.
  const overlap = minDist - dist;
  b.x += nx * overlap;
  b.y += ny * overlap;

  const vn = b.vx * nx + b.vy * ny;
  if (vn >= 0) return null; // already moving away
  b.vx -= (1 + restitution) * vn * nx;
  b.vy -= (1 + restitution) * vn * ny;
  return c;
}

/**
 * Keep a body inside an axis-aligned box [0,w]x[0,h]. Returns the contact
 * point of the bounce, or null.
 */
export function collideBodyBounds(b: Body, w: number, h: number): Vec | null {
  let hit: Vec | null = null;
  if (b.x - b.r < 0) {
    b.x = b.r;
    if (b.vx < 0) {
      b.vx = -b.vx;
      hit = { x: 0, y: b.y };
    }
  } else if (b.x + b.r > w) {
    b.x = w - b.r;
    if (b.vx > 0) {
      b.vx = -b.vx;
      hit = { x: w, y: b.y };
    }
  }
  if (b.y - b.r < 0) {
    b.y = b.r;
    if (b.vy < 0) {
      b.vy = -b.vy;
      hit = { x: b.x, y: 0 };
    }
  } else if (b.y + b.r > h) {
    b.y = h - b.r;
    if (b.vy > 0) {
      b.vy = -b.vy;
      hit = { x: b.x, y: h };
    }
  }
  return hit;
}

/**
 * Elastic collision between two bodies with mass proportional to area.
 * Returns the contact point if they were approaching, otherwise null.
 */
export function collideBodies(a: Body, b: Body): Vec | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.r + b.r;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist) return null;

  const dist = Math.sqrt(distSq) || 0.0001;
  const nx = dx / dist;
  const ny = dy / dist;
  const ma = a.r * a.r;
  const mb = b.r * b.r;
  const total = ma + mb;

  // Separate proportionally to mass.
  const overlap = minDist - dist;
  a.x -= nx * overlap * (mb / total);
  a.y -= ny * overlap * (mb / total);
  b.x += nx * overlap * (ma / total);
  b.y += ny * overlap * (ma / total);

  const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (rv >= 0) return null; // separating

  const impulse = (-2 * rv) / total;
  a.vx -= impulse * mb * nx;
  a.vy -= impulse * mb * ny;
  b.vx += impulse * ma * nx;
  b.vy += impulse * ma * ny;

  return { x: a.x + nx * a.r, y: a.y + ny * a.r };
}

/** Uniform grid for broad-phase pair finding. */
export class SpatialHash {
  private cells = new Map<number, number[]>();
  constructor(private cellSize: number) {}

  private key(cx: number, cy: number): number {
    return (cx + 1024) * 4096 + (cy + 1024);
  }

  build(bodies: readonly Body[]): void {
    this.cells.clear();
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const k = this.key(Math.floor(b.x / this.cellSize), Math.floor(b.y / this.cellSize));
      let list = this.cells.get(k);
      if (!list) this.cells.set(k, (list = []));
      list.push(i);
    }
  }

  /** Calls fn(i, j) once for every candidate pair with i < j. */
  forEachPair(bodies: readonly Body[], fn: (i: number, j: number) => void): void {
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const cx = Math.floor(b.x / this.cellSize);
      const cy = Math.floor(b.y / this.cellSize);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const list = this.cells.get(this.key(cx + ox, cy + oy));
          if (!list) continue;
          for (const j of list) if (j > i) fn(i, j);
        }
      }
    }
  }
}
