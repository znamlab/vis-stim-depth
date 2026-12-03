import * as THREE from "three";
import {
  DEFAULT_CONFIG,
  MOUSE_TAIL_POINTS,
  computeActiveSpheres,
  configureCameras,
} from "./vr_scene.js";

const SQRT2_INV = Math.SQRT1_2;

function fmt(n) {
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

function grayHex(v01) {
  const c = Math.max(0, Math.min(255, Math.round(v01 * 255)));
  const h = c.toString(16).padStart(2, "0");
  return `#${h}${h}${h}`;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function projectCamPt(pCam, cam, w, h) {
  const v = pCam.clone().applyMatrix4(cam.projectionMatrix);
  return {
    x: (v.x * 0.5 + 0.5) * w,
    y: (-v.y * 0.5 + 0.5) * h,
  };
}

function clipPolyCamNear(ptsCam, nearZ) {
  if (ptsCam.length < 3) return [];
  const limit = -nearZ;
  const out = [];
  for (let i = 0; i < ptsCam.length; i++) {
    const a = ptsCam[i];
    const b = ptsCam[(i + 1) % ptsCam.length];
    const inA = a.z <= limit;
    const inB = b.z <= limit;
    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      const t = (limit - a.z) / (b.z - a.z);
      out.push(new THREE.Vector3().lerpVectors(a, b, t));
    } else if (!inA && inB) {
      const t = (limit - a.z) / (b.z - a.z);
      out.push(new THREE.Vector3().lerpVectors(a, b, t));
      out.push(b);
    }
  }
  return out;
}

function clipPolyXRange(pts2, minX, maxX) {
  function clipEdge(pts, insideFn, intersectFn) {
    if (pts.length < 3) return [];
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const inA = insideFn(a);
      const inB = insideFn(b);
      if (inA && inB) {
        out.push(b);
      } else if (inA && !inB) {
        out.push(intersectFn(a, b));
      } else if (!inA && inB) {
        out.push(intersectFn(a, b));
        out.push(b);
      }
    }
    return out;
  }

  let res = clipEdge(
    pts2,
    (p) => p[0] >= minX,
    (a, b) => {
      const t = (minX - a[0]) / (b[0] - a[0]);
      return [minX, a[1] + t * (b[1] - a[1])];
    }
  );
  res = clipEdge(
    res,
    (p) => p[0] <= maxX,
    (a, b) => {
      const t = (maxX - a[0]) / (b[0] - a[0]);
      return [maxX, a[1] + t * (b[1] - a[1])];
    }
  );
  return res;
}

