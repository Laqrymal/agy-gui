import { STAGE_COLS, STAGE_ROWS, type CellTone, type StageLine, type WelcomeStage } from './welcomeStages';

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
  tone: CellTone,
): void {
  const c = Math.round(col);
  const r = Math.round(row);
  if (r < 0 || r >= STAGE_ROWS || c < 0 || c >= STAGE_COLS) return;
  grid[r][c] = ch;
  tones[r][c] = tone;
}

function writeText(
  grid: string[][],
  tones: CellTone[][],
  col: number,
  row: number,
  text: string,
  tone: CellTone,
): void {
  for (let i = 0; i < text.length; i++) {
    plot(grid, tones, col + i, row, text[i], tone);
  }
}

function drawSeg(
  grid: string[][],
  tones: CellTone[][],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ch: string,
  tone: CellTone,
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  if (steps < 0.5) {
    plot(grid, tones, x0, y0, ch, tone);
    return;
  }
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    plot(grid, tones, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ch, tone);
  }
}

// 01 · Arasaka Mon Crest — Iconic 3-node corporate tree with crimson scan sweep
function renderArasakaCrest(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = 34;
  const scanX = ((tick * 1.4) % (STAGE_COLS + 12)) - 6;

  // Quiet tactical grid backdrop
  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      if (r % 3 === 1 && c % 8 === 2) {
        plot(grid, tones, c, r, '·', 'dim');
      }
      if (Math.abs(c - scanX) < 1.2 && r >= 1 && r <= STAGE_ROWS - 2) {
        plot(grid, tones, c, r, '│', 'dim');
      }
    }
  }

  // Three corporate nodes (top, left, right)
  const nodes: Array<[number, number, number]> = [
    [cx, 2.4, 2.5],
    [cx - 8.5, 5.2, 2.3],
    [cx + 8.5, 5.2, 2.3],
  ];

  // Trunk and branches
  drawSeg(grid, tones, cx, 4, cx, 10, '█', 'amber');
  drawSeg(grid, tones, cx - 1, 4, cx - 1, 10, '▓', 'amber');
  drawSeg(grid, tones, cx + 1, 4, cx + 1, 10, '▓', 'amber');
  drawSeg(grid, tones, cx, 7, cx - 7, 5.5, '▓', 'amber');
  drawSeg(grid, tones, cx, 7, cx + 7, 5.5, '▓', 'amber');
  drawSeg(grid, tones, cx - 7, 10, cx + 7, 10, '▀', 'amber');

  for (const [nx, ny, rad] of nodes) {
    for (let r = 0; r < STAGE_ROWS; r++) {
      for (let c = 0; c < STAGE_COLS; c++) {
        const dx = (c - nx) / 1.95;
        const dy = r - ny;
        const d = Math.hypot(dx, dy);
        if (d <= rad * 0.72) {
          const hit = Math.abs(c - scanX) < 3.5;
          plot(grid, tones, c, r, hit ? '█' : '▓', hit ? 'cyan' : 'amber');
        } else if (d <= rad) {
          plot(grid, tones, c, r, '▒', 'amber');
        }
      }
    }
  }

  // Side corporate brackets & labels
  writeText(grid, tones, 6, 5, '┌─ ARASAKA', 'dim');
  writeText(grid, tones, 6, 6, '│  MON // 01', 'amber');
  writeText(grid, tones, 6, 7, '└──────────', 'dim');
  writeText(grid, tones, 50, 5, 'SECURED ─┐', 'dim');
  writeText(grid, tones, 50, 6, 'ARASAKA  │', 'cyan');
  writeText(grid, tones, 50, 7, '─────────┘', 'dim');
  writeText(grid, tones, cx - 9, 12, 'A R A S A K A   C O R P', 'dim');
  return packCanvas(grid, tones);
}

