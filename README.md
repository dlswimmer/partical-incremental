# Particle Incremental

An incremental physics game. Launch glowing particles into the arena and earn points every time they bounce. Particles crashing into each other are worth much more than wall hits, and every particle burns out after its lifespan, so keep launching.

Spend points on upgrades:

- **More particles** and **Longer lifespan** to keep more in play
- **Resonant walls** and **Fusion** to raise wall and collision payouts
- **Build a wall**: draw your own walls (they pay double) to trap particles in busy spots
- **Launch power**, **Bigger particles**, **Auto-launcher**
- Late game: **Momentum** (each hit raises a particle's value) and **Fission** (collisions can spawn extra sparks)

## Controls

- Tap or click to launch toward the pointer. Hold to keep firing.
- Toggle **Build walls** (or press `B`), then drag to draw a wall. Tap a wall to remove it.
- Progress saves to your browser automatically.

## Development

```sh
npm install
npm run dev     # local dev server
npm test        # unit tests (physics + upgrades)
npm run build   # production build in dist/
```

Pushes to `main` build and deploy to GitHub Pages through `.github/workflows/deploy.yml`. In the repo settings, set **Pages → Source** to **GitHub Actions** once.
