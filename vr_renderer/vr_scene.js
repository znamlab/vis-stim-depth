import * as THREE from "three";

export const DEFAULT_CONFIG = {
  // Stimulus parameters
  depths: [40],
  mousePos: 0, // cm along corridor (+ = forward, maps to -z)
  sphereAngleDeg: 10, // full visual angle in degrees at closest approach
  spacingFactor: 0.15, // longitudinal spacing as fraction of depth
  nAhead: 65,
  nBehind: 45,
  zOffset: 0.35, // fractional spacing offset so k=0 is slightly ahead of 0
  azimuthRangeDeg: 40, // [-range, +range] around left and right horizon
  seed: 42,
  fadeInFraction: 0.0, // fraction of corridor ahead window over which new spheres fade in (0 = instant)
  binocularLimitDeg: 20, // horizontal azimuth cutoff (deg from straight ahead); 0 disables
  binocularFadeDeg: 8, // angular fade ramp width (deg) outside binocularLimitDeg
  binocularInOverhead: false, // if true, also apply nasal fade/cutoff in overhead view
  whiteSphereFraction: 0.0, // proportion of spheres rendered white (rest use sphereColor)
  sphereColor: "#000000",
  whiteSphereColor: "#ffffff",

  // Floor & background parameters
  bgGray: 0.56, // sRGB gray level (0.56 -> #8f8f8f, matching Fig 1E)
  floorWidth: 5.0, // cm
  eyeHeight: 2.5, // cm above floor
  floorPattern: "sinusoidal", // "sinusoidal" | "checkerboard"
  floorPeriodX: 2.25, // cm
  floorPeriodZ: 2.25, // cm
  floorContrast: 1.0, // 0..1+

  // Animal perspective camera
  animalHorizFov: 120, // horizontal FOV in degrees (±60 deg)
  animalNear: 0.2,
  animalFar: 50000,

  // Overhead camera
  overheadProjection: "perspective", // "perspective" | "orthographic"
  overheadTracking: "mouse", // "world" | "mouse"
  overheadDistance: 340, // cm from target
  overheadElevationDeg: 45, // degrees above horizontal
  overheadAzimuthDeg: 55, // degrees around +z toward +x (55 puts corridor bottom-left -> top-right)
  overheadFov: 44, // vertical FOV for perspective overhead
  overheadOrthoHeight: 260, // visible height in cm for orthographic overhead
  overheadTargetAhead: 25, // cm ahead of origin (or mouse if tracking="mouse")

  // Mouse schematic (overhead view only)
  showMouse: true,
  mouseScale: 7.0, // stylized mouse scale in overhead view
  mouseColor: "#f3a833",
};

/**
 * Deterministic 32-bit hash & PRNG (Mulberry32) keyed by integer tuple.
 */
export function hashInts(...ints) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < ints.length; i++) {
    let x = ints[i] | 0;
    h ^= x;
    h = Math.imul(h, 16777619);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
  }
  return h >>> 0;
}

