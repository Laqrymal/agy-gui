/* ==========================================================================
   ARASAKA // 12 Remade Shaded Block & ASCII Tactical Animations
   Dense luminance-shaded block ramp (` ·░▒▓█`) + crisp structural glyphs
   matching the exact 36×17 SculptureSpec contract of PhysicsSculpture.
   ========================================================================== */

import { COLS, ROWS, type SculptureSpec } from './physicsSculptures';

const RAMP_BLOCK = ' ·░▒▓█';
const ASPECT = 0.52;

interface CellGrid {
  lum: Float32Array;
  z: Float32Array;
  ch: string[];
}

function makeGrid(): CellGrid {
  return {
    lum: new Float32Array(COLS * ROWS),
    z: new Float32Array(COLS * ROWS).fill(-1e9),
    ch: new Array<string>(COLS * ROWS).fill(''),
  };
}

function setPx(g: CellGrid, x: number, y: number, lum: number, z = 0, ch = ''): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= COLS || iy < 0 || iy >= ROWS) return;
  const idx = iy * COLS + ix;
  if (z >= g.z[idx]) {
    g.z[idx] = z;
    g.lum[idx] = Math.max(0, Math.min(1, lum));
    g.ch[idx] = ch;
  }
}

function addLum(g: CellGrid, x: number, y: number, lum: number, ch = ''): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= COLS || iy < 0 || iy >= ROWS) return;
  const idx = iy * COLS + ix;
  if (lum > g.lum[idx]) {
    g.lum[idx] = Math.min(1, lum);
    if (ch) g.ch[idx] = ch;
  }
}

function toLines(g: CellGrid, ramp = RAMP_BLOCK): string[] {
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    let row = '';
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      if (g.ch[idx]) {
        row += g.ch[idx];
      } else {
        const v = g.lum[idx];
        if (v <= 0.04) {
          row += ' ';
        } else {
          const ri = Math.min(ramp.length - 1, Math.max(1, Math.floor(v * ramp.length)));
          row += ramp[ri];
        }
      }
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

function drawSegLum(g: CellGrid, x0: number, y0: number, x1: number, y1: number, lum: number, ch = ''): void {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    addLum(g, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, lum, ch);
  }
}

function drawFilledQuad3D(
  g: CellGrid,
  verts: [Vec3, Vec3, Vec3, Vec3],
  ax: number,
  ay: number,
  az: number,
  scale: number,
  lumBase: number,
  light: Vec3 = [-0.35, -0.55, 0.76],
  edgeBoost = 0.24,
): void {
  const t = verts.map((v) => rot3(v, ax, ay, az));
  const ux = t[1][0] - t[0][0], uy = t[1][1] - t[0][1], uz = t[1][2] - t[0][2];
  const vx = t[3][0] - t[0][0], vy = t[3][1] - t[0][1], vz = t[3][2] - t[0][2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const ll = Math.hypot(light[0], light[1], light[2]) || 1;
  let dot = (nx * light[0] + ny * light[1] + nz * light[2]) / ll;
  if (nz < 0) dot = -dot * 0.5;
  const shade = Math.max(0.20, Math.min(0.95, lumBase * (0.42 + 0.58 * Math.max(0, dot))));

  const samples = 34;
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    for (let j = 0; j <= samples; j++) {
      const v = j / samples;
      const px = (1 - u) * (1 - v) * t[0][0] + u * (1 - v) * t[1][0] + u * v * t[2][0] + (1 - u) * v * t[3][0];
      const py = (1 - u) * (1 - v) * t[0][1] + u * (1 - v) * t[1][1] + u * v * t[2][1] + (1 - u) * v * t[3][1];
      const pz = (1 - u) * (1 - v) * t[0][2] + u * (1 - v) * t[1][2] + u * v * t[2][2] + (1 - u) * v * t[3][2];
      const k = 4.5 / (4.5 - pz);
      const sx = COLS / 2 + px * scale * k;
      const sy = ROWS / 2 + py * scale * k * ASPECT;
      const edge = u < 0.06 || u > 0.94 || v < 0.06 || v > 0.94;
      setPx(g, sx, sy, edge ? Math.min(1, shade + edgeBoost) : shade, pz);
    }
  }
}