function convexHull2D(points) {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Exact tangent-cone projection of a 3D sphere into a 2D SVG ellipse (or polygon fallback).
 */
function projectSphereToSVG(centerWorld, radius, cam, w, h) {
  const c = centerWorld.clone().applyMatrix4(cam.matrixWorldInverse);
  const dist = c.length();
  if (dist <= radius * 1.001) return null;

  if (cam.isOrthographicCamera) {
    if (-c.z <= -radius) return null;
    const pxScale = w / (cam.right - cam.left);
    const cx = ((c.x - cam.left) / (cam.right - cam.left)) * w;
    const cy = ((cam.top - c.y) / (cam.top - cam.bottom)) * h;
    const r = radius * pxScale;
    if (cx + r < 0 || cx - r > w || cy + r < 0 || cy - r > h) return null;
    return { type: "ellipse", cx, cy, rx: r, ry: r, rotDeg: 0, dist: -c.z };
  }

  // Exact analytic conic section on Z_cam = -1 when sphere lies strictly in front of camera
  if (-c.z > radius * 1.02) {
    const ux = c.x / dist;
    const uy = c.y / dist;
    const uz = c.z / dist;
    const cos2 = 1 - (radius * radius) / (dist * dist);

    const A = ux * ux - cos2;
    const B = ux * uy;
    const C = uy * uy - cos2;
    const D = -ux * uz;
    const E = -uy * uz;
    const F = uz * uz - cos2;
    const det = A * C - B * B;

    if (det > 1e-10) {
      const X0 = (B * E - C * D) / det;
      const Y0 = (B * D - A * E) / det;
      const F0 = A * X0 * X0 + 2 * B * X0 * Y0 + C * Y0 * Y0 + 2 * D * X0 + 2 * E * Y0 + F;
      if (F0 > 1e-12) {
        const P = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
        const cx = w * 0.5 + P * X0;
        const cy = h * 0.5 - P * Y0;

        const invFP2 = 1 / (F0 * P * P);
        const q00 = -A * invFP2;
        const q01 = B * invFP2;
        const q11 = -C * invFP2;

        const tr = q00 + q11;
        const diff = q00 - q11;
        const disc = Math.hypot(diff, 2 * q01);
        const lam1 = 0.5 * (tr - disc);
        const lam2 = 0.5 * (tr + disc);

        if (lam1 > 0 && lam2 > 0) {
          const rx = 1 / Math.sqrt(lam1);
          const ry = 1 / Math.sqrt(lam2);
          let rotRad = 0;
          if (Math.abs(q01) > 1e-14 || Math.abs(diff) > 1e-14) {
            const v1x = lam1 - q11;
            const v1y = q01;
            const v2x = q01;
            const v2y = lam1 - q00;
            if (Math.hypot(v1x, v1y) >= Math.hypot(v2x, v2y)) {
              rotRad = Math.atan2(v1y, v1x);
            } else {
              rotRad = Math.atan2(v2y, v2x);
            }
          }
          const maxR = Math.max(rx, ry);
          if (cx + maxR < 0 || cx - maxR > w || cy + maxR < 0 || cy - maxR > h) return null;
          return {
            type: "ellipse",
            cx,
            cy,
            rx,
            ry,
            rotDeg: (rotRad * 180) / Math.PI,
            dist: -c.z,
          };
        }
      }
    }
  }

  // Fallback for spheres straddling Z_cam = 0
  if (-c.z <= -radius) return null;
  const pts2 = [];
  const stacks = 10;
  const slices = 18;
  for (let i = 0; i <= stacks; i++) {
    const theta = (Math.PI * i) / stacks;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let j = 0; j < slices; j++) {
      const phi = (2 * Math.PI * j) / slices;
      const pCam = new THREE.Vector3(
        c.x + radius * sinT * Math.cos(phi),
        c.y + radius * cosT,
        c.z + radius * sinT * Math.sin(phi)
      );
      if (pCam.z <= -cam.near) {
        pts2.push(projectCamPt(pCam, cam, w, h));
      }
    }
  }
  const hull = convexHull2D(pts2);
  if (hull.length < 3) return null;
  return { type: "polygon", pts: hull, dist: -c.z };
}

function projectWorldPoly(ptsWorld, cam, w, h) {
  const ptsCam = ptsWorld.map((p) => p.clone().applyMatrix4(cam.matrixWorldInverse));
  const clipped = cam.isPerspectiveCamera
    ? clipPolyCamNear(ptsCam, cam.near)
    : ptsCam;
  if (clipped.length < 3) return null;
  const pts2 = clipped.map((p) => projectCamPt(p, cam, w, h));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts2) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (maxX < -50 || minX > w + 50 || maxY < -50 || minY > h + 50) return null;
  return pts2;
}

