/* ==========================================================================
   ARASAKA // 12 Widescreen Braille Dot-Matrix Welcome Stage Animations
   4x4 Bayer ordered-dithered sub-pixel buffers (136x52) matching the exact
   68x13 WelcomeStage contract — harmonized with the official Arasaka Braille
   welcome logo, right-panel Braille deck, and dot-matrix Gemini portrait.
   ========================================================================== */

import { STAGE_COLS, STAGE_ROWS, type CellTone, type StageLine, type WelcomeStage } from './welcomeStages';

const PX_W = STAGE_COLS * 2; // 136
const PX_H = STAGE_ROWS * 4; // 52
const CX = PX_W / 2;
const CY = PX_H / 2;

const BRAILLE_BIT: number[][] = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

const BAYER4: number[][] = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16],
];

// Gentle X aspect match in Maple Mono at line-height 1.04 so circles stay true 1:1.
const SUB_X_SCALE = 0.88;

interface StageBuf {
  lum: Float32Array;
  z: Float32Array;
  tone: CellTone[];
  overlay: Map<string, { ch: string; tone: CellTone }>;
}

function makeBuf(): StageBuf {
  return {
    lum: new Float32Array(PX_W * PX_H),
    z: new Float32Array(PX_W * PX_H).fill(-1e9),
    tone: new Array<CellTone>(PX_W * PX_H).fill('amber'),
    overlay: new Map(),
  };
}

function setSub(b: StageBuf, x: number, y: number, lum: number, z = 0, tone: CellTone = 'amber'): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= PX_W || iy < 0 || iy >= PX_H) return;
  const i = iy * PX_W + ix;
  if (z >= b.z[i]) {
    b.z[i] = z;
    b.lum[i] = Math.max(0, Math.min(1, lum));
    b.tone[i] = tone;
  }
}

function maxSub(b: StageBuf, x: number, y: number, lum: number, tone?: CellTone): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= PX_W || iy < 0 || iy >= PX_H) return;
  const i = iy * PX_W + ix;
  if (lum > b.lum[i]) {
    b.lum[i] = Math.min(1, lum);
    if (tone) b.tone[i] = tone;
  }
}

function drawSegSub(
  b: StageBuf,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lum = 1,
  thick = 0,
  tone: CellTone = 'amber',
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.4));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    for (let dy = -thick; dy <= thick; dy++) {
      for (let dx = -thick; dx <= thick; dx++) {
        maxSub(b, x + dx, y + dy, lum, tone);
      }
    }
  }
}

function writeText(b: StageBuf, col: number, row: number, text: string, tone: CellTone = 'dim'): void {
  for (let i = 0; i < text.length; i++) {
    const c = col + i;
    if (row >= 0 && row < STAGE_ROWS && c >= 0 && c < STAGE_COLS) {
      b.overlay.set(`${row},${c}`, { ch: text[i], tone });
    }
  }
}

type Vec3 = [number, number, number];

function rot3(p: Vec3, ax: number, ay: number, az = 0): Vec3 {
  let [x, y, z] = p;
  const cx = Math.cos(ax), sx = Math.sin(ax);
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  y = y1;
  z = z1;
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const x2 = x * cy + z * sy;
  const z2 = -x * sy + z * cy;
  x = x2;
  z = z2;
  if (az !== 0) {
    const cz = Math.cos(az), sz = Math.sin(az);
    const x3 = x * cz - y * sz;
    const y3 = x * sz + y * cz;
    x = x3;
    y = y3;
  }
  return [x, y, z];
}