// 01 · Arasaka Mon (bold 3D extruded crest + segmented broken arc halo)
function renderMon(phase: number, excited: number): string[] {
  const g = makeGrid();
  const ay = Math.sin(phase * 0.85) * 0.42;
  const ax = Math.sin(phase * 0.5) * 0.12;
  for (let a = 0; a < 48; a++) {
    const ang = (a / 48) * Math.PI * 2 + phase * (0.22 + excited * 0.18);
    if (Math.sin(ang * 2 + 0.5) > 0.72) continue;
    const rx = COLS / 2 + Math.cos(ang) * 14.8;
    const ry = ROWS / 2 + Math.sin(ang) * 14.8 * ASPECT;
    addLum(g, rx, ry, a % 8 === 0 ? 0.65 + excited * 0.2 : 0.26 + excited * 0.12);
  }
  const discs: Array<[number, number, number]> = [
    [0, -0.58, 0.30],
    [-0.64, -0.05, 0.27],
    [0.64, -0.05, 0.27],
  ];
  const scale = 12.2;
  for (let y = -1.0; y <= 0.96; y += 0.04) {
    for (let x = -1.05; x <= 1.05; x += 0.04) {
      let inside = false;
      let shade = 0;
      for (const [cx, cy, r] of discs) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= r) {
          inside = true;
          shade = Math.max(shade, 0.44 + 0.56 * (1 - (d / r) * 0.68));
        }
      }
      if (Math.abs(x) <= 0.12 && y >= -0.34 && y <= 0.86) {
        inside = true;
        shade = Math.max(shade, 0.90 - Math.abs(x) * 2.0);
      }
      if (
        y >= -0.06 &&
        y <= 0.36 &&
        Math.abs((y - 0.30) - Math.abs(x) * -0.52) < 0.105 &&
        Math.abs(x) <= 0.58
      ) {
        inside = true;
        shade = Math.max(shade, 0.86);
      }
      if (Math.abs(x) <= 0.52 && y >= 0.74 && y <= 0.90) {
        inside = true;
        shade = Math.max(shade, 0.95);
      }
      if (!inside) continue;
      for (const z of [-0.09, 0, 0.09]) {
        const p = rot3([x, y, z], ax, ay, 0);
        const k = 4.6 / (4.6 - p[2]);
        setPx(
          g,
          COLS / 2 + p[0] * scale * k,
          ROWS / 2 + p[1] * scale * k * ASPECT,
          z > 0 ? Math.min(1, shade + excited * 0.1) : shade * 0.5,
          p[2],
        );
      }
    }
  }
  return toLines(g);
}

// 02 · Arasaka Tower (monumental brutalist HQ + pulsing core strips + night rain)
function renderTower(phase: number, excited: number): string[] {
  const g = makeGrid();
  for (let i = 0; i < 16; i++) {
    const rx = (i * 7 + Math.floor(phase * 3)) % COLS;
    const ry = (i * 5 + phase * (10 + excited * 4)) % ROWS;
    addLum(g, rx, ry, 0.16, '│');
  }
  for (let c = 2; c < 11; c++) {
    const h = 3 + ((c * 3) % 4);
    for (let r = ROWS - h; r < ROWS; r++) addLum(g, c, r, 0.18);
  }
  for (let c = 25; c < 34; c++) {
    const h = 2 + ((c * 5) % 5);
    for (let r = ROWS - h; r < ROWS; r++) addLum(g, c, r, 0.18);
  }
  for (let c = 0; c < COLS; c++) addLum(g, c, ROWS - 1, 0.5, '▀');
  const pulse = 0.5 + 0.5 * Math.sin(phase * 2.4);
  for (let r = 1; r < ROWS - 1; r++) {
    const hw = r === 1 ? 1 : r <= 3 ? 3 : r <= 7 ? 5 : r <= 11 ? 6.5 : 8.5;
    for (let c = Math.round(COLS / 2 - hw); c <= Math.round(COLS / 2 + hw); c++) {
      const dist = Math.abs(c - COLS / 2) / Math.max(1, hw);
      let lum = 0.34 + 0.24 * (1 - dist);
      if (dist > 0.84) lum = 0.72;
      if (Math.abs(c - COLS / 2) < 1.1 && r >= 3) {
        lum = 0.82 + 0.18 * Math.sin(r * 0.9 - phase * (3 + excited * 1.6));
      }
      if (r === 3 || r === 7 || r === 11) lum = 0.92;
      if (
        (Math.abs(c - (COLS / 2 - 4)) < 0.6 || Math.abs(c - (COLS / 2 + 4)) < 0.6) &&
        r >= 5 &&
        r % 2 === 0
      ) {
        lum = 0.88;
      }
      addLum(g, c, r, lum);
    }
  }
  setPx(g, 18, 0, 0.7 + pulse * 0.3, 1, pulse > 0.5 ? '✦' : '│');
  addLum(g, 15, 2, 0.95);
  addLum(g, 16, 2, 0.95);
  addLum(g, 20, 2, 0.95);
  addLum(g, 21, 2, 0.95);
  return toLines(g);
}