function buildFloorSVG(cfg, cam, w, h, view, floorDataUrl) {
  if (cfg.floorPattern !== "checkerboard") {
    if (!floorDataUrl) return "";
    return `<image href="${floorDataUrl}" x="0" y="0" width="${w}" height="${h}" />`;
  }

  const hw = cfg.floorWidth * 0.5;
  const yFloor = -cfg.eyeHeight;
  const baseGray = grayHex(cfg.bgGray);
  const horizonGray = grayHex(0.5 * cfg.bgGray);

  const zCenter = -cfg.mousePos;
  const zAheadDist = view === "animal" ? 135 : 520;
  const zBehindDist = view === "animal" ? 5 : 520;
  const zMin = zCenter - zAheadDist; // more negative = further ahead
  const zMax = zCenter + zBehindDist;

  const out = [];

  // Base floor strip
  const fullRibbon = projectWorldPoly(
    [
      new THREE.Vector3(-hw, yFloor, zMax),
      new THREE.Vector3(hw, yFloor, zMax),
      new THREE.Vector3(hw, yFloor, view === "animal" ? zCenter - 12000 : zMin),
      new THREE.Vector3(-hw, yFloor, view === "animal" ? zCenter - 12000 : zMin),
    ],
    cam,
    w,
    h
  );
  if (fullRibbon) {
    const ptsStr = fullRibbon.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
    out.push(`<polygon points="${ptsStr}" fill="${baseGray}" />`);
  }

  if (view === "animal") {
    const farRibbon = projectWorldPoly(
      [
        new THREE.Vector3(-hw, yFloor, zMin),
        new THREE.Vector3(hw, yFloor, zMin),
        new THREE.Vector3(hw, yFloor, zCenter - 12000),
        new THREE.Vector3(-hw, yFloor, zCenter - 12000),
      ],
      cam,
      w,
      h
    );
    if (farRibbon) {
      const ptsStr = farRibbon.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
      out.push(`<polygon points="${ptsStr}" fill="${horizonGray}" />`);
    }
  }

  // Compute rotated diamond index bounds covering x in [-hw, hw], z in [zMin, zMax]
  const px = Math.max(cfg.floorPeriodX, 1e-4);
  const pz = Math.max(cfg.floorPeriodZ, 1e-4);
  const cornersXZ = [
    [-hw, zMin],
    [hw, zMin],
    [hw, zMax],
    [-hw, zMax],
  ];
  let urMin = Infinity, urMax = -Infinity, vrMin = Infinity, vrMax = -Infinity;
  for (const [cx, cz] of cornersXZ) {
    const u = cx / px;
    const v = cz / pz;
    const ur = (u + v) * SQRT2_INV;
    const vr = (u - v) * SQRT2_INV;
    if (ur < urMin) urMin = ur;
    if (ur > urMax) urMax = ur;
    if (vr < vrMin) vrMin = vr;
    if (vr > vrMax) vrMax = vr;
  }

  const iuStart = Math.floor((urMin - 0.25) * 2) - 1;
  const iuEnd = Math.ceil((urMax - 0.25) * 2) + 1;
  const ivStart = Math.floor((vrMin - 0.25) * 2) - 1;
  const ivEnd = Math.ceil((vrMax - 0.25) * 2) + 1;

  const toXZ = (ur, vr) => {
    const u = (ur + vr) * SQRT2_INV;
    const v = (ur - vr) * SQRT2_INV;
    return [u * px, v * pz];
  };

  const blackHex = grayHex(Math.max(0, cfg.bgGray * 0.5 * (1 - cfg.floorContrast)));
  for (let iu = iuStart; iu <= iuEnd; iu++) {
    for (let iv = ivStart; iv <= ivEnd; iv++) {
      // Black diamonds are where (iu + iv) is odd
      if (((iu + iv) & 1) === 0) continue;
      const ur0 = 0.25 + iu * 0.5;
      const ur1 = ur0 + 0.5;
      const vr0 = 0.25 + iv * 0.5;
      const vr1 = vr0 + 0.5;
      const diamondXZ = [
        toXZ(ur0, vr0),
        toXZ(ur1, vr0),
        toXZ(ur1, vr1),
        toXZ(ur0, vr1),
      ];
      const clippedXZ = clipPolyXRange(diamondXZ, -hw, hw);
      if (clippedXZ.length < 3) continue;
      const ptsWorld = clippedXZ.map(([x, z]) => new THREE.Vector3(x, yFloor, z));
      const pts2 = projectWorldPoly(ptsWorld, cam, w, h);
      if (!pts2) continue;
      const ptsStr = pts2.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
      out.push(`<polygon points="${ptsStr}" fill="${blackHex}" />`);
    }
  }

  return out.join("\n");
}

function projectLocalHull(localPts, worldMat, cam, w, h) {
  const pts2 = [];
  let distSum = 0;
  let count = 0;
  for (const lp of localPts) {
    const wp = lp.clone().applyMatrix4(worldMat);
    const cp = wp.applyMatrix4(cam.matrixWorldInverse);
    if (cam.isPerspectiveCamera && cp.z > -cam.near) continue;
    pts2.push(projectCamPt(cp, cam, w, h));
    distSum += -cp.z;
    count++;
  }
  if (count === 0 || pts2.length < 3) return null;
  const hull = convexHull2D(pts2);
  if (hull.length < 3) return null;
  return { pts: hull, dist: distSum / count };
}

function sampleEllipsoid(rx, ry, rz, center, rotEuler = null) {
  const pts = [];
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  if (rotEuler) q.setFromEuler(rotEuler);
  mat.compose(center, q, new THREE.Vector3(rx, ry, rz));
  const stacks = 8;
  const slices = 14;
  for (let i = 0; i <= stacks; i++) {
    const t = (Math.PI * i) / stacks;
    const st = Math.sin(t);
    const ct = Math.cos(t);
    for (let j = 0; j < slices; j++) {
      const p = (2 * Math.PI * j) / slices;
      pts.push(new THREE.Vector3(st * Math.cos(p), ct, st * Math.sin(p)).applyMatrix4(mat));
    }
  }
  return pts;
}

