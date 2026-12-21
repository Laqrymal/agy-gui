/* ==========================================================================
   ARASAKA // 20 Generative Cyberdeck & Corporate 3D Braille Sculptures
   High-resolution Unicode Braille (2x4 sub-pixel cells: 72x68) matching the
   exact SculptureSpec contract of PhysicsSculpture.
   ========================================================================== */

import { COLS, ROWS, type SculptureSpec } from './physicsSculptures';

const PX_W = COLS * 2; // 72
const PX_H = ROWS * 4; // 68
const CX = PX_W / 2;
const CY = PX_H / 2;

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
  const n = Math.min(80, Math.ceil(steps));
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

function drawArc(
  buf: Uint8Array,
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  segs = 20,
): void {
  let prev: [number, number] | null = null;
  for (let i = 0; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs;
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
      row += String.fromCharCode(0x2800 + buf[off + c]);
    }
    lines.push(row);
  }
  return lines;
}

type Vec3 = [number, number, number];

function rot3(p: Vec3, ax: number, ay: number, az = 0): Vec3 {
  let [x, y, z] = p;
  const cx = Math.cos(ax), sx = Math.sin(ax);
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  y = y1; z = z1;
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const x2 = x * cy + z * sy;
  const z2 = -x * sy + z * cy;
  x = x2; z = z2;
  if (az !== 0) {
    const cz = Math.cos(az), sz = Math.sin(az);
    const x3 = x * cz - y * sz;
    const y3 = x * sz + y * cz;
    x = x3; y = y3;
  }
  return [x, y, z];
}

function project(p: Vec3, scale = 25, dist = 4.2): [number, number] {
  const k = dist / Math.max(0.8, dist - p[2]);
  return [CX + p[0] * scale * k, CY + p[1] * scale * k];
}

function drawWireframe(
  buf: Uint8Array,
  verts: Vec3[],
  edges: Array<[number, number]>,
  ax: number,
  ay: number,
  az: number,
  scale = 24,
): void {
  const proj = verts.map((v) => project(rot3(v, ax, ay, az), scale));
  for (const [a, b] of edges) {
    drawLine(buf, proj[a][0], proj[a][1], proj[b][0], proj[b][1]);
  }
}

function boxVerts(w: number, h: number, d: number, oy = 0): Vec3[] {
  return [
    [-w, oy - h, -d], [w, oy - h, -d], [w, oy + h, -d], [-w, oy + h, -d],
    [-w, oy - h, d], [w, oy - h, d], [w, oy + h, d], [-w, oy + h, d],
  ];
}

const BOX_EDGES: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

// 01 · 3D Rotating Arasaka Mon Crest
function renderArasakaMon3D(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const ay = phase * 0.7;
  const ax = 0.22 * Math.sin(phase * 0.5);
  const drawNode = (cx: number, cy: number, rad: number) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const p = project(rot3([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 0], ax, ay), 26);
      pts.push(p);
    }
    for (let i = 1; i < pts.length; i++) {
      drawLine(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
  };

  drawNode(0, -0.68, 0.28);
  drawNode(-0.62, -0.14, 0.25);
  drawNode(0.62, -0.14, 0.25);

  const trunk: Array<[Vec3, Vec3]> = [
    [[0, -0.40, 0], [0, 0.92, 0]],
    [[0, 0.22, 0], [-0.46, 0.02, 0]],
    [[0, 0.22, 0], [0.46, 0.02, 0]],
    [[-0.48, 0.92, 0], [0.48, 0.92, 0]],
  ];
  for (const [a, b] of trunk) {
    const pa = project(rot3(a, ax, ay), 26);
    const pb = project(rot3(b, ax, ay), 26);
    drawLine(buf, pa[0], pa[1], pb[0], pb[1]);
  }
  drawCircle(buf, CX, CY, 29 + excited * 2, 36);
  return toLines(buf);
}

