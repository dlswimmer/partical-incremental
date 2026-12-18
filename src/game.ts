import {
  type Body,
  type Segment,
  type Vec,
  SpatialHash,
  collideBodies,
  collideBodyBounds,
  collideBodySegment,
  distanceToSegment,
} from './physics';
import { type Levels, type Stats, emptyLevels, fmt, stats } from './upgrades';

export const WORLD_W = 800;
export const WORLD_H = 800;
export const LAUNCHER: Vec = { x: WORLD_W / 2, y: WORLD_H - 24 };
export const WALL_THICKNESS = 4;
export const WALL_MIN_LEN = 24;
export const WALL_MAX_LEN = 260;
const HARD_PARTICLE_CAP = 400;
const MAX_FX = 1500;
const MAX_TEXTS = 90;
const LAUNCH_COOLDOWN = 0.12;

export interface Particle extends Body {
  age: number;
  life: number;
  hue: number;
  hits: number;
  /** Seconds left of the white flash after a hit. */
  flash: number;
  spark: boolean;
  /** Recent positions, newest last, for the motion trail. */
  trail: number[];
}

const TRAIL_LEN = 10;

export interface Wall extends Segment {
  glow: number;
  hue: number;
}

interface Fx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  hue: number;
  size: number;
}

interface Ring {
  x: number;
  y: number;
  age: number;
  life: number;
  hue: number;
  maxR: number;
}

interface FloatText {
  x: number;
  y: number;
  age: number;
  text: string;
  hue: number;
  big: boolean;
}

export interface SaveData {
  version: 1;
  points: number;
  totalEarned: number;
  levels: Levels;
  walls: Segment[];
}

export class Game {
  points = 0;
  totalEarned = 0;
  levels: Levels = emptyLevels();
  s: Stats = stats(this.levels);
  walls: Wall[] = [];
  particles: Particle[] = [];

  private fx: Fx[] = [];
  private rings: Ring[] = [];
  private texts: FloatText[] = [];
  private hash = new SpatialHash(48);
  private launchCooldown = 0;
  private autoTimer = 0;
  private shake = 0;
  private time = 0;
  private hueCursor = Math.random() * 360;
  /** Recent earnings for the points/sec readout: [time, amount]. */
  private earnLog: [number, number][] = [];

  aim: Vec | null = null;
  wallPreview: Segment | null = null;

  recompute(): void {
    this.s = stats(this.levels);
  }

  get freeWallSlots(): number {
    return this.s.wallSlots - this.walls.length;
  }

  get liveParticles(): number {
    let n = 0;
    for (const p of this.particles) if (!p.spark) n++;
    return n;
  }

  pointsPerSecond(): number {
    const cutoff = this.time - 5;
    let sum = 0;
    for (const [t, a] of this.earnLog) if (t >= cutoff) sum += a;
    return sum / 5;
  }

  // ---------------------------------------------------------------- actions

  canLaunch(): boolean {
    return this.launchCooldown <= 0 && this.liveParticles < this.s.maxParticles;
  }

  /** Launch toward a world-space target. Returns false if on cooldown or full. */
  launchToward(tx: number, ty: number): boolean {
    if (!this.canLaunch()) return false;
    let dx = tx - LAUNCHER.x;
    let dy = ty - LAUNCHER.y;
    if (dy > -10) dy = -10; // always fire upward-ish
    const len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    this.spawnParticle(LAUNCHER.x, LAUNCHER.y - 6, dx * this.s.launchSpeed, dy * this.s.launchSpeed, false);
    this.launchCooldown = LAUNCH_COOLDOWN;
    this.ring(LAUNCHER.x, LAUNCHER.y - 6, this.hueCursor, 30, 0.35);
    return true;
  }

  private spawnParticle(x: number, y: number, vx: number, vy: number, spark: boolean, hue?: number): Particle {
    if (hue === undefined) {
      this.hueCursor = (this.hueCursor + 47) % 360;
      hue = this.hueCursor;
    }
    const p: Particle = {
      x,
      y,
      vx,
      vy,
      r: spark ? Math.max(4, this.s.radius * 0.55) : this.s.radius,
      age: 0,
      life: spark ? Math.min(3, this.s.lifespan * 0.4) : this.s.lifespan,
      hue,
      hits: 0,
      flash: 0.15,
      spark,
      trail: [],
    };
    this.particles.push(p);
    return p;
  }