function sampleCylinder(r, halfH, center, rotEuler) {
  const pts = [];
  const q = new THREE.Quaternion().setFromEuler(rotEuler);
  const mat = new THREE.Matrix4().compose(center, q, new THREE.Vector3(1, 1, 1));
  const slices = 14;
  for (const sy of [-halfH, halfH]) {
    for (let j = 0; j < slices; j++) {
      const p = (2 * Math.PI * j) / slices;
      pts.push(new THREE.Vector3(r * Math.cos(p), sy, r * Math.sin(p)).applyMatrix4(mat));
    }
  }
  return pts;
}

function sampleSnoutCone() {
  // ConeGeometry(0.32, 0.72) rotatedX(-PI/2) at (0, 0.60, -1.92)
  const pts = [new THREE.Vector3(0, 0.60, -2.28)];
  const slices = 16;
  for (let j = 0; j < slices; j++) {
    const p = (2 * Math.PI * j) / slices;
    pts.push(new THREE.Vector3(0.32 * Math.cos(p), 0.60 + 0.32 * Math.sin(p), -1.56));
  }
  return pts;
}

function buildMouseSVG(cfg, cam, w, h, gradId) {
  if (!cfg.showMouse || cfg.mouseScale <= 0) return { defs: "", body: "" };

  const mouseMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -cfg.eyeHeight, -cfg.mousePos),
    new THREE.Quaternion(),
    new THREE.Vector3(cfg.mouseScale, cfg.mouseScale, cfg.mouseScale)
  );

  const parts = [];

  // Tail curve
  const tailCurve = new THREE.CatmullRomCurve3(
    MOUSE_TAIL_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z))
  );
  const tailSamples = tailCurve.getPoints(24);
  const tail2D = [];
  let tailDist = 0;
  for (const tp of tailSamples) {
    const cp = tp.clone().applyMatrix4(mouseMat).applyMatrix4(cam.matrixWorldInverse);
    tailDist += -cp.z;
    tail2D.push(projectCamPt(cp, cam, w, h));
  }
  tailDist /= tailSamples.length;
  // Estimate pixel width of tail tube
  const midTailWorld = tailSamples[12].clone().applyMatrix4(mouseMat);
  const midTailCam = midTailWorld.clone().applyMatrix4(cam.matrixWorldInverse);
  const tailStrokePx = cam.isOrthographicCamera
    ? 0.15 * cfg.mouseScale * (w / (cam.right - cam.left))
    : (0.15 * cfg.mouseScale * h) / (2 * Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, -midTailCam.z));

  const dStr = tail2D
    .map((p, idx) => `${idx === 0 ? "M" : "L"}${fmt(p.x)},${fmt(p.y)}`)
    .join(" ");
  parts.push({
    dist: tailDist + 0.5,
    svg: `<path d="${dStr}" fill="none" stroke="#d98b1e" stroke-width="${fmt(Math.max(1.2, tailStrokePx))}" stroke-linecap="round" stroke-linejoin="round" />`,
  });

  const addHullPart = (localPts, fill, distBias = 0) => {
    const res = projectLocalHull(localPts, mouseMat, cam, w, h);
    if (!res) return;
    const ptsStr = res.pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
    parts.push({
      dist: res.dist + distBias,
      svg: `<polygon points="${ptsStr}" fill="${fill}" />`,
    });
  };

  addHullPart(sampleEllipsoid(0.78, 0.62, 1.45, new THREE.Vector3(0, 0.58, 0.2)), `url(#${gradId})`);
  addHullPart(
    sampleEllipsoid(0.52, 0.46, 0.85, new THREE.Vector3(0, 0.66, -1.25), new THREE.Euler(0.12, 0, 0)),
    `url(#${gradId})`
  );
  addHullPart(sampleSnoutCone(), `url(#${gradId})`);
  addHullPart(sampleEllipsoid(0.11, 0.11, 0.11, new THREE.Vector3(0, 0.60, -2.28)), "#d97c6c", -0.2);

  for (const side of [-1, 1]) {
    const earRot = new THREE.Euler(Math.PI / 2 - 0.35, side * 0.45, side * 0.25);
    const earPos = new THREE.Vector3(side * 0.48, 1.05, -0.92);
    addHullPart(sampleCylinder(0.34, 0.045, earPos, earRot), `url(#${gradId})`);
    addHullPart(sampleCylinder(0.22, 0.052, earPos, earRot), "#f8c888", -0.15);
    addHullPart(
      sampleEllipsoid(0.085, 0.085, 0.085, new THREE.Vector3(side * 0.34, 0.78, -1.58)),
      "#1a1410",
      -0.25
    );
  }

  parts.sort((a, b) => b.dist - a.dist);
  const defs = `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f9c25b" />
      <stop offset="55%" stop-color="${escapeXml(cfg.mouseColor)}" />
      <stop offset="100%" stop-color="#c97b14" />
    </linearGradient>`;

  return { defs, body: parts.map((p) => p.svg).join("\n") };
}

