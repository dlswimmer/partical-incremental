import { Game, type SaveData, type Tool, type Well, WORLD_H, WORLD_W } from './game';
import { TIERS, UPGRADES, type UpgradeDef, fmt, isMaxed, upgradeCost } from './upgrades';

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
const toolBtns = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button[data-tool]'));
const wellBtn = $<HTMLButtonElement>('tool-well');
const wallBtn = $<HTMLButtonElement>('tool-wall');
const wellSlotsEl = $('well-slots');
const wallSlotsEl = $('wall-slots');
const codexEl = $('codex');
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

let tool: Tool | null = null;
let dragStart: { x: number; y: number } | null = null;
let draggingWell: Well | null = null;
let holding = false;
let holdTarget: { x: number; y: number } | null = null;

const HINTS: Record<Tool | 'none', string> = {
  none: 'Tap anywhere to launch. Same-color particles fuse!',
  well: 'Tap to place a gravity well. Drag one to move it.',
  wall: 'Drag to draw a wall.',
  erase: 'Tap a well or wall to remove it.',
};

function setTool(t: Tool | null): void {
  tool = tool === t ? null : t;
  for (const b of toolBtns) b.classList.toggle('active', b.dataset.tool === tool);
  stage.classList.toggle('building', tool !== null);
  hint.textContent = HINTS[tool ?? 'none'];
  hint.classList.remove('hidden');
}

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
  if (tool === 'well') {
    draggingWell = game.wellAt(p.x, p.y);
    if (!draggingWell && game.addWell(p.x, p.y)) {
      draggingWell = game.wells[game.wells.length - 1];
      saveGame();
    }
    return;
  }
  if (tool === 'wall') {
    dragStart = p;
    return;
  }
  if (tool === 'erase') {
    if (game.eraseAt(p.x, p.y)) saveGame();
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
  if (draggingWell) game.moveWell(draggingWell, p.x, p.y);
  if (tool === 'wall' && dragStart) {
    game.wallPreview = Game.clampWall(dragStart.x, dragStart.y, p.x, p.y);
  }
});

function endPointer(e: PointerEvent): void {
  if (tool === 'wall' && dragStart) {
    const p = toWorld(e);
    if (game.addWall(Game.clampWall(dragStart.x, dragStart.y, p.x, p.y))) saveGame();
  }
  if (draggingWell) saveGame();
  draggingWell = null;
  dragStart = null;
  game.wallPreview = null;
  holding = false;
  holdTarget = null;
  if (e.pointerType !== 'mouse') game.aim = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => {
  if (!holding && !dragStart && !draggingWell) game.aim = null;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

for (const b of toolBtns) b.addEventListener('click', () => setTool(b.dataset.tool as Tool));

window.addEventListener('keydown', (e) => {
  const map: Record<string, Tool> = { g: 'well', b: 'wall', e: 'erase' };
  const t = map[e.key.toLowerCase()];
  if (t) setTool(t);
  if (e.key === 'Escape' && tool) setTool(tool);
});

// ------------------------------------------------------------------- codex

const codexDots = TIERS.map((t) => {
  const d = document.createElement('span');
  d.className = 'tier-dot';
  d.style.setProperty('--c', `hsl(${t.hue}, 100%, 60%)`);
  codexEl.appendChild(d);
  return d;
});

function updateCodex(newTier = -1): void {
  codexDots.forEach((d, i) => {
    const found = i <= game.discovered;
    d.classList.toggle('found', found);
    d.title = found ? TIERS[i].name : '???';
    if (i === newTier) {
      d.classList.remove('new');
      void d.offsetWidth;
      d.classList.add('new');
    }
  });
}
game.onDiscover = (tier) => {
  updateCodex(tier);
  saveGame();
};
updateCodex();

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
  if (row.def.id === 'wells' && game.levels.wells === 1 && tool !== 'well') setTool('well');
  if (row.def.id === 'walls' && game.levels.walls === 1 && tool !== 'wall') setTool('wall');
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
  toolbar.classList.toggle('visible', game.s.wallSlots > 0 || game.s.wellSlots > 0);
  wellBtn.hidden = game.s.wellSlots === 0;
  wallBtn.hidden = game.s.wallSlots === 0;
  wellSlotsEl.textContent = `${game.wells.length}/${game.s.wellSlots}`;
  wallSlotsEl.textContent = `${game.walls.length}/${game.s.wallSlots}`;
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
    if (raw) game.load(JSON.parse(raw) as Partial<SaveData>);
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
  if (holding && holdTarget && !tool) {
    holdTimer += dt;
    if (holdTimer > 0.25 && game.launchToward(holdTarget.x, holdTarget.y)) holdTimer = 0.1;
  } else {
    holdTimer = 0;
  }

  game.update(dt);
  game.render(ctx, scale, tool);
  updateShop();
  requestAnimationFrame(frame);
}
updateShop(true);
requestAnimationFrame(frame);

// Handy for debugging in the console.
(window as unknown as { game: Game }).game = game;