  addWall(seg: Segment): boolean {
    if (this.freeWallSlots <= 0) return false;
    const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
    if (len < WALL_MIN_LEN) return false;
    this.walls.push({ ...seg, glow: 1, hue: (this.walls.length * 61 + 180) % 360 });
    return true;
  }

  /** Remove the wall nearest (x, y) if within reach. */
  removeWallAt(x: number, y: number): boolean {
    let best = -1;
    let bestD = 16;
    this.walls.forEach((w, i) => {
      const d = distanceToSegment(w, x, y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return false;
    const [w] = this.walls.splice(best, 1);
    this.burst((w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2, w.hue, 14, 160);
    return true;
  }

  /** Clamp a drag into a valid wall segment (max length). */
  static clampWall(x1: number, y1: number, x2: number, y2: number): Segment {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len > WALL_MAX_LEN) {
      x2 = x1 + (dx / len) * WALL_MAX_LEN;
      y2 = y1 + (dy / len) * WALL_MAX_LEN;
    }
    return { x1, y1, x2, y2 };
  }

  // ------------------------------------------------------------- simulation

  update(dt: number): void {
    this.time += dt;
    this.launchCooldown -= dt;
    this.shake = Math.max(0, this.shake - dt * 30);

    if (this.s.autoInterval !== Infinity) {
      this.autoTimer += dt;
      if (this.autoTimer >= this.s.autoInterval) {
        if (this.liveParticles < this.s.maxParticles) {
          this.autoTimer = 0;
          const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
          this.launchCooldown = 0;
          this.launchToward(LAUNCHER.x + Math.cos(angle) * 100, LAUNCHER.y + Math.sin(angle) * 100);
        } else {
          this.autoTimer = this.s.autoInterval;
        }
      }
    }

    // Substep so fast particles do not tunnel through walls.
    let maxV = 0;
    for (const p of this.particles) maxV = Math.max(maxV, Math.abs(p.vx) + Math.abs(p.vy));
    const steps = Math.min(10, Math.max(1, Math.ceil((maxV * dt) / 5)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.step(h);

    // Age particles.
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      p.flash = Math.max(0, p.flash - dt);
      p.trail.push(p.x, p.y);
      if (p.trail.length > TRAIL_LEN * 2) p.trail.splice(0, 2);
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        this.ring(p.x, p.y, p.hue, p.r * 3, 0.4);
        this.burst(p.x, p.y, p.hue, p.spark ? 4 : 10, 90);
      }
    }

    for (const w of this.walls) w.glow = Math.max(0, w.glow - dt * 3);
    this.updateFx(dt);

    const cutoff = this.time - 5;
    while (this.earnLog.length && this.earnLog[0][0] < cutoff) this.earnLog.shift();
  }

  private step(h: number): void {
    const ps = this.particles;
    for (const p of ps) {
      p.x += p.vx * h;
      p.y += p.vy * h;
    }

    // Particle vs particle.
    this.hash.build(ps);
    const spawned: [Particle, Particle, Vec][] = [];
    this.hash.forEachPair(ps, (i, j) => {
      const a = ps[i];
      const b = ps[j];
      const c = collideBodies(a, b);
      if (c) spawned.push([a, b, c]);
    });
    for (const [a, b, c] of spawned) this.onParticleCollision(a, b, c);

    // Particle vs walls.
    for (const p of ps) {
      const edge = collideBodyBounds(p, WORLD_W, WORLD_H);
      if (edge) this.onWallHit(p, edge, null);
      for (const w of this.walls) {
        const c = collideBodySegment(p, w, WALL_THICKNESS / 2);
        if (c) this.onWallHit(p, c, w);
      }
    }
  }

  private valueMult(p: Particle): number {
    return 1 + this.s.momentum * p.hits;
  }

  private onWallHit(p: Particle, c: Vec, wall: Wall | null): void {
    let gain = this.s.wallPoints * this.valueMult(p);
    if (wall) {
      gain *= this.s.placedWallMultiplier;
      wall.glow = 1;
      wall.hue = p.hue;
    }
    if (p.spark) gain *= 0.5;
    p.hits++;
    p.flash = 0.12;
    this.earn(gain, c.x, c.y, p.hue, false);
    this.burst(c.x, c.y, p.hue, wall ? 6 : 4, 120);
  }

  private onParticleCollision(a: Particle, b: Particle, c: Vec): void {
    const mult = (this.valueMult(a) + this.valueMult(b)) / 2;
    let gain = this.s.collisionPoints * mult;
    if (a.spark || b.spark) gain *= 0.5;
    a.hits++;
    b.hits++;
    a.flash = b.flash = 0.2;
    const hue = mixHue(a.hue, b.hue);
    this.earn(gain, c.x, c.y, hue, true);
    this.burst(c.x, c.y, a.hue, 10, 240);
    this.burst(c.x, c.y, b.hue, 10, 240);
    this.ring(c.x, c.y, hue, 40 + Math.min(60, a.r + b.r), 0.45);
    this.shake = Math.min(6, this.shake + 1.5);

    if (this.s.splitChance > 0 && Math.random() < this.s.splitChance && this.particles.length < HARD_PARTICLE_CAP) {
      const ang = Math.random() * Math.PI * 2;
      const sp = this.s.launchSpeed * 0.9;
      this.spawnParticle(c.x, c.y, Math.cos(ang) * sp, Math.sin(ang) * sp, true, hue);
      this.ring(c.x, c.y, hue, 70, 0.6);
    }
  }

  private earn(amount: number, x: number, y: number, hue: number, big: boolean): void {
    this.points += amount;
    this.totalEarned += amount;
    this.earnLog.push([this.time, amount]);
    if (this.texts.length < MAX_TEXTS) {
      this.texts.push({ x, y, age: 0, text: '+' + fmt(amount), hue, big });
    }
  }

  // ---------------------------------------------------------------- effects

  private burst(x: number, y: number, hue: number, n: number, speed: number): void {
    for (let i = 0; i < n && this.fx.length < MAX_FX; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.fx.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        age: 0,
        life: 0.3 + Math.random() * 0.4,
        hue: hue + (Math.random() - 0.5) * 40,
        size: 1 + Math.random() * 2.5,
      });
    }
  }

  private ring(x: number, y: number, hue: number, maxR: number, life: number): void {
    if (this.rings.length < 120) this.rings.push({ x, y, age: 0, life, hue, maxR });
  }

  private updateFx(dt: number): void {
    const drag = Math.pow(0.04, dt);
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.age += dt;
      if (f.age >= f.life) {
        this.fx[i] = this.fx[this.fx.length - 1];
        this.fx.pop();
        continue;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vx *= drag;
      f.vy *= drag;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].age += dt;
      if (this.rings[i].age >= this.rings[i].life) this.rings.splice(i, 1);
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.age += dt;
      t.y -= dt * (t.big ? 50 : 35);
      if (t.age >= 1) this.texts.splice(i, 1);
    }
  }