function sphereElementSVG(s, cam, w, h, useBinocular) {
  const alpha = s.distAlpha * (useBinocular ? s.binocAlpha : 1.0);
  if (alpha <= 0.005) return null;
  const proj = projectSphereToSVG(new THREE.Vector3(s.x, s.y, s.z), s.radius, cam, w, h);
  if (!proj) return null;

  const opAttr = alpha < 0.999 ? ` fill-opacity="${fmt(alpha)}"` : "";
  if (proj.type === "ellipse") {
    const rotAttr =
      Math.abs(proj.rx - proj.ry) > 0.05
        ? ` transform="rotate(${fmt(proj.rotDeg)} ${fmt(proj.cx)} ${fmt(proj.cy)})"`
        : "";
    return {
      dist: proj.dist,
      y: s.y,
      svg: `<ellipse cx="${fmt(proj.cx)}" cy="${fmt(proj.cy)}" rx="${fmt(proj.rx)}" ry="${fmt(proj.ry)}" fill="${escapeXml(s.colorHex)}"${opAttr}${rotAttr} />`,
    };
  }
  const ptsStr = proj.pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" ");
  return {
    dist: proj.dist,
    y: s.y,
    svg: `<polygon points="${ptsStr}" fill="${escapeXml(s.colorHex)}"${opAttr} />`,
  };
}

function renderPanelSVGContent(userConfig, { view, width, height, floorDataUrl, gradId }) {
  const cfg = { ...DEFAULT_CONFIG, ...userConfig };
  const animalCam = new THREE.PerspectiveCamera(90, width / height, cfg.animalNear, cfg.animalFar);
  const overheadPerspCam = new THREE.PerspectiveCamera(cfg.overheadFov, width / height, 0.5, 60000);
  const overheadOrthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 60000);

  const { activeOverheadCam } = configureCameras(
    animalCam,
    overheadPerspCam,
    overheadOrthoCam,
    cfg,
    width,
    height
  );

  const cam = view === "overhead" ? activeOverheadCam : animalCam;
  const useBinocular = view === "overhead" ? Boolean(cfg.binocularInOverhead) : true;

  const spheres = computeActiveSpheres(cfg);
  const projectedSpheres = [];
  for (const s of spheres) {
    const el = sphereElementSVG(s, cam, width, height, useBinocular);
    if (el) projectedSpheres.push(el);
  }
  projectedSpheres.sort((a, b) => b.dist - a.dist);

  const yFloor = -cfg.eyeHeight;
  const behindFloor = [];
  const aboveFloor = [];
  for (const item of projectedSpheres) {
    if (item.y < yFloor) behindFloor.push(item.svg);
    else aboveFloor.push(item.svg);
  }

  const floorSvg = buildFloorSVG(cfg, cam, width, height, view, floorDataUrl);
  const mouseRes =
    view === "overhead"
      ? buildMouseSVG(cfg, cam, width, height, gradId)
      : { defs: "", body: "" };

  const bgRect = `<rect x="0" y="0" width="${width}" height="${height}" fill="${grayHex(cfg.bgGray)}" />`;

  return {
    defs: mouseRes.defs,
    body: [bgRect, ...behindFloor, floorSvg, ...aboveFloor, mouseRes.body].filter(Boolean).join("\n"),
  };
}

/**
 * Generates a complete vector SVG document for a multi-row Fig 1E-style grid.
 * In checkerboard mode, output is 100% pure vector (zero raster images).
 * In sinusoidal mode, pass `floorImages[rowIdx] = { animal, overhead }` transparent floor PNGs.
 */
