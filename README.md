# Particle Incremental

An incremental physics game. Launch glowing particles into the arena and earn points every time they bounce.

**Fusion.** Two particles of the same tier that collide fuse into the next tier: Spark → Ember → Flare → Nova → Pulsar → Quasar → Magnetar → Singularity. Each tier is worth 4× the last, and discovering a new one is a big moment.

**Supernovas.** The highest tier you can stabilize is unstable. It pulses, then explodes into a ring of Spark shards (or goes off early if anything touches it). Shards can fuse again, and fusions in quick succession build a chain bonus.

**Gravity wells.** Place and drag wells to pull particles into swirling clusters where fusions happen.

Upgrades include more particles, wells and deeper wells, Stability (raises the unstable tier, unlocking the next particle), fusion yield, walls, Shrapnel, auto-launcher, and Momentum.

## Controls

- Tap or click to launch toward the pointer. Hold to keep firing.
- Toolbar: **Well** (tap to place, drag to move, `G`), **Wall** (drag to draw, `B`), **Erase** (tap to remove, `E`). Tap the active tool again or press `Esc` to go back to launching.
- Progress saves to your browser automatically.

## Development

```sh
npm install
npm run dev     # local dev server
npm test        # unit tests (physics + upgrades)
npm run build   # production build in dist/
```

Pushes to `main` build and deploy to GitHub Pages through `.github/workflows/deploy.yml`. In the repo settings, set **Pages → Source** to **GitHub Actions** once.
