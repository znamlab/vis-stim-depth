import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { createStaticServer } from "./server.mjs";
import { DEFAULT_CONFIG } from "./vr_scene.js";

const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function parseCsvNumbers(str) {
  return str
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
}

function dataUrlToBuffer(dataUrl) {
  const idx = dataUrl.indexOf("base64,");
  if (idx < 0) throw new Error("Expected base64 PNG data URL");
  return Buffer.from(dataUrl.slice(idx + 7), "base64");
}

async function launchWebGLBrowser(baseUrl) {
  const attempts = [
    [
      "--headless=new",
      "--use-gl=angle",
      "--use-angle=metal",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
    ],
    [
      "--headless=new",
      "--use-gl=angle",
      "--use-angle=swiftshader-webgl",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  ];

  let lastErr = null;
  for (const args of attempts) {
    const browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args,
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
    await page.goto(`${baseUrl}/index.html?headless=1`, { waitUntil: "networkidle" });
    const ok = await page.evaluate(() => Boolean(window.vrApp && window.vrApp.checkWebGL()));
    if (ok) return { browser, page };
    await browser.close();
    lastErr = new Error(`WebGL check failed with args: ${args.join(" ")}`);
  }
  throw lastErr || new Error("Failed to initialize WebGL in headless Chrome");
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      config: { type: "string" },
      depths: { type: "string", default: "20,40,80" },
      "mixed-depths": { type: "boolean", default: false },
      "z-values": { type: "string" },
      "z-start": { type: "string", default: "0" },
      "z-end": { type: "string" },
      "n-frames": { type: "string" },
      mp4: { type: "boolean", default: false },
      gif: { type: "boolean", default: false },
      svg: { type: "boolean", default: false },
      pdf: { type: "boolean", default: false },
      fps: { type: "string", default: "30" },
      duration: { type: "string" },
      speed: { type: "string", default: "15" },
      "keep-frames": { type: "boolean", default: true },
      "no-keep-frames": { type: "boolean", default: false },
      views: { type: "string", default: "grid" }, // grid | both | animal | overhead | all
      size: { type: "string", default: "800" },
      height: { type: "string" },
      "overhead-tracking": { type: "string" },
      "overhead-projection": { type: "string" },
      "overhead-distance": { type: "string" },
      "overhead-elevation": { type: "string" },
      "overhead-elevation-start": { type: "string" },
      "overhead-elevation-end": { type: "string" },
      "overhead-azimuth": { type: "string" },
      "overhead-azimuth-start": { type: "string" },
      "overhead-azimuth-end": { type: "string" },
      "camera-easing": { type: "string", default: "smooth" },
      seed: { type: "string" },
      fov: { type: "string" },
      "sphere-angle": { type: "string" },
      spacing: { type: "string" },
      "n-ahead": { type: "string" },
      "n-behind": { type: "string" },
      "fade-in": { type: "string" },
      "binocular-limit": { type: "string" },
      "binocular-fade": { type: "string" },
      "binocular-in-overhead": { type: "boolean", default: false },
      "white-fraction": { type: "string" },
      "bg-gray": { type: "string" },
      "floor-pattern": { type: "string" },
      "floor-period": { type: "string" },
      "mouse-scale": { type: "string" },
      "no-mouse": { type: "boolean", default: false },
      labels: { type: "boolean", default: true },
      "no-labels": { type: "boolean", default: false },
      "show-pos": { type: "boolean", default: false },
      out: { type: "string", default: "./output/run" },
    },
  });
  return values;
}

