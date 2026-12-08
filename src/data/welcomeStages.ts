export const STAGE_COLS = 68;
export const STAGE_ROWS = 13;

export type CellTone = 'dim' | 'amber' | 'cyan';

export interface StageLine {
  segments: Array<{ text: string; tone: CellTone }>;
}

export interface WelcomeStage {
  id: string;
  render: (tick: number) => StageLine[];
}

function makeCanvas(): { grid: string[][]; tones: CellTone[][] } {
  return {
    grid: Array.from({ length: STAGE_ROWS }, () => new Array<string>(STAGE_COLS).fill(' ')),
    tones: Array.from({ length: STAGE_ROWS }, () => new Array<CellTone>(STAGE_COLS).fill('dim')),
  };
}

function packLine(chars: string[], tones: CellTone[]): StageLine {
  const segments: Array<{ text: string; tone: CellTone }> = [];
  let curTone = tones[0] ?? 'dim';
  let curText = '';
  for (let i = 0; i < chars.length; i++) {
    if (tones[i] === curTone) {
      curText += chars[i];
    } else {
      if (curText) segments.push({ text: curText, tone: curTone });
      curTone = tones[i];
      curText = chars[i];
    }
  }
  if (curText) segments.push({ text: curText, tone: curTone });
  return { segments };
}

function packCanvas(grid: string[][], tones: CellTone[][]): StageLine[] {
  return grid.map((row, r) => packLine(row, tones[r]));
}

function plot(
  grid: string[][],
  tones: CellTone[][],
  col: number,
  row: number,
  ch: string,
  tone: CellTone
): void {
  const c = Math.round(col);
  const r = Math.round(row);
  if (r < 0 || r >= STAGE_ROWS || c < 0 || c >= STAGE_COLS) return;
  grid[r][c] = ch;
  tones[r][c] = tone;
}

// 01 · Official Antigravity Levitation Well
function archSignedField(nx: number, ny: number): number {
  const ax = Math.abs(nx);
  if (ax > 1.06 || ny < -0.05 || ny > 1.06) return 1;
  const outerY = 0.04 + 0.92 * Math.pow(Math.min(1, ax / 0.95), 1.72);
  const innerY = 0.56 + 0.44 * Math.pow(Math.min(1, ax / 0.74), 1.65);
  if (ny > 0.96) return (ny - 0.96) * 6;
  if (ny < outerY) return outerY - ny;
  if (ax < 0.74 && ny > innerY) return ny - innerY;
  const dOuter = ny - outerY;
  const dInner = ax < 0.74 ? innerY - ny : 0.25;
  return -Math.min(dOuter, dInner);
}

function renderLevitationWell(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const phase = tick * 0.14;
  const lift = Math.sin(phase) * 0.025;
  const scanRow = 8;

  for (let r = 0; r < STAGE_ROWS; r++) {
    const ny = r / (STAGE_ROWS - 1) + lift;
    for (let c = 0; c < STAGE_COLS; c++) {
      if (r % 3 === 1 && c % 6 === 2) {
        grid[r][c] = '·';
        tones[r][c] = 'dim';
      }
      if (r === STAGE_ROWS - 1 && c >= 14 && c <= STAGE_COLS - 15 && c % 3 === 0) {
        grid[r][c] = '╌';
        tones[r][c] = 'dim';
      }
      const nx = (c - (STAGE_COLS - 1) / 2) / 16.5;
      const sd = archSignedField(nx, ny);
      if (sd <= 0) {
        const val = -sd + Math.sin(phase * 1.4 - ny * 4.5 + nx * 1.6) * 0.03;
        if (val > 0.13) {
          grid[r][c] = '▓';
          tones[r][c] = nx > 0.36 ? 'cyan' : 'amber';
        } else if (val > 0.055) {
          grid[r][c] = '▒';
          tones[r][c] = nx > 0.28 ? 'cyan' : 'amber';
        } else {
          grid[r][c] = '░';
          tones[r][c] = nx > 0.24 ? 'cyan' : 'dim';
        }
      } else if (sd < 0.035 && Math.abs(nx) < 1.0) {
        grid[r][c] = '·';
        tones[r][c] = nx > 0.3 ? 'cyan' : 'dim';
      }
      if (r >= 7 && r <= 11 && Math.abs(nx) < 0.42 && sd > 0.05) {
        const colIdx = Math.round(c - (STAGE_COLS - 1) / 2);
        if (colIdx === 0 || Math.abs(colIdx) === 4) {
          const sp = (r * 2 + Math.floor(tick * 0.45) + Math.abs(colIdx)) % 7;
          if (sp === 0) {
            grid[r][c] = colIdx === 0 ? '˙' : '·';
            tones[r][c] = colIdx === 0 ? 'cyan' : 'amber';
          } else if (sp === 3) {
            grid[r][c] = '·';
            tones[r][c] = 'dim';
          }
        }
      }
      if (r === scanRow && c >= 6 && c <= STAGE_COLS - 7) {
        if (c === 6 || c === STAGE_COLS - 7) {
          grid[r][c] = '│';
          tones[r][c] = 'cyan';
        } else if (sd <= 0.015 && sd >= -0.055) {
          grid[r][c] = '◈';
          tones[r][c] = 'cyan';
        } else if (sd > 0.015) {
          grid[r][c] = '─';
          tones[r][c] = 'cyan';
        }
      }
    }
  }
  return packCanvas(grid, tones);
}

