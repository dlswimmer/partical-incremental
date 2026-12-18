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
import { type Levels, type Stats, TIERS, emptyLevels, fmt, stats, tierValue } from './upgrades';

export const WORLD_W = 800;
export const WORLD_H = 800;
export const LAUNCHER: Vec = { x: WORLD_W / 2, y: WORLD_H - 24 };
export const WALL_THICKNESS = 4;
export const WALL_MIN_LEN = 24;
export const WALL_MAX_LEN = 260;
export const WELL_RADIUS = 260;
export const WELL_GRAB = 30;
const WELL_K = 70000;
const HARD_PARTICLE_CAP = 220;
const MAX_FX = 2000;
const MAX_TEXTS = 90;
const LAUNCH_COOLDOWN = 0.12;
const TRAIL_LEN = 10;
const SUPERNOVA_FUSE = 1.1;
const SHARD_LIFE = 4;

export type Tool = 'well' | 'wall' | 'erase';

export interface Particle extends Body {
  tier: number;
  age: number;
  life: number;
  hits: number;
  /** Seconds left of the white flash after a hit. */
  flash: number;
  /** Shards from a supernova: don't count toward the particle cap. */
  shard: boolean;
  /** Seconds until supernova, or -1 if stable. */
  fuse: number;
  dead: boolean;
  /** Recent positions, newest last, for the motion trail. */
  trail: number[];
}

export interface Wall extends Segment {
  glow: number;
  hue: number;
}

export interface Well {
  x: number;
  y: number;
  /** Brightens when particles are inside. */
  load: number;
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
  width: number;
}

interface FloatText {
  x: number;
  y: number;
  age: number;
  text: string;
  hue: number;
  size: number;
}

interface Banner {
  title: string;
  sub: string;
  hue: number;
  age: number;
}

export interface SaveData {
  version: 2;
  points: number;
  totalEarned: number;
  levels: Levels;
  walls: Segment[];
  wells: Vec[];
  discovered: number;
  supernovas: number;
}

export class Game {
  points = 0;
  totalEarned = 0;
  levels: Levels = emptyLevels();
  s: Stats = stats(this.levels);
  walls: Wall[] = [];
  wells: Well[] = [];
  particles: Particle[] = [];
  /** Highest tier ever created. */
  discovered = 0;
  supernovas = 0;
  /** Biggest chain of fusions + supernovas seen in one cascade. */
  chain = 0;

  private fx: Fx[] = [];
  private rings: Ring[] = [];
  private texts: FloatText[] = [];
  private banner: Banner | null = null;
  private hash = new SpatialHash(64);
  private launchCooldown = 0;
  private autoTimer = 0;
  private shake = 0;
  private screenFlash = 0;
  private time = 0;
  private chainTimer = 0;
  private chainCount = 0;
  /** Recent earnings for the points/sec readout: [time, amount]. */
  private earnLog: [number, number][] = [];

  aim: Vec | null = null;
  wallPreview: Segment | null = null;
  onDiscover: ((tier: number) => void) | null = null;

  recompute(): void {
    this.s = stats(this.levels);
  }

  get freeWallSlots(): number {
    return this.s.wallSlots - this.walls.length;
  }

  get freeWellSlots(): number {
    return this.s.wellSlots - this.wells.length;
  }

  get liveParticles(): number {
    let n = 0;
    for (const p of this.particles) if (!p.shard) n++;
    return n;
  }

  pointsPerSecond(): number {
    const cutoff = this.time - 5;
    let sum = 0;
    for (const [t, a] of this.earnLog) if (t >= cutoff) sum += a;
    return sum / 5;
  }

  radiusFor(tier: number): number {
    return this.s.radius * (1 + tier * 0.28);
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
    this.spawn(LAUNCHER.x, LAUNCHER.y - 6, dx * this.s.launchSpeed, dy * this.s.launchSpeed, 0, false);
    this.launchCooldown = LAUNCH_COOLDOWN;
    this.ring(LAUNCHER.x, LAUNCHER.y - 6, TIERS[0].hue, 30, 0.35);
    return true;
  }