// 03 · Relic 2.0 Biochip (beveled chip body + pulsing core die + contact pins)
function renderRelic(phase: number, excited: number): string[] {
  const g = makeGrid();
  const pulse = 0.58 + 0.42 * Math.sin(phase * (3.0 + excited * 1.8));
  const floatY = Math.round(Math.sin(phase * 1.4) * 0.6);
  const cx = 18;
  const cy = 8 + floatY;

  for (let r = cy - 4; r <= cy + 4; r++) {
    for (let c = cx - 9; c <= cx + 9; c++) {
      const dr = Math.abs(r - cy);
      const dc = Math.abs(c - cx);
      if (dr === 4 && dc === 9) continue;
      if (r === cy + 4) {
        addLum(g, c, r, 0.42);
      } else if (dr === 4 || dc === 9) {
        addLum(g, c, r, 0.88);
      } else if (dr <= 2 && dc <= 4) {
        const dieEdge = dr === 2 || dc === 4;
        addLum(g, c, r, dieEdge ? 0.96 : 0.46 + pulse * 0.46);
      } else {
        const trace = (r === cy && dc > 4 && dc < 9) || (c === cx && dr > 2 && dr < 4);
        addLum(g, c, r, trace ? 0.82 : 0.22);
      }
    }
  }
  for (let c = cx - 8; c <= cx + 8; c++) addLum(g, c, cy + 5, 0.32, '▀');

  const scanPin = Math.floor(phase * (4 + excited * 3)) % 7;
  for (let i = -3; i <= 3; i++) {
    const px = cx + i * 2;
    const hot = i + 3 === scanPin ? 1.0 : 0.68;
    addLum(g, px, cy - 5, hot, '║');
    addLum(g, px, cy - 6, hot * 0.72, '╵');
    addLum(g, px, cy + 6, hot * 0.85, '╷');
  }
  for (let j = -2; j <= 2; j += 2) {
    addLum(g, cx - 10, cy + j, 0.72, '═');
    addLum(g, cx - 11, cy + j, 0.45, '─');
    addLum(g, cx + 10, cy + j, 0.72, '═');
    addLum(g, cx + 11, cy + j, 0.45, '─');
  }
  addLum(g, cx - 7, cy - 3, 0.95, '▪');
  addLum(g, cx + 7, cy - 3, 0.95, '▪');
  addLum(g, cx - 7, cy + 3, 0.95, '▪');
  addLum(g, cx + 7, cy + 3, 0.95, '▪');
  return toLines(g);
}

// 04 · Satori Thermal Katana (curved blade + ornate tsuba + sweeping thermal sheen)
function renderSatori(phase: number, excited: number): string[] {
  const g = makeGrid();
  const glintPos = ((phase * (0.78 + excited * 0.45)) % 1.5) - 0.25;
  for (let i = 0; i < 32; i++) {
    const t = i / 31;
    const ang = -2.35 + t * 2.05;
    const rx = COLS / 2 + 2 + Math.cos(ang) * 14;
    const ry = ROWS / 2 + 1 + Math.sin(ang) * 14 * ASPECT;
    addLum(g, rx, ry, Math.sin(t * Math.PI) * (0.32 + excited * 0.16), '·');
  }
  for (let i = 0; i <= 90; i++) {
    const t = i / 90;
    const cx = 3 + t * 30;
    const cy = 14.5 - t * 12.2 - Math.sin(t * Math.PI) * 1.15;
    if (t < 0.26) {
      const wrap = Math.floor(t * 36) % 2 === 0;
      addLum(g, cx, cy, wrap ? 0.78 : 0.36);
      addLum(g, cx + 0.5, cy + 0.8, wrap ? 0.42 : 0.72);
    } else if (t < 0.305) {
      for (let d = -2.3; d <= 2.3; d += 0.35) {
        addLum(g, cx + d * 0.62, cy + d * 0.82, 0.98);
      }
    } else {
      const bt = (t - 0.305) / 0.695;
      const taper = bt > 0.86 ? (1 - bt) / 0.14 : 1;
      const glint = Math.exp(-Math.pow((bt - glintPos) * 6.5, 2));
      addLum(g, cx, cy - 0.35 * taper, Math.min(1, 0.90 + glint * 0.4));
      if (taper > 0.28) addLum(g, cx + 0.45, cy + 0.48 * taper, Math.min(1, 0.48 + glint * 0.52));
      if (bt > 0.94) addLum(g, cx + 0.6, cy - 0.4, 1.0, '▸');
    }
  }
  return toLines(g);
}