function drawQuad3D(
  b: StageBuf,
  verts: [Vec3, Vec3, Vec3, Vec3],
  ax: number,
  ay: number,
  az: number,
  scale: number,
  lumBase: number,
  cx = CX,
  cy = CY,
): void {
  const t = verts.map((v) => rot3(v, ax, ay, az));
  const ux = t[1][0] - t[0][0], uy = t[1][1] - t[0][1], uz = t[1][2] - t[0][2];
  const vx = t[3][0] - t[0][0], vy = t[3][1] - t[0][1], vz = t[3][2] - t[0][2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  let dot = (nx * -0.4 + ny * -0.55 + nz * 0.75) / 1.01;
  if (nz < 0) dot = -dot * 0.45;
  const shade = Math.max(0.2, Math.min(0.95, lumBase * (0.35 + 0.65 * Math.max(0, dot))));
  for (let i = 0; i <= 40; i++) {
    const u = i / 40;
    for (let j = 0; j <= 40; j++) {
      const v = j / 40;
      const px = (1 - u) * (1 - v) * t[0][0] + u * (1 - v) * t[1][0] + u * v * t[2][0] + (1 - u) * v * t[3][0];
      const py = (1 - u) * (1 - v) * t[0][1] + u * (1 - v) * t[1][1] + u * v * t[2][1] + (1 - u) * v * t[3][1];
      const pz = (1 - u) * (1 - v) * t[0][2] + u * (1 - v) * t[1][2] + u * v * t[2][2] + (1 - u) * v * t[3][2];
      const k = 4.6 / (4.6 - pz);
      const sx = cx + px * scale * k;
      const sy = cy + py * scale * k;
      const edge = u < 0.05 || u > 0.95 || v < 0.05 || v > 0.95;
      setSub(b, sx, sy, edge ? 0.98 : shade, pz, edge ? 'cyan' : 'amber');
    }
  }
}

function packBraille(b: StageBuf): StageLine[] {
  const lines: StageLine[] = [];
  for (let r = 0; r < STAGE_ROWS; r++) {
    const segments: Array<{ text: string; tone: CellTone }> = [];
    let curTone: CellTone = 'dim';
    let curText = '';
    const push = (ch: string, tone: CellTone) => {
      if (curText && tone === curTone) {
        curText += ch;
      } else {
        if (curText) segments.push({ text: curText, tone: curTone });
        curTone = tone;
        curText = ch;
      }
    };

    for (let c = 0; c < STAGE_COLS; c++) {
      const ov = b.overlay.get(`${r},${c}`);
      if (ov) {
        push(ov.ch, ov.tone);
        continue;
      }
      let mask = 0;
      let brightCount = 0;
      let dimCount = 0;
      let activeCount = 0;
      for (let sy = 0; sy < 4; sy++) {
        const y = r * 4 + sy;
        for (let sx = 0; sx < 2; sx++) {
          const x = c * 2 + sx;
          const srcX = Math.round(CX + (x - CX) / SUB_X_SCALE);
          if (srcX < 0 || srcX >= PX_W) continue;
          const idx = y * PX_W + srcX;
          const v = b.lum[idx];
          if (v > 0.04 && v > BAYER4[y & 3][x & 3]) {
            mask |= BRAILLE_BIT[sy][sx];
            activeCount++;
            if (b.tone[idx] === 'cyan') brightCount++;
            else if (b.tone[idx] === 'dim') dimCount++;
          }
        }
      }
      if (!mask) {
        push(' ', 'dim');
      } else {
        const tone: CellTone =
          brightCount >= Math.max(1, activeCount * 0.4)
            ? 'cyan'
            : dimCount > activeCount * 0.5
              ? 'dim'
              : 'amber';
        push(String.fromCharCode(0x2800 + mask), tone);
      }
    }
    if (curText) segments.push({ text: curText, tone: curTone });
    lines.push({ segments });
  }
  return lines;
}

// 01 · Official Arasaka Crest (exact CP2077 ring + 3 discs + straight flat-bottomed stem)
function renderArasakaCrest(tick: number): StageLine[] {
  const b = makeBuf();
  const phase = tick * 0.14;
  for (let y = 6; y < PX_H - 4; y += 10) {
    for (let x = 8; x < PX_W - 8; x += 18) {
      maxSub(b, x, y, 0.25, 'dim');
    }
  }
  for (let i = 0; i < 42; i++) {
    const a = -0.82 + (i / 41) * 1.64;
    const pulse = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(phase * 1.6 + i * 0.15));
    maxSub(b, CX + Math.cos(a) * 38, CY + Math.sin(a) * 26, pulse, 'dim');
    maxSub(b, CX - Math.cos(a) * 38, CY + Math.sin(a) * 26, pulse, 'dim');
  }
  const ay = Math.sin(phase * 0.9) * 0.26;
  const ax = Math.sin(phase * 0.5) * 0.08;
  const sweepX = ((tick * 1.8) % 120) - 60;
  const discs: Array<[number, number, number]> = [
    [0, -0.34, 0.205],
    [-0.41, -0.05, 0.195],
    [0.41, -0.05, 0.195],
  ];
  for (let y = -1.0; y <= 1.0; y += 0.025) {
    for (let x = -1.0; x <= 1.0; x += 0.025) {
      const r = Math.hypot(x, y);
      let hit = false;
      let lum = 0;
      if (r >= 0.85 && r <= 0.98) { hit = true; lum = 0.96; }
      for (const [dx, dy, dr] of discs) {
        const d = Math.hypot(x - dx, y - dy);
        if (d <= dr) { hit = true; lum = Math.max(lum, 0.62 + 0.36 * (1 - (d / dr) * 0.5)); }
      }
      if (Math.abs(x) <= 0.068 && y >= -0.18 && y <= 0.68) { hit = true; lum = Math.max(lum, 0.94); }
      const bx = Math.abs(x);
      if (bx <= 0.40 && y >= -0.04 && y <= 0.44 && Math.abs((y - 0.38) - bx * -0.95) < 0.062) {
        hit = true;
        lum = Math.max(lum, 0.90);
      }
      if (!hit) continue;
      const p = rot3([x, y, 0], ax, ay, 0);
      const sx = CX + p[0] * 24;
      const sy = CY + p[1] * 24;
      const glint = Math.abs(sx - (CX + sweepX)) < 6;
      setSub(b, sx, sy, glint ? 1.0 : lum, 1, glint ? 'cyan' : 'amber');
    }
  }
  writeText(b, 8, 5, 'ARASAKA', 'dim');
  writeText(b, 8, 6, 'MON // 01', 'amber');
  writeText(b, 51, 5, 'SECURED', 'dim');
  writeText(b, 51, 6, 'MIKOSHI', 'amber');
  return packBraille(b);
}