// 02 · Relic 2.0 Biochip — Animated circuit pulses converging into the biochip core
function renderRelicBiochip(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = 34;
  const cy = 6;

  // Circuit trace paths feeding the Relic die
  const rows = [2, 4, 6, 8, 10];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    for (let c = 4; c <= 22; c++) {
      plot(grid, tones, c, r, '─', 'dim');
    }
    for (let c = 46; c <= 63; c++) {
      plot(grid, tones, c, r, '─', 'dim');
    }
    // Travelling signal pulses into the chip
    const pLeft = 4 + ((tick * 2 + i * 5) % 19);
    const pRight = 63 - ((tick * 2 + i * 4) % 18);
    plot(grid, tones, pLeft, r, '━', 'amber');
    plot(grid, tones, pLeft + 1, r, '▸', 'cyan');
    plot(grid, tones, pRight, r, '━', 'amber');
    plot(grid, tones, pRight - 1, r, '◂', 'cyan');
  }

  // Relic chip casing (double-walled corporate hardware)
  for (let c = 23; c <= 45; c++) {
    plot(grid, tones, c, 1, c === 23 ? '╔' : c === 45 ? '╗' : '═', 'cyan');
    plot(grid, tones, c, 11, c === 23 ? '╚' : c === 45 ? '╝' : '═', 'cyan');
  }
  for (let r = 2; r <= 10; r++) {
    plot(grid, tones, 23, r, '║', 'cyan');
    plot(grid, tones, 45, r, '║', 'cyan');
    // Contact pins
    if (r % 2 === 0) {
      plot(grid, tones, 22, r, '╡', 'amber');
      plot(grid, tones, 46, r, '╞', 'amber');
    }
  }

  // Pulsing internal engram core
  const pulse = Math.sin(tick * 0.25);
  for (let r = 3; r <= 9; r++) {
    for (let c = 26; c <= 42; c++) {
      if ((r + c) % 4 === 0) plot(grid, tones, c, r, '░', 'dim');
    }
  }
  writeText(grid, tones, cx - 5, cy - 2, '┌─────────┐', 'amber');
  writeText(grid, tones, cx - 5, cy - 1, '│ RELIC 2 │', pulse > 0 ? 'cyan' : 'amber');
  writeText(grid, tones, cx - 5, cy, '│ ▓▓▓▓▓▓▓ │', 'amber');
  writeText(grid, tones, cx - 5, cy + 1, '│ BIOCHIP │', 'cyan');
  writeText(grid, tones, cx - 5, cy + 2, '└─────────┘', 'amber');

  const syncPct = 94 + Math.round(Math.sin(tick * 0.18) * 5);
  writeText(grid, tones, 25, 12, `ENGRAM INTEGRITY · ${syncPct}%`, 'dim');
  return packCanvas(grid, tones);
}

// 03 · Arasaka Tower — Night City monolith skyline with aviation beacon & rain
function renderArasakaTower(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();

  // Diagonal Night City rain streaks
  for (let i = 0; i < 24; i++) {
    const c = (i * 11 + tick * 2) % STAGE_COLS;
    const r = (i * 7 + tick) % (STAGE_ROWS - 1);
    plot(grid, tones, c, r, '╲', 'dim');
  }

  // Neighboring Night City megabuildings
  const skyline: Array<[number, number, number]> = [
    [4, 12, 7],
    [13, 21, 5],
    [47, 55, 6],
    [57, 64, 8],
  ];
  for (const [x0, x1, top] of skyline) {
    for (let r = top; r < STAGE_ROWS; r++) {
      for (let c = x0; c <= x1; c++) {
        const edge = c === x0 || c === x1 || r === top;
        plot(grid, tones, c, r, edge ? '│' : (r + c) % 3 === 0 ? '·' : ' ', 'dim');
      }
    }
  }

  // Central brutalist stepped Arasaka Tower
  for (let r = 2; r < STAGE_ROWS; r++) {
    const half = r < 4 ? 5 : r < 7 ? 7 : 10;
    for (let c = 34 - half; c <= 34 + half; c++) {
      const isEdge = c === 34 - half || c === 34 + half;
      const isBand = r === 4 || r === 7;
      if (isEdge) {
        plot(grid, tones, c, r, '█', 'amber');
      } else if (isBand) {
        plot(grid, tones, c, r, '▀', 'cyan');
      } else if (c === 34) {
        plot(grid, tones, c, r, '┃', 'amber');
      } else if ((r + c + Math.floor(tick / 4)) % 5 === 0) {
        plot(grid, tones, c, r, '▪', 'cyan');
      } else {
        plot(grid, tones, c, r, '░', 'dim');
      }
    }
  }

  // Spire & sweeping crimson aviation beacon
  plot(grid, tones, 34, 1, '┃', 'cyan');
  const beaconOn = tick % 8 < 4;
  plot(grid, tones, 34, 0, beaconOn ? '◈' : '◇', beaconOn ? 'amber' : 'dim');
  const beamDir = Math.sin(tick * 0.22);
  for (let k = 1; k <= 14; k++) {
    const bx = 34 + beamDir * k * 1.6;
    const by = 0.5 + k * 0.14;
    if (k % 2 === 0) plot(grid, tones, bx, by, '─', 'amber');
  }
  writeText(grid, tones, 27, 11, ' ARASAKA TOWER ', 'cyan');
  return packCanvas(grid, tones);
}