  // -------------------------------------------------------------- rendering

  render(ctx: CanvasRenderingContext2D, scale: number, buildMode: boolean): void {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#080614';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    if (this.shake > 0) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    if (buildMode) this.drawGrid(ctx);

    ctx.globalCompositeOperation = 'lighter';

    // Shockwave rings.
    for (const r of this.rings) {
      const t = r.age / r.life;
      ctx.strokeStyle = `hsla(${r.hue}, 100%, 65%, ${(1 - t) * 0.8})`;
      ctx.lineWidth = 3 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.maxR * easeOut(t), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Sparks.
    for (const f of this.fx) {
      const t = f.age / f.life;
      ctx.fillStyle = `hsla(${f.hue}, 100%, ${70 - t * 20}%, ${1 - t})`;
      const s = f.size * (1 - t * 0.5);
      ctx.fillRect(f.x - s / 2, f.y - s / 2, s, s);
    }

    // Particles with glow.
    for (const p of this.particles) {
      const lifeLeft = 1 - p.age / p.life;
      const fade = Math.min(1, lifeLeft * 4);
      const hue = (p.hue + p.hits * 8) % 360;
      // Motion trail.
      const n = p.trail.length / 2;
      for (let k = 0; k < n; k++) {
        const t = (k + 1) / (n + 1);
        ctx.fillStyle = `hsla(${hue}, 100%, 60%, ${t * 0.35 * fade})`;
        ctx.beginPath();
        ctx.arc(p.trail[k * 2], p.trail[k * 2 + 1], p.r * (0.35 + 0.6 * t), 0, Math.PI * 2);
        ctx.fill();
      }
      const glowR = p.r * 2.6;
      ctx.drawImage(glowSprite(hue), p.x - glowR, p.y - glowR, glowR * 2, glowR * 2);
      ctx.globalAlpha = fade;
      ctx.fillStyle = p.flash > 0 ? '#ffffff' : `hsl(${hue}, 100%, 62%)`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      // Life arc.
      ctx.strokeStyle = `hsla(${hue}, 100%, 85%, 0.8)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeLeft);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Walls.
    ctx.lineCap = 'round';
    for (const w of this.walls) {
      ctx.strokeStyle = `hsla(${w.hue}, 100%, 60%, ${0.15 + w.glow * 0.5})`;
      ctx.lineWidth = WALL_THICKNESS + 8 + w.glow * 10;
      line(ctx, w);
      ctx.strokeStyle = `hsl(${w.hue}, 90%, ${60 + w.glow * 30}%)`;
      ctx.lineWidth = WALL_THICKNESS;
      line(ctx, w);
    }

    ctx.globalCompositeOperation = 'source-over';

    if (this.wallPreview) {
      const ok = this.freeWallSlots > 0;
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = ok ? 'rgba(160, 255, 200, 0.9)' : 'rgba(255, 90, 90, 0.9)';
      ctx.lineWidth = WALL_THICKNESS;
      line(ctx, this.wallPreview);
      ctx.setLineDash([]);
    }

    this.drawLauncher(ctx);

    // Floating score text.
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      ctx.globalAlpha = 1 - t.age;
      ctx.font = t.big ? 'bold 22px system-ui, sans-serif' : 'bold 14px system-ui, sans-serif';
      ctx.fillStyle = `hsl(${t.hue}, 100%, ${t.big ? 75 : 80}%)`;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  private drawLauncher(ctx: CanvasRenderingContext2D): void {
    const ready = this.canLaunch();
    if (this.aim && !this.wallPreview) {
      let dx = this.aim.x - LAUNCHER.x;
      let dy = Math.min(-10, this.aim.y - LAUNCHER.y);
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = ready ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(LAUNCHER.x, LAUNCHER.y);
      ctx.lineTo(LAUNCHER.x + dx * 140, LAUNCHER.y + dy * 140);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
    ctx.fillStyle = ready ? `hsl(${this.hueCursor + 47}, 90%, ${55 + pulse * 15}%)` : '#444';
    ctx.beginPath();
    ctx.arc(LAUNCHER.x, LAUNCHER.y, 14, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#1b1830';
    ctx.fillRect(LAUNCHER.x - 30, LAUNCHER.y, 60, 30);
  }

  private drawGrid(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = 'rgba(120, 140, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= WORLD_W; x += 40) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, WORLD_H);
    }
    for (let y = 0; y <= WORLD_H; y += 40) {
      ctx.moveTo(0, y);
      ctx.lineTo(WORLD_W, y);
    }
    ctx.stroke();
  }

  // ------------------------------------------------------------------- save

  toSave(): SaveData {
    return {
      version: 1,
      points: this.points,
      totalEarned: this.totalEarned,
      levels: { ...this.levels },
      walls: this.walls.map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 })),
    };
  }

  load(data: SaveData): void {
    this.points = Number(data.points) || 0;
    this.totalEarned = Number(data.totalEarned) || 0;
    this.levels = { ...emptyLevels(), ...data.levels };
    this.recompute();
    this.walls = [];
    for (const w of data.walls ?? []) {
      if (this.walls.length >= this.s.wallSlots) break;
      this.walls.push({ ...w, glow: 0, hue: (this.walls.length * 61 + 180) % 360 });
    }
  }
}

function line(ctx: CanvasRenderingContext2D, s: Segment): void {
  ctx.beginPath();
  ctx.moveTo(s.x1, s.y1);
  ctx.lineTo(s.x2, s.y2);
  ctx.stroke();
}

function easeOut(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

function mixHue(a: number, b: number): number {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d / 2 + 360) % 360;
}

// Pre-rendered radial glow per hue bucket, drawn additively.
const glowCache = new Map<number, HTMLCanvasElement>();
function glowSprite(hue: number): HTMLCanvasElement {
  const bucket = Math.round(hue / 10) * 10;
  let c = glowCache.get(bucket);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `hsla(${bucket}, 100%, 60%, 0.55)`);
  grad.addColorStop(0.4, `hsla(${bucket}, 100%, 55%, 0.18)`);
  grad.addColorStop(1, `hsla(${bucket}, 100%, 50%, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowCache.set(bucket, c);
  return c;
}