// 02 · Relic 2.0 Biochip (wide schematic die + pulsing core + telemetry traces)
function renderRelicBiochip(tick: number): StageLine[] {
  const b = makeBuf();
  const pulse = 0.55 + 0.45 * Math.sin(tick * 0.32);
  const x0 = 42, x1 = 94, y0 = 10, y1 = 42;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = Math.min(x - x0, x1 - x), dy = Math.min(y - y0, y1 - y);
      if (dx + dy < 4) continue;
      let lum = 0.24;
      let tone: CellTone = 'amber';
      if (dx <= 1 || dy <= 1 || dx + dy <= 5) { lum = 0.96; tone = 'cyan'; }
      if (x >= 56 && x <= 80 && y >= 17 && y <= 35) {
        const edge = x <= 57 || x >= 79 || y <= 18 || y >= 34;
        lum = edge ? 1.0 : 0.35 + pulse * 0.58;
        tone = edge ? 'cyan' : 'amber';
      }
      setSub(b, x, y, lum, 1, tone);
    }
  }
  const activePin = Math.floor(tick) % 7;
  for (let i = 0; i < 7; i++) {
    const px = 48 + i * 6.5;
    const py = 14 + i * 4.0;
    drawSegSub(b, px, 4, px, 9, i === activePin ? 1 : 0.65, 0, i === activePin ? 'cyan' : 'amber');
    drawSegSub(b, px, 43, px, 48, 0.68, 0, 'amber');
    drawSegSub(b, 35, py, 41, py, 0.68, 0, 'amber');
    drawSegSub(b, 95, py, 101, py, 0.68, 0, 'amber');
  }
  for (let x = 6; x < 33; x++) {
    maxSub(b, x, CY + Math.sin(x * 0.35 - tick * 0.45) * 6, 0.72, 'dim');
  }
  for (let x = 103; x < 130; x++) {
    maxSub(b, x, CY + Math.sin(x * 0.35 + tick * 0.45) * 6, 0.72, 'dim');
  }
  return packBraille(b);
}