// 02 · Harmonic Horizon
function renderHarmonicHorizon(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const t = tick * 0.12;
  const midR = (STAGE_ROWS - 1) / 2;
  for (let r = 0; r < STAGE_ROWS; r++) {
    const dy = (r - midR) / midR;
    for (let c = 0; c < STAGE_COLS; c++) {
      const x = (c / (STAGE_COLS - 1)) * Math.PI * 2;
      const env = Math.sin((c / (STAGE_COLS - 1)) * Math.PI);
      const w1 = Math.sin(x * 1.5 - t) * 0.52 * env;
      const w2 = Math.sin(x * 2.5 + t * 0.72) * 0.32 * env;
      const ySum = w1 + w2;
      const dist = Math.abs(dy - ySum);
      if (r === Math.round(midR) && c % 4 === 0) {
        grid[r][c] = '·';
        tones[r][c] = 'dim';
      }
      if (dist < 0.13) {
        grid[r][c] = Math.abs(ySum) > 0.42 ? '═' : '─';
        tones[r][c] = c > STAGE_COLS * 0.62 ? 'cyan' : 'amber';
      } else if (dist < 0.28) {
        grid[r][c] = '·';
        tones[r][c] = c > STAGE_COLS * 0.62 ? 'cyan' : 'dim';
      } else if (Math.abs(dy - w2 * 1.25) < 0.12) {
        grid[r][c] = '╌';
        tones[r][c] = 'dim';
      }
    }
  }
  return packCanvas(grid, tones);
}

// 03 · Geodesic Meridian
function renderMeridianField(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const rot = tick * 0.08;
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const rx = 20;
  const ry = 5.2;

  for (const [sx, sy] of [[5, 2], [11, 9], [16, 1], [52, 2], [60, 4], [58, 10], [9, 6], [62, 8]]) {
    grid[sy][sx] = (sx + sy) % 3 === 0 ? '+' : '·';
  }
  for (let c = Math.round(cx - rx - 4); c <= Math.round(cx + rx + 4); c += 2) {
    plot(grid, tones, c, cy, '╌', 'dim');
  }
  for (let m = 0; m < 4; m++) {
    const lon = rot + (m * Math.PI) / 4;
    const cosL = Math.cos(lon);
    const sinL = Math.sin(lon);
    for (let s = 0; s <= 40; s++) {
      const lat = -Math.PI / 2 + (s / 40) * Math.PI;
      const x3 = Math.cos(lat) * cosL;
      const z3 = Math.cos(lat) * sinL;
      const y3 = Math.sin(lat);
      const col = Math.round(cx + x3 * rx);
      const row = Math.round(cy + y3 * ry);
      if (row < 0 || row >= STAGE_ROWS || col < 0 || col >= STAGE_COLS) continue;
      if (z3 >= -0.05) {
        grid[row][col] = z3 > 0.55 ? '◦' : '·';
        tones[row][col] = m === 0 ? 'cyan' : z3 > 0.45 ? 'amber' : 'dim';
      } else if (grid[row][col] === ' ') {
        grid[row][col] = '.';
      }
    }
  }
  for (let a = 0; a < 48; a++) {
    const theta = (a / 48) * Math.PI * 2;
    plot(
      grid,
      tones,
      cx + Math.cos(theta) * rx,
      cy + Math.sin(theta) * ry,
      Math.abs(Math.sin(theta)) < 0.25 ? '│' : '·',
      Math.cos(theta) > 0.6 ? 'cyan' : 'dim'
    );
  }
  return packCanvas(grid, tones);
}