// 05 · Blackwall ICE (dense pulsing crimson firewall with rippling breach rift)
function renderBlackwall(phase: number, excited: number): string[] {
  const g = makeGrid();
  const amp = 0.15 + excited * 0.08;
  for (let r = 1; r < ROWS - 1; r++) {
    for (let c = 1; c < COLS - 1; c++) {
      const u = c / COLS;
      const v = r / ROWS;
      const wave = Math.sin(u * 9.5 + phase * 2.0) * amp + Math.cos(u * 17 - phase * 1.4) * 0.06;
      const band = Math.abs(v - 0.5 - wave);
      const cell = Math.sin(c * 0.8 + Math.floor(phase * 3)) * Math.cos(r * 1.3 - phase * 1.8);
      if (band < 0.095) addLum(g, c, r, 0.98 - band * 3.8);
      else if (band < 0.25) addLum(g, c, r, 0.56 + cell * 0.22 - band);
      else if ((c + Math.floor(phase * 2)) % 3 === 0 && r % 2 === 0) {
        addLum(g, c, r, 0.20 + Math.max(0, cell * 0.2) + excited * 0.08);
      }
    }
  }
  for (let c = 1; c < COLS - 1; c++) {
    addLum(g, c, 0, c % 4 === 0 ? 0.92 : 0.46, '═');
    addLum(g, c, ROWS - 1, c % 4 === 0 ? 0.92 : 0.46, '═');
  }
  return toLines(g);
}

// 06 · Mikoshi Vault (spinning 3D shaded octahedron core + angled orbit ring)
function renderMikoshi(phase: number, excited: number): string[] {
  const g = makeGrid();
  const ay = phase * (0.72 + excited * 0.35);
  const ax = 0.24;
  const scale = 12.2;
  const top: Vec3 = [0, -1.06, 0];
  const bot: Vec3 = [0, 1.06, 0];
  const ring: Vec3[] = [0, 1, 2, 3].map((i) => {
    const a = (i / 4) * Math.PI * 2;
    return [Math.cos(a) * 0.86, 0, Math.sin(a) * 0.86];
  });
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    drawFilledQuad3D(g, [top, a, b, top], ax, ay, 0, scale, 0.90, [-0.4, -0.5, 0.76], 0.20);
    drawFilledQuad3D(g, [bot, b, a, bot], ax, ay, 0, scale, 0.64, [-0.4, -0.5, 0.76], 0.16);
  }
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2 + phase * (1.3 + excited * 0.5);
    const p = rot3([Math.cos(a) * 1.24, Math.sin(a) * 0.1, Math.sin(a) * 1.24], 0.48, 0.18, 0.24);
    const k = 4.5 / (4.5 - p[2]);
    setPx(
      g,
      COLS / 2 + p[0] * scale * k,
      ROWS / 2 + p[1] * scale * k * ASPECT,
      p[2] > 0 ? 0.95 : 0.28,
      p[2],
    );
  }
  return toLines(g);
}

// 07 · Kiroshi Mk.4 Optic (mechanical iris blades opening & closing + glint)
function renderKiroshi(phase: number, excited: number): string[] {
  const g = makeGrid();
  const cx = COLS / 2;
  const cy = ROWS / 2;
  const open = 4.0 + Math.sin(phase * (1.8 + excited * 0.8)) * 1.7;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const dx = c - cx;
      const dy = (r - cy) / ASPECT;
      const d = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      if (d > 14.3 && d < 15.5) {
        addLum(g, c, r, Math.abs(Math.sin(ang * 6)) > 0.35 ? 0.78 : 0.30);
      } else if (d >= open && d <= 13.0) {
        const blade = Math.sin(ang * 8 + d * 0.28 + phase * 0.8);
        const glint = Math.exp(-Math.pow((ang - (-0.8 + Math.sin(phase * 0.7) * 0.4)) * 2.5, 2));
        addLum(g, c, r, 0.32 + (blade > 0.4 ? 0.36 : 0.08) + glint * 0.42);
      } else if (d < 1.5) {
        addLum(g, c, r, 0.98);
      } else if (d < open && d > open - 1.05) {
        addLum(g, c, r, 0.88);
      }
    }
  }
  addLum(g, 18, 0, 0.95, '▼');
  addLum(g, 18, ROWS - 1, 0.95, '▲');
  addLum(g, 1, 8, 0.95, '►');
  addLum(g, COLS - 2, 8, 0.95, '◄');
  return toLines(g);
}