// 02 · Relic 2.0 Biochip
function renderRelicChip3D(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const ax = 0.55 + 0.15 * Math.sin(phase * 0.8);
  const ay = phase * 0.65;
  drawWireframe(buf, boxVerts(0.85, 0.14, 0.58), BOX_EDGES, ax, ay, 0.15, 25);
  drawWireframe(buf, boxVerts(0.36, 0.19, 0.30), BOX_EDGES, ax, ay, 0.15, 25);

  // Contact pins along both edges
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.22;
    const p1 = project(rot3([x, 0, 0.58], ax, ay, 0.15), 25);
    const p2 = project(rot3([x, 0, 0.82], ax, ay, 0.15), 25);
    drawLine(buf, p1[0], p1[1], p2[0], p2[1]);
    const q1 = project(rot3([x, 0, -0.58], ax, ay, 0.15), 25);
    const q2 = project(rot3([x, 0, -0.82], ax, ay, 0.15), 25);
    drawLine(buf, q1[0], q1[1], q2[0], q2[1]);
  }

  // Orbiting neural sync ring
  const ringPts = 28;
  for (let i = 0; i < ringPts; i++) {
    const a = phase * 1.4 + (i / ringPts) * Math.PI * 2;
    const p = project(rot3([Math.cos(a) * 1.05, Math.sin(a * 2) * (0.1 + excited * 0.08), Math.sin(a) * 1.05], ax, ay), 25);
    plot(buf, p[0], p[1]);
  }
  return toLines(buf);
}

// 03 · Arasaka Tower 3D Monolith
function renderArasakaTower3D(phase: number): string[] {
  const buf = makeBuf();
  const ay = phase * 0.55;
  const ax = 0.24;
  drawWireframe(buf, boxVerts(0.56, 0.36, 0.42, 0.62), BOX_EDGES, ax, ay, 0, 24);
  drawWireframe(buf, boxVerts(0.40, 0.42, 0.30, -0.10), BOX_EDGES, ax, ay, 0, 24);
  drawWireframe(buf, boxVerts(0.24, 0.30, 0.20, -0.76), BOX_EDGES, ax, ay, 0, 24);
  const spireBase = project(rot3([0, -1.06, 0], ax, ay), 24);
  const spireTip = project(rot3([0, -1.35, 0], ax, ay), 24);
  drawLine(buf, spireBase[0], spireBase[1], spireTip[0], spireTip[1]);
  plotBold(buf, spireTip[0], spireTip[1]);
  return toLines(buf);
}

// 04 · Blackwall ICE Mesh
function renderBlackwallMesh(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const amp = 0.28 + excited * 0.22;
  const cols = 10;
  const rows = 9;
  const pts: Array<Array<[number, number]>> = [];

  for (let r = 0; r < rows; r++) {
    const rowPts: Array<[number, number]> = [];
    for (let c = 0; c < cols; c++) {
      const u = (c / (cols - 1)) * 2 - 1;
      const v = (r / (rows - 1)) * 2 - 1;
      const z =
        Math.sin(u * 4.2 + phase * 1.8) * Math.cos(v * 3.6 - phase * 1.3) * amp +
        Math.sin((u + v) * 6 - phase * 2.4) * 0.08;
      rowPts.push(project(rot3([u * 1.05, v * 0.95, z], 0.45, Math.sin(phase * 0.35) * 0.4), 25));
    }
    pts.push(rowPts);
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) drawLine(buf, pts[r][c][0], pts[r][c][1], pts[r][c + 1][0], pts[r][c + 1][1]);
      if (r + 1 < rows) drawLine(buf, pts[r][c][0], pts[r][c][1], pts[r + 1][c][0], pts[r + 1][c][1]);
    }
  }
  return toLines(buf);
}