// 03 · Arasaka Tower Skyline Panorama
function renderArasakaTower(tick: number): StageLine[] {
  const b = makeBuf();
  for (let i = 0; i < 28; i++) {
    const rx = (i * 17 + Math.floor(tick * 2)) % PX_W;
    const ry = (i * 11 + tick * 4) % PX_H;
    drawSegSub(b, rx, ry, rx, ry + 4, 0.3, 0, 'dim');
  }
  const towers: Array<[number, number, number]> = [
    [8, 12, 22], [22, 10, 30], [34, 14, 18], [88, 14, 20], [104, 10, 32], [116, 12, 24],
  ];
  for (const [tx, tw, th] of towers) {
    for (let y = PX_H - th; y < PX_H - 2; y++) {
      for (let x = tx; x < tx + tw; x++) {
        const edge = x === tx || x === tx + tw - 1 || y === PX_H - th;
        const win = x % 3 === 1 && y % 4 === 1;
        setSub(b, x, y, edge ? 0.58 : win ? 0.65 : 0.16, 0, win ? 'amber' : 'dim');
      }
    }
  }
  for (let y = 7; y < PX_H - 2; y++) {
    const hw = y < 14 ? 7 : y < 24 ? 11 : y < 36 ? 15 : 19;
    for (let x = CX - hw; x <= CX + hw; x++) {
      const dist = Math.abs(x - CX) / hw;
      let lum = 0.28 + 0.24 * (1 - dist);
      let tone: CellTone = 'amber';
      if (dist > 0.88 || y === 14 || y === 24 || y === 36) { lum = 0.96; tone = 'cyan'; }
      if (Math.abs(x - CX) <= 1.5 && y >= 12) lum = 0.72 + 0.28 * Math.sin(y * 0.3 - tick * 0.5);
      setSub(b, x, y, lum, 1, tone);
    }
  }
  drawSegSub(b, CX, 2, CX, 7, 1, 0, 'cyan');
  drawSegSub(b, 0, PX_H - 2, PX_W - 1, PX_H - 2, 0.92, 0, 'amber');
  return packBraille(b);
}

// 04 · Blackwall ICE (full-width ripping firewall wave)
function renderBlackwallIce(tick: number): StageLine[] {
  const b = makeBuf();
  for (let y = 5; y < PX_H - 5; y++) {
    for (let x = 2; x < PX_W - 2; x++) {
      const u = x / PX_W, v = y / PX_H;
      const wave = Math.sin(u * 12 + tick * 0.32) * 0.18 + Math.cos(u * 24 - tick * 0.22) * 0.06;
      const band = Math.abs(v - 0.5 - wave);
      const cell = Math.sin(x * 0.2 + tick * 0.4) * Math.cos(y * 0.35 - tick * 0.3);
      if (band < 0.09) setSub(b, x, y, 1.0 - band * 3, 1, 'cyan');
      else if (band < 0.28) setSub(b, x, y, 0.58 + cell * 0.26 - band, 1, 'amber');
      else if (x % 4 === 0 && y % 4 === 0) setSub(b, x, y, 0.26, 0, 'dim');
    }
  }
  drawSegSub(b, 2, 2, PX_W - 3, 2, 0.92, 0, 'amber');
  drawSegSub(b, 2, PX_H - 3, PX_W - 3, PX_H - 3, 0.92, 0, 'amber');
  return packBraille(b);
}

