# vis-stim-depth
Code for visual stimulation for depth mapping

## VR corridor renderer (web app)

[`vr_renderer/`](vr_renderer/) is a Three.js web app that redraws the sphere corridor stimulus
for figures and talks: the animal's perspective next to a view from above (Figure 1E style).
It is a separate illustration tool: the stimuli shown during experiments come from the Bonsai
workflows in `Spheres/`.

### Requirements

- Node.js 18 or later (`npm install` fetches `three` and `playwright-core`)
- Google Chrome at `/Applications/Google Chrome.app` (macOS path, hardcoded in `server.mjs` and
  `render.mjs`), used headless for PDF export and command-line rendering
- `ffmpeg` on the `PATH` for MP4 and GIF export

### Interactive use

```bash
cd vr_renderer
npm install
npm run serve            # or: node server.mjs --port 8765
```

Then open <http://127.0.0.1:8765>. The page has controls for depth (several comma-separated depths
render as stacked rows or one mixed scene), random seed, sphere size and spacing, floor pattern,
field of view, overhead camera pose and mouse position along the corridor, with playback of
locomotion. The **Export** panel saves stills as PNG, SVG or PDF, and renders MP4 or GIF movies.
The current parameters can be copied as JSON and reused from the command line.

### Command line

`node render.mjs` renders the same scene in headless Chrome, with no browser window. For example,
to reproduce Figure 1E (40 vs 80 cm):

```bash
node render.mjs --depths 40,80 --z-values 0 --size 800 --labels --out output/fig1e
```

`--config params.json` loads parameters copied from the web app. See
[`vr_renderer/README.md`](vr_renderer/README.md) for slide sequences, movies and the full list of
parameters. Output goes to `vr_renderer/output/`, which is gitignored.