// 05 · Mikoshi Engram Core (Nested Octahedra)
function renderMikoshiCore(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const oct: Vec3[] = [
    [0, -1, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
  ];
  const octEdges: Array<[number, number]> = [
    [0, 2], [0, 3], [0, 4], [0, 5],
    [1, 2], [1, 3], [1, 4], [1, 5],
    [2, 4], [4, 3], [3, 5], [5, 2],
  ];
  drawWireframe(buf, oct, octEdges, phase * 0.4, phase * 0.7, 0.2, 26);
  const inner = oct.map(([x, y, z]): Vec3 => [x * 0.52, y * 0.52, z * 0.52]);
  drawWireframe(buf, inner, octEdges, -phase * 0.8, -phase * 1.1, 0, 26 + excited * 3);
  return toLines(buf);
}

// 06 · Satori Thermal Katana 3D
function renderSatoriKatana(phase: number): string[] {
  const buf = makeBuf();
  const ay = phase * 0.75;
  const ax = 0.25;
  const az = -0.62;
  const blade: Vec3[] = [
    [-1.25, 0.04, 0], [-0.55, 0.04, 0], [-0.55, -0.04, 0], [-1.25, -0.04, 0],
    [-0.55, 0.19, 0.08], [-0.55, -0.19, -0.08], // tsuba
    [-0.50, -0.04, 0], [1.15, -0.14, 0], [1.32, -0.04, 0], [1.10, 0.04, 0], [-0.50, 0.05, 0],
  ];
  const edges: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5],
    [6, 7], [7, 8], [8, 9], [9, 10], [10, 6],
  ];
  drawWireframe(buf, blade, edges, ax, ay, az, 24);
  // Subtle slash arc
  drawArc(buf, CX, CY, 28, phase * 1.2, phase * 1.2 + 1.4, 18);
  return toLines(buf);
}

// 07 · Kiroshi Optical Iris
function renderKiroshiIris(phase: number, excited: number): string[] {
  const buf = makeBuf();
  drawCircle(buf, CX, CY, 29, 36);
  const aperture = 9 + Math.sin(phase * 1.4) * 5 + excited * 3;
  drawCircle(buf, CX, CY, aperture, 24);
  const blades = 8;
  for (let i = 0; i < blades; i++) {
    const a = phase * 0.45 + (i / blades) * Math.PI * 2;
    const x0 = CX + Math.cos(a) * aperture;
    const y0 = CY + Math.sin(a) * aperture;
    const x1 = CX + Math.cos(a + 0.85) * 28;
    const y1 = CY + Math.sin(a + 0.85) * 28;
    drawLine(buf, x0, y0, x1, y1);
  }
  plotBold(buf, CX, CY);
  return toLines(buf);
}

// 08 · Night City Tactical Radar
function renderTacticalRadar(phase: number): string[] {
  const buf = makeBuf();
  drawCircle(buf, CX, CY, 29, 40);
  drawCircle(buf, CX, CY, 19, 32);
  drawCircle(buf, CX, CY, 9, 20);
  drawLine(buf, CX - 29, CY, CX + 29, CY);
  drawLine(buf, CX, CY - 29, CX, CY + 29);

  const a = phase * 1.5;
  drawLine(buf, CX, CY, CX + Math.cos(a) * 29, CY + Math.sin(a) * 29);
  for (let k = 1; k <= 4; k++) {
    const tail = a - k * 0.1;
    drawLine(buf, CX + Math.cos(tail) * 8, CY + Math.sin(tail) * 8, CX + Math.cos(tail) * 28, CY + Math.sin(tail) * 28);
  }
  // Blips
  const blips: Array<[number, number]> = [[14, -9], [-16, 11], [7, 17], [-9, -15]];
  for (const [bx, by] of blips) {
    plotBold(buf, CX + bx, CY + by);
  }
  return toLines(buf);
}

