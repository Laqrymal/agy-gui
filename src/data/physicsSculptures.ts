/* ==========================================================================
   AGY // 50 Generative Mathematical & Theoretical Physics Terminal Sculptures
   High-resolution Unicode Braille (2x4 sub-pixel cells: 72x68) + Z-buffered
   ASCII luminance renderers. Every entry is mathematically distinct.
   ========================================================================== */

export interface SculptureSpec {
  id: string;
  title: string;
  formula: string;
  render: (phase: number, excited: number) => string[];
}

export const COLS = 36;
export const ROWS = 17;
const PX_W = COLS * 2; // 72
const PX_H = ROWS * 4; // 68

const BRAILLE_BIT: number[][] = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

function makeBuf(): Uint8Array {
  return new Uint8Array(COLS * ROWS);
}

function plot(buf: Uint8Array, x: number, y: number): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= PX_W || iy < 0 || iy >= PX_H) return;
  buf[(iy >> 2) * COLS + (ix >> 1)] |= BRAILLE_BIT[iy & 3][ix & 1];
}

function plotBold(buf: Uint8Array, x: number, y: number): void {
  plot(buf, x, y);
  plot(buf, x + 1, y);
  plot(buf, x, y + 1);
  plot(buf, x + 1, y + 1);
}

function drawLine(buf: Uint8Array, x0: number, y0: number, x1: number, y1: number): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps < 0.5) {
    plot(buf, x0, y0);
    return;
  }
  const n = Math.min(72, Math.ceil(steps));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    plot(buf, x0 + dx * t, y0 + dy * t);
  }
}

function drawCircle(buf: Uint8Array, cx: number, cy: number, r: number, segs = 32): void {
  let prev: [number, number] | null = null;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const pt: [number, number] = [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
    prev = pt;
  }
}

function toLines(buf: Uint8Array): string[] {
  const lines: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    let row = '';
    const off = r * COLS;
    for (let c = 0; c < COLS; c++) {
      const b = buf[off + c];
      // Always emit Braille cells (U+2800 when blank) so rows never skew when
      // the fallback Braille font advance width differs from ASCII space.
      row += String.fromCharCode(0x2800 + b);
    }
    lines.push(row);
  }
  return lines;
}

function rot3(
  x: number,
  y: number,
  z: number,
  ax: number,
  ay: number,
  az: number
): [number, number, number] {
  // Rotate around Z
  const cz = Math.cos(az), sz = Math.sin(az);
  const x1 = x * cz - y * sz;
  const y1 = x * sz + y * cz;
  // Rotate around X
  const cx = Math.cos(ax), sx = Math.sin(ax);
  const y2 = y1 * cx - z * sx;
  const z2 = y1 * sx + z * cx;
  // Rotate around Y
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const x3 = x1 * cy + z2 * sy;
  const z3 = -x1 * sy + z2 * cy;
  return [x3, y2, z3];
}

function proj(
  x: number,
  y: number,
  z: number,
  scale = 1,
  cx = PX_W * 0.5,
  cy = PX_H * 0.5,
  fov = 85
): [number, number] {
  const p = fov / (fov + z);
  return [cx + x * scale * p, cy - y * scale * p];
}

// Generic RK4 ODE integrator for chaotic attractors
function integrateAttractor(
  deriv: (x: number, y: number, z: number) => [number, number, number],
  init: [number, number, number],
  dt: number,
  steps: number,
  skip: number
): Array<[number, number, number]> {
  let [x, y, z] = init;
  const pts: Array<[number, number, number]> = [];
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < steps; i++) {
    const [dx1, dy1, dz1] = deriv(x, y, z);
    const [dx2, dy2, dz2] = deriv(x + 0.5 * dt * dx1, y + 0.5 * dt * dy1, z + 0.5 * dt * dz1);
    const [dx3, dy3, dz3] = deriv(x + 0.5 * dt * dx2, y + 0.5 * dt * dy2, z + 0.5 * dt * dz2);
    const [dx4, dy4, dz4] = deriv(x + dt * dx3, y + dt * dy3, z + dt * dz3);
    x += (dt / 6) * (dx1 + 2 * dx2 + 2 * dx3 + dx4);
    y += (dt / 6) * (dy1 + 2 * dy2 + 2 * dy3 + dy4);
    z += (dt / 6) * (dz1 + 2 * dz2 + 2 * dz3 + dz4);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) break;
    if (i >= skip) {
      pts.push([x, y, z]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  // Normalize cleanly to unit sphere radius ~26 so every attractor fills viewport identically
  const mx = (minX + maxX) * 0.5;
  const my = (minY + maxY) * 0.5;
  const mz = (minZ + maxZ) * 0.5;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
  const norm = 54 / span;
  return pts.map(([px, py, pz]) => [(px - mx) * norm, (py - my) * norm, (pz - mz) * norm]);
}

function renderNormalizedAttractor(
  pts: Array<[number, number, number]>,
  phase: number,
  tilt = 0.42
): string[] {
  const buf = makeBuf();
  const rotY = phase * 0.25 + 0.4;
  let prev: [number, number] | null = null;
  for (let i = 0; i < pts.length; i += 2) {
    const [x, y, z] = pts[i];
    const [rx, ry, rz] = rot3(x, y, z, tilt, rotY, 0);
    const pt = proj(rx, ry, rz, 1);
    if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
    prev = pt;
  }
  const head = Math.floor((phase * 52) % pts.length);
  for (let k = 0; k < 10; k++) {
    const [x, y, z] = pts[(head + k) % pts.length];
    const [rx, ry, rz] = rot3(x, y, z, tilt, rotY, 0);
    const [px, py] = proj(rx, ry, rz, 1);
    plotBold(buf, px, py);
  }
  return toLines(buf);
}

// Precompute the 5 chaotic attractors once at startup
const PTS_LORENZ = integrateAttractor(
  (x, y, z) => [10 * (y - x), x * (28 - z) - y, x * y - (8 / 3) * z],
  [-8.2, -9.5, 25],
  0.009,
  2400,
  250
);
const PTS_ROSSLER = integrateAttractor(
  (x, y, z) => [-y - z, x + 0.2 * y, 0.2 + z * (x - 5.7)],
  [1, 1, 1],
  0.035,
  2400,
  300
);
const PTS_AIZAWA = integrateAttractor(
  (x, y, z) => [
    (z - 0.7) * x - 3.5 * y,
    3.5 * x + (z - 0.7) * y,
    0.6 + 0.95 * z - (z * z * z) / 3 - (x * x + y * y) * (1 + 0.25 * z) + 0.1 * z * x * x * x,
  ],
  [0.1, 0, 0],
  0.014,
  2500,
  250
);
const PTS_THOMAS = integrateAttractor(
  (x, y, z) => [Math.sin(y) - 0.19 * x, Math.sin(z) - 0.19 * y, Math.sin(x) - 0.19 * z],
  [1.1, 1.1, -0.01],
  0.08,
  2400,
  200
);
const PTS_HALVORSEN = integrateAttractor(
  (x, y, z) => [
    -1.4 * x - 4 * y - 4 * z - y * y,
    -1.4 * y - 4 * z - 4 * x - z * z,
    -1.4 * z - 4 * x - 4 * y - x * x,
  ],
  [-1.48, -1.51, 2.04],
  0.006,
  2400,
  300
);

// Helper for 2D scalar field contour / shade rendering in ASCII density
const SHADES = ' ·:-=+*#%@';
function renderScalarAscii(fn: (nx: number, ny: number) => number): string[] {
  const lines: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    let line = '';
    const ny = (r / (ROWS - 1)) * 2 - 1;
    for (let c = 0; c < COLS; c++) {
      const nx = (c / (COLS - 1)) * 2 - 1;
      const v = Math.max(0, Math.min(1, fn(nx, ny)));
      const idx = Math.floor(v * (SHADES.length - 1));
      line += SHADES[idx];
    }
    lines.push(line);
  }
  return lines;
}

