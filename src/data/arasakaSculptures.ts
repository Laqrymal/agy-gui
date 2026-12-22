/* ==========================================================================
   ARASAKA // 12 High-Resolution Braille Dot-Matrix Tactical Animations
   4x4 Bayer ordered-dithered sub-pixel buffers (72x68) matching the exact
   36x17 SculptureSpec contract of PhysicsSculpture — harmonized with the
   official Arasaka Braille welcome logo and dot-matrix Gemini portrait.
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

// 4x4 Bayer ordered dithering matrix normalized to [0, 1)
const BAYER4: number[][] = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16],
];

interface SubBuf {
  lum: Float32Array;
  z: Float32Array;
}

function makeBuf(): SubBuf {
  return {
    lum: new Float32Array(PX_W * PX_H),
    z: new Float32Array(PX_W * PX_H).fill(-1e9),
  };
}

function setSub(b: SubBuf, x: number, y: number, lum: number, z = 0): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= PX_W || iy < 0 || iy >= PX_H) return;
  const i = iy * PX_W + ix;
  if (z >= b.z[i]) {
    b.z[i] = z;
    b.lum[i] = Math.max(0, Math.min(1, lum));
  }
}

function maxSub(b: SubBuf, x: number, y: number, lum: number): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= PX_W || iy < 0 || iy >= PX_H) return;
  const i = iy * PX_W + ix;
  if (lum > b.lum[i]) b.lum[i] = Math.min(1, lum);
}

function drawSegSub(
  b: SubBuf,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lum = 1,
  thick = 0,
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.4));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    for (let dy = -thick; dy <= thick; dy++) {
      for (let dx = -thick; dx <= thick; dx++) {
        maxSub(b, x + dx, y + dy, lum);
      }
    }
  }
}

// In Maple Mono Normal at line-height 1.04, 36x17 Braille cells render ~1.24x wider than tall;
// sampling X through this factor makes circles, chips, and towers render true 1:1.
const SUB_X_SCALE = 0.80;

function toBrailleLines(b: SubBuf): string[] {
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    let row = '';
    for (let c = 0; c < COLS; c++) {
      let mask = 0;
      for (let sy = 0; sy < 4; sy++) {
        const y = r * 4 + sy;
        for (let sx = 0; sx < 2; sx++) {
          const x = c * 2 + sx;
          const srcX = Math.round(CX + (x - CX) / SUB_X_SCALE);
          if (srcX < 0 || srcX >= PX_W) continue;
          const v = b.lum[y * PX_W + srcX];
          if (v > 0.04 && v > BAYER4[y & 3][x & 3]) {
            mask |= BRAILLE_BIT[sy][sx];
          }
        }
      }
      row += mask ? String.fromCharCode(0x2800 + mask) : ' ';
    }
    out.push(row);
  }
  return out;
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
  b: SubBuf,
  verts: [Vec3, Vec3, Vec3, Vec3],
  ax: number,
  ay: number,
  az: number,
  scale: number,
  lumBase: number,
  edgeLum = 0.96,
  light: Vec3 = [-0.4, -0.55, 0.75],
): void {
  const t = verts.map((v) => rot3(v, ax, ay, az));
  const ux = t[1][0] - t[0][0], uy = t[1][1] - t[0][1], uz = t[1][2] - t[0][2];
  const vx = t[3][0] - t[0][0], vy = t[3][1] - t[0][1], vz = t[3][2] - t[0][2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const ll = Math.hypot(light[0], light[1], light[2]) || 1;
  let dot = (nx * light[0] + ny * light[1] + nz * light[2]) / ll;
  if (nz < 0) dot = -dot * 0.45;
  const shade = Math.max(0.18, Math.min(0.95, lumBase * (0.35 + 0.65 * Math.max(0, dot))));
  const samples = 44;
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    for (let j = 0; j <= samples; j++) {
      const v = j / samples;
      const px = (1 - u) * (1 - v) * t[0][0] + u * (1 - v) * t[1][0] + u * v * t[2][0] + (1 - u) * v * t[3][0];
      const py = (1 - u) * (1 - v) * t[0][1] + u * (1 - v) * t[1][1] + u * v * t[2][1] + (1 - u) * v * t[3][1];
      const pz = (1 - u) * (1 - v) * t[0][2] + u * (1 - v) * t[1][2] + u * v * t[2][2] + (1 - u) * v * t[3][2];
      const k = 4.6 / (4.6 - pz);
      const sx = CX + px * scale * k;
      const sy = CY + py * scale * k;
      const edge = u < 0.045 || u > 0.955 || v < 0.045 || v > 0.955;
      setSub(b, sx, sy, edge ? edgeLum : shade, pz);
    }
  }
}

// 01 · Official Arasaka Mon (exact CP2077 ring + 3 discs + straight flat-bottomed stem)
function renderMon(phase: number, excited: number): string[] {
  const b = makeBuf();
  const ay = Math.sin(phase * (0.85 + excited * 0.28)) * 0.38;
  const ax = Math.sin(phase * 0.5) * 0.12;
  const scale = 29;
  const discs: Array<[number, number, number]> = [
    [0, -0.34, 0.205],
    [-0.41, -0.05, 0.195],
    [0.41, -0.05, 0.195],
  ];
  for (let y = -1.0; y <= 1.0; y += 0.022) {
    for (let x = -1.0; x <= 1.0; x += 0.022) {
      const r = Math.hypot(x, y);
      let hit = false;
      let lum = 0;
      if (r >= 0.84 && r <= 0.98) {
        hit = true;
        lum = 0.96;
      }
      for (const [dx, dy, dr] of discs) {
        const d = Math.hypot(x - dx, y - dy);
        if (d <= dr) {
          hit = true;
          lum = Math.max(lum, 0.62 + 0.38 * (1 - (d / dr) * 0.5));
        }
      }
      if (Math.abs(x) <= 0.068 && y >= -0.18 && y <= 0.68) {
        hit = true;
        lum = Math.max(lum, 0.94);
      }
      const bx = Math.abs(x);
      if (bx <= 0.40 && y >= -0.04 && y <= 0.44 && Math.abs((y - 0.38) - bx * -0.95) < 0.062) {
        hit = true;
        lum = Math.max(lum, 0.90);
      }
      if (!hit) continue;
      for (const z of [-0.05, 0.05]) {
        const p = rot3([x, y, z], ax, ay, 0);
        const k = 4.6 / (4.6 - p[2]);
        setSub(
          b,
          CX + p[0] * scale * k,
          CY + p[1] * scale * k,
          z > 0 ? Math.min(1, lum + excited * 0.08) : lum * 0.45,
          p[2],
        );
      }
    }
  }
  return toBrailleLines(b);
}

// 02 · Arasaka Tower (brutalist Corpo Plaza monolith + pulsing core + night rain)
function renderTower(phase: number, excited: number): string[] {
  const b = makeBuf();
  for (let i = 0; i < 24; i++) {
    const rx = (i * 11 + Math.floor(phase * 6)) % PX_W;
    const ry = (i * 9 + phase * (22 + excited * 10)) % PX_H;
    drawSegSub(b, rx, ry, rx, ry + 5, 0.42);
  }
  for (let x = 3; x < 22; x += 4) {
    const h = 10 + ((x * 7) % 14);
    for (let y = PX_H - h; y < PX_H - 2; y++) {
      for (let dx = 0; dx < 3; dx++) maxSub(b, x + dx, y, 0.24);
    }
  }
  for (let x = 50; x < 69; x += 4) {
    const h = 12 + ((x * 5) % 16);
    for (let y = PX_H - h; y < PX_H - 2; y++) {
      for (let dx = 0; dx < 3; dx++) maxSub(b, x + dx, y, 0.24);
    }
  }
  drawSegSub(b, 0, PX_H - 2, PX_W - 1, PX_H - 2, 0.9, 1);
  for (let y = 7; y < PX_H - 2; y++) {
    const hw = y < 16 ? 7 : y < 28 ? 11 : y < 44 ? 15 : 19;
    for (let x = CX - hw; x <= CX + hw; x++) {
      const dist = Math.abs(x - CX) / hw;
      let lum = 0.28 + 0.24 * (1 - dist);
      if (dist > 0.88) lum = 0.96;
      if (y === 16 || y === 28 || y === 44) lum = 0.98;
      if (Math.abs(x - CX) <= 2 && y >= 14) {
        lum = 0.72 + 0.28 * Math.sin(y * 0.25 - phase * (3.5 + excited * 1.8));
      }
      if ((Math.abs(x - (CX - 8)) <= 1.2 || Math.abs(x - (CX + 8)) <= 1.2) && y > 18 && y % 5 < 3) {
        lum = 0.92;
      }
      setSub(b, x, y, lum, 1);
    }
  }
  drawSegSub(b, CX, 2, CX, 7, 1, 0);
  const pulse = 0.5 + 0.5 * Math.sin(phase * 3);
  for (let r = 0; r < 2 + pulse * 2; r++) {
    maxSub(b, CX + r, 2, 1 - r * 0.2);
    maxSub(b, CX - r, 2, 1 - r * 0.2);
    maxSub(b, CX, 2 + r, 1 - r * 0.2);
    maxSub(b, CX, 2 - r, 1 - r * 0.2);
  }
  return toBrailleLines(b);
}

// 03 · Relic 2.0 Biochip (chamfered die + neural core + pin arrays)
function renderRelic(phase: number, excited: number): string[] {
  const b = makeBuf();
  const dy = Math.round(Math.sin(phase * 1.4) * 2);
  const pulse = 0.55 + 0.45 * Math.sin(phase * (3.0 + excited * 1.8));
  const x0 = 16, x1 = 56, y0 = 15 + dy, y1 = 53 + dy;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = Math.min(x - x0, x1 - x);
      const dyy = Math.min(y - y0, y1 - y);
      if (dx + dyy < 4) continue;
      let lum = 0.24;
      if (dx <= 1 || dyy <= 1 || dx + dyy <= 5) lum = 0.95;
      if (
        (Math.abs(y - (CY + dy)) <= 1 && (x < 27 || x > 45)) ||
        (Math.abs(x - CX) <= 1 && (y < 25 + dy || y > 43 + dy))
      ) {
        lum = 0.85;
      }
      if (x >= 26 && x <= 46 && y >= 24 + dy && y <= 44 + dy) {
        const coreEdge = x <= 27 || x >= 45 || y <= 25 + dy || y >= 43 + dy;
        lum = coreEdge ? 1.0 : 0.36 + pulse * 0.58;
      }
      setSub(b, x, y, lum, 1);
    }
  }
  const scan = Math.floor(phase * (5 + excited * 3)) % 6;
  for (let i = 0; i < 6; i++) {
    const px = 21 + i * 6;
    const py = 20 + dy + i * 5.6;
    const hot = i === scan ? 1.0 : 0.72;
    drawSegSub(b, px, y0 - 7, px, y0 - 1, hot, 0);
    drawSegSub(b, px, y1 + 1, px, y1 + 7, hot, 0);
    drawSegSub(b, x0 - 7, py, x0 - 1, py, hot, 0);
    drawSegSub(b, x1 + 1, py, x1 + 7, py, hot, 0);
  }
  return toBrailleLines(b);
}

// 04 · Satori Thermal Katana (curved blade + wrapped hilt + slash glint)
function renderSatori(phase: number, excited: number): string[] {
  const b = makeBuf();
  const glintPos = ((phase * (0.75 + excited * 0.45)) % 1.4) - 0.2;
  for (let i = 0; i < 60; i++) {
    const t = i / 59;
    const ang = -2.35 + t * 2.1;
    maxSub(b, CX + 3 + Math.cos(ang) * 28, CY + 4 + Math.sin(ang) * 26, Math.sin(t * Math.PI) * 0.45);
  }
  for (let i = 0; i <= 180; i++) {
    const t = i / 180;
    const x = 6 + t * 60;
    const y = 60 - t * 50 - Math.sin(t * Math.PI) * 6;
    if (t < 0.26) {
      const wrap = Math.floor(t * 48) % 2 === 0;
      drawSegSub(b, x - 1, y - 1.5, x + 1, y + 1.5, wrap ? 0.92 : 0.36, 0);
    } else if (t < 0.305) {
      drawSegSub(b, x - 4, y - 5, x + 4, y + 5, 1.0, 1);
    } else {
      const bt = (t - 0.305) / 0.695;
      const w = bt > 0.85 ? (1 - bt) / 0.15 : 1;
      const glint = Math.exp(-Math.pow((bt - glintPos) * 6, 2));
      drawSegSub(b, x, y - 1.6 * w, x + 1.6, y + 1.8 * w, Math.min(1, 0.38 + glint * 0.62), 0);
      maxSub(b, x, y - 1.8 * w, 1.0);
    }
  }
  return toBrailleLines(b);
}

// 05 · Blackwall ICE (rippling halftone firewall wave + containment rails)
function renderBlackwall(phase: number, excited: number): string[] {
  const b = makeBuf();
  const amp = 0.16 + excited * 0.08;
  for (let y = 5; y < PX_H - 5; y++) {
    for (let x = 2; x < PX_W - 2; x++) {
      const u = x / PX_W;
      const v = y / PX_H;
      const wave = Math.sin(u * 10 + phase * 2.1) * amp + Math.cos(u * 18 - phase * 1.4) * 0.06;
      const band = Math.abs(v - 0.5 - wave);
      const cell = Math.sin(x * 0.25 + phase * 2.4) * Math.cos(y * 0.32 - phase * 1.8);
      if (band < 0.085) setSub(b, x, y, 1.0 - band * 3.0);
      else if (band < 0.24) setSub(b, x, y, 0.58 + cell * 0.28 - band);
      else if (Math.sin(x * 0.55) > 0.65 && Math.sin(y * 0.55) > 0.3) setSub(b, x, y, 0.26);
    }
  }
  drawSegSub(b, 2, 2, PX_W - 3, 2, 0.95, 1);
  drawSegSub(b, 2, PX_H - 3, PX_W - 3, PX_H - 3, 0.95, 1);
  return toBrailleLines(b);
}

// 06 · Mikoshi Vault (Z-buffered shaded spinning octahedron + tilted orbit ring)
function renderMikoshi(phase: number, excited: number): string[] {
  const b = makeBuf();
  const ay = phase * (0.72 + excited * 0.35);
  const ax = 0.24;
  const scale = 26;
  const top: Vec3 = [0, -1.08, 0];
  const bot: Vec3 = [0, 1.08, 0];
  const ring: Vec3[] = [0, 1, 2, 3].map((i) => {
    const a = (i / 4) * Math.PI * 2;
    return [Math.cos(a) * 0.88, 0, Math.sin(a) * 0.88];
  });
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const c = ring[(i + 1) % 4];
    drawQuad3D(b, [top, a, c, top], ax, ay, 0, scale, 0.92, 1.0);
    drawQuad3D(b, [bot, c, a, bot], ax, ay, 0, scale, 0.66, 0.92);
  }
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2 + phase * (1.2 + excited * 0.5);
    const p = rot3([Math.cos(a) * 1.24, Math.sin(a) * 0.08, Math.sin(a) * 1.24], 0.48, 0.18, 0.24);
    const k = 4.6 / (4.6 - p[2]);
    setSub(b, CX + p[0] * scale * k, CY + p[1] * scale * k, p[2] > 0 ? 1.0 : 0.32, p[2]);
  }
  return toBrailleLines(b);
}

// 07 · Kiroshi Mk.4 Optic (halftone aperture iris blades + optical glint)
function renderKiroshi(phase: number, excited: number): string[] {
  const b = makeBuf();
  const open = 9 + Math.sin(phase * (1.7 + excited * 0.8)) * 3.8;
  for (let y = 0; y < PX_H; y++) {
    for (let x = 0; x < PX_W; x++) {
      const dx = x - CX;
      const dy = y - CY;
      const d = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      if (d >= 29 && d <= 32) {
        setSub(b, x, y, Math.abs(Math.sin(ang * 6)) > 0.3 ? 0.92 : 0.25);
      } else if (d >= open && d <= 26.5) {
        const blade = Math.sin(ang * 8 + d * 0.16 + phase * 0.8);
        const glint = Math.exp(-Math.pow((ang - (-0.8 + Math.sin(phase * 0.7) * 0.4)) * 2.2, 2));
        setSub(b, x, y, 0.26 + (blade > 0.25 ? 0.42 : 0.08) + glint * 0.48);
      } else if (d < 3.2) {
        setSub(b, x, y, 1.0);
      } else if (d < open && d > open - 1.8) {
        setSub(b, x, y, 0.96);
      }
    }
  }
  return toBrailleLines(b);
}

// 08 · Counter-Intel Radar (crisp rings + halftone sweep cone + target blips)
function renderRadar(phase: number, excited: number): string[] {
  const b = makeBuf();
  const sweep = phase * (1.9 + excited * 0.9);
  const blips: Array<[number, number]> = [[17, -10], [-19, 9], [8, 16], [-11, -13]];
  for (let y = 0; y < PX_H; y++) {
    for (let x = 0; x < PX_W; x++) {
      const dx = x - CX;
      const dy = y - CY;
      const d = Math.hypot(dx, dy);
      if (d > 32) continue;
      const ang = Math.atan2(dy, dx);
      const diff = (((sweep - ang) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (diff < 1.35 && d < 30.5) maxSub(b, x, y, (1 - diff / 1.35) * 0.92);
      if (Math.abs(d - 30.5) < 1.1) maxSub(b, x, y, 0.96);
      else if (Math.abs(d - 20) < 0.75 || Math.abs(d - 10) < 0.7) maxSub(b, x, y, 0.55);
      if ((Math.abs(dx) < 0.7 || Math.abs(dy) < 0.7) && d < 30.5) maxSub(b, x, y, 0.36);
    }
  }
  for (const [bx, by] of blips) {
    drawSegSub(b, CX + bx - 2, CY + by, CX + bx + 2, CY + by, 1, 0);
    drawSegSub(b, CX + bx, CY + by - 2, CX + bx, CY + by + 2, 1, 0);
  }
  return toBrailleLines(b);
}

// 09 · Breach Protocol Matrix (exact 36-col aligned live Arasaka hex daemon grid)
function renderBreach(phase: number, excited: number): string[] {
  const hex = ['1C', '55', 'BD', 'E9', '7A', 'FF', '0A', '9D', '3F', 'E1'];
  const speed = 1 + excited * 0.6;
  const activeR = Math.floor(phase * 1.4 * speed) % 6;
  const activeC = Math.floor(phase * 2.1 * speed) % 6;
  const inner = COLS - 2;
  const pad = (s: string) => `│${s.padEnd(inner).slice(0, inner)}│`;
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    if (r === 0) { out.push('┌' + '─'.repeat(inner) + '┐'); continue; }
    if (r === ROWS - 1) { out.push('└' + '─'.repeat(inner) + '┘'); continue; }
    if (r === 1) { out.push(pad('  ARASAKA // BREACH  [1C·55·BD]')); continue; }
    if (r === 2) { out.push('├' + '─'.repeat(inner) + '┤'); continue; }
    if (r === ROWS - 2) {
      const pct = Math.min(100, Math.floor((phase * 28 * speed) % 100));
      const filled = Math.round((pct / 100) * 19);
      const bar = '█'.repeat(filled) + '░'.repeat(19 - filled);
      out.push(pad(`  SYNC ${bar} ${String(pct).padStart(3)}%`));
      continue;
    }
    const rowIdx = Math.floor((r - 3) / 2);
    if ((r - 3) % 2 === 1) { out.push(pad('')); continue; }
    let row = '  ';
    for (let c = 0; c < 6; c++) {
      const code = hex[(rowIdx * 5 + c * 3 + Math.floor(phase * 1.1)) % hex.length];
      row += rowIdx === activeR && c === activeC ? `[${code}] ` : ` ${code}  `;
    }
    out.push(pad(row));
  }
  return out;
}

// 10 · Night City Horizon (striped halftone sun dome + Arasaka spire + perspective road)
function renderHorizon(phase: number, excited: number): string[] {
  const b = makeBuf();
  const hy = 30;
  for (let y = 4; y < hy; y++) {
    for (let x = 14; x < 58; x++) {
      const d = Math.hypot((x - CX) / 18, (y - hy) / 20);
      if (d < 1) {
        const stripe = y > 16 && y % 4 < 2;
        if (!stripe) setSub(b, x, y, 0.88 - d * 0.4);
      }
    }
  }
  for (let y = 8; y <= hy; y++) {
    const hw = y < 14 ? 3 : y < 20 ? 5 : 7;
    for (let x = CX - hw; x <= CX + hw; x++) setSub(b, x, y, 0.0, 2);
    setSub(b, CX - hw, y, 1.0, 3);
    setSub(b, CX + hw, y, 1.0, 3);
  }
  drawSegSub(b, CX, 3, CX, 8, 1.0, 0);
  drawSegSub(b, 0, hy, PX_W - 1, hy, 1.0, 1);
  for (let lane = -4; lane <= 4; lane++) {
    drawSegSub(b, CX + lane * 3, hy, CX + lane * 16, PX_H - 1, 0.72, 0);
  }
  const scroll = (phase * (0.75 + excited * 0.45)) % 1;
  for (let i = 0; i < 6; i++) {
    const d = (i + scroll) / 6;
    const y = hy + Math.pow(d, 1.75) * (PX_H - hy - 2);
    drawSegSub(b, 0, y, PX_W - 1, y, 0.35 + d * 0.65, 0);
  }
  return toBrailleLines(b);
}

// 11 · Sandevistan Spine (articulated flexing vertebrae + fast neural pulse)
function renderSandevistan(phase: number, excited: number): string[] {
  const b = makeBuf();
  const pulsePos = (phase * (2.5 + excited * 1.4)) % 1;
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const y = 7 + t * 54;
    const sway = Math.sin(t * Math.PI * 2 - phase * 2.0) * (8.5 + excited * 1.8);
    const cx = CX + sway;
    const hw = 10 - Math.abs(t - 0.5) * 6.5;
    const pulse = Math.exp(-Math.pow((t - pulsePos) * 5, 2));
    for (let dy = -2.2; dy <= 2.2; dy++) {
      for (let x = cx - hw; x <= cx + hw; x++) {
        const d = Math.abs(x - cx) / hw;
        setSub(b, x, y + dy, Math.min(1, 0.38 + (1 - d) * 0.38 + pulse * 0.5), 1);
      }
    }
    drawSegSub(b, cx - hw - 3, y, cx - hw, y, 0.95, 0);
    drawSegSub(b, cx + hw, y, cx + hw + 3, y, 0.95, 0);
    if (i > 0) {
      const tp = (i - 1) / 8;
      const yp = 7 + tp * 54;
      const xp = CX + Math.sin(tp * Math.PI * 2 - phase * 2.0) * (8.5 + excited * 1.8);
      drawSegSub(b, xp, yp, cx, y, 0.85, 1);
    }
  }
  return toBrailleLines(b);
}

// 12 · Orbital Sat-L1 (3D satellite + solar wings + pulsing laser downlink)
function renderSatellite(phase: number, excited: number): string[] {
  const b = makeBuf();
  const ay = Math.sin(phase * 0.65) * 0.52;
  const ax = 0.48;
  const scale = 25;
  drawQuad3D(b, [[-0.26, -0.26, 0.26], [0.26, -0.26, 0.26], [0.26, 0.26, 0.26], [-0.26, 0.26, 0.26]], ax, ay, 0.14, scale, 0.96, 1.0);
  drawQuad3D(b, [[-0.26, -0.26, -0.26], [0.26, -0.26, -0.26], [0.26, 0.26, -0.26], [-0.26, 0.26, -0.26]], ax, ay, 0.14, scale, 0.55, 0.8);
  drawQuad3D(b, [[-0.26, -0.26, -0.26], [0.26, -0.26, -0.26], [0.26, -0.26, 0.26], [-0.26, -0.26, 0.26]], ax, ay, 0.14, scale, 0.88, 1.0);
  drawQuad3D(b, [[-1.34, 0, -0.22], [-0.40, 0, -0.22], [-0.40, 0, 0.22], [-1.34, 0, 0.22]], ax, ay, 0.14, scale, 0.66, 0.98);
  drawQuad3D(b, [[0.40, 0, -0.22], [1.34, 0, -0.22], [1.34, 0, 0.22], [0.40, 0, 0.22]], ax, ay, 0.14, scale, 0.66, 0.98);
  const p = Math.floor(phase * (6 + excited * 4)) % 6;
  for (let y = 39; y < PX_H - 4; y++) {
    maxSub(b, CX, y, (y + p) % 6 < 3 ? 1.0 : 0.35);
  }
  drawSegSub(b, CX - 3, PX_H - 7, CX, PX_H - 3, 1.0, 0);
  drawSegSub(b, CX + 3, PX_H - 7, CX, PX_H - 3, 1.0, 0);
  for (let x = 6; x < PX_W - 6; x++) {
    const d = (x - CX) / 30;
    maxSub(b, x, PX_H - 2 - (1 - d * d) * 6, 0.42);
  }
  return toBrailleLines(b);
}

export const ARASAKA_SCULPTURES: readonly SculptureSpec[] = [
  { id: 'arasaka-mon-3d', title: 'ARASAKA MON', formula: 'OFFICIAL MON', render: renderMon },
  { id: 'arasaka-tower-3d', title: 'ARASAKA TOWER', formula: 'CORPO HQ', render: renderTower },
  { id: 'relic-chip-3d', title: 'RELIC 2.0', formula: 'BIOCHIP', render: renderRelic },
  { id: 'satori-katana-3d', title: 'SATORI BLADE', formula: 'KATANA', render: renderSatori },
  { id: 'blackwall-mesh', title: 'BLACKWALL ICE', formula: 'BARRIER', render: renderBlackwall },
  { id: 'mikoshi-core', title: 'MIKOSHI VAULT', formula: '3D CORE', render: renderMikoshi },
  { id: 'kiroshi-iris', title: 'KIROSHI MK.4', formula: 'OPTIC IRIS', render: renderKiroshi },
  { id: 'tactical-radar', title: 'COUNTER-INTEL', formula: 'RADAR', render: renderRadar },
  { id: 'breach-deck', title: 'BREACH DECK', formula: 'HEX GRID', render: renderBreach },
  { id: 'night-city-grid', title: 'NIGHT CITY', formula: 'HORIZON', render: renderHorizon },
  { id: 'sandevistan-spine', title: 'SANDEVISTAN', formula: 'SPINE', render: renderSandevistan },
  { id: 'arasaka-orbital-3d', title: 'ORBITAL SAT-L1', formula: 'DOWNLINK', render: renderSatellite },
];