// 09 · Arasaka Orbital Defense Satellite
function renderOrbitalSatellite(phase: number): string[] {
  const buf = makeBuf();
  const ax = 0.42;
  const ay = phase * 0.65;
  drawWireframe(buf, boxVerts(0.28, 0.28, 0.28), BOX_EDGES, ax, ay, 0.2, 24);
  // Left & right solar arrays
  drawWireframe(buf, boxVerts(0.55, 0.03, 0.24, 0).map(([x, y, z]): Vec3 => [x - 0.92, y, z]), BOX_EDGES, ax, ay, 0.2, 24);
  drawWireframe(buf, boxVerts(0.55, 0.03, 0.24, 0).map(([x, y, z]): Vec3 => [x + 0.92, y, z]), BOX_EDGES, ax, ay, 0.2, 24);
  // Dish antenna below
  const d0 = project(rot3([0, 0.28, 0], ax, ay, 0.2), 24);
  const d1 = project(rot3([0, 0.72, 0], ax, ay, 0.2), 24);
  drawLine(buf, d0[0], d0[1], d1[0], d1[1]);
  drawArc(buf, d1[0], d1[1] - 4, 10, 0.3, Math.PI - 0.3, 14);
  return toLines(buf);
}

// 10 · Soulkiller Double Helix 3D
function renderSoulkillerHelix3D(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const steps = 42;
  let prev1: [number, number] | null = null;
  let prev2: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 3.4 + phase * 1.4;
    const y = ((i / steps) * 2 - 1) * 1.15;
    const r = 0.56 + excited * 0.08;
    const p1 = project(rot3([Math.cos(t) * r, y, Math.sin(t) * r], 0.15, 0.2), 25);
    const p2 = project(rot3([Math.cos(t + Math.PI) * r, y, Math.sin(t + Math.PI) * r], 0.15, 0.2), 25);
    if (prev1) drawLine(buf, prev1[0], prev1[1], p1[0], p1[1]);
    if (prev2) drawLine(buf, prev2[0], prev2[1], p2[0], p2[1]);
    if (i % 4 === 0) drawLine(buf, p1[0], p1[1], p2[0], p2[1]);
    prev1 = p1;
    prev2 = p2;
  }
  return toLines(buf);
}

// 11 · Cyberdeck Breach Lock Rings
function renderBreachRings(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const rings: Array<[number, number, number]> = [
    [29, phase * 0.7, 4],
    [21, -phase * 1.1, 3],
    [13, phase * 1.6, 2],
  ];
  for (const [r, start, segs] of rings) {
    const span = (Math.PI * 2) / segs;
    for (let i = 0; i < segs; i++) {
      drawArc(buf, CX, CY, r, start + i * span + 0.15, start + (i + 1) * span - 0.35, 14);
    }
  }
  drawCircle(buf, CX, CY, 4 + excited * 2, 16);
  return toLines(buf);
}

// 12 · Flathead Spider-Bot Chassis
function renderFlatheadBot(phase: number): string[] {
  const buf = makeBuf();
  const ay = phase * 0.7;
  const ax = 0.48;
  drawWireframe(buf, boxVerts(0.45, 0.16, 0.34), BOX_EDGES, ax, ay, 0, 25);
  const legAngles = [-2.4, -0.7, 0.7, 2.4];
  legAngles.forEach((ang, idx) => {
    const lift = Math.sin(phase * 3 + idx * 1.5) * 0.12;
    const hip: Vec3 = [Math.cos(ang) * 0.42, 0.05, Math.sin(ang) * 0.34];
    const knee: Vec3 = [Math.cos(ang) * 0.88, -0.22 + lift, Math.sin(ang) * 0.76];
    const foot: Vec3 = [Math.cos(ang) * 1.12, 0.48 + lift * 0.5, Math.sin(ang) * 0.96];
    const p0 = project(rot3(hip, ax, ay), 25);
    const p1 = project(rot3(knee, ax, ay), 25);
    const p2 = project(rot3(foot, ax, ay), 25);
    drawLine(buf, p0[0], p0[1], p1[0], p1[1]);
    drawLine(buf, p1[0], p1[1], p2[0], p2[1]);
    plotBold(buf, p2[0], p2[1]);
  });
  return toLines(buf);
}

