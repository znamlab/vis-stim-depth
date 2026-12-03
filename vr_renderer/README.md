# VR Corridor 3D Renderer

Parameterized Three.js + headless Chrome renderer for generating Figure 1E-style stills (**Animal's perspective** + **Viewed from above**), slide-flipping PNG sequences, and Keynote/PowerPoint-compatible MP4 animations.

## Setup

```bash
cd vr_renderer  # from the vis-stim-depth root
npm install
```

## 1. Interactive browser preview

```bash
npm run serve
```

Open `http://127.0.0.1:8765` to adjust depth, seed, sphere angle/spacing, floor pattern, FOV, overhead camera angle/projection, and scrub or animate locomotion in real time. Multiple comma-separated depths render stacked one above the other in a Fig 1E-style grid by default, or combined into a single scene via the **Depth Layout** selector. In the **Export** panel, you can save stills (PNG, vector **SVG**, vector **PDF**) or render MP4 / GIF movies directly from the browser.

## 2. Reproduce Figure 1E (40 cm vs 80 cm)

```bash
node render.mjs --depths 40,80 --z-values 0 --size 800 --labels --out output/fig1e
```

With the same `--seed` and single-depth rows, spheres at `z = 0` start at identical angular coordinates across depths in the animal's perspective, and diverge as `z` increases.

## 3. Slide-flipping PNG sequence

Export 6 discrete steps (`z = 0, 10, 20, 30, 40, 50` cm) to drop onto consecutive slides for manual stepping:

```bash
node render.mjs --depths 40,80 --z-start 0 --z-end 50 --n-frames 6 --show-pos --size 800 --out output/slides
```

Or specify exact positions with `--z-values 0,5,15,30,60`.

## 4. MP4 animation

World-fixed overhead camera (mouse runs along the corridor):

```bash
node render.mjs --depths 40,80 --duration 8 --fps 30 --speed 15 --fade-in 0.12 --mp4 --out output/movie_world
```

Mouse-following overhead camera (mouse stays centered, spheres stream past):

```bash
node render.mjs --depths 40,80 --duration 8 --fps 30 --speed 15 --overhead-tracking mouse --fade-in 0.12 --mp4 --out output/movie_follow
```

Orbiting overhead camera sweep (smoothly changes elevation and azimuth during the movie):

```bash
node render.mjs --duration 8 --fps 30 --speed 15 --overhead-elevation-start 35 --overhead-elevation-end 85 --overhead-azimuth-start 30 --overhead-azimuth-end 90 --mp4 --no-keep-frames --out output/movie_orbit
```

## Key parameters

| Flag / JSON key | Default | Description |
| --- | --- | --- |
| `--depths` / `depths` | `20,40,80` | Comma-separated virtual depths (cm) |
| `--mixed-depths` | `false` | Render all `--depths` simultaneously in one scene |
| `--z-values` / `--z-start`, `--z-end`, `--n-frames` | `0` | Exact mouse positions (cm) to render |
| `--mp4`, `--gif`, `--fps`, `--duration`, `--speed` | `30 fps`, `15 cm/s` | Encode H.264 `yuv420p` MP4 and/or palette-optimized GIF via `ffmpeg` |
| `--svg`, `--pdf` | `false` | Export vector SVG and/or vector PDF alongside PNG (`checkerboard` is 100% vector; `sinusoidal` keeps vector spheres/mouse/text over a floor ribbon) |
| `--views` | `grid` | `grid`, `both`, `animal`, `overhead`, or `all` |
| `--seed` | `42` | Deterministic sphere placement seed |
| `--sphere-angle` | `10` | Visual angle (deg) at closest approach |
| `--spacing` | `0.15` | Longitudinal sphere spacing as fraction of depth |
| `--n-ahead`, `--n-behind` | `65`, `45` | Number of spheres ahead of and behind the mouse |
| `--binocular-limit`, `--binocular-fade` | `20`, `8` | Nasal azimuth cutoff (±deg from ahead) and fade ramp width (deg) |
| `--binocular-in-overhead` | `false` | Also apply nasal binocular fade to the overhead view |
| `--white-fraction` | `0.0` | Fraction of spheres colored white (`0` = all black, `0.5` = 50/50) |
| `--fov` | `120` | Horizontal FOV (deg) of animal's perspective camera (`±60°`) |
| `--floor-pattern` / `--floor-period` | `sinusoidal` / `2.25` | `sinusoidal` or `checkerboard`, period in cm |
| `--overhead-tracking` | `mouse` | `world` (fixed corridor) or `mouse` (follow mouse) |
| `--overhead-projection` | `perspective` | `perspective` or `orthographic` |
| `--overhead-distance`, `--overhead-elevation`, `--overhead-azimuth` | `340`, `45`, `55` | Overhead camera pose |
| `--overhead-elevation-start`/`-end`, `--overhead-azimuth-start`/`-end`, `--camera-easing` | `—`, `smooth` | Sweep overhead camera angles across frames (`smooth` cosine or `linear`) |
| `--mouse-scale`, `--no-mouse` | `7.0` | Stylized 3D mouse size / visibility in overhead view |
| `--config <file.json>` | — | Load full parameter JSON (e.g. copied from the UI) |