export function seededRandom(...ints) {
  let t = (hashInts(...ints) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const MOUSE_TAIL_POINTS = [
  [0, 0.34, 1.5],
  [0.22, 0.22, 2.35],
  [-0.18, 0.14, 3.3],
  [0.12, 0.10, 4.25],
  [0.35, 0.08, 4.95],
];

/**
 * Computes all active spheres for a given config using the exact same deterministic
 * placement, sizing, distance fade-in, and binocular-zone fade math across WebGL & SVG.
 */
export function computeActiveSpheres(userConfig = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...userConfig };
  const depths = Array.isArray(cfg.depths) && cfg.depths.length > 0 ? cfg.depths : [40];
  const singleDepthMode = depths.length === 1;
  const halfAngleRad = ((cfg.sphereAngleDeg * Math.PI) / 180) / 2;
  const azRangeRad = (cfg.azimuthRangeDeg * Math.PI) / 180;
  const spheres = [];

  for (let dIdx = 0; dIdx < depths.length; dIdx++) {
    const d = Number(depths[dIdx]);
    if (!(d > 0)) continue;

    const spacing = cfg.spacingFactor * d;
    const radius = Math.tan(halfAngleRad) * d;

    const minK = Math.floor((cfg.mousePos - cfg.nBehind * spacing) / spacing - cfg.zOffset);
    const maxK = Math.ceil((cfg.mousePos + cfg.nAhead * spacing) / spacing - cfg.zOffset);

    const aheadLimit = cfg.nAhead * spacing;
    const fadeSpan = Math.max(0, cfg.fadeInFraction) * aheadLimit;

    for (let k = minK; k <= maxK; k++) {
      const sK = (k + cfg.zOffset) * spacing;
      const relAhead = sK - cfg.mousePos;
      if (relAhead < -cfg.nBehind * spacing || relAhead > aheadLimit) continue;

      const depthSeedKey = singleDepthMode ? 0 : dIdx + 1;
      const rSide = seededRandom(cfg.seed, depthSeedKey, k, 1);
      const rElev = seededRandom(cfg.seed, depthSeedKey, k, 2);
      const rColor = seededRandom(cfg.seed, depthSeedKey, k, 3);

      const isLeft = rSide < 0.5;
      const localAngle = (rElev * 2 - 1) * azRangeRad;
      const phi = isLeft ? Math.PI + localAngle : localAngle;
      const x = d * Math.cos(phi);
      const y = d * Math.sin(phi);

      let distAlpha = 1.0;
      if (fadeSpan > 1e-6 && relAhead > aheadLimit - fadeSpan) {
        distAlpha = Math.min(1, Math.max(0, (aheadLimit - relAhead) / fadeSpan));
      }

      let binocAlpha = 1.0;
      if (cfg.binocularLimitDeg > 0) {
        const absAzDeg = (Math.atan2(Math.abs(x), relAhead) * 180) / Math.PI;
        if (cfg.binocularFadeDeg <= 1e-4) {
          binocAlpha = absAzDeg >= cfg.binocularLimitDeg ? 1.0 : 0.0;
        } else {
          const t = Math.min(
            1,
            Math.max(0, (absAzDeg - cfg.binocularLimitDeg) / cfg.binocularFadeDeg)
          );
          binocAlpha = t * t * (3 - 2 * t);
        }
      }

      spheres.push({
        x,
        y,
        z: -sK,
        radius,
        isWhite: rColor < cfg.whiteSphereFraction,
        colorHex: rColor < cfg.whiteSphereFraction ? cfg.whiteSphereColor : cfg.sphereColor,
        distAlpha,
        binocAlpha,
      });
    }
  }

  return spheres;
}

/**
 * Configures animal and overhead cameras identically for both WebGL and SVG rendering.
 */
export function configureCameras(
  animalCam,
  overheadPerspCam,
  overheadOrthoCam,
  userConfig = {},
  width = 800,
  height = 640
) {
  const cfg = { ...DEFAULT_CONFIG, ...userConfig };
  const curAspect = width / height;

  animalCam.aspect = curAspect;
  if (userConfig.animalFov !== undefined && userConfig.animalHorizFov === undefined) {
    animalCam.fov = Number(userConfig.animalFov);
  } else {
    const halfHFovRad = ((cfg.animalHorizFov * Math.PI) / 180) / 2;
    animalCam.fov = (2 * Math.atan(Math.tan(halfHFovRad) / curAspect) * 180) / Math.PI;
  }
  animalCam.near = cfg.animalNear;
  animalCam.far = cfg.animalFar;
  animalCam.position.set(0, 0, -cfg.mousePos);
  animalCam.lookAt(0, 0, -cfg.mousePos - 100);
  animalCam.updateProjectionMatrix();
  animalCam.updateMatrixWorld(true);

  const targetZ =
    cfg.overheadTracking === "mouse"
      ? -(cfg.mousePos + cfg.overheadTargetAhead)
      : -cfg.overheadTargetAhead;
  const target = new THREE.Vector3(0, -cfg.eyeHeight * 0.5, targetZ);

  const elevRad = (cfg.overheadElevationDeg * Math.PI) / 180;
  const azRad = (cfg.overheadAzimuthDeg * Math.PI) / 180;
  const horizDist = cfg.overheadDistance * Math.cos(elevRad);
  const camPos = new THREE.Vector3(
    target.x + horizDist * Math.sin(azRad),
    target.y + cfg.overheadDistance * Math.sin(elevRad),
    target.z + horizDist * Math.cos(azRad)
  );

  let activeOverheadCam;
  if (cfg.overheadProjection === "orthographic") {
    const halfH = cfg.overheadOrthoHeight / 2;
    const halfW = halfH * curAspect;
    overheadOrthoCam.left = -halfW;
    overheadOrthoCam.right = halfW;
    overheadOrthoCam.top = halfH;
    overheadOrthoCam.bottom = -halfH;
    overheadOrthoCam.position.copy(camPos);
    overheadOrthoCam.lookAt(target);
    overheadOrthoCam.updateProjectionMatrix();
    overheadOrthoCam.updateMatrixWorld(true);
    activeOverheadCam = overheadOrthoCam;
  } else {
    overheadPerspCam.aspect = curAspect;
    overheadPerspCam.fov = cfg.overheadFov;
    overheadPerspCam.position.copy(camPos);
    overheadPerspCam.lookAt(target);
    overheadPerspCam.updateProjectionMatrix();
    overheadPerspCam.updateMatrixWorld(true);
    activeOverheadCam = overheadPerspCam;
  }

  return { animalCam, activeOverheadCam };
}

function createFloorMaterial(cfg) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uPeriodX: { value: cfg.floorPeriodX },
      uPeriodZ: { value: cfg.floorPeriodZ },
      uContrast: { value: cfg.floorContrast },
      uMeanGray: { value: cfg.bgGray },
      uPattern: { value: cfg.floorPattern === "checkerboard" ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldPos;
      uniform float uPeriodX;
      uniform float uPeriodZ;
      uniform float uContrast;
      uniform float uMeanGray;
      uniform int uPattern;

      void main() {
        float u = vWorldPos.x / max(uPeriodX, 1e-4);
        float v = vWorldPos.z / max(uPeriodZ, 1e-4);

        // 45-degree rotated floor coordinates with derivative-based anti-aliasing
        float s = 0.70710678118;
        float ur = (u + v) * s;
        float vr = (u - v) * s;
        float fwu = max(fwidth(ur), 1e-4);
        float fwv = max(fwidth(vr), 1e-4);
        float fw = max(fwu, fwv);
        float aa = 1.0 - smoothstep(0.25, 0.85, fw);

        float val = 0.0;
        if (uPattern == 0) {
          float twoPi = 6.28318530718;
          val = cos(twoPi * ur) * cos(twoPi * vr);
        } else {
          float bx = clamp((0.25 - abs(fract(ur) - 0.5)) / fwu, -0.5, 0.5) * 2.0;
          float bz = clamp((0.25 - abs(fract(vr) - 0.5)) / fwv, -0.5, 0.5) * 2.0;
          val = bx * bz;
        }

        // Range from 0.0 (black) to uMeanGray (background gray), converging to 0.5 * uMeanGray under AA
        float halfMax = 0.5 * uMeanGray;
        float lum = clamp(halfMax + halfMax * uContrast * aa * val, 0.0, uMeanGray);
        gl_FragColor = vec4(vec3(lum), 1.0);
      }
    `,
  });
}

/**
 * Procedural stylized 3D mouse pointing along -Z, resting on Y = 0.
 * Placed exclusively on Three.js Layer 1 so it is visible only to the overhead camera.
 */
function buildStylizedMouse(mouseColor) {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(mouseColor),
    roughness: 0.55,
    metalness: 0.05,
  });
  const earInnerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#f8c888"),
    roughness: 0.65,
    metalness: 0.0,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#1a1410"),
    roughness: 0.2,
    metalness: 0.1,
  });
  const noseMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#d97c6c"),
    roughness: 0.45,
    metalness: 0.0,
  });

  // Main body (ellipsoid resting slightly above y=0)
  const bodyGeo = new THREE.SphereGeometry(1, 28, 20);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.scale.set(0.78, 0.62, 1.45);
  body.position.set(0, 0.58, 0.2);
  group.add(body);

  // Head / snout cone-ellipsoid pointing toward -Z
  const headGeo = new THREE.SphereGeometry(1, 24, 18);
  const head = new THREE.Mesh(headGeo, bodyMat);
  head.scale.set(0.52, 0.46, 0.85);
  head.position.set(0, 0.66, -1.25);
  head.rotation.x = 0.12;
  group.add(head);

  // Snout tip
  const snoutGeo = new THREE.ConeGeometry(0.32, 0.72, 20);
  snoutGeo.rotateX(-Math.PI / 2);
  const snout = new THREE.Mesh(snoutGeo, bodyMat);
  snout.position.set(0, 0.60, -1.92);
  group.add(snout);

  // Pink nose
  const noseGeo = new THREE.SphereGeometry(0.11, 14, 12);
  const nose = new THREE.Mesh(noseGeo, noseMat);
  nose.position.set(0, 0.60, -2.28);
  group.add(nose);

  // Ears (left & right)
  const earGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.09, 20);
  const earInnerGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.10, 18);
  for (const side of [-1, 1]) {
    const earGroup = new THREE.Group();
    const ear = new THREE.Mesh(earGeo, bodyMat);
    const earInner = new THREE.Mesh(earInnerGeo, earInnerMat);
    earInner.position.z = -0.005;
    earGroup.add(ear);
    earGroup.add(earInner);
    earGroup.rotation.set(Math.PI / 2 - 0.35, side * 0.45, side * 0.25);
    earGroup.position.set(side * 0.48, 1.05, -0.92);
    group.add(earGroup);
  }

  // Eyes
  const eyeGeo = new THREE.SphereGeometry(0.085, 14, 12);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(side * 0.34, 0.78, -1.58);
    group.add(eye);
  }

  // Curved S-shaped tail trailing behind (+Z)
  const tailCurve = new THREE.CatmullRomCurve3(
    MOUSE_TAIL_POINTS.map(([tx, ty, tz]) => new THREE.Vector3(tx, ty, tz))
  );
  const tailGeo = new THREE.TubeGeometry(tailCurve, 28, 0.075, 10, false);
  const tail = new THREE.Mesh(tailGeo, bodyMat);
  group.add(tail);

  // Put entire mouse on Layer 1
  group.traverse((obj) => {
    obj.layers.set(1);
  });

  return { group, bodyMat };
}

/**
 * Creates a synchronized dual-camera VR renderer managing two canvases:
 * - animalCanvas: Animal's perspective (Layer 0)
 * - overheadCanvas: Viewed from above (Layer 0 + Layer 1 mouse)
 */
export function createVRRenderer({
  animalCanvas,
  overheadCanvas,
  width = 800,
  height = 600,
  pixelRatio = 1,
}) {
  const scene = new THREE.Scene();

  // Renderers
  const rendererOpts = { antialias: true, preserveDrawingBuffer: true, alpha: true };
  const animalRenderer = new THREE.WebGLRenderer({
    canvas: animalCanvas,
    ...rendererOpts,
  });
  const overheadRenderer = new THREE.WebGLRenderer({
    canvas: overheadCanvas,
    ...rendererOpts,
  });

  for (const r of [animalRenderer, overheadRenderer]) {
    r.setPixelRatio(pixelRatio);
    r.setSize(width, height, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
  }

  // Cameras
  const aspect = width / height;
  const animalCam = new THREE.PerspectiveCamera(
    90,
    aspect,
    DEFAULT_CONFIG.animalNear,
    DEFAULT_CONFIG.animalFar
  );
  animalCam.layers.disableAll();
  animalCam.layers.enable(0);

  const overheadPerspCam = new THREE.PerspectiveCamera(
    DEFAULT_CONFIG.overheadFov,
    aspect,
    0.5,
    60000
  );
  const overheadOrthoCam = new THREE.OrthographicCamera(
    (-DEFAULT_CONFIG.overheadOrthoHeight * aspect) / 2,
    (DEFAULT_CONFIG.overheadOrthoHeight * aspect) / 2,
    DEFAULT_CONFIG.overheadOrthoHeight / 2,
    -DEFAULT_CONFIG.overheadOrthoHeight / 2,
    0.5,
    60000
  );
  for (const c of [overheadPerspCam, overheadOrthoCam]) {
    c.layers.enable(0);
    c.layers.enable(1);
  }

  // Dedicated lights on Layer 1 so only the stylized mouse is shaded
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.35);
  ambientLight.layers.set(1);
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.9);
  keyLight.position.set(80, 160, 100);
  keyLight.layers.set(1);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xdbe8ff, 0.65);
  fillLight.position.set(-100, 80, -80);
  fillLight.layers.set(1);
  scene.add(fillLight);

  // Floor mesh (huge ribbon shifted with mousePos so it never runs out, shaded in world coords)
  const floorMat = createFloorMaterial(DEFAULT_CONFIG);
  const floorLength = 24000;
  const floorGeo = new THREE.PlaneGeometry(1, floorLength);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.layers.set(0);
  scene.add(floorMesh);

  // Sphere pool
  const sphereGroup = new THREE.Group();
  sphereGroup.layers.set(0);
  scene.add(sphereGroup);
  const unitSphereGeo = new THREE.SphereGeometry(1, 32, 24);
  const spherePool = [];

  function getSphereMesh(idx) {
    while (spherePool.length <= idx) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x000000 });
      const mesh = new THREE.Mesh(unitSphereGeo, mat);
      mesh.layers.set(0);
      mesh.visible = false;
      sphereGroup.add(mesh);
      spherePool.push(mesh);
    }
    return spherePool[idx];
  }

  // Stylized mouse (Layer 1)
  const { group: mouseGroup, bodyMat: mouseBodyMat } = buildStylizedMouse(
    DEFAULT_CONFIG.mouseColor
  );
  scene.add(mouseGroup);

  let currentWidth = width;
  let currentHeight = height;

  function resize(newWidth, newHeight, newPixelRatio = pixelRatio) {
    currentWidth = Math.max(2, Math.round(newWidth));
    currentHeight = Math.max(2, Math.round(newHeight));
    for (const r of [animalRenderer, overheadRenderer]) {
      r.setPixelRatio(newPixelRatio);
      r.setSize(currentWidth, currentHeight, false);
    }
  }

  function updateFloorAndBackground(cfg) {
    const bgVal = Math.min(1, Math.max(0, Number(cfg.bgGray)));
    const bgColor = new THREE.Color().setRGB(bgVal, bgVal, bgVal, THREE.SRGBColorSpace);
    scene.background = bgColor;

    floorMesh.scale.set(cfg.floorWidth, 1, 1);
    floorMesh.position.set(0, -cfg.eyeHeight, -cfg.mousePos);
    floorMat.uniforms.uPeriodX.value = cfg.floorPeriodX;
    floorMat.uniforms.uPeriodZ.value = cfg.floorPeriodZ;
    floorMat.uniforms.uContrast.value = cfg.floorContrast;
    floorMat.uniforms.uMeanGray.value = bgVal;
    floorMat.uniforms.uPattern.value = cfg.floorPattern === "checkerboard" ? 1 : 0;
  }

  function render(userConfig = {}) {
    const cfg = { ...DEFAULT_CONFIG, ...userConfig };
    updateFloorAndBackground(cfg);

    // Spheres update
    const baseSphereColor = new THREE.Color().setStyle(cfg.sphereColor, THREE.SRGBColorSpace);
    const whiteSphereColor = new THREE.Color().setStyle(
      cfg.whiteSphereColor,
      THREE.SRGBColorSpace
    );
    const activeSpheres = computeActiveSpheres(cfg);
    const poolIdx = activeSpheres.length;

    for (let i = 0; i < poolIdx; i++) {
      const s = activeSpheres[i];
      const mesh = getSphereMesh(i);
      mesh.position.set(s.x, s.y, s.z);
      mesh.scale.setScalar(s.radius);
      mesh.material.color.copy(s.isWhite ? whiteSphereColor : baseSphereColor);
      mesh.userData.distAlpha = s.distAlpha;
      mesh.userData.binocAlpha = s.binocAlpha;
      mesh.visible = s.distAlpha * s.binocAlpha > 0.005;
    }

    for (let i = poolIdx; i < spherePool.length; i++) {
      spherePool[i].visible = false;
    }

    function applySphereVisibility(count, useBinocular) {
      for (let i = 0; i < count; i++) {
        const mesh = spherePool[i];
        const a =
          mesh.userData.distAlpha * (useBinocular ? mesh.userData.binocAlpha : 1.0);
        if (a <= 0.005) {
          mesh.visible = false;
          continue;
        }
        mesh.visible = true;
        mesh.material.opacity = a;
        const isTransparent = a < 0.999;
        if (mesh.material.transparent !== isTransparent) {
          mesh.material.transparent = isTransparent;
          mesh.material.needsUpdate = true;
        }
        mesh.material.depthWrite = !isTransparent;
      }
    }

    // Mouse update (resting on floor at y = -eyeHeight)
    sphereGroup.visible = true;
    mouseGroup.visible = Boolean(cfg.showMouse);
    mouseGroup.position.set(0, -cfg.eyeHeight, -cfg.mousePos);
    mouseGroup.scale.setScalar(cfg.mouseScale);
    mouseBodyMat.color.set(cfg.mouseColor);

    const { activeOverheadCam } = configureCameras(
      animalCam,
      overheadPerspCam,
      overheadOrthoCam,
      cfg,
      currentWidth,
      currentHeight,
      userConfig
    );

    animalRenderer.setClearColor(0x000000, 1);
    applySphereVisibility(poolIdx, true);
    animalRenderer.render(scene, animalCam);

    overheadRenderer.setClearColor(0x000000, 1);
    applySphereVisibility(poolIdx, Boolean(cfg.binocularInOverhead));
    overheadRenderer.render(scene, activeOverheadCam);
  }

  function renderFloorOnlyDataURL(userConfig = {}, view = "animal") {
    const cfg = { ...DEFAULT_CONFIG, ...userConfig };
    updateFloorAndBackground(cfg);
    const { activeOverheadCam } = configureCameras(
      animalCam,
      overheadPerspCam,
      overheadOrthoCam,
      cfg,
      currentWidth,
      currentHeight,
      userConfig
    );

    const prevBg = scene.background;
    scene.background = null;
    sphereGroup.visible = false;
    mouseGroup.visible = false;

    const r = view === "overhead" ? overheadRenderer : animalRenderer;
    const cam = view === "overhead" ? activeOverheadCam : animalCam;
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, cam);
    const url = (view === "overhead" ? overheadCanvas : animalCanvas).toDataURL("image/png");

    r.setClearColor(0x000000, 1);
    scene.background = prevBg;
    sphereGroup.visible = true;
    mouseGroup.visible = Boolean(cfg.showMouse);
    return url;
  }

  function dispose() {
    unitSphereGeo.dispose();
    floorGeo.dispose();
    floorMat.dispose();
    for (const m of spherePool) m.material.dispose();
    animalRenderer.dispose();
    overheadRenderer.dispose();
  }

  return {
    render,
    renderFloorOnlyDataURL,
    resize,
    dispose,
    getDataURL(view) {
      return view === "overhead"
        ? overheadCanvas.toDataURL("image/png")
        : animalCanvas.toDataURL("image/png");
    },
  };
}