// 13 · Mantis Blade Sweeping Arcs
function renderMantisBlades(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const open = 0.55 + Math.sin(phase * 1.3) * 0.35 + excited * 0.15;
  for (const side of [-1, 1]) {
    let prev: [number, number] | null = null;
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const x = CX + side * (4 + Math.sin(t * Math.PI * 0.85) * 24 * open);
      const y = CY + 24 - t * 48;
      const pt: [number, number] = [x, y];
      if (prev) drawLine(buf, prev[0], prev[1], pt[0], pt[1]);
      if (i % 6 === 0) {
        drawLine(buf, x, y, x - side * 4, y + 3);
      }
      prev = pt;
    }
  }
  drawLine(buf, CX, CY - 18, CX, CY + 22);
  return toLines(buf);
}

// 14 · Sandevistan Spinal Implant
function renderSandevistanSpine(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const nodes = 11;
  let prev: [number, number] | null = null;
  for (let i = 0; i < nodes; i++) {
    const t = i / (nodes - 1);
    const y = 7 + t * 54;
    const sway = Math.sin(t * Math.PI * 2 - phase * 2.2) * (6 + excited * 4);
    const x = CX + sway;
    const halfW = 11 - Math.abs(t - 0.5) * 10;
    drawLine(buf, x - halfW, y, x + halfW, y);
    drawLine(buf, x - halfW * 0.7, y - 2, x + halfW * 0.7, y - 2);
    plotBold(buf, x - halfW, y);
    plotBold(buf, x + halfW, y);
    if (prev) drawLine(buf, prev[0], prev[1], x, y);
    prev = [x, y];
  }
  return toLines(buf);
}

// 15 · Night City Perspective Cyber-Grid
function renderNightCityGrid(phase: number): string[] {
  const buf = makeBuf();
  const hy = 24;
  drawLine(buf, 2, hy, PX_W - 2, hy);
  // Distant Arasaka Tower silhouette on horizon
  drawLine(buf, CX - 6, hy, CX - 6, 8);
  drawLine(buf, CX + 6, hy, CX + 6, 8);
  drawLine(buf, CX - 6, 8, CX + 6, 8);
  drawLine(buf, CX, 8, CX, 3);
  // Perspective radial roads
  for (let i = -4; i <= 4; i++) {
    drawLine(buf, CX + i * 3, hy, CX + i * 16, PX_H - 1);
  }
  // Scrolling horizontal grid depth lines
  const scroll = (phase * 0.55) % 1;
  for (let i = 0; i < 6; i++) {
    const depth = (i + scroll) / 6;
    const y = hy + Math.pow(depth, 1.8) * (PX_H - hy - 2);
    drawLine(buf, 2, y, PX_W - 2, y);
  }
  return toLines(buf);
}

// 16 · Netrunner ICE Tesseract (4D Hypercube)
function renderIceTesseract(phase: number): string[] {
  const buf = makeBuf();
  const a = phase * 0.7;
  const b = phase * 0.45;
  const verts4: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 16; i++) {
    verts4.push([
      i & 1 ? 1 : -1,
      i & 2 ? 1 : -1,
      i & 4 ? 1 : -1,
      i & 8 ? 1 : -1,
    ]);
  }
  const proj2 = verts4.map(([x, y, z, w]) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const x1 = x * ca - w * sa;
    const w1 = x * sa + w * ca;
    const cb = Math.cos(b), sb = Math.sin(b);
    const y1 = y * cb - z * sb;
    const z1 = y * sb + z * cb;
    const k4 = 2.6 / (3.2 - w1);
    return project([x1 * k4 * 0.68, y1 * k4 * 0.68, z1 * k4 * 0.68], 24);
  });
  for (let i = 0; i < 16; i++) {
    for (let bit = 1; bit < 16; bit <<= 1) {
      const j = i ^ bit;
      if (j > i) drawLine(buf, proj2[i][0], proj2[i][1], proj2[j][0], proj2[j][1]);
    }
  }
  return toLines(buf);
}