  private spawn(x: number, y: number, vx: number, vy: number, tier: number, shard: boolean): Particle {
    const p: Particle = {
      x,
      y,
      vx,
      vy,
      r: this.radiusFor(tier),
      tier,
      age: 0,
      life: shard ? SHARD_LIFE : this.s.lifespan,
      hits: 0,
      flash: 0.15,
      shard,
      fuse: -1,
      dead: false,
      trail: [],
    };
    this.particles.push(p);
    return p;
  }

  addWall(seg: Segment): boolean {
    if (this.freeWallSlots <= 0) return false;
    const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
    if (len < WALL_MIN_LEN) return false;
    this.walls.push({ ...seg, glow: 1, hue: 180 });
    return true;
  }

  addWell(x: number, y: number): boolean {
    if (this.freeWellSlots <= 0) return false;
    this.wells.push({ x: clamp(x, 20, WORLD_W - 20), y: clamp(y, 20, WORLD_H - 60), load: 1 });
    this.ring(x, y, 260, 80, 0.6, 3);
    return true;
  }

  wellAt(x: number, y: number): Well | null {
    for (const w of this.wells) if (Math.hypot(w.x - x, w.y - y) < WELL_GRAB) return w;
    return null;
  }

  moveWell(w: Well, x: number, y: number): void {
    w.x = clamp(x, 20, WORLD_W - 20);
    w.y = clamp(y, 20, WORLD_H - 60);
  }

