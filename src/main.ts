import { Game, type SaveData, WORLD_H, WORLD_W } from './game';
import { UPGRADES, type UpgradeDef, fmt, isMaxed, upgradeCost } from './upgrades';

const SAVE_KEY = 'particle-incremental-save';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('canvas');
const ctx = canvas.getContext('2d')!;
const stage = $('stage');
const pointsEl = $('points');
const ppsEl = $('pps');
const pcountEl = $('pcount');
const upgradesEl = $('upgrades');
const lockedEl = $('locked');
const toolbar = $('toolbar');
const buildBtn = $<HTMLButtonElement>('build-btn');
const slotsEl = $('slots');
const hint = $('hint');

const game = new Game();
loadGame();

// ------------------------------------------------------------ canvas sizing

let scale = 1;
function resize(): void {
  const narrow = window.matchMedia('(max-width: 820px)').matches;
  const style = getComputedStyle(stage);
  const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const availW = stage.clientWidth - padX;
  const availH = narrow ? window.innerHeight * 0.6 : stage.clientHeight - parseFloat(style.paddingBottom);
  const size = Math.max(200, Math.floor(Math.min(availW, availH)));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = canvas.style.height = `${size}px`;
  canvas.width = canvas.height = Math.floor(size * dpr);
  scale = canvas.width / WORLD_W;
  ctx.fillStyle = '#080614';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
window.addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------- input

let buildMode = false;
let dragStart: { x: number; y: number } | null = null;
let holding = false;
let holdTarget: { x: number; y: number } | null = null;

function toWorld(e: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * WORLD_W,
    y: ((e.clientY - rect.top) / rect.height) * WORLD_H,
  };
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = toWorld(e);
  game.aim = p;
  if (buildMode) {
    dragStart = p;
    return;
  }
  holding = true;
  holdTarget = p;
  if (game.launchToward(p.x, p.y)) hint.classList.add('hidden');
});

canvas.addEventListener('pointermove', (e) => {
  const p = toWorld(e);
  game.aim = p;
  if (holding) holdTarget = p;
  if (buildMode && dragStart) {
    game.wallPreview = Game.clampWall(dragStart.x, dragStart.y, p.x, p.y);
  }
});

function endPointer(e: PointerEvent): void {
  if (buildMode && dragStart) {
    const p = toWorld(e);
    const seg = Game.clampWall(dragStart.x, dragStart.y, p.x, p.y);
    const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
    if (len < 10) {
      // A tap removes the wall under it.
      if (game.removeWallAt(p.x, p.y)) saveGame();
    } else if (game.addWall(seg)) {
      saveGame();
    }
  }
  dragStart = null;
  game.wallPreview = null;
  holding = false;
  holdTarget = null;
  if (e.pointerType !== 'mouse') game.aim = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => {
  if (!holding && !dragStart) game.aim = null;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

buildBtn.addEventListener('click', () => {
  buildMode = !buildMode;
  buildBtn.classList.toggle('active', buildMode);
  stage.classList.toggle('building', buildMode);
  hint.textContent = buildMode
    ? 'Drag to draw a wall. Tap a wall to remove it.'
    : 'Tap anywhere to launch a particle';
  hint.classList.remove('hidden');
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'b' || e.key === 'B') buildBtn.click();
});

// -------------------------------------------------------------------- shop

interface ShopRow {
  def: UpgradeDef;
  btn: HTMLButtonElement;
  name: HTMLElement;
  lvl: HTMLElement;
  desc: HTMLElement;
  cost: HTMLElement;
}

const rows: ShopRow[] = UPGRADES.map((def) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'upgrade';
  btn.innerHTML = `<span class="name"></span><span class="lvl"></span><span class="desc"></span><span class="cost"></span>`;
  const row: ShopRow = {
    def,
    btn,
    name: btn.querySelector('.name')!,
    lvl: btn.querySelector('.lvl')!,
    desc: btn.querySelector('.desc')!,
    cost: btn.querySelector('.cost')!,
  };
  row.name.textContent = def.name;
  btn.addEventListener('click', () => buy(row));
  upgradesEl.appendChild(btn);
  return row;
});

function buy(row: ShopRow): void {
  const level = game.levels[row.def.id];
  if (isMaxed(row.def, level)) return;
  const cost = upgradeCost(row.def, level);
  if (game.points < cost) return;
  game.points -= cost;
  game.levels[row.def.id] = level + 1;
  game.recompute();
  row.btn.classList.remove('bought');
  void row.btn.offsetWidth; // restart the CSS animation
  row.btn.classList.add('bought');
  if (row.def.id === 'walls' && game.levels.walls === 1 && !buildMode) buildBtn.click();
  updateShop(true);
  saveGame();
}

let lastShopUpdate = 0;
function updateShop(force = false): void {
  const now = performance.now();
  if (!force && now - lastShopUpdate < 100) return;
  lastShopUpdate = now;

  let nextLocked: UpgradeDef | null = null;
  for (const r of rows) {
    const level = game.levels[r.def.id];
    const unlocked = level > 0 || game.totalEarned >= r.def.unlockAt;
    r.btn.hidden = !unlocked;
    if (!unlocked) {
      if (!nextLocked || r.def.unlockAt < nextLocked.unlockAt) nextLocked = r.def;
      continue;
    }
    const maxed = isMaxed(r.def, level);
    const cost = upgradeCost(r.def, level);
    const affordable = !maxed && game.points >= cost;
    r.lvl.textContent = r.def.max ? `Lv ${level}/${r.def.max}` : `Lv ${level}`;
    r.desc.textContent = r.def.describe(maxed ? level : level + 1);
    r.cost.textContent = maxed ? 'MAX' : fmt(cost);
    r.btn.disabled = !affordable;
    r.btn.classList.toggle('affordable', affordable);
    r.btn.classList.toggle('maxed', maxed);
  }
  lockedEl.textContent = nextLocked ? `Next unlock at ${fmt(nextLocked.unlockAt)} total points` : '';

  pointsEl.textContent = fmt(game.points);
  ppsEl.textContent = `${fmt(game.pointsPerSecond())}/s`;
  pcountEl.textContent = `${game.liveParticles}/${game.s.maxParticles} particles`;
  toolbar.classList.toggle('visible', game.s.wallSlots > 0);
  slotsEl.textContent = `${game.walls.length}/${game.s.wallSlots}`;
}

$('reset-btn').addEventListener('click', () => {
  if (!confirm('Reset all progress? This cannot be undone.')) return;
  localStorage.removeItem(SAVE_KEY);
  location.reload();
});

// -------------------------------------------------------------------- save

function saveGame(): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.toSave()));
  } catch {
    // Storage full or disabled: keep playing without saving.
  }
}

function loadGame(): void {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) game.load(JSON.parse(raw) as SaveData);
  } catch {
    // Corrupt save: start fresh.
  }
}

setInterval(saveGame, 5000);
window.addEventListener('beforeunload', saveGame);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveGame();
});

// -------------------------------------------------------------------- loop

let last = performance.now();
let holdTimer = 0;
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  // Holding down keeps firing.
  if (holding && holdTarget && !buildMode) {
    holdTimer += dt;
    if (holdTimer > 0.25 && game.launchToward(holdTarget.x, holdTarget.y)) holdTimer = 0.1;
  } else {
    holdTimer = 0;
  }

  game.update(dt);
  game.render(ctx, scale, buildMode);
  updateShop();
  requestAnimationFrame(frame);
}
updateShop(true);
requestAnimationFrame(frame);

// Handy for debugging in the console.
(window as unknown as { game: Game }).game = game;