// 17 · Arasaka AV-4 Armored Aerodyne
function renderArasakaAV4(phase: number): string[] {
  const buf = makeBuf();
  const ay = phase * 0.65;
  const ax = 0.35 + Math.sin(phase * 0.5) * 0.1;
  const hull: Vec3[] = [
    [-0.95, 0.08, -0.34], [0.85, 0.14, -0.26], [1.05, 0.24, -0.14], [-0.95, 0.28, -0.34],
    [-0.95, 0.08, 0.34], [0.85, 0.14, 0.26], [1.05, 0.24, 0.14], [-0.95, 0.28, 0.34],
    [-0.45, -0.22, -0.24], [0.42, -0.18, -0.20], [0.42, -0.18, 0.20], [-0.45, -0.22, 0.24],
  ];
  const edges: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
    [8, 9], [9, 10], [10, 11], [11, 8],
    [0, 8], [1, 9], [5, 10], [4, 11],
  ];
  drawWireframe(buf, hull, edges, ax, ay, 0, 25);
  return toLines(buf);
}

// 18 · Neural Synapse Graph
function renderSynapseGraph(phase: number, excited: number): string[] {
  const buf = makeBuf();
  const pts: Vec3[] = [
    [0, 0, 0],
    [0.85, -0.45, 0.2], [-0.82, -0.35, -0.3], [0.25, 0.85, -0.25],
    [-0.35, 0.72, 0.55], [0.55, 0.32, 0.75], [-0.55, -0.75, 0.45],
    [0.15, -0.88, -0.45], [-0.78, 0.25, -0.58], [0.78, -0.15, -0.62],
  ];
  const links: Array<[number, number]> = [
    [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], [0, 9],
    [1, 5], [1, 7], [2, 6], [2, 8], [3, 4], [3, 9], [4, 5], [6, 7], [8, 9],
  ];
  const ax = 0.35 * Math.sin(phase * 0.4);
  const ay = phase * 0.55;
  const proj = pts.map((v) => project(rot3(v, ax, ay), 26));
  for (const [a, b] of links) {
    drawLine(buf, proj[a][0], proj[a][1], proj[b][0], proj[b][1]);
  }
  proj.forEach(([x, y], idx) => {
    if (idx === 0 || (Math.floor(phase * 4) + idx) % 3 === 0 || excited > 0.3) {
      plotBold(buf, x, y);
    }
  });
  return toLines(buf);
}

// 19 · Stepped ICE Pyramid Firewall
function renderIcePyramid(phase: number): string[] {
  const buf = makeBuf();
  const ay = phase * 0.6;
  const ax = 0.35;
  const tiers: Array<[number, number]> = [
    [0.95, 0.65],
    [0.68, 0.22],
    [0.42, -0.22],
    [0.18, -0.65],
  ];
  const sqEdges: Array<[number, number]> = [[0, 1], [1, 2], [2, 3], [3, 0]];
  tiers.forEach(([s, y]) => {
    const v: Vec3[] = [[-s, y, -s], [s, y, -s], [s, y, s], [-s, y, s]];
    drawWireframe(buf, v, sqEdges, ax, ay, 0, 24);
  });
  const apex = project(rot3([0, -1.0, 0], ax, ay), 24);
  const base: Vec3[] = [[-0.95, 0.65, -0.95], [0.95, 0.65, -0.95], [0.95, 0.65, 0.95], [-0.95, 0.65, 0.95]];
  for (const b of base) {
    const pb = project(rot3(b, ax, ay), 24);
    drawLine(buf, apex[0], apex[1], pb[0], pb[1]);
  }
  return toLines(buf);
}