// 05 · Mikoshi Vault (widescreen 3D rotating octahedron + twin angled rings)
function renderMikoshiVault(tick: number): StageLine[] {
  const b = makeBuf();
  const ay = tick * 0.12;
  const top: Vec3 = [0, -1.05, 0];
  const bot: Vec3 = [0, 1.05, 0];
  const ring: Vec3[] = [0, 1, 2, 3].map((i) => [
    Math.cos((i * Math.PI) / 2) * 0.88,
    0,
    Math.sin((i * Math.PI) / 2) * 0.88,
  ]);
  for (let i = 0; i < 4; i++) {
    drawQuad3D(b, [top, ring[i], ring[(i + 1) % 4], top], 0.24, ay, 0, 20, 0.92);
    drawQuad3D(b, [bot, ring[(i + 1) % 4], ring[i], bot], 0.24, ay, 0, 20, 0.66);
  }
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2 + tick * 0.2;
    const p1 = rot3([Math.cos(a) * 1.9, 0, Math.sin(a) * 1.9], 0.52, 0.2, 0.18);
    setSub(b, CX + p1[0] * 22, CY + p1[1] * 22, p1[2] > 0 ? 0.95 : 0.3, p1[2], p1[2] > 0 ? 'cyan' : 'dim');
    const p2 = rot3([Math.cos(-a) * 1.5, 0, Math.sin(-a) * 1.5], -0.45, -0.3, -0.22);
    setSub(b, CX + p2[0] * 22, CY + p2[1] * 22, p2[2] > 0 ? 0.85 : 0.26, p2[2], 'amber');
  }
  return packBraille(b);
}

// 06 · Breach Protocol Matrix
function renderBreachMatrix(tick: number): StageLine[] {
  const b = makeBuf();
  const hex = ['1C', '55', 'BD', 'E9', '7A', 'FF', '0A', '9D', '3F', 'E1'];
  const activeR = Math.floor(tick * 0.35) % 4;
  const activeC = Math.floor(tick * 0.6) % 7;
  writeText(b, 8, 1, '┌──────────────────────────────────────────────────┐', 'dim');
  writeText(b, 8, 2, '│  ARASAKA // BREACH PROTOCOL   SEQ: 1C · 55 · BD  │', 'amber');
  writeText(b, 8, 3, '├──────────────────────────────────────────────────┤', 'dim');
  for (let r = 0; r < 4; r++) {
    let col = 12;
    writeText(b, 8, 4 + r * 2, '│', 'dim');
    writeText(b, 59, 4 + r * 2, '│', 'dim');
    for (let c = 0; c < 7; c++) {
      const code = hex[(r * 5 + c * 3 + Math.floor(tick * 0.2)) % hex.length];
      if (r === activeR && c === activeC) writeText(b, col - 1, 4 + r * 2, `[${code}]`, 'cyan');
      else writeText(b, col, 4 + r * 2, code, 'amber');
      col += 6;
    }
    if (r < 3) {
      writeText(b, 8, 5 + r * 2, '│', 'dim');
      writeText(b, 59, 5 + r * 2, '│', 'dim');
    }
  }
  writeText(b, 8, 11, '└──────────────────────────────────────────────────┘', 'dim');
  return packBraille(b);
}

// 07 · Thermal Katana (widescreen curved slash across stage)
function renderThermalKatana(tick: number): StageLine[] {
  const b = makeBuf();
  const glint = ((tick * 0.14) % 1.4) - 0.2;
  for (let i = 0; i < 90; i++) {
    const u = i / 89;
    maxSub(b, 14 + u * 108, 38 - Math.sin(u * Math.PI) * 20, Math.sin(u * Math.PI) * 0.36, 'dim');
  }
  for (let i = 0; i <= 220; i++) {
    const u = i / 220;
    const x = 12 + u * 112;
    const y = 40 - u * 26 - Math.sin(u * Math.PI) * 7;
    if (u < 0.24) {
      const wrap = Math.floor(u * 60) % 2 === 0;
      drawSegSub(b, x, y - 1.5, x, y + 1.5, wrap ? 0.92 : 0.36, 0, 'amber');
    } else if (u < 0.27) {
      drawSegSub(b, x - 1, y - 5, x + 1, y + 5, 1.0, 1, 'cyan');
    } else {
      const bt = (u - 0.27) / 0.73;
      const w = bt > 0.88 ? (1 - bt) / 0.12 : 1;
      const hot = Math.exp(-Math.pow((bt - glint) * 7, 2));
      drawSegSub(
        b,
        x,
        y - 1.5 * w,
        x + 1,
        y + 1.8 * w,
        Math.min(1, 0.36 + hot * 0.64),
        0,
        hot > 0.45 ? 'cyan' : 'amber',
      );
      maxSub(b, x, y - 1.8 * w, 1.0, 'cyan');
    }
  }
  return packBraille(b);
}