// 04 · Double-Slit Interference
function renderDoubleSlit(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const t = tick * 0.2;
  const s1x = 22;
  const s2x = 45;
  const sy = 6;
  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      const d1 = Math.hypot((c - s1x) * 0.52, r - sy);
      const d2 = Math.hypot((c - s2x) * 0.52, r - sy);
      const wave = (Math.sin(d1 * 1.45 - t) + Math.sin(d2 * 1.45 - t)) * 0.5;
      const falloff = Math.max(0, 1 - Math.min(d1, d2) / 15.5);
      const v = wave * falloff;
      if (d1 < 0.85 || d2 < 0.85) {
        grid[r][c] = '◈';
        tones[r][c] = c < STAGE_COLS / 2 ? 'amber' : 'cyan';
      } else if (v > 0.45) {
        grid[r][c] = '▒';
        tones[r][c] = c > STAGE_COLS / 2 ? 'cyan' : 'amber';
      } else if (v > 0.2) {
        grid[r][c] = '░';
        tones[r][c] = c > STAGE_COLS / 2 ? 'cyan' : 'amber';
      } else if (v > 0.04) {
        grid[r][c] = '·';
        tones[r][c] = 'dim';
      }
    }
  }
  return packCanvas(grid, tones);
}

// 05 · Lorenz Strange Attractor (precomputed orbit rotated calmly)
const LORENZ_POINTS: Array<[number, number, number]> = (() => {
  const pts: Array<[number, number, number]> = [];
  let x = 0.1;
  let y = 0;
  let z = 0;
  const dt = 0.008;
  for (let i = 0; i < 1600; i++) {
    const dx = 10 * (y - x);
    const dy = x * (28 - z) - y;
    const dz = x * y - (8 / 3) * z;
    x += dx * dt;
    y += dy * dt;
    z += dz * dt;
    if (i > 150 && i % 4 === 0) pts.push([x / 22, (z - 25) / 22, y / 22]);
  }
  return pts;
})();

function renderLorenzAttractor(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const a = tick * 0.045;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const head = (tick * 3) % LORENZ_POINTS.length;

  for (let i = 0; i < LORENZ_POINTS.length; i++) {
    const [px, py, pz] = LORENZ_POINTS[i];
    const rx = px * cosA - pz * sinA;
    const rz = px * sinA + pz * cosA;
    const col = cx + rx * 26;
    const row = cy - py * 5.6;
    const distFromHead = (head - i + LORENZ_POINTS.length) % LORENZ_POINTS.length;
    if (distFromHead < 18) {
      plot(grid, tones, col, row, distFromHead < 4 ? '◈' : '▪', 'cyan');
    } else if (rz > 0.15) {
      plot(grid, tones, col, row, '·', 'amber');
    } else if (grid[Math.round(row)]?.[Math.round(col)] === ' ') {
      plot(grid, tones, col, row, '.', 'dim');
    }
  }
  return packCanvas(grid, tones);
}