// 20 · Neo-Japanese Crimson Cyber-Torii Gate
function renderCyberTorii(phase: number): string[] {
  const buf = makeBuf();
  const ay = Math.sin(phase * 0.5) * 0.65;
  const ax = 0.16;
  const segs: Array<[Vec3, Vec3]> = [
    // Upper curved kasagi beam
    [[-1.08, -0.78, 0], [-0.72, -0.66, 0]],
    [[-0.72, -0.66, 0], [0.72, -0.66, 0]],
    [[0.72, -0.66, 0], [1.08, -0.78, 0]],
    [[-0.96, -0.56, 0], [0.96, -0.56, 0]],
    // Secondary nuki crossbar
    [[-0.86, -0.28, 0], [0.86, -0.28, 0]],
    // Twin pillars
    [[-0.56, -0.62, 0], [-0.62, 0.94, 0]],
    [[0.56, -0.62, 0], [0.62, 0.94, 0]],
    // Central nameplate strut
    [[0, -0.56, 0], [0, -0.28, 0]],
    // Pedestal bases
    [[-0.76, 0.94, 0], [-0.48, 0.94, 0]],
    [[0.48, 0.94, 0], [0.76, 0.94, 0]],
  ];
  for (const [a, b] of segs) {
    const pa = project(rot3(a, ax, ay), 26);
    const pb = project(rot3(b, ax, ay), 26);
    drawLine(buf, pa[0], pa[1], pb[0], pb[1]);
  }
  return toLines(buf);
}

export const ARASAKA_SCULPTURES: readonly SculptureSpec[] = [
  { id: 'arasaka-mon-3d', title: 'ARASAKA MON', formula: 'CORP // SEAL 01', render: renderArasakaMon3D },
  { id: 'relic-chip-3d', title: 'RELIC 2.0', formula: 'BIOCHIP // ENGRAM', render: renderRelicChip3D },
  { id: 'arasaka-tower-3d', title: 'ARASAKA TOWER', formula: 'CORPO PLAZA', render: renderArasakaTower3D },
  { id: 'blackwall-mesh', title: 'BLACKWALL ICE', formula: 'FIREWALL // MESH', render: renderBlackwallMesh },
  { id: 'mikoshi-core', title: 'MIKOSHI CORE', formula: 'SOUL VAULT', render: renderMikoshiCore },
  { id: 'satori-katana-3d', title: 'SATORI BLADE', formula: 'THERMAL KATANA', render: renderSatoriKatana },
  { id: 'kiroshi-iris', title: 'KIROSHI MK.4', formula: 'OPTICAL IRIS', render: renderKiroshiIris },
  { id: 'tactical-radar', title: 'COUNTER-INTEL', formula: 'SECTOR RADAR', render: renderTacticalRadar },
  { id: 'arasaka-orbital-3d', title: 'ORBITAL NODE', formula: 'SAT // L1 LINK', render: renderOrbitalSatellite },
  { id: 'soulkiller-helix-3d', title: 'SOULKILLER', formula: 'NEURAL HELIX', render: renderSoulkillerHelix3D },
  { id: 'breach-ring', title: 'BREACH LOCK', formula: '1C · 55 · BD · E9', render: renderBreachRings },
  { id: 'flathead-bot', title: 'FLATHEAD', formula: 'RECON CHASSIS', render: renderFlatheadBot },
  { id: 'mantis-arc', title: 'MANTIS BLADE', formula: 'CYBERWARE ARC', render: renderMantisBlades },
  { id: 'sandevistan-spine', title: 'SANDEVISTAN', formula: 'SPINAL IMPLANT', render: renderSandevistanSpine },
  { id: 'night-city-grid', title: 'NIGHT CITY', formula: 'VECTOR HORIZON', render: renderNightCityGrid },
  { id: 'subspace-tesseract', title: 'ICE TESSERACT', formula: '4D SUBSPACE', render: renderIceTesseract },
  { id: 'arasaka-av4', title: 'ARASAKA AV-4', formula: 'AERODYNE UNIT', render: renderArasakaAV4 },
  { id: 'synapse-burst', title: 'SYNAPSE NET', formula: 'NEURAL GRAPH', render: renderSynapseGraph },
  { id: 'ice-pyramid', title: 'ICE PYRAMID', formula: 'TIER-5 BARRIER', render: renderIcePyramid },
  { id: 'arasaka-torii', title: 'CYBER TORII', formula: 'GATE // SECTOR 09', render: renderCyberTorii },
];