// 08 · Kiroshi Optics (centered iris + wide peripheral rangefinder arcs)
function renderKiroshiOptics(tick: number): StageLine[] {
  const b = makeBuf();
  const open = 6.5 + Math.sin(tick * 0.28) * 2.5;
  for (let y = 0; y < PX_H; y++) {
    for (let x = 0; x < PX_W; x++) {
      const dx = x - CX, dy = y - CY;
      const d = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      if (d >= 20 && d <= 22.5) setSub(b, x, y, Math.abs(Math.sin(ang * 6)) > 0.28 ? 0.95 : 0.25, 1, 'amber');
      else if (d >= open && d <= 18.5) {
        const blade = Math.sin(ang * 8 + d * 0.2 + tick * 0.2);
        setSub(b, x, y, 0.25 + (blade > 0.25 ? 0.5 : 0.1), 1, blade > 0.6 ? 'cyan' : 'amber');
      } else if (d < 2.6) setSub(b, x, y, 1.0, 2, 'cyan');
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 36; i++) {
      const a = -0.65 + (i / 35) * 1.3;
      maxSub(b, CX + s * Math.cos(a) * 44, CY + Math.sin(a) * 22, i % 4 === 0 ? 0.9 : 0.3, 'dim');
    }
  }
  writeText(b, 5, 6, 'OPTIC', 'dim');
  writeText(b, 57, 6, 'LOCKED', 'amber');
  return packBraille(b);
}

// 09 · Orbital Node (curved planetary limb + satellite + pulsing downlink)
function renderArasakaOrbital(tick: number): StageLine[] {
  const b = makeBuf();
  for (let x = 4; x < PX_W - 4; x++) {
    const d = (x - CX) / 62;
    const py = PX_H - 4 - (1 - d * d) * 14;
    drawSegSub(b, x, py, x, py + 2, 0.72, 0, 'amber');
    for (let y = Math.round(py) + 3; y < PX_H; y += 3) {
      if (x % 6 === 0) maxSub(b, x, y, 0.26, 'dim');
    }
  }
  const sx = CX + Math.sin(tick * 0.12) * 22;
  const sy = 14;
  drawQuad3D(b, [[-0.35, -0.35, 0.35], [0.35, -0.35, 0.35], [0.35, 0.35, 0.35], [-0.35, 0.35, 0.35]], 0.4, tick * 0.15, 0.1, 11, 0.95, sx, sy);
  drawQuad3D(b, [[-1.6, 0, -0.25], [-0.5, 0, -0.25], [-0.5, 0, 0.25], [-1.6, 0, 0.25]], 0.4, tick * 0.15, 0.1, 11, 0.7, sx, sy);
  drawQuad3D(b, [[0.5, 0, -0.25], [1.6, 0, -0.25], [1.6, 0, 0.25], [0.5, 0, 0.25]], 0.4, tick * 0.15, 0.1, 11, 0.7, sx, sy);
  const p = Math.floor(tick * 1.5) % 6;
  for (let y = sy + 6; y < PX_H - 17; y++) {
    maxSub(b, sx, y, (y + p) % 6 < 3 ? 1.0 : 0.32, (y + p) % 6 < 3 ? 'cyan' : 'amber');
  }
  return packBraille(b);
}