// 04 · Blackwall ICE Barrier — Jagged crimson firewall separating subnet from rogue static
function renderBlackwallIce(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const noiseChars = '░▒▓#/\\×!?;:';

  for (let r = 0; r < STAGE_ROWS; r++) {
    const wallCol = 34 + Math.round(Math.sin(r * 0.65 + tick * 0.24) * 2.5 + Math.cos(r * 1.3 - tick * 0.17) * 1.4);
    for (let c = 0; c < STAGE_COLS; c++) {
      const dist = c - wallCol;
      if (Math.abs(dist) <= 1) {
        plot(grid, tones, c, r, dist === 0 ? '█' : '▓', 'amber');
      } else if (dist === -2 || dist === 2) {
        plot(grid, tones, c, r, '▒', 'amber');
      } else if (dist < -2) {
        // Orderly corporate subnet on left
        if (r % 2 === 0 && c % 6 === (tick % 6)) {
          plot(grid, tones, c, r, '─', 'cyan');
        } else if (r % 3 === 1 && c % 9 === 3) {
          plot(grid, tones, c, r, '·', 'dim');
        }
      } else {
        // Chaotic rogue Blackwall static on right
        const h = Math.abs(Math.sin(c * 12.9898 + r * 78.233 + tick * 0.9) * 43758.5453);
        const frac = h - Math.floor(h);
        if (frac > 0.78) {
          const ch = noiseChars[Math.floor(frac * 100) % noiseChars.length];
          plot(grid, tones, c, r, ch, dist < 9 ? 'amber' : 'dim');
        }
      }
    }
  }
  writeText(grid, tones, 4, 1, 'SUBNET // SECURE', 'cyan');
  writeText(grid, tones, 46, 1, 'BLACKWALL // BREACH', 'amber');
  writeText(grid, tones, 24, 12, 'ICE PERIMETER · HOLDING', 'dim');
  return packCanvas(grid, tones);
}

// 05 · Mikoshi Engram Vault — Rotating nested hexagonal neural chamber
function renderMikoshiVault(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = 34;
  const cy = 6;
  const a1 = tick * 0.09;
  const a2 = -tick * 0.13;

  const drawPoly = (sides: number, rx: number, ry: number, angle: number, ch: string, tone: CellTone) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < sides; i++) {
      const th = angle + (i / sides) * Math.PI * 2;
      pts.push([cx + Math.cos(th) * rx, cy + Math.sin(th) * ry]);
    }
    for (let i = 0; i < sides; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % sides];
      drawSeg(grid, tones, x0, y0, x1, y1, ch, tone);
      plot(grid, tones, x0, y0, '◆', tone === 'amber' ? 'cyan' : 'amber');
    }
  };

  drawPoly(6, 22, 5.4, a1, '·', 'dim');
  drawPoly(6, 15, 4.1, a1 + 0.25, '░', 'amber');
  drawPoly(4, 9, 2.8, a2, '▓', 'cyan');
  plot(grid, tones, cx, cy, tick % 6 < 3 ? '◈' : '◆', 'amber');

  writeText(grid, tones, 4, 11, 'MIKOSHI // SOUL VAULT', 'dim');
  writeText(grid, tones, 48, 11, 'ENGRAMS: LOCKED', 'amber');
  return packCanvas(grid, tones);
}