// 06 · Ringed Planet (Saturn)
function renderRingedPlanet(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const wobble = Math.sin(tick * 0.08) * 0.06;

  // Background stars
  for (const [sx, sy] of [[4, 1], [10, 10], [15, 3], [55, 2], [62, 9], [50, 11], [8, 6], [64, 5]]) {
    grid[sy][sx] = (sx + sy) % 4 === 0 ? '✦' : '·';
  }

  // Back ring half
  for (let i = 0; i < 96; i++) {
    const th = Math.PI + (i / 96) * Math.PI;
    const x = Math.cos(th) * 26;
    const y = Math.sin(th) * 2.5 + x * (0.14 + wobble);
    plot(grid, tones, cx + x, cy + y, i % 2 === 0 ? '─' : '·', 'dim');
  }

  // Shaded planet disc
  const R = 4.6;
  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      const dx = (c - cx) * 0.48;
      const dy = r - cy;
      const d = Math.hypot(dx, dy);
      if (d <= R) {
        const shade = (dx * -0.6 + dy * -0.5) / R;
        const band = Math.sin(dy * 2.2 + tick * 0.06) * 0.15;
        const val = shade + band;
        if (val > 0.35) {
          grid[r][c] = '▓';
          tones[r][c] = 'amber';
        } else if (val > -0.05) {
          grid[r][c] = '▒';
          tones[r][c] = 'amber';
        } else if (val > -0.45) {
          grid[r][c] = '░';
          tones[r][c] = 'dim';
        } else {
          grid[r][c] = '·';
          tones[r][c] = 'dim';
        }
      }
    }
  }

  // Front ring half
  for (let i = 0; i < 96; i++) {
    const th = (i / 96) * Math.PI;
    const x = Math.cos(th) * 26;
    const y = Math.sin(th) * 2.5 + x * (0.14 + wobble);
    plot(grid, tones, cx + x, cy + y, Math.abs(Math.cos(th)) > 0.72 ? '═' : '─', 'cyan');
  }

  return packCanvas(grid, tones);
}

// 07 · Gravitational Lensing (Event Horizon)
function renderEventHorizon(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const spin = tick * 0.16;

  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      const dx = (c - cx) * 0.48;
      const dy = r - cy;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      if (dist < 2.3) {
        grid[r][c] = ' ';
      } else if (dist < 3.15) {
        const bright = Math.cos(ang - spin) > -0.2;
        grid[r][c] = bright ? '▓' : '░';
        tones[r][c] = Math.sin(ang + spin * 0.5) > 0.35 ? 'cyan' : 'amber';
      } else if (dist < 4.4 && Math.abs(dy) < 1.3) {
        grid[r][c] = '─';
        tones[r][c] = dx > 0 ? 'cyan' : 'amber';
      } else {
        // Bent spacetime lattice lines
        const warp = 3.2 / (dist + 0.6);
        const wy = dy * (1 + warp * 0.45);
        const wx = dx * (1 + warp * 0.25);
        if (Math.abs(wy - Math.round(wy / 2.2) * 2.2) < 0.16 || Math.abs(wx - Math.round(wx / 3.2) * 3.2) < 0.16) {
          grid[r][c] = '·';
          tones[r][c] = 'dim';
        }
      }
    }
  }
  return packCanvas(grid, tones);
}

// 08 · Hexagonal Graphene Lattice + Phonon Wave
function renderGrapheneLattice(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const t = tick * 0.14;
  for (let r = 1; r < STAGE_ROWS - 1; r++) {
    for (let c = 6; c < STAGE_COLS - 6; c++) {
      const rx = c % 6;
      const ry = r % 4;
      const isHex =
        (ry === 0 && (rx === 1 || rx === 2)) ||
        (ry === 1 && (rx === 0 || rx === 3)) ||
        (ry === 2 && (rx === 4 || rx === 5)) ||
        (ry === 3 && (rx === 0 || rx === 3));
      if (!isHex) continue;
      const wave = Math.sin(c * 0.22 - t + r * 0.35);
      const isVertex = rx === 0 || rx === 3;
      if (wave > 0.55) {
        grid[r][c] = isVertex ? '◈' : '─';
        tones[r][c] = c > STAGE_COLS * 0.55 ? 'cyan' : 'amber';
      } else if (wave > -0.1) {
        grid[r][c] = isVertex ? '·' : '╌';
        tones[r][c] = 'amber';
      } else {
        grid[r][c] = isVertex ? '·' : '·';
        tones[r][c] = 'dim';
      }
    }
  }
  return packCanvas(grid, tones);
}