  /** Remove the well or wall nearest (x, y) if within reach. */
  eraseAt(x: number, y: number): boolean {
    const well = this.wellAt(x, y);
    if (well) {
      this.wells.splice(this.wells.indexOf(well), 1);
      this.burst(well.x, well.y, 260, 20, 200);
      return true;
    }
    let best = -1;
    let bestD = 18;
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
    this.shake = Math.max(0, this.shake - dt * 25);
    this.screenFlash = Math.max(0, this.screenFlash - dt * 2.5);

    this.chainTimer -= dt;
    if (this.chainTimer <= 0) this.chainCount = 0;

    if (this.s.autoInterval !== Infinity) {
      this.autoTimer += dt;
      if (this.autoTimer >= this.s.autoInterval) {
        if (this.liveParticles < this.s.maxParticles) {
          this.autoTimer = 0;
          // Aim at a random well if there is one, otherwise spray upward.
          const target = this.wells.length
            ? this.wells[Math.floor(Math.random() * this.wells.length)]
            : { x: LAUNCHER.x + (Math.random() - 0.5) * 600, y: 100 };
          this.launchCooldown = 0;
          this.launchToward(target.x + (Math.random() - 0.5) * 80, target.y);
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

    // Age particles, tick supernova fuses. Iterate over a snapshot because
    // supernovas append shards.
    for (const p of this.particles.slice()) {
      if (p.dead) continue;
      p.age += dt;
      p.flash = Math.max(0, p.flash - dt);
      p.trail.push(p.x, p.y);
      if (p.trail.length > TRAIL_LEN * 2) p.trail.splice(0, 2);
      if (p.fuse >= 0) {
        p.fuse -= dt;
        if (p.fuse <= 0) {
          this.supernova(p);
          continue;
        }
      }
      if (p.age >= p.life) {
        p.dead = true;
        this.ring(p.x, p.y, this.hueOf(p), p.r * 3, 0.4);
        this.burst(p.x, p.y, this.hueOf(p), p.shard ? 3 : 10, 90);
      }
    }
    this.particles = this.particles.filter((p) => !p.dead);

    for (const w of this.walls) w.glow = Math.max(0, w.glow - dt * 3);
    for (const w of this.wells) w.load = Math.max(0, w.load - dt * 2);
    this.updateFx(dt);

    const cutoff = this.time - 5;
    while (this.earnLog.length && this.earnLog[0][0] < cutoff) this.earnLog.shift();
  }

  private step(h: number): void {
    const ps = this.particles;
    const maxSpeed = this.s.launchSpeed * 2.2;
    const k = WELL_K * this.s.wellStrength;

    for (const p of ps) {
      if (p.dead) continue;
      // Gravity wells: 1/r pull plus a little drag near the core so
      // particles get captured into a swirling, colliding cluster.
      for (const w of this.wells) {
        const dx = w.x - p.x;
        const dy = w.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d > WELL_RADIUS || d < 1) continue;
        const a = k / Math.max(d, 35);
        p.vx += (dx / d) * a * h;
        p.vy += (dy / d) * a * h;
        const damp = Math.pow(0.85, h * (1 - d / WELL_RADIUS));
        p.vx *= damp;
        p.vy *= damp;
        w.load = Math.min(1, w.load + h * 2);
      }
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > maxSpeed) {
        p.vx *= maxSpeed / sp;
        p.vy *= maxSpeed / sp;
      } else if (sp > 1 && sp < 60) {
        // Keep things moving: nudge sluggish particles back up to speed.
        p.vx *= 60 / sp;
        p.vy *= 60 / sp;
      }
      p.x += p.vx * h;
      p.y += p.vy * h;
    }

    // Particle vs particle: same tier fuses, different tiers bounce.
    this.hash.build(ps);
    const events: [Particle, Particle][] = [];
    this.hash.forEachPair(ps, (i, j) => {
      const a = ps[i];
      const b = ps[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const rr = a.r + b.r;
      if (dx * dx + dy * dy < rr * rr) events.push([a, b]);
    });
    for (const [a, b] of events) {
      if (a.dead || b.dead) continue;
      if (a.fuse >= 0 || b.fuse >= 0) {
        // Touching an unstable particle sets it off.
        collideBodies(a, b);
        if (a.fuse >= 0) this.supernova(a);
        if (b.fuse >= 0) this.supernova(b);
        continue;
      }
      // Shards can fuse, but only launched particles can build up to the
      // unstable tier. That keeps supernova cascades from running away.
      const cap = a.shard || b.shard ? this.s.unstableTier - 1 : this.s.unstableTier;
      if (a.tier === b.tier && a.tier < cap && approaching(a, b)) {
        this.fuse(a, b);
        continue;
      }
      const c = collideBodies(a, b);
      if (c) this.onBounce(a, b, c);
    }

    // Particle vs walls.
    for (const p of ps) {
      if (p.dead) continue;
      const edge = collideBodyBounds(p, WORLD_W, WORLD_H);
      if (edge) this.onWallHit(p, edge, null);
      for (const w of this.walls) {
        const c = collideBodySegment(p, w, WALL_THICKNESS / 2);
        if (c) this.onWallHit(p, c, w);
      }
    }
  }

  private hueOf(p: Particle): number {
    return TIERS[p.tier].hue;
  }

  private valueMult(p: Particle): number {
    return 1 + this.s.momentum * p.hits;
  }

  private bumpChain(): number {
    this.chainCount++;
    this.chainTimer = 1.2;
    if (this.chainCount > this.chain) this.chain = this.chainCount;
    return this.chainCount;
  }

  private fuse(a: Particle, b: Particle): void {
    const ma = a.r * a.r;
    const mb = b.r * b.r;
    const m = ma + mb;
    const tier = a.tier + 1;
    const x = (a.x * ma + b.x * mb) / m;
    const y = (a.y * ma + b.y * mb) / m;
    const vx = (a.vx * ma + b.vx * mb) / m;
    const vy = (a.vy * ma + b.vy * mb) / m;
    const hits = Math.max(a.hits, b.hits);
    const mult = (this.valueMult(a) + this.valueMult(b)) / 2;
    const shard = a.shard || b.shard;
    a.dead = b.dead = true;

    const p = this.spawn(x, y, vx, vy, tier, shard);
    p.hits = hits;
    p.flash = 0.3;
    if (shard) p.life = SHARD_LIFE + tier;
    if (tier >= this.s.unstableTier) p.fuse = SUPERNOVA_FUSE;

    const chain = this.bumpChain();
    const gain = this.s.collisionPoints * tierValue(tier) * mult * (shard ? 0.5 : 1) * chainBonus(chain);
    const hue = TIERS[tier].hue;
    this.earn(gain, x, y - p.r, hue, 16 + tier * 3);
    this.burst(x, y, hue, 14 + tier * 4, 200 + tier * 40);
    this.ring(x, y, hue, 40 + tier * 18, 0.5, 2 + tier);
    this.shake = Math.min(8, this.shake + 1 + tier * 0.5);
    if (chain >= 3) this.floatText(x, y + 26, `chain ×${chain}`, hue, 14);

    if (tier > this.discovered) {
      this.discovered = tier;
      this.banner = { title: TIERS[tier].name, sub: 'New particle discovered', hue, age: 0 };
      this.screenFlash = Math.max(this.screenFlash, 0.35);
      this.onDiscover?.(tier);
    }
  }

  private supernova(p: Particle): void {
    if (p.dead) return;
    p.dead = true;
    this.supernovas++;
    const chain = this.bumpChain();
    const gain = this.s.collisionPoints * tierValue(p.tier) * 3 * this.valueMult(p) * chainBonus(chain);
    const hue = TIERS[p.tier].hue;
    this.earn(gain, p.x, p.y - 20, hue, 30);
    this.floatText(p.x, p.y + 10, 'SUPERNOVA', hue, 18);
    this.ring(p.x, p.y, hue, 220, 0.9, 6);
    this.ring(p.x, p.y, 0, 120, 0.5, 3);
    this.burst(p.x, p.y, hue, 60, 520);
    this.burst(p.x, p.y, 50, 30, 300);
    this.shake = 14;
    this.screenFlash = Math.max(this.screenFlash, 0.5);

    if (this.supernovas === 1) {
      this.banner = { title: 'Supernova!', sub: 'Shards can fuse again for a chain reaction', hue, age: 0 };
    }

    const n = this.s.shards;
    const speed = this.s.launchSpeed * 1.1;
    const offset = Math.random() * Math.PI * 2;
    for (let i = 0; i < n && this.particles.length < HARD_PARTICLE_CAP; i++) {
      const ang = offset + (i / n) * Math.PI * 2;
      const s = this.spawn(
        p.x + Math.cos(ang) * p.r,
        p.y + Math.sin(ang) * p.r,
        Math.cos(ang) * speed,
        Math.sin(ang) * speed,
        0,
        true,
      );
      s.hits = p.hits;
    }
  }

  private onWallHit(p: Particle, c: Vec, wall: Wall | null): void {
    let gain = this.s.wallPoints * tierValue(p.tier) * this.valueMult(p);
    const hue = this.hueOf(p);
    if (wall) {
      gain *= this.s.placedWallMultiplier;
      wall.glow = 1;
      wall.hue = hue;
    }
    if (p.shard) gain *= 0.5;
    p.hits++;
    if (!p.shard) p.flash = 0.08;
    this.earn(gain, c.x, c.y, hue, 12 + p.tier, !p.shard);
    this.burst(c.x, c.y, hue, wall ? 6 : 4, 120);
  }

  private onBounce(a: Particle, b: Particle, c: Vec): void {
    const mult = (this.valueMult(a) + this.valueMult(b)) / 2;
    let gain = this.s.collisionPoints * 0.4 * ((tierValue(a.tier) + tierValue(b.tier)) / 2) * mult;
    if (a.shard || b.shard) gain *= 0.5;
    a.hits++;
    b.hits++;
    this.earn(gain, c.x, c.y, this.hueOf(a), 13, !(a.shard || b.shard));
    this.burst(c.x, c.y, this.hueOf(a), 6, 180);
    this.burst(c.x, c.y, this.hueOf(b), 6, 180);
    this.ring(c.x, c.y, this.hueOf(b), 30, 0.35);
  }

  private earn(amount: number, x: number, y: number, hue: number, size: number, label = true): void {
    this.points += amount;
    this.totalEarned += amount;
    this.earnLog.push([this.time, amount]);
    if (label) this.floatText(x, y, '+' + fmt(amount), hue, size);
  }

  private floatText(x: number, y: number, text: string, hue: number, size: number): void {
    if (this.texts.length >= MAX_TEXTS) return;
    if (size < 16) {
      for (const t of this.texts) if (t.age < 0.4 && Math.abs(t.x - x) < 40 && Math.abs(t.y - y) < 20) return;
    }
    this.texts.push({ x, y, age: 0, text, hue, size });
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
        life: 0.3 + Math.random() * 0.5,
        hue: hue + (Math.random() - 0.5) * 40,
        size: 1 + Math.random() * 3,
      });
    }
  }

  private ring(x: number, y: number, hue: number, maxR: number, life: number, width = 3): void {
    if (this.rings.length < 150) this.rings.push({ x, y, age: 0, life, hue, maxR, width });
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
      t.y -= dt * (20 + t.size * 1.5);
      if (t.age >= 1) this.texts.splice(i, 1);
    }
    if (this.banner) {
      this.banner.age += dt;
      if (this.banner.age > 2.6) this.banner = null;
    }
  }

  // -------------------------------------------------------------- rendering

  render(ctx: CanvasRenderingContext2D, scale: number, tool: Tool | null): void {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#080614';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    if (this.shake > 0) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    if (tool) this.drawGrid(ctx);
    this.drawWells(ctx, tool !== null);

    ctx.globalCompositeOperation = 'lighter';

    for (const r of this.rings) {
      const t = r.age / r.life;
      ctx.strokeStyle = `hsla(${r.hue}, 100%, 65%, ${(1 - t) * 0.85})`;
      ctx.lineWidth = r.width * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.maxR * easeOut(t), 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const f of this.fx) {
      const t = f.age / f.life;
      ctx.fillStyle = `hsla(${f.hue}, 100%, ${72 - t * 20}%, ${1 - t})`;
      const s = f.size * (1 - t * 0.5);
      ctx.fillRect(f.x - s / 2, f.y - s / 2, s, s);
    }

    for (const p of this.particles) this.drawParticle(ctx, p);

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

    this.drawLauncher(ctx, tool !== null);

    ctx.textAlign = 'center';
    for (const t of this.texts) {
      ctx.globalAlpha = Math.min(1, (1 - t.age) * 1.5);
      ctx.font = `bold ${t.size}px system-ui, sans-serif`;
      ctx.fillStyle = `hsl(${t.hue}, 100%, 78%)`;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;

    if (this.screenFlash > 0) {
      ctx.fillStyle = `rgba(255, 245, 230, ${this.screenFlash * 0.35})`;
      ctx.fillRect(-20, -20, WORLD_W + 40, WORLD_H + 40);
    }

    if (this.banner) this.drawBanner(ctx, this.banner);

    ctx.restore();
  }

  private drawParticle(ctx: CanvasRenderingContext2D, p: Particle): void {
    const lifeLeft = 1 - p.age / p.life;
    const fade = Math.min(1, lifeLeft * 4);
    const hue = this.hueOf(p);
    const unstable = p.fuse >= 0;

    const n = p.trail.length / 2;
    for (let k = 0; k < n; k++) {
      const t = (k + 1) / (n + 1);
      ctx.fillStyle = `hsla(${hue}, 100%, 60%, ${t * 0.3 * fade})`;
      ctx.beginPath();
      ctx.arc(p.trail[k * 2], p.trail[k * 2 + 1], p.r * (0.35 + 0.6 * t), 0, Math.PI * 2);
      ctx.fill();
    }

    let glowR = p.r * (2.4 + p.tier * 0.25);
    if (unstable) {
      // Pulse faster as the fuse runs out.
      const freq = 8 + (1 - p.fuse / SUPERNOVA_FUSE) * 30;
      glowR *= 1.2 + 0.4 * Math.sin(this.time * freq);
    }
    ctx.globalAlpha = fade;
    ctx.drawImage(glowSprite(hue), p.x - glowR, p.y - glowR, glowR * 2, glowR * 2);

    ctx.fillStyle = p.flash > 0 || (unstable && Math.sin(this.time * 40) > 0) ? '#ffffff' : `hsl(${hue}, 100%, 62%)`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();

    // Higher tiers get orbiting rings.
    for (let i = 1; i <= p.tier; i++) {
      const rr = p.r + 2 + i * 3;
      const start = this.time * (1.5 + i * 0.7) * (i % 2 ? 1 : -1);
      ctx.strokeStyle = `hsla(${hue + i * 25}, 100%, 75%, 0.55)`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rr, start, start + Math.PI * 1.2);
      ctx.stroke();
    }

    if (!p.shard) {
      ctx.strokeStyle = `hsla(${hue}, 100%, 88%, 0.7)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 0.55, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeLeft);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private drawWells(ctx: CanvasRenderingContext2D, building: boolean): void {
    for (const w of this.wells) {
      const g = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, WELL_RADIUS);
      g.addColorStop(0, `rgba(140, 90, 255, ${0.22 + w.load * 0.15})`);
      g.addColorStop(0.25, 'rgba(90, 60, 200, 0.04)');
      g.addColorStop(1, 'rgba(60, 40, 160, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(w.x, w.y, WELL_RADIUS, 0, Math.PI * 2);
      ctx.fill();

      // Spiral arms rotating inward.
      ctx.lineWidth = 1.5;
      for (let arm = 0; arm < 3; arm++) {
        ctx.strokeStyle = `rgba(190, 160, 255, ${0.18 + w.load * 0.25})`;
        ctx.beginPath();
        for (let s = 0; s <= 24; s++) {
          const t = s / 24;
          const r = 14 + t * 90;
          const a = arm * ((Math.PI * 2) / 3) - this.time * 1.6 + t * 3.2;
          const x = w.x + Math.cos(a) * r;
          const y = w.y + Math.sin(a) * r;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.fillStyle = '#05030c';
      ctx.strokeStyle = `rgba(210, 190, 255, ${0.6 + w.load * 0.4})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w.x, w.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (building) {
        ctx.setLineDash([4, 6]);
        ctx.strokeStyle = 'rgba(190, 160, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(w.x, w.y, WELL_RADIUS, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  private drawBanner(ctx: CanvasRenderingContext2D, b: Banner): void {
    const t = b.age;
    const alpha = t < 0.3 ? t / 0.3 : t > 2 ? Math.max(0, (2.6 - t) / 0.6) : 1;
    const scale = 1 + Math.max(0, 0.3 - t) * 1.5;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(WORLD_W / 2, WORLD_H * 0.42);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.shadowColor = `hsl(${b.hue}, 100%, 60%)`;
    ctx.shadowBlur = 30;
    ctx.font = 'bold 64px system-ui, sans-serif';
    ctx.fillStyle = `hsl(${b.hue}, 100%, 80%)`;
    ctx.fillText(b.title, 0, 0);
    ctx.shadowBlur = 0;
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(236, 233, 255, 0.85)';
    ctx.fillText(b.sub, 0, 36);
    ctx.restore();
  }

  private drawLauncher(ctx: CanvasRenderingContext2D, building: boolean): void {
    const ready = this.canLaunch();
    if (this.aim && !building) {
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
    ctx.fillStyle = ready ? `hsl(${TIERS[0].hue}, 90%, ${55 + pulse * 15}%)` : '#444';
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
      version: 2,
      points: this.points,
      totalEarned: this.totalEarned,
      levels: { ...this.levels },
      walls: this.walls.map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 })),
      wells: this.wells.map(({ x, y }) => ({ x, y })),
      discovered: this.discovered,
      supernovas: this.supernovas,
    };
  }

  load(data: Partial<SaveData>): void {
    this.points = Number(data.points) || 0;
    this.totalEarned = Number(data.totalEarned) || 0;
    this.levels = { ...emptyLevels() };
    for (const id of Object.keys(this.levels) as (keyof Levels)[]) {
      this.levels[id] = Number(data.levels?.[id]) || 0;
    }
    this.recompute();
    this.discovered = Number(data.discovered) || 0;
    this.supernovas = Number(data.supernovas) || 0;
    this.walls = [];
    for (const w of data.walls ?? []) {
      if (this.walls.length >= this.s.wallSlots) break;
      this.walls.push({ ...w, glow: 0, hue: 180 });
    }
    this.wells = [];
    for (const w of data.wells ?? []) {
      if (this.wells.length >= this.s.wellSlots) break;
      this.wells.push({ x: w.x, y: w.y, load: 0 });
    }
  }
}

function approaching(a: Body, b: Body): boolean {
  return (b.vx - a.vx) * (b.x - a.x) + (b.vy - a.vy) * (b.y - a.y) < 0;
}

/** Fusions in quick succession pay more. */
export function chainBonus(chain: number): number {
  return Math.min(5, 1 + Math.max(0, chain - 1) * 0.25);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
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

// Pre-rendered radial glow per hue bucket, drawn additively.
const glowCache = new Map<number, HTMLCanvasElement>();
function glowSprite(hue: number): HTMLCanvasElement {
  const bucket = (Math.round(hue / 10) * 10) % 360;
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
