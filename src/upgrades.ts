// Upgrade definitions and the numbers they drive. Pure, no DOM.

export type UpgradeId =
  | 'particles'
  | 'lifespan'
  | 'wallValue'
  | 'collisionValue'
  | 'walls'
  | 'size'
  | 'speed'
  | 'auto'
  | 'momentum'
  | 'split';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  /** Describes the effect at the given level. */
  describe: (level: number) => string;
  baseCost: number;
  growth: number;
  max?: number;
  /** Total points ever earned before this upgrade shows up in the shop. */
  unlockAt: number;
}

export type Levels = Record<UpgradeId, number>;

export const UPGRADES: UpgradeDef[] = [
  {
    id: 'particles',
    name: 'More particles',
    describe: (l) => `Up to ${stats(lv({ particles: l })).maxParticles} particles at once`,
    baseCost: 15,
    growth: 1.55,
    max: 60,
    unlockAt: 0,
  },
  {
    id: 'wallValue',
    name: 'Resonant walls',
    describe: (l) => `Wall hits worth ${fmt(stats(lv({ wallValue: l })).wallPoints)}`,
    baseCost: 10,
    growth: 1.5,
    unlockAt: 0,
  },
  {
    id: 'lifespan',
    name: 'Longer lifespan',
    describe: (l) => `Particles live ${stats(lv({ lifespan: l })).lifespan.toFixed(1)}s`,
    baseCost: 20,
    growth: 1.65,
    max: 40,
    unlockAt: 0,
  },
  {
    id: 'walls',
    name: 'Build a wall',
    describe: (l) => `${stats(lv({ walls: l })).wallSlots} wall slots. Placed walls pay double`,
    baseCost: 30,
    growth: 2.1,
    max: 25,
    unlockAt: 20,
  },
  {
    id: 'collisionValue',
    name: 'Fusion',
    describe: (l) => `Particle collisions worth ${fmt(stats(lv({ collisionValue: l })).collisionPoints)}`,
    baseCost: 60,
    growth: 1.75,
    unlockAt: 40,
  },
  {
    id: 'speed',
    name: 'Launch power',
    describe: (l) => `Launch speed ${Math.round(stats(lv({ speed: l })).launchSpeed)}`,
    baseCost: 40,
    growth: 1.7,
    max: 20,
    unlockAt: 60,
  },
  {
    id: 'size',
    name: 'Bigger particles',
    describe: (l) => `Radius ${stats(lv({ size: l })).radius}px`,
    baseCost: 80,
    growth: 2,
    max: 10,
    unlockAt: 120,
  },
  {
    id: 'auto',
    name: 'Auto-launcher',
    describe: (l) => {
      const s = stats(lv({ auto: l }));
      return s.autoInterval === Infinity ? 'Fires particles for you' : `Fires every ${s.autoInterval.toFixed(2)}s`;
    },
    baseCost: 150,
    growth: 1.9,
    max: 30,
    unlockAt: 150,
  },
  {
    id: 'momentum',
    name: 'Momentum',
    describe: (l) => `Each hit adds +${Math.round(stats(lv({ momentum: l })).momentum * 100)}% to that particle's value`,
    baseCost: 400,
    growth: 2.4,
    max: 20,
    unlockAt: 400,
  },
  {
    id: 'split',
    name: 'Fission',
    describe: (l) => `${Math.round(stats(lv({ split: l })).splitChance * 100)}% chance a collision spawns a spark`,
    baseCost: 1000,
    growth: 2.8,
    max: 15,
    unlockAt: 1000,
  },
];

export function emptyLevels(): Levels {
  return Object.fromEntries(UPGRADES.map((u) => [u.id, 0])) as Levels;
}

function lv(partial: Partial<Levels>): Levels {
  return { ...emptyLevels(), ...partial };
}

export function upgradeCost(def: UpgradeDef, level: number): number {
  return Math.ceil(def.baseCost * Math.pow(def.growth, level));
}

export function isMaxed(def: UpgradeDef, level: number): boolean {
  return def.max !== undefined && level >= def.max;
}

export interface Stats {
  maxParticles: number;
  lifespan: number;
  wallPoints: number;
  placedWallMultiplier: number;
  collisionPoints: number;
  wallSlots: number;
  radius: number;
  launchSpeed: number;
  autoInterval: number;
  momentum: number;
  splitChance: number;
}

export function stats(l: Levels): Stats {
  return {
    maxParticles: 3 + l.particles * 2,
    lifespan: 6 + l.lifespan * 1.5,
    wallPoints: 1 + l.wallValue * Math.max(1, Math.floor(l.wallValue / 5) + 1),
    placedWallMultiplier: 2,
    collisionPoints: 5 * (1 + l.collisionValue) * Math.pow(1.1, l.collisionValue),
    wallSlots: l.walls,
    radius: 8 + l.size * 2,
    launchSpeed: 380 * (1 + l.speed * 0.12),
    autoInterval: l.auto === 0 ? Infinity : 2.5 / (1 + (l.auto - 1) * 0.35),
    momentum: l.momentum * 0.05,
    splitChance: l.split * 0.04,
  };
}

const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];

export function fmt(n: number): string {
  if (!isFinite(n)) return '∞';
  if (n < 1000) return n < 10 && n % 1 !== 0 ? n.toFixed(1) : Math.floor(n).toString();
  const tier = Math.min(SUFFIXES.length - 1, Math.floor(Math.log10(n) / 3));
  const scaled = n / Math.pow(1000, tier);
  return (scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(scaled >= 10 ? 1 : 2)) + SUFFIXES[tier];
}