// 10 · Counter-Intel Radar
function renderCounterIntelRadar(tick: number): StageLine[] {
  const b = makeBuf();
  const sweep = tick * 0.32;
  for (let y = 0; y < PX_H; y++) {
    for (let x = 0; x < PX_W; x++) {
      const dx = x - CX, dy = y - CY;
      const d = Math.hypot(dx, dy);
      if (d > 24) continue;
      const ang = Math.atan2(dy, dx);
      const diff = (((sweep - ang) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (diff < 1.25 && d < 22.5) maxSub(b, x, y, (1 - diff / 1.25) * 0.9, 'amber');
      if (Math.abs(d - 22.5) < 1.0) maxSub(b, x, y, 0.96, 'cyan');
      else if (Math.abs(d - 14.5) < 0.7 || Math.abs(d - 7) < 0.6) maxSub(b, x, y, 0.48, 'dim');
      if ((Math.abs(dx) < 0.65 || Math.abs(dy) < 0.65) && d < 22.5) maxSub(b, x, y, 0.34, 'dim');
    }
  }
  for (const [bx, by] of [[12, -7], [-14, 6], [6, 12], [-8, -9]]) {
    drawSegSub(b, CX + bx - 2, CY + by, CX + bx + 2, CY + by, 1, 0, 'cyan');
    drawSegSub(b, CX + bx, CY + by - 2, CX + bx, CY + by + 2, 1, 0, 'cyan');
  }
  for (let r = 2; r < 11; r++) {
    const lw = 2 + Math.floor(4 * (0.5 + 0.5 * Math.sin(tick * 0.3 + r * 0.8)));
    writeText(b, 4, r, '·'.repeat(lw), 'dim');
    writeText(b, 64 - lw, r, '·'.repeat(lw), 'dim');
  }
  return packBraille(b);
}

// 11 · Soulkiller Double Helix (full-width scrolling strand)
function renderSoulkillerHelix(tick: number): StageLine[] {
  const b = makeBuf();
  for (let x = 8; x < PX_W - 8; x++) {
    const a = x / 18 + tick * 0.25;
    const y1 = CY + Math.sin(a) * 16;
    const y2 = CY + Math.sin(a + Math.PI) * 16;
    const z1 = Math.cos(a);
    if (x % 6 === 0) drawSegSub(b, x, y1, x, y2, 0.36, 0, 'dim');
    setSub(b, x, y1, z1 >= 0 ? 1.0 : 0.45, z1, z1 >= 0 ? 'cyan' : 'amber');
    setSub(b, x, y1 + 1, z1 >= 0 ? 0.9 : 0.35, z1, 'amber');
    setSub(b, x, y2, z1 < 0 ? 1.0 : 0.45, -z1, z1 < 0 ? 'cyan' : 'amber');
    setSub(b, x, y2 + 1, z1 < 0 ? 0.9 : 0.35, -z1, 'amber');
  }
  return packBraille(b);
}

// 12 · Daemon Stream (clean Braille rain parting around centered ARASAKA frame)
function renderDaemonStream(tick: number): StageLine[] {
  const b = makeBuf();
  for (let x = 4; x < PX_W - 4; x += 6) {
    const speed = 1.2 + (x % 5) * 0.3;
    const head = (tick * speed * 4 + x * 3) % (PX_H + 16);
    for (let k = 0; k < 14; k++) {
      const y = head - k;
      if (y < 0 || y >= PX_H) continue;
      if (x >= 44 && x <= 92 && y >= 16 && y <= 36) continue;
      maxSub(b, x, y, 1 - k / 14, k < 2 ? 'cyan' : k < 7 ? 'amber' : 'dim');
      maxSub(b, x + 1, y, (1 - k / 14) * 0.7, k < 2 ? 'cyan' : 'amber');
    }
  }
  writeText(b, 24, 5, '┌──────────────────┐', 'dim');
  writeText(b, 24, 6, '│  ARASAKA // NET  │', 'cyan');
  writeText(b, 24, 7, '└──────────────────┘', 'dim');
  return packBraille(b);
}

export const ARASAKA_WELCOME_STAGES: readonly WelcomeStage[] = [
  { id: 'arasaka-crest', render: renderArasakaCrest },
  { id: 'relic-biochip', render: renderRelicBiochip },
  { id: 'arasaka-tower', render: renderArasakaTower },
  { id: 'blackwall-ice', render: renderBlackwallIce },
  { id: 'mikoshi-vault', render: renderMikoshiVault },
  { id: 'breach-matrix', render: renderBreachMatrix },
  { id: 'thermal-katana', render: renderThermalKatana },
  { id: 'kiroshi-optics', render: renderKiroshiOptics },
  { id: 'arasaka-orbital', render: renderArasakaOrbital },
  { id: 'counter-intel-radar', render: renderCounterIntelRadar },
  { id: 'soulkiller-helix', render: renderSoulkillerHelix },
  { id: 'daemon-stream', render: renderDaemonStream },
];