async function main() {
  const args = parseCli();

  let baseCfg = { ...DEFAULT_CONFIG };
  if (args.config) {
    const raw = await fs.readFile(path.resolve(args.config), "utf8");
    baseCfg = { ...baseCfg, ...JSON.parse(raw) };
  }

  // Apply CLI overrides
  if (args.seed !== undefined) baseCfg.seed = Number(args.seed);
  if (args.fov !== undefined) baseCfg.animalHorizFov = Number(args.fov);
  if (args["sphere-angle"] !== undefined) baseCfg.sphereAngleDeg = Number(args["sphere-angle"]);
  if (args.spacing !== undefined) baseCfg.spacingFactor = Number(args.spacing);
  if (args["n-ahead"] !== undefined) baseCfg.nAhead = Number(args["n-ahead"]);
  if (args["n-behind"] !== undefined) baseCfg.nBehind = Number(args["n-behind"]);
  if (args["fade-in"] !== undefined) baseCfg.fadeInFraction = Number(args["fade-in"]);
  if (args["binocular-limit"] !== undefined) baseCfg.binocularLimitDeg = Number(args["binocular-limit"]);
  if (args["binocular-fade"] !== undefined) baseCfg.binocularFadeDeg = Number(args["binocular-fade"]);
  if (args["binocular-in-overhead"]) baseCfg.binocularInOverhead = true;
  if (args["white-fraction"] !== undefined) baseCfg.whiteSphereFraction = Number(args["white-fraction"]);
  if (args["bg-gray"] !== undefined) baseCfg.bgGray = Number(args["bg-gray"]);
  if (args["floor-pattern"] !== undefined) baseCfg.floorPattern = args["floor-pattern"];
  if (args["floor-period"] !== undefined) {
    const p = Number(args["floor-period"]);
    baseCfg.floorPeriodX = p;
    baseCfg.floorPeriodZ = p;
  }
  if (args["overhead-tracking"] !== undefined) baseCfg.overheadTracking = args["overhead-tracking"];
  if (args["overhead-projection"] !== undefined) baseCfg.overheadProjection = args["overhead-projection"];
  if (args["overhead-distance"] !== undefined) baseCfg.overheadDistance = Number(args["overhead-distance"]);
  if (args["overhead-elevation"] !== undefined) baseCfg.overheadElevationDeg = Number(args["overhead-elevation"]);
  if (args["overhead-azimuth"] !== undefined) baseCfg.overheadAzimuthDeg = Number(args["overhead-azimuth"]);
  if (args["mouse-scale"] !== undefined) baseCfg.mouseScale = Number(args["mouse-scale"]);
  if (args["no-mouse"]) baseCfg.showMouse = false;

  const width = Math.floor(Number(args.size) / 2) * 2;
  const height = args.height
    ? Math.floor(Number(args.height) / 2) * 2
    : Math.floor((width * 0.8) / 2) * 2;

  const depthValues = parseCsvNumbers(args.depths);
  if (depthValues.length === 0) throw new Error("--depths must contain at least one positive number");

  // Determine mousePos trajectory
  let zList;
  const fps = Number(args.fps);
  if (args["z-values"]) {
    zList = parseCsvNumbers(args["z-values"]);
  } else if (args["n-frames"] !== undefined) {
    const nFrames = Math.max(1, Math.round(Number(args["n-frames"])));
    const zStart = Number(args["z-start"]);
    const zEnd =
      args["z-end"] !== undefined
        ? Number(args["z-end"])
        : zStart + Number(args.speed) * ((nFrames - 1) / fps);
    zList = Array.from({ length: nFrames }, (_, i) =>
      nFrames === 1 ? zStart : zStart + ((zEnd - zStart) * i) / (nFrames - 1)
    );
  } else if (args.duration !== undefined) {
    const duration = Number(args.duration);
    const nFrames = Math.max(1, Math.round(duration * fps));
    const zStart = Number(args["z-start"]);
    const speed = Number(args.speed);
    zList = Array.from({ length: nFrames }, (_, i) => zStart + speed * (i / fps));
  } else {
    zList = [Number(args["z-start"])];
  }

  const outDir = path.resolve(args.out);
  await fs.mkdir(outDir, { recursive: true });

  const server = createStaticServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const { browser, page } = await launchWebGLBrowser(baseUrl);

  const showLabels = args.labels && !args["no-labels"];
  const wantGrid = args.views === "grid" || args.views === "all";
  const wantAnimal = args.views === "animal" || args.views === "both" || args.views === "all";
  const wantOverhead = args.views === "overhead" || args.views === "both" || args.views === "all";

  const rowsSpec = args["mixed-depths"]
    ? [{ label: "Mixed", depths: depthValues }]
    : depthValues.map((d) => ({ label: `${d} cm`, depths: [d] }));

  const hasElevSweep =
    args["overhead-elevation-start"] !== undefined ||
    args["overhead-elevation-end"] !== undefined;
  const elevStart =
    args["overhead-elevation-start"] !== undefined
      ? Number(args["overhead-elevation-start"])
      : baseCfg.overheadElevationDeg;
  const elevEnd =
    args["overhead-elevation-end"] !== undefined
      ? Number(args["overhead-elevation-end"])
      : baseCfg.overheadElevationDeg;

  const hasAzSweep =
    args["overhead-azimuth-start"] !== undefined ||
    args["overhead-azimuth-end"] !== undefined;
  const azStart =
    args["overhead-azimuth-start"] !== undefined
      ? Number(args["overhead-azimuth-start"])
      : baseCfg.overheadAzimuthDeg;
  const azEnd =
    args["overhead-azimuth-end"] !== undefined
      ? Number(args["overhead-azimuth-end"])
      : baseCfg.overheadAzimuthDeg;

  const linearEasing = args["camera-easing"] === "linear";

  try {
    for (let i = 0; i < zList.length; i++) {
      const z = zList[i];
      const idxStr = String(i).padStart(3, "0");
      const t = zList.length <= 1 ? 0 : i / (zList.length - 1);
      const u = linearEasing ? t : 0.5 - 0.5 * Math.cos(Math.PI * t);
      const frameBaseCfg = {
        ...baseCfg,
        overheadElevationDeg: hasElevSweep
          ? elevStart + (elevEnd - elevStart) * u
          : baseCfg.overheadElevationDeg,
        overheadAzimuthDeg: hasAzSweep
          ? azStart + (azEnd - azStart) * u
          : baseCfg.overheadAzimuthDeg,
      };

      if (wantGrid) {
        const rows = rowsSpec.map((r) => ({
          label: r.label,
          config: { ...frameBaseCfg, depths: r.depths, mousePos: z },
        }));
        const gridOpts = {
          width,
          height,
          labels: showLabels,
          footerText: args["show-pos"] ? `z = ${z.toFixed(1)} cm` : "",
        };
        const dataUrl = await page.evaluate(
          ({ rows, opts }) => window.vrApp.renderGrid(rows, opts),
          { rows, opts: gridOpts }
        );
        await fs.writeFile(path.join(outDir, `frame_${idxStr}_grid.png`), dataUrlToBuffer(dataUrl));

        if (args.svg || args.pdf) {
          const vec = await page.evaluate(
            ({ rows, opts }) => window.vrApp.renderGridSVG(rows, opts),
            { rows, opts: gridOpts }
          );
          if (args.svg) {
            await fs.writeFile(path.join(outDir, `frame_${idxStr}_grid.svg`), vec.svg, "utf8");
          }
          if (args.pdf) {
            const pdfPage = await browser.newPage();
            try {
              await pdfPage.setContent(
                `<!doctype html><html><head><style>@page{size:${vec.width}px ${vec.height}px;margin:0;}html,body{margin:0;padding:0;background:#fff;}svg{display:block;width:${vec.width}px;height:${vec.height}px;}</style></head><body>${vec.svg}</body></html>`,
                { waitUntil: "load" }
              );
              const pdfBuf = await pdfPage.pdf({
                width: `${vec.width}px`,
                height: `${vec.height}px`,
                printBackground: true,
                margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
              });
              await fs.writeFile(path.join(outDir, `frame_${idxStr}_grid.pdf`), pdfBuf);
            } finally {
              await pdfPage.close().catch(() => {});
            }
          }
        }
      }

      if (wantAnimal || wantOverhead) {
        for (const r of rowsSpec) {
          const depthTag = r.depths.join("-");
          const res = await page.evaluate(
            ({ cfg, w, h }) => window.vrApp.renderFrame(cfg, w, h),
            { cfg: { ...frameBaseCfg, depths: r.depths, mousePos: z }, w: width, h: height }
          );
          if (wantAnimal) {
            await fs.writeFile(
              path.join(outDir, `frame_${idxStr}_d${depthTag}_animal.png`),
              dataUrlToBuffer(res.animalDataUrl)
            );
          }
          if (wantOverhead) {
            await fs.writeFile(
              path.join(outDir, `frame_${idxStr}_d${depthTag}_overhead.png`),
              dataUrlToBuffer(res.overheadDataUrl)
            );
          }
        }
      }
    }

    if (args.mp4 || args.gif) {
      if (!wantGrid) {
        console.warn("Note: --mp4/--gif encodes the grid frames; skipping since --views does not include grid.");
      } else {
        const inputPattern = path.join(outDir, "frame_%03d_grid.png");
        if (args.mp4) {
          const mp4Path = path.join(outDir, "animation.mp4");
          const ff = spawnSync(
            "ffmpeg",
            [
              "-y",
              "-framerate",
              String(fps),
              "-i",
              inputPattern,
              "-c:v",
              "libx264",
              "-pix_fmt",
              "yuv420p",
              "-crf",
              "18",
              "-movflags",
              "+faststart",
              mp4Path,
            ],
            { stdio: "inherit" }
          );
          if (ff.status !== 0) {
            throw new Error(`ffmpeg mp4 failed with exit code ${ff.status}`);
          }
        }
        if (args.gif) {
          const gifPath = path.join(outDir, "animation.gif");
          const ff = spawnSync(
            "ffmpeg",
            [
              "-y",
              "-framerate",
              String(fps),
              "-i",
              inputPattern,
              "-vf",
              `fps=${fps},scale='min(1200,iw)':-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
              gifPath,
            ],
            { stdio: "inherit" }
          );
          if (ff.status !== 0) {
            throw new Error(`ffmpeg gif failed with exit code ${ff.status}`);
          }
        }
        if (args["no-keep-frames"] || !args["keep-frames"]) {
          for (let i = 0; i < zList.length; i++) {
            const idxStr = String(i).padStart(3, "0");
            await fs.unlink(path.join(outDir, `frame_${idxStr}_grid.png`)).catch(() => {});
          }
        }
      }
    }

    console.log(`Rendered ${zList.length} frame(s) to ${outDir}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