// 09 · Lissajous Torus Ribbon
function renderTorusRibbon(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const phase = tick * 0.07;

  for (let i = 0; i < 180; i++) {
    const u = (i / 180) * Math.PI * 2;
    const x = Math.sin(u * 2 + phase) * 24 + Math.cos(u * 3 - phase) * 5;
    const y = Math.sin(u * 3 + phase * 0.6) * 4.8;
    const z = Math.cos(u * 2 + phase);
    const ch = z > 0.55 ? '▓' : z > 0.1 ? '▒' : z > -0.35 ? '░' : '·';
    const tone: CellTone = z > 0.35 ? (Math.sin(u) > 0 ? 'cyan' : 'amber') : 'dim';
    plot(grid, tones, cx + x, cy + y, ch, tone);
  }
  return packCanvas(grid, tones);
}

// 10 · Magnetic Dipole Field
function renderMagneticDipole(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const pulse = tick * 0.18;

  // Dipole field loops: r = L * sin^2(theta)
  for (const scale of [6, 11, 16.5, 22]) {
    for (let i = 2; i < 58; i++) {
      const th = (i / 60) * Math.PI;
      const rad = scale * Math.sin(th) * Math.sin(th);
      const x = rad * Math.sin(th);
      const y = rad * Math.cos(th) * 0.52;
      const flow = ((i + Math.floor(pulse)) % 12) < 2;
      const ch = flow ? '◦' : '·';
      const toneL: CellTone = flow ? 'amber' : 'dim';
      const toneR: CellTone = flow ? 'cyan' : 'dim';
      plot(grid, tones, cx - x, cy + y, ch, toneL);
      plot(grid, tones, cx + x, cy + y, ch, toneR);
    }
  }
  plot(grid, tones, cx, cy - 1, '▲', 'amber');
  plot(grid, tones, cx, cy, '│', 'dim');
  plot(grid, tones, cx, cy + 1, '▼', 'cyan');
  return packCanvas(grid, tones);
}

// 11 · Twin Helix Wave
function renderTwinHelix(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cy = (STAGE_ROWS - 1) / 2;
  const t = tick * 0.11;

  for (let c = 6; c < STAGE_COLS - 6; c++) {
    const x = (c - 6) * 0.24 - t;
    const y1 = Math.sin(x) * 4.2;
    const z1 = Math.cos(x);
    const y2 = -y1;
    const z2 = -z1;

    // Rungs connecting the two strands periodically
    if (c % 4 === 0) {
      const rMin = Math.round(cy + Math.min(y1, y2)) + 1;
      const rMax = Math.round(cy + Math.max(y1, y2)) - 1;
      for (let r = rMin; r <= rMax; r++) {
        plot(grid, tones, c, r, '┆', 'dim');
      }
    }

    plot(grid, tones, c, cy + y1, z1 > 0.2 ? '●' : '·', z1 > 0 ? 'amber' : 'dim');
    plot(grid, tones, c, cy + y2, z2 > 0.2 ? '●' : '·', z2 > 0 ? 'cyan' : 'dim');
  }
  return packCanvas(grid, tones);
}

// 12 · Standing Harmonic String Modes
function renderStandingModes(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const t = tick * 0.16;
  const rows = [2.5, 6, 9.5];
  const modes = [1, 2, 3];

  for (let m = 0; m < 3; m++) {
    const baseR = rows[m];
    const n = modes[m];
    const amp = 1.65 * Math.cos(t * (0.7 + m * 0.25));
    for (let c = 6; c <= STAGE_COLS - 7; c++) {
      const u = (c - 6) / (STAGE_COLS - 13);
      if (c === 6 || c === STAGE_COLS - 7) {
        plot(grid, tones, c, baseR, '│', 'dim');
        continue;
      }
      const y = Math.sin(u * Math.PI * n) * amp;
      const isNode = Math.abs(Math.sin(u * Math.PI * n)) < 0.08;
      plot(grid, tones, c, baseR, '·', 'dim');
      plot(
        grid,
        tones,
        c,
        baseR + y,
        isNode ? '◈' : '─',
        m === 1 ? 'cyan' : 'amber'
      );
    }
  }
  return packCanvas(grid, tones);
}