// Helper for 3D parametric wireframe surfaces (u, v) -> (x, y, z)
function renderSurfaceWireframe(
  fn: (u: number, v: number) => [number, number, number],
  uLines: number,
  vLines: number,
  uSegs: number,
  vSegs: number,
  rotX: number,
  rotY: number,
  rotZ: number,
  scale: number
): string[] {
  const buf = makeBuf();
  for (let i = 0; i < uLines; i++) {
    const u = i / Math.max(1, uLines - 1);
    let prev: [number, number] | null = null;
    for (let j = 0; j <= vSegs; j++) {
      const v = j / vSegs;
      const [x, y, z] = fn(u, v);
      const [rx, ry, rz] = rot3(x, y, z, rotX, rotY, rotZ);
      const pt = proj(rx, ry, rz, scale);
      if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
      prev = pt;
    }
  }
  for (let j = 0; j < vLines; j++) {
    const v = j / Math.max(1, vLines - 1);
    let prev: [number, number] | null = null;
    for (let i = 0; i <= uSegs; i++) {
      const u = i / uSegs;
      const [x, y, z] = fn(u, v);
      const [rx, ry, rz] = rot3(x, y, z, rotX, rotY, rotZ);
      const pt = proj(rx, ry, rz, scale);
      if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
      prev = pt;
    }
  }
  return toLines(buf);
}

// Precompute Icosahedron vertices & edges
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_VERTS: Array<[number, number, number]> = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];
const ICO_EDGES: Array<[number, number]> = [];
for (let i = 0; i < ICO_VERTS.length; i++) {
  for (let j = i + 1; j < ICO_VERTS.length; j++) {
    const dx = ICO_VERTS[i][0] - ICO_VERTS[j][0];
    const dy = ICO_VERTS[i][1] - ICO_VERTS[j][1];
    const dz = ICO_VERTS[i][2] - ICO_VERTS[j][2];
    if (Math.hypot(dx, dy, dz) < 2.15) ICO_EDGES.push([i, j]);
  }
}

// Precompute 4D Tesseract vertices & edges
const TESS_VERTS: Array<[number, number, number, number]> = [];
for (let i = 0; i < 16; i++) {
  TESS_VERTS.push([
    i & 1 ? 1 : -1,
    i & 2 ? 1 : -1,
    i & 4 ? 1 : -1,
    i & 8 ? 1 : -1,
  ]);
}
const TESS_EDGES: Array<[number, number]> = [];
for (let i = 0; i < 16; i++) {
  for (let j = i + 1; j < 16; j++) {
    const xor = i ^ j;
    if (xor && (xor & (xor - 1)) === 0) TESS_EDGES.push([i, j]);
  }
}

// Precompute Conway's Game of Life toroidal simulation frames (120 steps)
const LIFE_FRAMES: string[][] = (() => {
  let grid = new Uint8Array(COLS * ROWS);
  // Seed iconic glider guns / r-pentomino + symmetric pulsar soup
  const seedCoords = [
    [17, 7], [18, 7], [16, 8], [17, 8], [17, 9], // R-pentomino center
    [4, 3], [5, 4], [3, 5], [4, 5], [5, 5], // Glider 1
    [29, 11], [28, 12], [28, 13], [29, 13], [30, 13], // Glider 2
    [9, 12], [10, 12], [11, 12], [10, 11], // Tetromino
    [25, 4], [26, 4], [27, 4], [26, 5],
  ];
  for (const [x, y] of seedCoords) grid[y * COLS + x] = 1;

  const frames: string[][] = [];
  for (let step = 0; step < 120; step++) {
    const lines: string[] = [];
    for (let r = 0; r < ROWS; r++) {
      let s = '';
      for (let c = 0; c < COLS; c++) {
        s += grid[r * COLS + c] ? '▪' : '·';
      }
      lines.push(s);
    }
    frames.push(lines);

    const next = new Uint8Array(COLS * ROWS);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        let n = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = (r + dr + ROWS) % ROWS;
            const nc = (c + dc + COLS) % COLS;
            n += grid[nr * COLS + nc];
          }
        }
        const alive = grid[r * COLS + c];
        next[r * COLS + c] = alive ? (n === 2 || n === 3 ? 1 : 0) : n === 3 ? 1 : 0;
      }
    }
    grid = next;
  }
  return frames;
})();

/* ==========================================================================
   THE 50 SCULPTURES CATALOG
   ========================================================================== */