// 06 · Breach Protocol Matrix — Cyberpunk 2077 hex grid & active daemon target lock
function renderBreachMatrix(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const codes = ['1C', '55', 'BD', 'E9', '7A', 'FF'];
  const activeRow = Math.floor(tick / 6) % 5;
  const activeCol = Math.floor(tick / 3) % 6;

  writeText(grid, tones, 6, 1, 'CODE MATRIX', 'amber');
  writeText(grid, tones, 42, 1, 'DAEMON SEQUENCE', 'cyan');
  for (let c = 6; c <= 36; c++) plot(grid, tones, c, 2, '─', 'dim');
  for (let c = 42; c <= 62; c++) plot(grid, tones, c, 2, '─', 'dim');

  for (let r = 0; r < 5; r++) {
    const gy = 4 + r * 1.5;
    for (let c = 0; c < 6; c++) {
      const gx = 7 + c * 5;
      const code = codes[(r * 7 + c * 3 + (r === activeRow && c === activeCol ? Math.floor(tick / 9) : 0)) % codes.length];
      const isHit = r === activeRow && c === activeCol;
      const isLine = r === activeRow || c === activeCol;
      if (isHit) {
        writeText(grid, tones, gx - 1, Math.round(gy), `[${code}]`, 'amber');
      } else {
        writeText(grid, tones, gx, Math.round(gy), code, isLine ? 'cyan' : 'dim');
      }
    }
  }

  // Right side daemon rows
  const daemons: Array<[string, string]> = [
    ['ICEPICK', '1C 55 BD'],
    ['DATAMINE', '55 E9 7A'],
    ['OPTICS', 'BD FF 1C'],
  ];
  daemons.forEach(([name, seq], idx) => {
    const y = 4 + idx * 2;
    const locked = idx === Math.floor(tick / 12) % 3;
    writeText(grid, tones, 42, y, locked ? `▸ ${name}` : `  ${name}`, locked ? 'amber' : 'dim');
    writeText(grid, tones, 54, y, seq, locked ? 'cyan' : 'dim');
  });

  const timer = (29.9 - ((tick * 0.13) % 29.0)).toFixed(1);
  writeText(grid, tones, 42, 11, `BREACH TIME  ${timer}s`, 'amber');
  return packCanvas(grid, tones);
}

// 07 · Thermal Katana (Satori) — Sleek diagonal blade with heated crimson edge & sparks
function renderThermalKatana(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const shimmer = (tick * 2) % 44;

  // Background slash horizon
  for (let c = 6; c <= 62; c += 2) {
    plot(grid, tones, c, 10, '╌', 'dim');
  }

  // Hilt / tsuka on bottom-left
  for (let i = 0; i < 8; i++) {
    const x = 10 + i * 1.1;
    const y = 9.5 - i * 0.25;
    plot(grid, tones, x, y, i % 2 === 0 ? '▓' : '░', 'dim');
  }
  // Tsuba guard
  plot(grid, tones, 19, 6, '│', 'amber');
  plot(grid, tones, 19, 7, '█', 'amber');
  plot(grid, tones, 19, 8, '│', 'amber');

  // Monomolecular steel spine + glowing crimson thermal edge
  for (let i = 0; i <= 40; i++) {
    const x = 20 + i;
    const y = 7.4 - i * 0.145;
    const hot = Math.abs(i - shimmer) < 4;
    plot(grid, tones, x, y - 0.5, hot ? '█' : '▀', 'cyan');
    plot(grid, tones, x, y + 0.5, hot ? '▓' : '▄', 'amber');
  }

  // Drifting thermal sparks off the heated edge
  for (let s = 0; s < 10; s++) {
    const sx = 22 + ((s * 9 + tick * 2) % 38);
    const sy = 6.5 - ((sx - 20) * 0.14) - ((tick + s * 3) % 4) * 0.8;
    plot(grid, tones, sx, sy, s % 2 === 0 ? '·' : '✦', s % 3 === 0 ? 'cyan' : 'amber');
  }

  writeText(grid, tones, 8, 2, 'SATORI // THERMAL EDGE', 'amber');
  writeText(grid, tones, 44, 11, 'TEMP · 840°C', 'dim');
  return packCanvas(grid, tones);
}

