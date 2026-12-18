// Upgrade definitions, fusion tiers and the numbers they drive. Pure, no DOM.

export type UpgradeId =
  | 'particles'
  | 'lifespan'
  | 'wallValue'
  | 'collisionValue'
  | 'wells'
  | 'wellStrength'
  | 'stability'
  | 'shards'
  | 'walls'
  | 'speed'
  | 'auto'
  | 'momentum';

export interface Tier {
  name: string;
  hue: number;
}

/** Fusion ladder. Two particles of the same tier fuse into the next one. */
export const TIERS: Tier[] = [
  { name: 'Spark', hue: 190 },
  { name: 'Ember', hue: 35 },
  { name: 'Flare', hue: 330 },
  { name: 'Nova', hue: 270 },
  { name: 'Pulsar', hue: 140 },
  { name: 'Quasar', hue: 55 },
  { name: 'Magnetar', hue: 0 },
  { name: 'Singularity', hue: 220 },
];

export const MAX_TIER = TIERS.length - 1;

/** Value multiplier of a particle of the given tier. */
export function tierValue(tier: number): number {
  return Math.pow(4, tier);
}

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
    describe: (l) => `Up to ${at({ particles: l }).maxParticles} particles at once`,
    baseCost: 15,
    growth: 1.6,
    max: 40,
    unlockAt: 0,
  },
  {
    id: 'wells',
    name: 'Gravity well',
    describe: (l) => `${plural(at({ wells: l }).wellSlots, 'well')} that pull particles together`,
    baseCost: 25,
    growth: 3,
    max: 8,
    unlockAt: 0,
  },
  {
    id: 'stability',
    name: 'Stability',
    describe: (l) => {
      const t = at({ stability: l }).unstableTier;
      return `${TIERS[t].name} is the unstable tier that goes supernova`;
    },
    baseCost: 120,
    growth: 6,
    max: MAX_TIER - 2,
    unlockAt: 60,
  },
  {
    id: 'collisionValue',
    name: 'Fusion yield',
    describe: (l) => `Fusions and collisions pay ×${fmt(at({ collisionValue: l }).collisionPoints / 5)}`,
    baseCost: 40,
    growth: 1.7,
    unlockAt: 20,
  },
  {
    id: 'wallValue',
    name: 'Resonant walls',
    describe: (l) => `Wall hits worth ${fmt(at({ wallValue: l }).wallPoints)} × tier value`,
    baseCost: 10,
    growth: 1.55,
    unlockAt: 0,
  },
  {
    id: 'lifespan',
    name: 'Longer lifespan',
    describe: (l) => `Particles live ${at({ lifespan: l }).lifespan.toFixed(1)}s`,
    baseCost: 20,
    growth: 1.65,
    max: 30,
    unlockAt: 10,
  },
  {
    id: 'wellStrength',
    name: 'Deeper wells',
    describe: (l) => `Well pull ×${at({ wellStrength: l }).wellStrength.toFixed(2)}`,
    baseCost: 80,
    growth: 1.9,
    max: 15,
    unlockAt: 80,
  },
  {
    id: 'shards',
    name: 'Shrapnel',
    describe: (l) => `Supernovas burst into ${at({ shards: l }).shards} sparks`,
    baseCost: 300,
    growth: 2.2,
    max: 12,
    unlockAt: 250,
  },
  {
    id: 'auto',
    name: 'Auto-launcher',
    describe: (l) => {
      const s = at({ auto: l });
      return s.autoInterval === Infinity ? 'Fires particles for you' : `Fires every ${s.autoInterval.toFixed(2)}s`;
    },
    baseCost: 150,
    growth: 1.9,
    max: 30,
    unlockAt: 150,
  },
  {
    id: 'walls',
    name: 'Build a wall',
    describe: (l) => `${plural(at({ walls: l }).wallSlots, 'wall')}. Placed walls pay double`,
    baseCost: 200,
    growth: 2.2,
    max: 20,
    unlockAt: 200,
  },
  {
    id: 'speed',
    name: 'Launch power',
    describe: (l) => `Launch speed ${Math.round(at({ speed: l }).launchSpeed)}`,
    baseCost: 60,
    growth: 1.7,
    max: 15,
    unlockAt: 100,
  },
  {
    id: 'momentum',
    name: 'Momentum',
    describe: (l) => `Each hit adds +${Math.round(at({ momentum: l }).momentum * 100)}% to that particle's value`,
    baseCost: 1500,
    growth: 2.4,
    max: 20,
    unlockAt: 1500,
  },
];

export function emptyLevels(): Levels {
  return Object.fromEntries(UPGRADES.map((u) => [u.id, 0])) as Levels;
}

function at(partial: Partial<Levels>): Stats {
  return stats({ ...emptyLevels(), ...partial });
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
  wellSlots: number;
  wellStrength: number;
  /** The tier that is unstable and goes supernova. */
  unstableTier: number;
  shards: number;
  radius: number;
  launchSpeed: number;
  autoInterval: number;
  momentum: number;
}

export function stats(l: Levels): Stats {
  return {
    maxParticles: 5 + l.particles * 2,
    lifespan: 8 + l.lifespan * 1.5,
    wallPoints: 1 + l.wallValue * Math.max(1, Math.floor(l.wallValue / 5) + 1),
    placedWallMultiplier: 2,
    collisionPoints: 5 * (1 + l.collisionValue) * Math.pow(1.1, l.collisionValue),
    wallSlots: l.walls,
    wellSlots: l.wells,
    wellStrength: 1 + l.wellStrength * 0.25,
    unstableTier: Math.min(MAX_TIER, 2 + l.stability),
    shards: 6 + l.shards * 2,
    radius: 9,
    launchSpeed: 340 * (1 + l.speed * 0.12),
    autoInterval: l.auto === 0 ? Infinity : 2.5 / (1 + (l.auto - 1) * 0.35),
    momentum: l.momentum * 0.05,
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

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