// 08 · Counter-Intel Radar (smooth fading sweep wedge + target blips)
function renderRadar(phase: number, excited: number): string[] {
  const g = makeGrid();
  const cx = COLS / 2;
  const cy = ROWS / 2;
  const sweep = phase * (1.9 + excited * 0.9);
  const blips: Array<[number, number]> = [[8.2, -4.5], [-9.2, 4.2], [4.0, 7.6], [-5.2, -6.4]];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const dx = c - cx;
      const dy = (r - cy) / ASPECT;
      const d = Math.hypot(dx, dy);
      if (d > 15.2) continue;
      const ang = Math.atan2(dy, dx);
      const diff = (((sweep - ang) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (diff < 1.25 && d < 14.3) addLum(g, c, r, (1 - diff / 1.25) * 0.82);
      if (Math.abs(d - 14.6) < 0.62) addLum(g, c, r, 0.68);
      else if (Math.abs(d - 9.6) < 0.48 || Math.abs(d - 4.8) < 0.44) addLum(g, c, r, 0.30);
      if ((Math.abs(dx) < 0.45 || Math.abs(dy) < 0.55) && d < 14.4) addLum(g, c, r, 0.24);
    }
  }
  for (const [bx, by] of blips) {
    const ba = Math.atan2(by, bx);
    const diff = (((sweep - ba) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const hot = Math.max(0.45, 1 - diff / 3.5);
    addLum(g, cx + bx, cy + by * ASPECT, hot, hot > 0.75 ? '◈' : '◆');
  }
  return toLines(g);
}

// 09 · Breach Protocol Matrix (exact 36-col aligned Arasaka hex daemon grid)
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

// 10 · Night City Horizon (Arasaka skyline + glowing sun dome + crisp scrolling grid)
function renderHorizon(phase: number, excited: number): string[] {
  const g = makeGrid();
  const hy = 8;
  for (let r = 1; r < hy; r++) {
    for (let c = 6; c < 30; c++) {
      const dx = (c - 18) / 9.2;
      const dy = (r - 8) / (6.8 * ASPECT);
      const d = Math.hypot(dx, dy);
      if (d < 1) {
        const stripe = r >= 4 && r % 2 === 0 ? 0.22 : 0.78 - d * 0.34;
        addLum(g, c, r, stripe);
      }
    }
  }
  for (let r = 2; r <= hy; r++) {
    const hw = r < 4 ? 1 : r < 6 ? 2 : 3;
    for (let c = 18 - hw; c <= 18 + hw; c++) setPx(g, c, r, 0.04, 2, ' ');
    setPx(g, 18 - hw, r, 0.88, 2, '│');
    setPx(g, 18 + hw, r, 0.88, 2, '│');
  }
  setPx(g, 18, 1, 1.0, 3, '✦');
  for (let c = 3; c < 9; c++) for (let r = 6; r < hy; r++) setPx(g, c, r, 0.08, 2, '▓');
  for (let c = 27; c < 33; c++) for (let r = 5; r < hy; r++) setPx(g, c, r, 0.08, 2, '▓');
  for (let c = 0; c < COLS; c++) addLum(g, c, hy, 0.96, '━');
  const scroll = (phase * (0.75 + excited * 0.45)) % 1;
  for (let i = 0; i < 5; i++) {
    const d = (i + scroll) / 5;
    const ry = hy + 1 + Math.floor(Math.pow(d, 1.75) * (ROWS - hy - 1.5));
    for (let c = 0; c < COLS; c++) addLum(g, c, ry, 0.38 + d * 0.56, d > 0.55 ? '━' : '─');
  }
  for (let lane = -3; lane <= 3; lane++) {
    drawSegLum(g, 18 + lane * 1.6, hy + 1, 18 + lane * 7.2, ROWS - 1, 0.68, lane === 0 ? '│' : '·');
  }
  return toLines(g);
}

// 11 · Sandevistan Spine (flexing articulated vertebrae + fast neural pulse)
function renderSandevistan(phase: number, excited: number): string[] {
  const g = makeGrid();
  const pulsePos = (phase * (2.8 + excited * 1.4)) % 1;
  for (let r = 1; r < ROWS - 1; r++) {
    const t = r / (ROWS - 1);
    const sway = Math.sin(t * Math.PI * 2 - phase * 2.0) * (3.6 + excited * 0.8);
    const cx = COLS / 2 + sway;
    const hw = 4.4 - Math.abs(t - 0.5) * 3.0;
    const pulse = Math.exp(-Math.pow((t - pulsePos) * 5, 2));
    const isPlate = r % 2 === 1;
    for (let c = Math.round(cx - hw); c <= Math.round(cx + hw); c++) {
      const dist = Math.abs(c - cx) / Math.max(1, hw);
      const lum = isPlate
        ? Math.min(1, 0.45 + 0.35 * (1 - dist) + pulse * 0.55)
        : Math.min(1, 0.22 + (dist < 0.35 ? 0.52 : 0) + pulse * 0.35);
      addLum(g, c, r, lum);
    }
    if (isPlate) {
      addLum(g, cx - hw - 1, r, 0.78 + pulse * 0.22, '◄');
      addLum(g, cx + hw + 1, r, 0.78 + pulse * 0.22, '►');
    }
  }
  return toLines(g);
}

// 12 · Orbital Sat-L1 (rotating 3D defense satellite + solar wings + laser downlink)
function renderSatellite(phase: number, excited: number): string[] {
  const g = makeGrid();
  const ay = Math.sin(phase * 0.65) * 0.55;
  const ax = 0.52;
  const scale = 12.2;
  drawFilledQuad3D(g, [[-0.26, -0.26, 0.26], [0.26, -0.26, 0.26], [0.26, 0.26, 0.26], [-0.26, 0.26, 0.26]], ax, ay, 0.14, scale, 0.94);
  drawFilledQuad3D(g, [[-0.26, -0.26, -0.26], [0.26, -0.26, -0.26], [0.26, 0.26, -0.26], [-0.26, 0.26, -0.26]], ax, ay, 0.14, scale, 0.52);
  drawFilledQuad3D(g, [[-0.26, -0.26, -0.26], [0.26, -0.26, -0.26], [0.26, -0.26, 0.26], [-0.26, -0.26, 0.26]], ax, ay, 0.14, scale, 0.85);
  drawFilledQuad3D(g, [[-1.36, 0, -0.20], [-0.42, 0, -0.20], [-0.42, 0, 0.20], [-1.36, 0, 0.20]], ax, ay, 0.14, scale, 0.72, [-0.35, -0.55, 0.76], 0.28);
  drawFilledQuad3D(g, [[0.42, 0, -0.20], [1.36, 0, -0.20], [1.36, 0, 0.20], [0.42, 0, 0.20]], ax, ay, 0.14, scale, 0.72, [-0.35, -0.55, 0.76], 0.28);
  for (const s of [-0.34, 0.34]) {
    const p = rot3([s, 0, 0], ax, ay, 0.14);
    const k = 4.5 / (4.5 - p[2]);
    setPx(g, COLS / 2 + p[0] * scale * k, ROWS / 2 + p[1] * scale * k * ASPECT, 0.9, p[2], '═');
  }
  const bPulse = Math.floor(phase * (5 + excited * 4)) % 4;
  for (let r = 10; r < ROWS - 1; r++) {
    addLum(g, COLS / 2, r, (r + bPulse) % 2 === 0 ? 0.90 : 0.34, '│');
  }
  addLum(g, COLS / 2, ROWS - 1, 0.98, '▼');
  for (let c = 4; c < COLS - 4; c++) {
    const d = (c - 18) / 14;
    addLum(g, c, ROWS - 1 - Math.round((1 - d * d) * 1.4), 0.24, '─');
  }
  return toLines(g);
}

export const ARASAKA_SCULPTURES: readonly SculptureSpec[] = [
  { id: 'arasaka-mon-3d', title: 'ARASAKA MON', formula: 'SHADED 3D', render: renderMon },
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