// 08 · Kiroshi Optics HUD — Dual optical rangefinder arcs & lock-on crosshair
function renderKiroshiOptics(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = 34;
  const cy = 6;
  const sweep = Math.sin(tick * 0.16) * 0.45;

  // Dual curved optic brackets
  for (let i = -24; i <= 24; i++) {
    const a = (i / 24) * 1.15;
    plot(grid, tones, cx - Math.cos(a) * 18, cy + Math.sin(a) * 5.2, '(', 'dim');
    plot(grid, tones, cx + Math.cos(a) * 18, cy + Math.sin(a) * 5.2, ')', 'dim');
    if (Math.abs(i) < 16) {
      plot(grid, tones, cx - Math.cos(a + sweep) * 11, cy + Math.sin(a + sweep) * 3.4, '│', 'amber');
      plot(grid, tones, cx + Math.cos(a - sweep) * 11, cy + Math.sin(a - sweep) * 3.4, '│', 'amber');
    }
  }

  // Central crosshair reticle
  drawSeg(grid, tones, cx - 6, cy, cx - 2, cy, '─', 'cyan');
  drawSeg(grid, tones, cx + 2, cy, cx + 6, cy, '─', 'cyan');
  drawSeg(grid, tones, cx, cy - 3, cx, cy - 1, '│', 'cyan');
  drawSeg(grid, tones, cx, cy + 1, cx, cy + 3, '│', 'cyan');
  plot(grid, tones, cx, cy, tick % 6 < 3 ? '⊕' : '┼', 'amber');

  const zoom = (2.0 + Math.abs(Math.sin(tick * 0.1)) * 6.0).toFixed(1);
  writeText(grid, tones, 4, 2, 'KIROSHI MK.4', 'cyan');
  writeText(grid, tones, 4, 3, `ZOOM · ${zoom}x`, 'amber');
  writeText(grid, tones, 52, 9, 'TARGET LOCK', 'amber');
  writeText(grid, tones, 52, 10, 'NETRUN READY', 'dim');
  return packCanvas(grid, tones);
}

// 09 · Arasaka Orbital Satellite — Rotating orbital platform & telemetry cone
function renderArasakaOrbital(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = 34 + Math.round(Math.sin(tick * 0.1) * 5);
  const cy = 3;

  // Curved planetary horizon below
  for (let c = 4; c <= 63; c++) {
    const nx = (c - 34) / 30;
    const hy = 10.2 + nx * nx * 2.2;
    plot(grid, tones, c, hy, '─', 'dim');
    if (c % 5 === 0) plot(grid, tones, c, hy + 1, '·', 'dim');
  }

  // Telemetry downlink cone
  for (let r = cy + 2; r <= 10; r++) {
    const spread = (r - cy) * 1.9;
    plot(grid, tones, cx - spread, r, '╱', 'amber');
    plot(grid, tones, cx + spread, r, '╲', 'amber');
    if ((r + tick) % 3 === 0) {
      for (let x = cx - spread + 2; x <= cx + spread - 2; x += 3) {
        plot(grid, tones, x, r, '·', 'cyan');
      }
    }
  }

  // Solar wings & core bus
  writeText(grid, tones, cx - 12, cy, '╠═══╣', 'cyan');
  writeText(grid, tones, cx - 5, cy, '[█◈█]', 'amber');
  writeText(grid, tones, cx + 2, cy, '╠═══╣', 'cyan');
  plot(grid, tones, cx, cy + 1, '▼', 'amber');

  writeText(grid, tones, 5, 1, 'ORBITAL NODE // L1', 'dim');
  writeText(grid, tones, 48, 1, 'DOWNLINK · ACTIVE', 'amber');
  return packCanvas(grid, tones);
}