export const PHYSICS_SCULPTURES: SculptureSpec[] = [
  // ── A. GENERAL RELATIVITY, GRAVITATION & COSMOLOGY (1–8) ────────────────
  {
    id: 'schwarzschild-well',
    title: 'SCHWARZSCHILD GRAVITY WELL',
    formula: 'ds² = -(1 - rₛ/r)dt² + (1 - rₛ/r)⁻¹dr²',
    render: (phase, ex) => {
      const buf = makeBuf();
      const depth = 22 + ex * 4;
      const tilt = 0.56;
      const rot = phase * 0.24;
      const p3 = (x: number, y: number, z: number): [number, number] => {
        const [rx, ry, rz] = rot3(x, y, z, tilt, 0, rot);
        return proj(rx, ry - 6, rz, 1);
      };
      for (const r of [5.5, 9.5, 14, 19, 24.5, 30]) {
        const rip = Math.sin(r * 0.35 - phase * 1.2) * (0.6 + ex);
        const z = -depth / Math.sqrt(r * 0.42 + 1.2) + rip;
        let prev: [number, number] | null = null;
        for (let i = 0; i <= 38; i++) {
          const a = (i / 38) * Math.PI * 2;
          const pt = p3(Math.cos(a) * r, Math.sin(a) * r, z);
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      for (let s = 0; s < 12; s++) {
        const a = (s / 12) * Math.PI * 2;
        let prev: [number, number] | null = null;
        for (let r = 5.5; r <= 30; r += 2.45) {
          const z = -depth / Math.sqrt(r * 0.42 + 1.2);
          const pt = p3(Math.cos(a) * r, Math.sin(a) * r, z);
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      const orb = p3(Math.cos(phase * 1.1) * 14, Math.sin(phase * 1.1) * 14, -7);
      plotBold(buf, orb[0], orb[1]);
      return toLines(buf);
    },
  },
  {
    id: 'kerr-ergosphere',
    title: 'KERR FRAME DRAGGING',
    formula: 'g_tφ = -2Mar sin²θ / Σ',
    render: (phase, ex) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      // Event horizon + oblate ergosphere
      drawCircle(buf, cx, cy, 8, 28);
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        plot(buf, cx + Math.cos(a) * 17, cy + Math.sin(a) * 12.5);
      }
      // 14 twisted frame-dragged spiral geodesics
      for (let s = 0; s < 14; s++) {
        const base = (s / 14) * Math.PI * 2 + phase * 0.45;
        let prev: [number, number] | null = null;
        for (let r = 9; r <= 32; r += 1.5) {
          const twist = (24 + ex * 6) / r;
          const a = base + twist;
          const pt: [number, number] = [cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.85];
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'binary-gw',
    title: 'BINARY GRAVITATIONAL WAVES',
    formula: 'h_μν(r,t) = (2G / c⁴r) Q̈_μν(t - r/c)',
    render: (phase, ex) => {
      const omega = phase * (1.2 + ex * 0.5);
      return renderScalarAscii((nx, ny) => {
        const r = Math.hypot(nx, ny * 0.95);
        const theta = Math.atan2(ny * 0.95, nx);
        if (r < 0.17) {
          const d1 = Math.hypot(nx - 0.1 * Math.cos(omega), ny - 0.1 * Math.sin(omega));
          const d2 = Math.hypot(nx + 0.1 * Math.cos(omega), ny + 0.1 * Math.sin(omega));
          return Math.min(d1, d2) < 0.08 ? 1 : 0.1;
        }
        const wave = Math.cos(2 * theta - r * 14 + omega * 2);
        return (wave * 0.5 + 0.5) * Math.exp(-r * 0.55);
      });
    },
  },
  {
    id: 'einstein-ring',
    title: 'EINSTEIN GRAVITATIONAL LENS',
    formula: 'θ_E = √(4GM D_LS / c² D_L D_S)',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      const sx = Math.cos(phase * 0.55) * 4.5;
      const sy = Math.sin(phase * 0.42) * 3.2;
      const rE = 18;
      // Warped background null grid
      for (let gx = -30; gx <= 30; gx += 6) {
        let prev: [number, number] | null = null;
        for (let gy = -28; gy <= 28; gy += 3) {
          const dx = gx - sx, dy = gy - sy;
          const r2 = dx * dx + dy * dy + 35;
          const px = cx + gx + (rE * rE * dx) / (r2 * 2.2);
          const py = cy + gy + (rE * rE * dy) / (r2 * 2.2);
          if (prev) drawLine(buf, prev[0], prev[1], px, py);
          prev = [px, py];
        }
      }
      drawCircle(buf, cx, cy, rE, 48);
      drawCircle(buf, cx, cy, rE + 0.8, 48);
      plotBold(buf, cx, cy);
      return toLines(buf);
    },
  },
  {
    id: 'penrose-diamond',
    title: 'PENROSE CONFORMAL DIAGRAM',
    formula: 'ds² = Ω²(T,R)(-dT² + dR²)',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5, R = 29;
      // Outer null infinities I+, I-, i0, i+, i-
      drawLine(buf, cx, cy - R, cx + R, cy);
      drawLine(buf, cx + R, cy, cx, cy + R);
      drawLine(buf, cx, cy + R, cx - R, cy);
      drawLine(buf, cx - R, cy, cx, cy - R);
      // Constant-t and constant-r conformal curves
      const shift = (phase * 0.35) % 1;
      for (let k = -4; k <= 4; k++) {
        const u = (k + shift - 0.5) * 0.22;
        let prev1: [number, number] | null = null;
        let prev2: [number, number] | null = null;
        for (let s = -2.4; s <= 2.4; s += 0.2) {
          const p = Math.atan(s + u) / (Math.PI * 0.5);
          const q = Math.atan(s - u) / (Math.PI * 0.5);
          const x1 = cx + ((p - q) * 0.5) * R * 1.45;
          const y1 = cy - ((p + q) * 0.5) * R * 1.45;
          if (Math.abs(x1 - cx) + Math.abs(y1 - cy) <= R) {
            if (prev1) drawLine(buf, prev1[0], prev1[1], x1, y1);
            prev1 = [x1, y1];
          } else prev1 = null;

          const p2 = Math.atan(u + s) / (Math.PI * 0.5);
          const q2 = Math.atan(u - s) / (Math.PI * 0.5);
          const x2 = cx + ((p2 - q2) * 0.5) * R * 1.45;
          const y2 = cy - ((p2 + q2) * 0.5) * R * 1.45;
          if (Math.abs(x2 - cx) + Math.abs(y2 - cy) <= R) {
            if (prev2) drawLine(buf, prev2[0], prev2[1], x2, y2);
            prev2 = [x2, y2];
          } else prev2 = null;
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'morris-thorne-wormhole',
    title: 'MORRIS-THORNE WORMHOLE',
    formula: 'r(l) = √(b₀² + l²) · throat b₀',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const l = (u - 0.5) * 3.4;
          const a = v * Math.PI * 2;
          const r = Math.sqrt(0.42 + l * l * 0.9);
          return [r * Math.cos(a) * 14, l * 14, r * Math.sin(a) * 14];
        },
        9,
        12,
        24,
        36,
        0.38,
        phase * 0.3,
        0.15,
        0.95
      ),
  },
  {
    id: 'desitter-hyperboloid',
    title: 'DE SITTER HYPERBOLOID',
    formula: '-X₀² + X₁² + X₂² + X₃² = L²',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const t = (u - 0.5) * 2.5;
          const a = v * Math.PI * 2;
          const r = Math.cosh(t) * 10;
          return [r * Math.cos(a), Math.sinh(t) * 11, r * Math.sin(a)];
        },
        8,
        14,
        22,
        34,
        0.32,
        phase * 0.28,
        0,
        0.9
      ),
  },
  {
    id: 'roche-lobe',
    title: 'ROCHE LOBE EQUIPOTENTIAL',
    formula: 'Φ = -GM₁/r₁ - GM₂/r₂ - ½ω²r²',
    render: (phase) => {
      const a = phase * 0.35;
      const ca = Math.cos(a), sa = Math.sin(a);
      return renderScalarAscii((nx, ny) => {
        const x = nx * ca - ny * sa;
        const y = nx * sa + ny * ca;
        const r1 = Math.hypot(x + 0.36, y) + 0.08;
        const r2 = Math.hypot(x - 0.36, y) + 0.08;
        const phi = 0.38 / r1 + 0.28 / r2 + 0.35 * (x * x + y * y);
        const contour = Math.abs(Math.sin(phi * 5.2));
        return contour < 0.24 ? 0.95 : Math.min(0.45, 0.2 / Math.min(r1, r2));
      });
    },
  },

  // ── B. CONDENSED MATTER, LATTICES & TOPOLOGICAL MATTER (9–17) ───────────
  {
    id: 'graphene-phonon',
    title: 'GRAPHENE PHONON HALL LATTICE',
    formula: 'H(k) = ħv_F(σ_x k_x + σ_y k_y) + iλBσ_y',
    render: (phase, ex) => {
      const buf = makeBuf();
      const a = 7.4, dx = a * Math.sqrt(3), dy = a * 1.5;
      const amp = 1.0 + ex * 1.1;
      const disp = (x: number, y: number): [number, number] => {
        const kr = x * 0.14 + y * 0.09 - phase * 1.2;
        return [x + Math.cos(kr) * amp, y + Math.sin(kr + 0.55) * amp];
      };
      for (let r = -1; r <= 6; r++) {
        for (let c = -1; c <= 6; c++) {
          const ox = c * dx + (r % 2 === 0 ? 0 : dx * 0.5) + 4;
          const oy = r * dy + 5;
          const verts: Array<[number, number]> = [];
          for (let k = 0; k < 6; k++) {
            const ang = (Math.PI / 3) * k - Math.PI / 6;
            verts.push(disp(ox + Math.cos(ang) * a, oy + Math.sin(ang) * a));
          }
          for (let e = 0; e < 3; e++) drawLine(buf, verts[e][0], verts[e][1], verts[(e + 1) % 6][0], verts[(e + 1) % 6][1]);
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'moire-superlattice',
    title: 'TWISTED BILAYER MOIRÉ',
    formula: 'θ ≈ 1.08° · magic-angle flat bands',
    render: (phase) => {
      const twist = 0.14 + Math.sin(phase * 0.35) * 0.07;
      const ct = Math.cos(twist), st = Math.sin(twist);
      const k = 16;
      const hex = (x: number, y: number) =>
        (Math.cos(k * x) + Math.cos(k * (0.5 * x + 0.866 * y)) + Math.cos(k * (0.5 * x - 0.866 * y))) / 3;
      return renderScalarAscii((nx, ny) => {
        const l1 = hex(nx, ny);
        const l2 = hex(nx * ct - ny * st, nx * st + ny * ct);
        return (l1 + l2) * 0.28 + 0.45;
      });
    },
  },
  {
    id: 'dirac-cone',
    title: 'DIRAC CONE DISPERSION',
    formula: 'E(k) = ±ħv_F √(k_x² + k_y²)',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const z = (u - 0.5) * 2.2;
          const a = v * Math.PI * 2;
          const r = Math.abs(z) * 19;
          return [r * Math.cos(a), z * 22, r * Math.sin(a)];
        },
        9,
        12,
        24,
        36,
        0.36,
        phase * 0.3,
        0,
        0.95
      ),
  },
  {
    id: 'skyrmion-texture',
    title: '2D TOPOLOGICAL SKYRMION',
    formula: 'Q = (1/4π) ∫ n · (∂_x n × ∂_y n) d²r = 1',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      const helicity = Math.PI * 0.5 + Math.sin(phase * 0.45) * 0.6;
      for (let gx = -28; gx <= 28; gx += 7) {
        for (let gy = -24; gy <= 24; gy += 7) {
          const r = Math.hypot(gx, gy);
          const phi = Math.atan2(gy, gx) + helicity;
          const theta = Math.PI * Math.exp(-r / 15);
          const len = Math.sin(theta) * 4.2 + 0.8;
          const x0 = cx + gx, y0 = cy + gy;
          const x1 = x0 + Math.cos(phi) * len;
          const y1 = y0 + Math.sin(phi) * len;
          drawLine(buf, x0, y0, x1, y1);
          plotBold(buf, x1, y1);
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'abrikosov-vortices',
    title: 'ABRIKOSOV FLUX VORTICES',
    formula: 'Φ₀ = h / 2e · triangular lattice',
    render: (phase) => {
      const buf = makeBuf();
      const dx = 18, dy = 15.5;
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const vx = 10 + c * dx + (r % 2 ? dx * 0.5 : 0);
          const vy = 10 + r * dy;
          plotBold(buf, vx, vy);
          for (let ring = 3.5; ring <= 6.5; ring += 3) {
            const start = phase * 0.9 + (r + c) * 0.5;
            let prev: [number, number] | null = null;
            for (let k = 0; k <= 14; k++) {
              const a = start + (k / 14) * Math.PI * 1.45;
              const pt: [number, number] = [vx + Math.cos(a) * ring, vy + Math.sin(a) * ring];
              if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
              prev = pt;
            }
          }
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'bloch-sphere',
    title: 'BLOCH SPHERE RABI PRECESSION',
    formula: '|ψ⟩ = cos(θ/2)|0⟩ + e^{iφ} sin(θ/2)|1⟩',
    render: (phase, ex) => {
      const buf = makeBuf();
      const R = 25;
      // Wireframe sphere
      for (let lat = -1; lat <= 1; lat++) {
        const y = lat * 12;
        const r = Math.sqrt(R * R - y * y);
        let prev: [number, number] | null = null;
        for (let i = 0; i <= 36; i++) {
          const a = (i / 36) * Math.PI * 2;
          const [rx, ry, rz] = rot3(Math.cos(a) * r, y, Math.sin(a) * r, 0.35, phase * 0.2, 0);
          const pt = proj(rx, ry, rz);
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      for (let lon = 0; lon < 4; lon++) {
        const ang = (lon / 4) * Math.PI + phase * 0.2;
        let prev: [number, number] | null = null;
        for (let i = 0; i <= 32; i++) {
          const t = (i / 32) * Math.PI * 2;
          const [rx, ry, rz] = rot3(
            Math.cos(ang) * Math.sin(t) * R,
            Math.cos(t) * R,
            Math.sin(ang) * Math.sin(t) * R,
            0.35,
            0,
            0
          );
          const pt = proj(rx, ry, rz);
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      // Precessing state vector |ψ(t)>
      const theta = 0.8 + Math.sin(phase * (0.65 + ex * 0.5)) * 0.55;
      const phi = phase * 1.45;
      const [vx, vy, vz] = rot3(
        R * Math.sin(theta) * Math.cos(phi),
        R * Math.cos(theta),
        R * Math.sin(theta) * Math.sin(phi),
        0.35,
        0,
        0
      );
      const center = proj(0, 0, 0);
      const tip = proj(vx, vy, vz);
      drawLine(buf, center[0], center[1], tip[0], tip[1]);
      plotBold(buf, tip[0], tip[1]);
      return toLines(buf);
    },
  },
  {
    id: 'kagome-lattice',
    title: 'KAGOME FRUSTRATED LATTICE',
    formula: 'H = J ∑_{⟨i,j⟩} S_i · S_j · spin liquid',
    render: (phase) => {
      const buf = makeBuf();
      const s = 14;
      const dy = s * Math.sqrt(3) * 0.5;
      const breath = 1 + Math.sin(phase * 0.9) * 0.08;
      for (let r = -1; r <= 4; r++) {
        for (let c = -1; c <= 5; c++) {
          const ox = c * s * 2 + (r % 2 ? s : 0);
          const oy = r * dy * 2;
          const hs = s * 0.5 * breath;
          const hy = dy * 0.5 * breath;
          // Up triangle
          drawLine(buf, ox, oy - hy, ox - hs, oy + hy);
          drawLine(buf, ox - hs, oy + hy, ox + hs, oy + hy);
          drawLine(buf, ox + hs, oy + hy, ox, oy - hy);
          // Adjacent down triangle
          drawLine(buf, ox + hs, oy + hy, ox + s, oy - hy);
          drawLine(buf, ox + s, oy - hy, ox + s + hs, oy + hy);
          drawLine(buf, ox + hs, oy + hy, ox + s + hs, oy + hy);
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'fermi-surface',
    title: 'TIGHT-BINDING FERMI SURFACE',
    formula: 'ε(k) = -2t(cos k_x + cos k_y) - 4t′ cos k_x cos k_y',
    render: (phase) => {
      const mu = Math.sin(phase * 0.5) * 1.4;
      return renderScalarAscii((nx, ny) => {
        const kx = nx * Math.PI * 1.4;
        const ky = ny * Math.PI * 1.4;
        const e = -2 * (Math.cos(kx) + Math.cos(ky)) - 0.7 * Math.cos(kx) * Math.cos(ky);
        const dist = Math.abs(e - mu);
        return Math.exp(-dist * 2.8);
      });
    },
  },
  {
    id: 'ssh-soliton',
    title: 'SSH TOPOLOGICAL EDGE MODE',
    formula: 'H = ∑ (v c†_{n,A} c_{n,B} + w c†_{n,B} c_{n+1,A})',
    render: (phase) => {
      const buf = makeBuf();
      const baseY = PX_H * 0.58;
      const sites = 10;
      const spacing = 6.2;
      for (let i = 0; i < sites; i++) {
        const x = 8 + i * spacing;
        const env = Math.exp(-i * 0.34) * (18 + Math.sin(phase * 1.5 - i * 0.5) * 4);
        const y = baseY - (i % 2 === 0 ? env : 0);
        plotBold(buf, x, baseY);
        if (i < sites - 1) {
          drawLine(buf, x, baseY, x + spacing, baseY);
          if (i % 2 === 1) drawLine(buf, x, baseY + 1.5, x + spacing, baseY + 1.5);
        }
        if (i % 2 === 0) {
          drawLine(buf, x, baseY, x, y);
          plotBold(buf, x, y);
        }
      }
      return toLines(buf);
    },
  },

  // ── C. QUANTUM MECHANICS & WAVE PHYSICS (18–26) ─────────────────────────
  {
    id: 'double-slit',
    title: 'DOUBLE-SLIT INTERFERENCE',
    formula: 'I(r) = |ψ₁(r) + ψ₂(r)|² · coherent fringes',
    render: (phase) =>
      renderScalarAscii((nx, ny) => {
        const r1 = Math.hypot(nx + 0.85, ny - 0.28);
        const r2 = Math.hypot(nx + 0.85, ny + 0.28);
        const psi = Math.sin(r1 * 20 - phase * 2.2) + Math.sin(r2 * 20 - phase * 2.2);
        return (psi * psi) / 4;
      }),
  },
  {
    id: 'hydrogen-3dz2',
    title: 'HYDROGEN 3d_z² ORBITAL',
    formula: 'ψ₃₂₀ ∝ r² e^{-r/3a₀}(3cos²θ - 1)',
    render: (phase) => {
      const buf = makeBuf();
      const rotY = phase * 0.32;
      for (let i = 0; i <= 28; i++) {
        const th = (i / 28) * Math.PI;
        const r = Math.abs(3 * Math.cos(th) * Math.cos(th) - 1) * 14.5;
        let prev: [number, number] | null = null;
        for (let j = 0; j <= 24; j++) {
          const ph = (j / 24) * Math.PI * 2;
          const x = r * Math.sin(th) * Math.cos(ph);
          const y = r * Math.cos(th);
          const z = r * Math.sin(th) * Math.sin(ph);
          const [rx, ry, rz] = rot3(x, y, z, 0.35, rotY, 0.15);
          const pt = proj(rx, ry, rz);
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'orbital-current',
    title: 'QUANTUM PROBABILITY CURRENT',
    formula: 'J = (ħ / m) Im(ψ* ∇ψ) · m = +1',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      for (const r of [9, 15, 21, 27]) {
        const count = Math.round(r * 0.8);
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + phase * (16 / r);
          const x0 = cx + Math.cos(a) * r;
          const y0 = cy + Math.sin(a) * r * 0.88;
          const x1 = cx + Math.cos(a + 0.16) * r;
          const y1 = cy + Math.sin(a + 0.16) * r * 0.88;
          drawLine(buf, x0, y0, x1, y1);
        }
      }
      plotBold(buf, cx, cy);
      return toLines(buf);
    },
  },
  {
    id: 'quantum-tunneling',
    title: 'QUANTUM BARRIER TUNNELING',
    formula: 'T ≈ exp(-2 ∫ √(2m(V - E))/ħ dx)',
    render: (phase) => {
      const buf = makeBuf();
      const baseY = PX_H * 0.72;
      // Potential barrier
      drawLine(buf, 34, baseY, 34, 24);
      drawLine(buf, 34, 24, 41, 24);
      drawLine(buf, 41, 24, 41, baseY);
      drawLine(buf, 2, baseY, 70, baseY);

      const t = (phase * 0.45) % 2.4;
      let prev: [number, number] | null = null;
      for (let x = 3; x <= 69; x += 1) {
        const inc = Math.exp(-Math.pow((x - (10 + t * 22)) / 6.5, 2));
        const ref = t > 1.05 ? 0.65 * Math.exp(-Math.pow((x - (34 - (t - 1.05) * 20)) / 6.5, 2)) : 0;
        const trn = t > 1.0 ? 0.35 * Math.exp(-Math.pow((x - (41 + (t - 1.0) * 22)) / 7.5, 2)) : 0;
        const env = (x < 34 ? inc + ref : x > 41 ? trn : (inc + trn) * Math.exp(-(x - 34) * 0.25));
        const y = baseY - env * 34 * (0.7 + 0.3 * Math.cos(x * 0.9 - phase * 4));
        if (prev) drawLine(buf, prev[0], prev[1], x, y);
        prev = [x, y];
      }
      return toLines(buf);
    },
  },
  {
    id: 'coherent-oscillator',
    title: 'HARMONIC COHERENT STATE',
    formula: '|α(t)⟩ = e^{-iωt/2} |α e^{-iωt}⟩',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5;
      // Parabolic potential V(x) = 1/2 m w^2 x^2
      let prevP: [number, number] | null = null;
      for (let x = 6; x <= 66; x += 2) {
        const u = (x - cx) / 28;
        const y = 60 - u * u * 48;
        if (prevP) drawLine(buf, prevP[0], prevP[1], x, y);
        prevP = [x, y];
      }
      // Oscillating wavepacket
      const x0 = cx + Math.cos(phase * 1.25) * 15;
      const base = 44;
      let prevW: [number, number] | null = null;
      for (let x = 8; x <= 64; x += 1) {
        const env = Math.exp(-Math.pow((x - x0) / 5.5, 2));
        const y = base - env * 24;
        if (prevW) drawLine(buf, prevW[0], prevW[1], x, y);
        prevW = [x, y];
      }
      return toLines(buf);
    },
  },
  {
    id: 'chladni-plate',
    title: 'CHLADNI ACOUSTIC EIGENMODES',
    formula: 'cos(nπx)cos(mπy) - cos(mπx)cos(nπy) = 0',
    render: (phase) => {
      const blend = Math.sin(phase * 0.45) * 0.5 + 0.5;
      const n = 2 + blend * 2;
      const m = 4 - blend * 1.5;
      return renderScalarAscii((nx, ny) => {
        const v =
          Math.cos(n * Math.PI * nx * 0.5) * Math.cos(m * Math.PI * ny * 0.5) -
          Math.cos(m * Math.PI * nx * 0.5) * Math.cos(n * Math.PI * ny * 0.5);
        return Math.exp(-Math.abs(v) * 4.5);
      });
    },
  },
  {
    id: 'feynman-loop',
    title: 'QED VACUUM POLARIZATION',
    formula: 'Π^{μν}(q) = (q²g^{μν} - q^μq^ν) Π(q²)',
    render: (phase) => {
      const buf = makeBuf();
      const cy = PX_H * 0.5;
      // Incoming & outgoing wavy photon propagators
      let prevL: [number, number] | null = null;
      let prevR: [number, number] | null = null;
      for (let x = 4; x <= 23; x += 1) {
        const y = cy + Math.sin((x - phase * 6) * 0.85) * 4;
        if (prevL) drawLine(buf, prevL[0], prevL[1], x, y);
        prevL = [x, y];
      }
      for (let x = 49; x <= 68; x += 1) {
        const y = cy + Math.sin((x - phase * 6) * 0.85) * 4;
        if (prevR) drawLine(buf, prevR[0], prevR[1], x, y);
        prevR = [x, y];
      }
      // Virtual fermion loop e+ / e-
      drawCircle(buf, 36, cy, 13, 40);
      plotBold(buf, 23, cy);
      plotBold(buf, 49, cy);
      // Circulating virtual particle pulses
      const a1 = phase * 1.3;
      plotBold(buf, 36 + Math.cos(a1) * 13, cy + Math.sin(a1) * 13);
      plotBold(buf, 36 + Math.cos(a1 + Math.PI) * 13, cy + Math.sin(a1 + Math.PI) * 13);
      return toLines(buf);
    },
  },
  {
    id: 'aharonov-bohm',
    title: 'AHARONOV-BOHM PHASE RING',
    formula: 'Δφ = (e / ħ) ∮ A · dl = 2π Φ / Φ₀',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      drawLine(buf, 3, cy, 18, cy);
      drawLine(buf, 54, cy, 69, cy);
      drawCircle(buf, cx, cy, 18, 44);
      // Solenoid flux core
      drawCircle(buf, cx, cy, 4.5, 18);
      plotBold(buf, cx, cy);
      // Upper and lower de Broglie phase-shifted wavepackets
      const t = (phase * 0.7) % Math.PI;
      const pTop: [number, number] = [cx - Math.cos(t) * 18, cy - Math.sin(t) * 18];
      const pBot: [number, number] = [cx - Math.cos(t) * 18, cy + Math.sin(t) * 18];
      plotBold(buf, pTop[0], pTop[1]);
      plotBold(buf, pBot[0], pBot[1]);
      return toLines(buf);
    },
  },
  {
    id: 'bessel-drumhead',
    title: 'BESSEL MEMBRANE MODE J₂(kr)',
    formula: 'u(r,θ,t) = J₂(k_{21}r) cos(2θ) cos(ωt)',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const r = u * 26;
          const a = v * Math.PI * 2;
          const kr = r * 0.22;
          const j2 = Math.sin(kr) / (kr + 0.5) - Math.cos(kr) * 0.25;
          const z = j2 * Math.cos(2 * a) * Math.cos(phase * 1.1) * 20;
          return [r * Math.cos(a), z, r * Math.sin(a)];
        },
        7,
        14,
        18,
        36,
        0.55,
        phase * 0.2,
        0,
        0.95
      ),
  },

  // ── D. DYNAMICAL SYSTEMS, CHAOS & ATTRACTORS (27–34) ────────────────────
  {
    id: 'lorenz-attractor',
    title: 'LORENZ STRANGE ATTRACTOR',
    formula: 'ẋ = σ(y-x) · ẏ = x(ρ-z)-y · ż = xy-βz',
    render: (phase) => renderNormalizedAttractor(PTS_LORENZ, phase, 0.18),
  },
  {
    id: 'rossler-attractor',
    title: 'RÖSSLER SPIRAL ATTRACTOR',
    formula: 'ẋ = -y-z · ẏ = x+ay · ż = b+z(x-c)',
    render: (phase) => renderNormalizedAttractor(PTS_ROSSLER, phase, 0.52),
  },
  {
    id: 'aizawa-attractor',
    title: 'AIZAWA TORUS ATTRACTOR',
    formula: 'ż = c + az - z³/3 - (x²+y²)(1+ez)',
    render: (phase) => renderNormalizedAttractor(PTS_AIZAWA, phase, 0.45),
  },
  {
    id: 'thomas-attractor',
    title: 'THOMAS CYCLIC ATTRACTOR',
    formula: 'ẋ = sin(y)-bx · ẏ = sin(z)-by · ż = sin(x)-bz',
    render: (phase) => renderNormalizedAttractor(PTS_THOMAS, phase, 0.35),
  },
  {
    id: 'halvorsen-attractor',
    title: 'HALVORSEN THREE-SCROLL',
    formula: 'ẋ = -ax - 4y - 4z - y² (cyclic)',
    render: (phase) => renderNormalizedAttractor(PTS_HALVORSEN, phase, 0.48),
  },
  {
    id: 'double-pendulum',
    title: 'CHAOTIC DOUBLE PENDULUM',
    formula: 'L = T(θ₁,θ₂,θ̇₁,θ̇₂) - V(θ₁,θ₂)',
    render: (phase) => {
      const buf = makeBuf();
      const ox = PX_W * 0.5, oy = 18;
      const L1 = 19, L2 = 19;
      // Draw fading phase trail of bob 2
      let prevT: [number, number] | null = null;
      for (let k = 32; k >= 0; k--) {
        const t = phase - k * 0.06;
        const a1 = 1.25 * Math.sin(t * 0.95) + 0.35 * Math.sin(t * 2.1);
        const a2 = a1 + 1.45 * Math.cos(t * 1.55) + 0.5 * Math.sin(t * 2.65);
        const x2 = ox + L1 * Math.sin(a1) + L2 * Math.sin(a2);
        const y2 = oy + L1 * Math.cos(a1) + L2 * Math.cos(a2);
        if (prevT) drawLine(buf, prevT[0], prevT[1], x2, y2);
        prevT = [x2, y2];
      }
      const a1 = 1.25 * Math.sin(phase * 0.95) + 0.35 * Math.sin(phase * 2.1);
      const a2 = a1 + 1.45 * Math.cos(phase * 1.55) + 0.5 * Math.sin(phase * 2.65);
      const x1 = ox + L1 * Math.sin(a1), y1 = oy + L1 * Math.cos(a1);
      const x2 = x1 + L2 * Math.sin(a2), y2 = y1 + L2 * Math.cos(a2);
      plotBold(buf, ox, oy);
      drawLine(buf, ox, oy, x1, y1);
      plotBold(buf, x1, y1);
      drawLine(buf, x1, y1, x2, y2);
      plotBold(buf, x2, y2);
      return toLines(buf);
    },
  },
  {
    id: 'duffing-homoclinic',
    title: 'DUFFING DOUBLE-WELL PHASE',
    formula: 'ẍ + δẋ - x + x³ = γ cos(ωt)',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      // Family of constant-energy contours H = p²/2 - x²/2 + x⁴/4
      for (const E of [-0.18, -0.08, 0, 0.14, 0.38]) {
        for (let ix = -30; ix <= 30; ix++) {
          const x = ix / 17;
          const p2 = 2 * (E + 0.5 * x * x - 0.25 * x * x * x * x);
          if (p2 >= 0) {
            const p = Math.sqrt(p2) * 20;
            plot(buf, cx + ix, cy - p);
            plot(buf, cx + ix, cy + p);
          }
        }
      }
      // Orbiting tracer on separatrix
      const t = phase * 1.2;
      const sx = Math.sqrt(2) / Math.cosh((t % 6) - 3) * (Math.floor(t / 6) % 2 === 0 ? 1 : -1);
      const sp = -sx * Math.tanh((t % 6) - 3);
      plotBold(buf, cx + sx * 17, cy - sp * 20);
      return toLines(buf);
    },
  },
  {
    id: 'bifurcation-tree',
    title: 'FEIGENBAUM BIFURCATION MAP',
    formula: 'x_{n+1} = r x_n (1 - x_n) · δ ≈ 4.669',
    render: (phase) => {
      const buf = makeBuf();
      for (let col = 2; col < PX_W - 2; col++) {
        const r = 2.85 + (col / PX_W) * 1.13;
        let x = 0.5;
        for (let i = 0; i < 90; i++) x = r * x * (1 - x);
        for (let i = 0; i < 28; i++) {
          x = r * x * (1 - x);
          plot(buf, col, PX_H - 4 - x * (PX_H - 8));
        }
      }
      // Slowly scanning parameter probe cursor
      const scanX = 4 + ((phase * 9) % (PX_W - 8));
      for (let y = 4; y < PX_H - 4; y += 3) plot(buf, scanX, y);
      return toLines(buf);
    },
  },

  // ── E. TOPOLOGY, DIFFERENTIAL GEOMETRY & MINIMAL SURFACES (35–43) ───────
  {
    id: 'geodesic-torus',
    title: '3D GEODESIC TORUS MANIFOLD',
    formula: '(√(x² + y²) - R)² + z² = r²',
    render: (phase, ex) => {
      const chars = new Array<string>(COLS * ROWS).fill(' ');
      const zbuf = new Float32Array(COLS * ROWS);
      const A = phase * 0.45, B = phase * 0.3;
      const cosA = Math.cos(A), sinA = Math.sin(A), cosB = Math.cos(B), sinB = Math.sin(B);
      const R1 = 0.92, R2 = 2.02 + ex * 0.08, K2 = 5.4;
      for (let th = 0; th < Math.PI * 2; th += 0.09) {
        const ct = Math.cos(th), st = Math.sin(th);
        for (let ph = 0; ph < Math.PI * 2; ph += 0.04) {
          const cp = Math.cos(ph), sp = Math.sin(ph);
          const cx = R2 + R1 * ct, cy = R1 * st;
          const x = cx * (cosB * cp + sinA * sinB * sp) - cy * cosA * sinB;
          const y = cx * (sinB * cp - sinA * cosB * sp) + cy * cosA * cosB;
          const z = K2 + cosA * cx * sp + cy * sinA;
          const ooz = 1 / z;
          const xp = Math.floor(COLS / 2 + COLS * 0.62 * ooz * x);
          const yp = Math.floor(ROWS / 2 - ROWS * 0.72 * ooz * y);
          const L = cp * ct * sinB - cosA * ct * sp - sinA * st + cosB * (cosA * st - ct * sinA * sp);
          if (xp >= 0 && xp < COLS && yp >= 0 && yp < ROWS) {
            const idx = yp * COLS + xp;
            if (ooz > zbuf[idx]) {
              zbuf[idx] = ooz;
              chars[idx] = SHADES[Math.max(0, Math.min(SHADES.length - 1, Math.floor((L + 0.65) * 4.9)))];
            }
          }
        }
      }
      const out: string[] = [];
      for (let r = 0; r < ROWS; r++) out.push(chars.slice(r * COLS, (r + 1) * COLS).join(''));
      return out;
    },
  },
  {
    id: 'mobius-strip',
    title: 'MÖBIUS NON-ORIENTABLE STRIP',
    formula: 'χ(M) = 0 · single boundary component',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const t = u * Math.PI * 2;
          const s = (v - 0.5) * 14;
          const r = 19 + s * Math.cos(t * 0.5);
          return [r * Math.cos(t), s * Math.sin(t * 0.5), r * Math.sin(t)];
        },
        22,
        4,
        38,
        8,
        0.55,
        phase * 0.34,
        0.2,
        1.0
      ),
  },
  {
    id: 'klein-bottle',
    title: 'KLEIN BOTTLE IMMERSION',
    formula: 'H₁(K; ℤ) = ℤ ⊕ ℤ₂ · closed surface',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const a = u * Math.PI * 2;
          const b = v * Math.PI * 2;
          const r = 2.1 + Math.cos(a * 0.5) * Math.sin(b) - Math.sin(a * 0.5) * Math.sin(2 * b);
          return [
            r * Math.cos(a) * 9,
            (Math.sin(a * 0.5) * Math.sin(b) + Math.cos(a * 0.5) * Math.sin(2 * b)) * 12,
            r * Math.sin(a) * 9,
          ];
        },
        14,
        10,
        36,
        24,
        0.48,
        phase * 0.3,
        0.22,
        1.0
      ),
  },
  {
    id: 'trefoil-knot',
    title: 'TREFOIL (2,3) TORUS KNOT',
    formula: 'r(t) = (sin t + 2sin 2t, cos t - 2cos 2t, -sin 3t)',
    render: (phase) => {
      const buf = makeBuf();
      const rotY = phase * 0.34;
      const rotX = 0.45 + Math.sin(phase * 0.2) * 0.25;
      let prev: [number, number] | null = null;
      for (let i = 0; i <= 140; i++) {
        const t = (i / 140) * Math.PI * 2;
        const x = (Math.sin(t) + 2 * Math.sin(2 * t)) * 8.5;
        const y = (Math.cos(t) - 2 * Math.cos(2 * t)) * 8.5;
        const z = -Math.sin(3 * t) * 8.5;
        const [rx, ry, rz] = rot3(x, y, z, rotX, rotY, 0);
        const pt = proj(rx, ry, rz);
        if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
        prev = pt;
      }
      const beadT = phase * 0.9;
      const [bx, by, bz] = rot3(
        (Math.sin(beadT) + 2 * Math.sin(2 * beadT)) * 8.5,
        (Math.cos(beadT) - 2 * Math.cos(2 * beadT)) * 8.5,
        -Math.sin(3 * beadT) * 8.5,
        rotX,
        rotY,
        0
      );
      const bp = proj(bx, by, bz);
      plotBold(buf, bp[0], bp[1]);
      return toLines(buf);
    },
  },
  {
    id: 'hopf-fibration',
    title: 'HOPF FIBRATION S¹ ↪ S³ → S²',
    formula: 'π(z₀, z₁) = (2z₀z₁*, |z₀|² - |z₁|²)',
    render: (phase) => {
      const buf = makeBuf();
      const rotY = phase * 0.28;
      // 10 linked Villarceau fibers
      for (let f = 0; f < 10; f++) {
        const phi = (f / 10) * Math.PI * 2;
        const eta = 0.65 + (f % 2) * 0.35;
        let prev: [number, number] | null = null;
        for (let i = 0; i <= 40; i++) {
          const xi = (i / 40) * Math.PI * 2;
          const x1 = Math.cos(xi) * Math.sin(eta);
          const x2 = Math.sin(xi) * Math.sin(eta);
          const x3 = Math.cos(xi + phi) * Math.cos(eta);
          const x4 = Math.sin(xi + phi) * Math.cos(eta);
          const denom = 1.25 - x4;
          const [rx, ry, rz] = rot3((x1 / denom) * 14, (x2 / denom) * 14, (x3 / denom) * 14, 0.48, rotY, 0);
          const pt = proj(rx, ry, rz);
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'enneper-surface',
    title: 'ENNEPER MINIMAL SURFACE',
    formula: 'H = ½(κ₁ + κ₂) = 0 · minimal area',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const a = (u - 0.5) * 2.4;
          const b = (v - 0.5) * 2.4;
          const x = a - (a * a * a) / 3 + a * b * b;
          const y = b - (b * b * b) / 3 + b * a * a;
          const z = a * a - b * b;
          return [x * 11, z * 10, y * 11];
        },
        9,
        9,
        24,
        24,
        0.52,
        phase * 0.3,
        0,
        0.92
      ),
  },
  {
    id: 'hyperbolic-saddle',
    title: 'HYPERBOLIC SADDLE GEODESICS',
    formula: 'z = x² - y² · Gaussian curvature K < 0',
    render: (phase) =>
      renderSurfaceWireframe(
        (u, v) => {
          const x = (u - 0.5) * 2.4;
          const y = (v - 0.5) * 2.4;
          return [x * 18, (x * x - y * y) * 11, y * 18];
        },
        10,
        10,
        22,
        22,
        0.48,
        phase * 0.28,
        0,
        0.95
      ),
  },
  {
    id: 'icosahedron-dual',
    title: 'PLATONIC ICOSAHEDRON GROUP',
    formula: 'V - E + F = 12 - 30 + 20 = 2',
    render: (phase) => {
      const buf = makeBuf();
      const projected = ICO_VERTS.map(([x, y, z]) => {
        const [rx, ry, rz] = rot3(x * 14, y * 14, z * 14, phase * 0.25, phase * 0.38, 0.2);
        return proj(rx, ry, rz);
      });
      for (const [a, b] of ICO_EDGES) {
        drawLine(buf, projected[a][0], projected[a][1], projected[b][0], projected[b][1]);
      }
      for (const [px, py] of projected) plotBold(buf, px, py);
      return toLines(buf);
    },
  },
  {
    id: 'tesseract-4d',
    title: '4D TESSERACT CLIFFORD ROTATION',
    formula: '[-1, 1]⁴ ⊂ ℝ⁴ · SO(4) projection',
    render: (phase) => {
      const buf = makeBuf();
      const a = phase * 0.42;
      const b = phase * 0.27;
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      const pts = TESS_VERTS.map(([x, y, z, w]) => {
        // Rotate XW and YZ planes in 4D
        const x1 = x * ca - w * sa;
        const w1 = x * sa + w * ca;
        const y1 = y * cb - z * sb;
        const z1 = y * sb + z * cb;
        const p4 = 2.6 / (3.4 - w1);
        const [rx, ry, rz] = rot3(x1 * p4 * 14, y1 * p4 * 14, z1 * p4 * 14, 0.35, 0.45, 0);
        return proj(rx, ry, rz);
      });
      for (const [i, j] of TESS_EDGES) drawLine(buf, pts[i][0], pts[i][1], pts[j][0], pts[j][1]);
      return toLines(buf);
    },
  },

  // ── F. ELECTROMAGNETISM, FLUIDS, OPTICS & EMERGENCE (44–50) ─────────────
  {
    id: 'magnetic-dipole',
    title: 'MAGNETIC DIPOLE FLUX LOOPS',
    formula: 'B(r) = (μ₀/4πr³)[3(m·r̂)r̂ - m]',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      for (const L of [14, 22, 31, 41]) {
        for (const side of [-1, 1]) {
          let prev: [number, number] | null = null;
          for (let i = 1; i <= 30; i++) {
            const th = (i / 31) * Math.PI;
            const r = L * Math.sin(th) * Math.sin(th);
            const px = cx + side * r * Math.sin(th);
            const py = cy - r * Math.cos(th);
            if (prev) drawLine(buf, prev[0], prev[1], px, py);
            prev = [px, py];
          }
          // Animated flux pulse moving along field line
          const thP = ((phase * 0.65 + L * 0.1) % 0.86 + 0.07) * Math.PI;
          const rP = L * Math.sin(thP) * Math.sin(thP);
          plotBold(buf, cx + side * rP * Math.sin(thP), cy - rP * Math.cos(thP));
        }
      }
      drawLine(buf, cx, cy - 6, cx, cy + 6);
      plotBold(buf, cx, cy);
      return toLines(buf);
    },
  },
  {
    id: 'cyclotron-helix',
    title: 'LORENTZ CYCLOTRON HELIX',
    formula: 'F = q(E + v × B) · ω_c = qB / m',
    render: (phase) => {
      const buf = makeBuf();
      let prev: [number, number] | null = null;
      for (let i = 0; i <= 110; i++) {
        const t = (i / 110) * Math.PI * 6;
        const x = (i / 110 - 0.5) * 56;
        const r = 16;
        const y = Math.cos(t - phase * 1.4) * r;
        const z = Math.sin(t - phase * 1.4) * r;
        const [rx, ry, rz] = rot3(x, y, z, 0.25, 0.35, 0.12);
        const pt = proj(rx, ry, rz);
        if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
        prev = pt;
      }
      // Guiding center B-field axis
      const a0 = proj(...rot3(-28, 0, 0, 0.25, 0.35, 0.12));
      const a1 = proj(...rot3(28, 0, 0, 0.25, 0.35, 0.12));
      for (let k = 0; k <= 24; k += 2) {
        const f = k / 24;
        plot(buf, a0[0] + (a1[0] - a0[0]) * f, a0[1] + (a1[1] - a0[1]) * f);
      }
      return toLines(buf);
    },
  },
  {
    id: 'lissajous-34',
    title: 'LISSAJOUS HARMONIC (3:4)',
    formula: 'x = sin(3ωt + δ) · y = sin(4ωt)',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      const delta = phase * 0.45;
      let prev: [number, number] | null = null;
      for (let i = 0; i <= 160; i++) {
        const t = (i / 160) * Math.PI * 2;
        const pt: [number, number] = [cx + Math.sin(3 * t + delta) * 28, cy + Math.sin(4 * t) * 25];
        if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
        prev = pt;
      }
      const ht = phase * 1.1;
      plotBold(buf, cx + Math.sin(3 * ht + delta) * 28, cy + Math.sin(4 * ht) * 25);
      return toLines(buf);
    },
  },
  {
    id: 'hypotrochoid-rose',
    title: 'HYPOTROCHOID RESONANCE ROSE',
    formula: 'z(t) = (R-r)e^{it} + d e^{-i(R-r)t/r}',
    render: (phase) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      const R = 17, r = 5, d = 11 + Math.sin(phase * 0.5) * 3.5;
      const rot = phase * 0.2;
      let prev: [number, number] | null = null;
      for (let i = 0; i <= 180; i++) {
        const t = (i / 180) * Math.PI * 10;
        const x = (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
        const y = (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
        const rx = x * Math.cos(rot) - y * Math.sin(rot);
        const ry = x * Math.sin(rot) + y * Math.cos(rot);
        const pt: [number, number] = [cx + rx, cy + ry];
        if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
        prev = pt;
      }
      return toLines(buf);
    },
  },
  {
    id: 'karman-vortex',
    title: 'KÁRMÁN VORTEX STREET',
    formula: 'St = f D / U ≈ 0.2 · wake shedding',
    render: (phase) => {
      const buf = makeBuf();
      const cy = PX_H * 0.5;
      // Obstacle cylinder on left
      drawCircle(buf, 11, cy, 5.5, 22);
      // Alternating shed vortices drifting right
      for (let v = 0; v < 5; v++) {
        const vx = 18 + ((v * 11 + phase * 8) % 54);
        const sign = v % 2 === 0 ? -1 : 1;
        const vy = cy + sign * (7 + (vx - 18) * 0.08);
        const rMax = 3.2 + (vx - 18) * 0.06;
        let prev: [number, number] | null = null;
        for (let k = 0; k <= 18; k++) {
          const a = sign * (k * 0.45 + phase * 1.2);
          const r = (k / 18) * rMax;
          const pt: [number, number] = [vx + Math.cos(a) * r, vy + Math.sin(a) * r];
          if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      }
      return toLines(buf);
    },
  },
  {
    id: 'maxwell-em-wave',
    title: 'MAXWELL TRANSVERSE E×B WAVE',
    formula: '∇ × E = -∂B/∂t · S = (1/μ₀) E × B',
    render: (phase) => {
      const buf = makeBuf();
      const p3 = (x: number, y: number, z: number): [number, number] => {
        const [rx, ry, rz] = rot3(x, y, z, 0.3, -0.45, 0.08);
        return proj(rx, ry, rz);
      };
      // Propagation axis
      const a0 = p3(-30, 0, 0), a1 = p3(30, 0, 0);
      drawLine(buf, a0[0], a0[1], a1[0], a1[1]);
      let prevE: [number, number] | null = null;
      let prevB: [number, number] | null = null;
      for (let i = 0; i <= 48; i++) {
        const x = -28 + (i / 48) * 56;
        const val = Math.sin(x * 0.24 - phase * 1.6) * 18;
        const pAxis = p3(x, 0, 0);
        const pE = p3(x, val, 0);
        const pB = p3(x, 0, val);
        if (prevE) drawLine(buf, prevE[0], prevE[1], pE[0], pE[1]);
        if (prevB) drawLine(buf, prevB[0], prevB[1], pB[0], pB[1]);
        if (i % 4 === 0) {
          drawLine(buf, pAxis[0], pAxis[1], pE[0], pE[1]);
          drawLine(buf, pAxis[0], pAxis[1], pB[0], pB[1]);
        }
        prevE = pE;
        prevB = pB;
      }
      return toLines(buf);
    },
  },
  {
    id: 'conway-life',
    title: 'CELLULAR AUTOMATON (B3/S23)',
    formula: 'emergent glider & oscillator lattice',
    render: (phase) => {
      const idx = Math.floor(phase * 3.5) % LIFE_FRAMES.length;
      return LIFE_FRAMES[idx];
    },
  },

  // ── G. CYTUS-INSPIRED PURE ASCII/BRAILLE GEOMETRY (51–53) ───────────────
  {
    id: 'cytus-scan-field',
    title: 'CYTUS SCAN-LINE NOTE FIELD',
    formula: 'sync(y, t) = δ(y - y_scan(t)) · harmonic bloom',
    render: (phase, ex) => {
      const buf = makeBuf();
      // Deterministic harmonic tap-note coordinates across the field
      const notes: Array<[number, number, number]> = [
        [14, 14, 0], [38, 19, 1], [57, 13, 2],
        [23, 30, 3], [48, 34, 4], [15, 44, 5],
        [36, 48, 6], [58, 43, 7], [28, 57, 8], [50, 56, 9],
      ];
      // Pendulum scan line vertical coordinate in sub-pixels [6..62]
      const scanNorm = 0.5 - 0.5 * Math.cos(phase * (0.72 + ex * 0.25));
      const scanY = 6 + scanNorm * (PX_H - 12);

      // Connect nearby drag-chain notes with crisp dotted Braille lines
      for (let i = 0; i < notes.length - 1; i += 2) {
        const [x0, y0] = notes[i];
        const [x1, y1] = notes[i + 1];
        for (let k = 1; k < 9; k++) {
          const t = k / 9;
          plot(buf, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        }
      }

      // Render concentric rings that bloom outward when the scan line crosses them
      for (const [nx, ny] of notes) {
        const dist = Math.abs(scanY - ny);
        if (dist < 11) {
          const bloom = (1 - dist / 11);
          const r1 = 3.2 + (1 - bloom) * 5.2;
          drawCircle(buf, nx, ny, r1, 20);
          if (dist < 6) {
            drawCircle(buf, nx, ny, r1 * 0.48, 14);
            plotBold(buf, nx, ny);
          }
        } else {
          drawCircle(buf, nx, ny, 3.0, 14);
          plot(buf, nx, ny);
        }
      }

      return toLines(buf);
    },
  },
  {
    id: 'cytus-radial-sync',
    title: 'CYTUS RADIAL SYNCHRONIZER',
    formula: 'ω_k = k · ω₀ · concentric phase lock',
    render: (phase, ex) => {
      const buf = makeBuf();
      const cx = PX_W * 0.5, cy = PX_H * 0.5;
      const speed = 1 + ex * 0.6;

      // 4 counter-rotating segmented arcs with radial ticks
      const rings: Array<[number, number, number, number]> = [
        [8, 0.7 * speed, 3, 1.3],
        [15, -0.45 * speed, 4, 1.05],
        [22, 0.3 * speed, 5, 0.85],
        [29, -0.2 * speed, 6, 0.65],
      ];

      for (const [r, w, count, arcLen] of rings) {
        for (let k = 0; k < count; k++) {
          const a0 = phase * w + (k / count) * Math.PI * 2;
          let prev: [number, number] | null = null;
          for (let s = 0; s <= 12; s++) {
            const a = a0 + (s / 12) * arcLen;
            const pt: [number, number] = [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
            if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
            prev = pt;
          }
        }
      }

      // Precision 4-axis crosshair ticks
      for (let d = 5; d <= 31; d += 4) {
        plot(buf, cx + d, cy);
        plot(buf, cx - d, cy);
        plot(buf, cx, cy + d);
        plot(buf, cx, cy - d);
      }
      plotBold(buf, cx, cy);
      return toLines(buf);
    },
  },
  {
    id: 'cytus-drag-chain',
    title: 'CYTUS HARMONIC DRAG CHAIN',
    formula: 'γ(s, t) = (x(s), A sin(ks - ωt)) · linked nodes',
    render: (phase, ex) => {
      const buf = makeBuf();
      const cy = PX_H * 0.5;
      const amp = 18 + ex * 4;
      let prev: [number, number] | null = null;
      for (let i = 0; i <= 48; i++) {
        const x = 5 + (i / 48) * (PX_W - 10);
        const y = cy + Math.sin(i * 0.22 - phase * 1.1) * amp * Math.cos(i * 0.06 + phase * 0.35);
        if (prev) drawLine(buf, prev[0], prev[1], x, y);
        prev = [x, y];
      }
      // 7 pulsing circular nodes riding along the drag chain
      for (let n = 0; n < 7; n++) {
        const i = ((n * 7 + phase * 5) % 48);
        const x = 5 + (i / 48) * (PX_W - 10);
        const y = cy + Math.sin(i * 0.22 - phase * 1.1) * amp * Math.cos(i * 0.06 + phase * 0.35);
        const r = n % 2 === 0 ? 3.8 : 2.5;
        drawCircle(buf, x, y, r, 16);
        plotBold(buf, x, y);
      }
      return toLines(buf);
    },
  },
];