// 13 · Solar Corona Eclipse
function renderSolarEclipse(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const t = tick * 0.08;

  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      const dx = (c - cx) * 0.48;
      const dy = r - cy;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      if (dist < 2.85) {
        grid[r][c] = ' ';
      } else if (dist < 3.45) {
        grid[r][c] = '░';
        tones[r][c] = 'amber';
      } else {
        const rays = 0.5 + 0.5 * Math.cos(ang * 6 + t) * Math.cos(ang * 2 - t * 0.5);
        const reach = 4.6 + rays * 4.4;
        if (dist < reach) {
          grid[r][c] = dist < 4.6 ? '·' : '.';
          tones[r][c] = dist < 4.8 && rays > 0.72 ? 'amber' : 'dim';
        }
      }
    }
  }
  // Subtle diamond-ring glint on upper-right rim
  const glintA = -Math.PI / 5 + Math.sin(t) * 0.12;
  plot(grid, tones, cx + Math.cos(glintA) * 6.5, cy + Math.sin(glintA) * 3.1, '✦', 'cyan');
  return packCanvas(grid, tones);
}

// 14 · Quantum 3d_z² Orbital Probability Cloud
function renderQuantumOrbital(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = (STAGE_COLS - 1) / 2;
  const cy = (STAGE_ROWS - 1) / 2;
  const breathe = 1 + Math.sin(tick * 0.12) * 0.07;

  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      const dx = (c - cx) * 0.44 / breathe;
      const dy = (r - cy) / breathe;
      const rad = Math.hypot(dx, dy) + 0.001;
      const cosT = dy / rad;
      // |3 cos^2(theta) - 1|^2 * r^2 * exp(-r)
      const angular = Math.abs(3 * cosT * cosT - 1);
      const psi2 = angular * angular * rad * rad * Math.exp(-rad * 0.88) * 1.15;
      const isTorus = Math.abs(cosT) < 0.48;
      if (psi2 > 1.35) {
        grid[r][c] = '▓';
        tones[r][c] = isTorus ? 'cyan' : 'amber';
      } else if (psi2 > 0.75) {
        grid[r][c] = '▒';
        tones[r][c] = isTorus ? 'cyan' : 'amber';
      } else if (psi2 > 0.32) {
        grid[r][c] = '░';
        tones[r][c] = isTorus ? 'cyan' : 'dim';
      } else if (psi2 > 0.13) {
        grid[r][c] = '·';
        tones[r][c] = 'dim';
      }
    }
  }
  plot(grid, tones, cx, cy, '+', 'dim');
  return packCanvas(grid, tones);
}

// 15 · Topographic Contour Drift
function renderTopographicDrift(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const t = tick * 0.06;

  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 4; c < STAGE_COLS - 4; c++) {
      const x = c * 0.14;
      const y = r * 0.34;
      const h =
        Math.sin(x + t) * Math.cos(y - t * 0.6) +
        0.55 * Math.sin(x * 0.6 - y * 0.9 + t * 0.5) +
        0.35 * Math.cos((x + y) * 0.7 - t * 0.4);
      const level = ((h + 2) * 3.2) % 1;
      if (level < 0.14) {
        if (h > 0.85) {
          grid[r][c] = '═';
          tones[r][c] = 'amber';
        } else if (h > 0.15) {
          grid[r][c] = '─';
          tones[r][c] = c > STAGE_COLS * 0.55 ? 'cyan' : 'amber';
        } else {
          grid[r][c] = '·';
          tones[r][c] = 'dim';
        }
      }
    }
  }
  return packCanvas(grid, tones);
}

export const WELCOME_STAGES: WelcomeStage[] = [
  { id: 'levitation-well', render: renderLevitationWell },
  { id: 'harmonic-horizon', render: renderHarmonicHorizon },
  { id: 'meridian-field', render: renderMeridianField },
  { id: 'double-slit', render: renderDoubleSlit },
  { id: 'lorenz-attractor', render: renderLorenzAttractor },
  { id: 'ringed-planet', render: renderRingedPlanet },
  { id: 'event-horizon', render: renderEventHorizon },
  { id: 'graphene-lattice', render: renderGrapheneLattice },
  { id: 'torus-ribbon', render: renderTorusRibbon },
  { id: 'magnetic-dipole', render: renderMagneticDipole },
  { id: 'twin-helix', render: renderTwinHelix },
  { id: 'standing-modes', render: renderStandingModes },
  { id: 'solar-eclipse', render: renderSolarEclipse },
  { id: 'quantum-orbital', render: renderQuantumOrbital },
  { id: 'topographic-drift', render: renderTopographicDrift },
];