export function renderGridSVG(rows, opts = {}) {
  const panelW = Math.floor((opts.width || 800) / 2) * 2;
  const panelH = Math.floor((opts.height || 640) / 2) * 2;
  const showLabels = opts.labels !== false;
  const pad = showLabels ? Math.round(panelW * 0.04) : Math.round(panelW * 0.02);
  const colGap = Math.round(panelW * 0.045);
  const rowGap = Math.round(panelW * 0.045);
  const leftColW = showLabels ? Math.round(panelW * 0.17) : 0;
  const headerH = showLabels ? Math.round(panelW * 0.09) : 0;
  const footerH = opts.footerText ? Math.round(panelW * 0.06) : 0;

  let totalW = pad * 2 + leftColW + panelW * 2 + colGap;
  let totalH =
    pad * 2 +
    headerH +
    rows.length * panelH +
    Math.max(0, rows.length - 1) * rowGap +
    footerH;
  totalW += totalW % 2;
  totalH += totalH % 2;

  const defs = [];
  const body = [
    `<rect x="0" y="0" width="${totalW}" height="${totalH}" fill="#ffffff" />`,
  ];

  const fontStack =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';

  if (showLabels) {
    const titlePx = Math.max(16, Math.round(panelW * 0.045));
    const xLeft = pad + leftColW + panelW / 2;
    const xRight = pad + leftColW + panelW + colGap + panelW / 2;
    const yHead = pad + headerH * 0.45;
    body.push(
      `<text x="${fmt(xLeft)}" y="${fmt(yHead)}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(fontStack)}" font-size="${titlePx}" font-weight="500" fill="#111111">Animal's perspective</text>`
    );
    body.push(
      `<text x="${fmt(xRight)}" y="${fmt(yHead)}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(fontStack)}" font-size="${titlePx}" font-weight="500" fill="#111111">Viewed from above</text>`
    );
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const y = pad + headerH + r * (panelH + rowGap);
    const xA = pad + leftColW;
    const xO = xA + panelW + colGap;
    const floors = (opts.floorImages && opts.floorImages[r]) || {};

    if (showLabels && row.label) {
      const labelPx = Math.max(15, Math.round(panelW * 0.042));
      body.push(
        `<text x="${fmt(xA - Math.round(panelW * 0.03))}" y="${fmt(y + panelH / 2)}" text-anchor="end" dominant-baseline="central" font-family="${escapeXml(fontStack)}" font-size="${labelPx}" font-weight="500" fill="#111111">${escapeXml(row.label)}</text>`
      );
    }

    const clipA = `clip-a-${r}`;
    const clipO = `clip-o-${r}`;
    defs.push(`<clipPath id="${clipA}"><rect x="0" y="0" width="${panelW}" height="${panelH}" /></clipPath>`);
    defs.push(`<clipPath id="${clipO}"><rect x="0" y="0" width="${panelW}" height="${panelH}" /></clipPath>`);

    const panelA = renderPanelSVGContent(row.config, {
      view: "animal",
      width: panelW,
      height: panelH,
      floorDataUrl: floors.animal || "",
      gradId: `mouse-grad-a-${r}`,
    });
    const panelO = renderPanelSVGContent(row.config, {
      view: "overhead",
      width: panelW,
      height: panelH,
      floorDataUrl: floors.overhead || "",
      gradId: `mouse-grad-o-${r}`,
    });

    if (panelA.defs) defs.push(panelA.defs);
    if (panelO.defs) defs.push(panelO.defs);

    body.push(`<g transform="translate(${xA}, ${y})" clip-path="url(#${clipA})">\n${panelA.body}\n</g>`);
    body.push(`<g transform="translate(${xO}, ${y})" clip-path="url(#${clipO})">\n${panelO.body}\n</g>`);
  }

  if (opts.footerText) {
    const footPx = Math.max(13, Math.round(panelW * 0.032));
    body.push(
      `<text x="${totalW - pad}" y="${totalH - Math.round(pad * 0.45)}" text-anchor="end" dominant-baseline="text-after-edge" font-family="${escapeXml(fontStack)}" font-size="${footPx}" font-weight="400" fill="#555555">${escapeXml(opts.footerText)}</text>`
    );
  }

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
  <defs>
    ${defs.join("\n    ")}
  </defs>
  ${body.join("\n  ")}
</svg>\n`;

  return { svg, width: totalW, height: totalH };
}
