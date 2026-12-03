import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function readBodyBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

export function createStaticServer(rootDir = __dirname) {
  const resolvedRoot = path.resolve(rootDir);
  const jobs = new Map();
  let pdfBrowserPromise = null;

  function getPdfBrowser() {
    if (!pdfBrowserPromise) {
      pdfBrowserPromise = chromium.launch({
        executablePath: CHROME_PATH,
        headless: true,
        args: ["--headless=new"],
      });
    }
    return pdfBrowserPromise;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      let relPath = decodeURIComponent(url.pathname);
      if (relPath === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === "POST" && relPath === "/api/export-pdf") {
        const raw = await readBodyBuffer(req);
        const { svg, width, height } = JSON.parse(raw.toString("utf8") || "{}");
        if (!svg || !(width > 0) || !(height > 0)) {
          sendJson(res, 400, { error: "Missing svg, width, or height" });
          return;
        }
        const browser = await getPdfBrowser();
        const page = await browser.newPage();
        try {
          await page.setContent(
            `<!doctype html><html><head><style>@page{size:${width}px ${height}px;margin:0;}html,body{margin:0;padding:0;background:#fff;}svg{display:block;width:${width}px;height:${height}px;}</style></head><body>${svg}</body></html>`,
            { waitUntil: "load" }
          );
          const pdfBuf = await page.pdf({
            width: `${width}px`,
            height: `${height}px`,
            printBackground: true,
            margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
          });
          res.writeHead(200, {
            "Content-Type": "application/pdf",
            "Content-Length": String(pdfBuf.length),
            "Cache-Control": "no-store",
          });
          res.end(pdfBuf);
        } finally {
          await page.close().catch(() => {});
        }
        return;
      }

      if (req.method === "POST" && relPath === "/api/movie/start") {
        const raw = await readBodyBuffer(req);
        const body = JSON.parse(raw.toString("utf8") || "{}");
        const format = body.format === "gif" ? "gif" : body.format === "mp4" ? "mp4" : null;
        const fps = Number(body.fps);
        if (!format || !Number.isFinite(fps) || fps < 1 || fps > 60) {
          sendJson(res, 400, { error: "Invalid format or fps (1-60)" });
          return;
        }
        const jobId = crypto.randomBytes(8).toString("hex");
        const dir = path.join(resolvedRoot, "output", `.tmp_movie_${jobId}`);
        await fs.mkdir(dir, { recursive: true });
        jobs.set(jobId, { dir, format, fps });
        sendJson(res, 200, { jobId });
        return;
      }

      if (req.method === "POST" && relPath === "/api/movie/frame") {
        const jobId = url.searchParams.get("jobId") || "";
        const idx = Number(url.searchParams.get("idx"));
        const job = jobs.get(jobId);
        if (!job || !Number.isInteger(idx) || idx < 0) {
          sendJson(res, 400, { error: "Invalid jobId or frame index" });
          return;
        }
        const buf = await readBodyBuffer(req);
        const frameName = `frame_${String(idx).padStart(4, "0")}.png`;
        await fs.writeFile(path.join(job.dir, frameName), buf);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && relPath === "/api/movie/cancel") {
        const jobId = url.searchParams.get("jobId") || "";
        const job = jobs.get(jobId);
        if (job) {
          jobs.delete(jobId);
          await fs.rm(job.dir, { recursive: true, force: true }).catch(() => {});
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && relPath === "/api/movie/finish") {
        const jobId = url.searchParams.get("jobId") || "";
        const job = jobs.get(jobId);
        if (!job) {
          sendJson(res, 404, { error: "Unknown movie jobId" });
          return;
        }
        jobs.delete(jobId);
        try {
          const inputPattern = path.join(job.dir, "frame_%04d.png");
          const outName = job.format === "gif" ? "out.gif" : "out.mp4";
          const outPath = path.join(job.dir, outName);
          const ffArgs =
            job.format === "gif"
              ? [
                  "-y",
                  "-framerate",
                  String(job.fps),
                  "-i",
                  inputPattern,
                  "-vf",
                  `fps=${job.fps},scale='min(1200,iw)':-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
                  outPath,
                ]
              : [
                  "-y",
                  "-framerate",
                  String(job.fps),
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
                  outPath,
                ];

          const ff = spawnSync("ffmpeg", ffArgs, { encoding: "utf8" });
          if (ff.status !== 0) {
            sendJson(res, 500, { error: ff.stderr || `ffmpeg failed with status ${ff.status}` });
            return;
          }
          const movieBuf = await fs.readFile(outPath);
          res.writeHead(200, {
            "Content-Type": job.format === "gif" ? "image/gif" : "video/mp4",
            "Content-Length": String(movieBuf.length),
            "Cache-Control": "no-store",
          });
          res.end(movieBuf);
        } finally {
          await fs.rm(job.dir, { recursive: true, force: true }).catch(() => {});
        }
        return;
      }

      if (relPath === "/") relPath = "/index.html";
      const filePath = path.resolve(resolvedRoot, `.${relPath}`);
      if (!filePath.startsWith(resolvedRoot + path.sep) && filePath !== resolvedRoot) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const content = await fs.readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  server.on("close", () => {
    if (pdfBrowserPromise) {
      pdfBrowserPromise.then((b) => b.close()).catch(() => {});
      pdfBrowserPromise = null;
    }
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const portArgIdx = process.argv.indexOf("--port");
  const port = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) || 8765 : 8765;
  const server = createStaticServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`VR renderer UI available at http://127.0.0.1:${port}`);
  });
}