// 10 · Counter-Intel Tactical Radar — Rotating sweep with threat blips
function renderCounterIntelRadar(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const cx = 34;
  const cy = 6;
  const beam = (tick * 0.22) % (Math.PI * 2);

  for (let r = 0; r < STAGE_ROWS; r++) {
    for (let c = 0; c < STAGE_COLS; c++) {
      const dx = (c - cx) / 2.2;
      const dy = r - cy;
      const dist = Math.hypot(dx, dy);
      if (Math.abs(dist - 5.4) < 0.32 || Math.abs(dist - 2.9) < 0.28) {
        plot(grid, tones, c, r, '·', 'dim');
      }
      if (dist <= 5.4 && dist > 0.6) {
        let ang = Math.atan2(dy, dx);
        if (ang < 0) ang += Math.PI * 2;
        let diff = beam - ang;
        while (diff < 0) diff += Math.PI * 2;
        if (diff < 0.18) {
          plot(grid, tones, c, r, '█', 'amber');
        } else if (diff < 0.55) {
          plot(grid, tones, c, r, '░', 'amber');
        }
      }
    }
  }

  // Threat contacts that flare when swept
  const blips: Array<[number, number]> = [
    [cx + 6, cy - 2],
    [cx - 8, cy + 2],
    [cx + 3, cy + 3],
  ];
  for (const [bx, by] of blips) {
    let ang = Math.atan2(by - cy, (bx - cx) / 2.2);
    if (ang < 0) ang += Math.PI * 2;
    let diff = beam - ang;
    while (diff < 0) diff += Math.PI * 2;
    if (diff < 1.8) {
      plot(grid, tones, bx, by, diff < 0.5 ? '◉' : '○', diff < 0.5 ? 'cyan' : 'amber');
    }
  }
  plot(grid, tones, cx, cy, '┼', 'cyan');

  writeText(grid, tones, 4, 2, 'COUNTER-INTEL', 'amber');
  writeText(grid, tones, 4, 3, 'WATSON SECTOR', 'dim');
  writeText(grid, tones, 51, 9, '3 CONTACTS', 'cyan');
  return packCanvas(grid, tones);
}

// 11 · Soulkiller Neural Helix — Intertwining crimson & silver engram strand
function renderSoulkillerHelix(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const phase = tick * 0.22;

  for (let c = 6; c <= 61; c++) {
    const t = (c - 6) * 0.24 + phase;
    const y1 = 6 + Math.sin(t) * 4.2;
    const y2 = 6 + Math.sin(t + Math.PI) * 4.2;
    const z1 = Math.cos(t);

    if (c % 4 === 0) {
      const top = Math.min(y1, y2);
      const bot = Math.max(y1, y2);
      for (let y = Math.ceil(top); y <= Math.floor(bot); y++) {
        plot(grid, tones, c, y, '│', 'dim');
      }
    }
    plot(grid, tones, c, y1, z1 >= 0 ? '●' : '·', 'amber');
    plot(grid, tones, c, y2, z1 < 0 ? '●' : '·', 'cyan');
  }

  writeText(grid, tones, 6, 1, 'SOULKILLER // ENGRAM SEQUENCE', 'amber');
  writeText(grid, tones, 45, 11, 'SYNAPSE LOCK · OK', 'dim');
  return packCanvas(grid, tones);
}

// 12 · Subspace Daemon Stream — Katakana & hex cascade parting around 荒坂社 seal
function renderDaemonStream(tick: number): StageLine[] {
  const { grid, tones } = makeCanvas();
  const glyphs = 'ｱﾗｻｶﾐｺｼﾆｵﾝ017A9F';

  for (let c = 2; c < STAGE_COLS - 2; c += 3) {
    const speed = 1 + (c % 3);
    const head = (tick * speed + c * 5) % (STAGE_ROWS + 6);
    for (let k = 0; k < 5; k++) {
      const r = head - k;
      if (r < 0 || r >= STAGE_ROWS) continue;
      // Leave clean negative space around center corporate seal
      if (c >= 22 && c <= 46 && r >= 4 && r <= 8) continue;
      const ch = glyphs[(c + r + Math.floor(tick / 2)) % glyphs.length];
      plot(grid, tones, c, r, ch, k === 0 ? 'cyan' : k < 3 ? 'amber' : 'dim');
    }
  }

  writeText(grid, tones, 24, 5, '┌───────────────────┐', 'amber');
  writeText(grid, tones, 24, 6, '│  ARASAKA // KORP  │', 'cyan');
  writeText(grid, tones, 24, 7, '└───────────────────┘', 'amber');
  return packCanvas(grid, tones);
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
