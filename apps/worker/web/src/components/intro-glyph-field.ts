// 开场背景的符号场：用 + · × # 等等宽符号拼出的字符画纹理（canvas 2D，按 24fps 步进刷新）。
// 时间轴与 IntroSplash.tsx / intro.css 对齐：0–0.7s 扫描启动，0.9s 起同心波纹扩散，两段故障窗口错行撕裂。

const STEP_MS = 1000 / 24;
const MAX_DPR = 2;
const RING_START_MS = 900;
const SETTLE_MS = 1100;
const GLYPHS = [" ", "·", ":", "+", "×", "#", "%", "/", "0", "1", "<", ">", "=", "@"] as const;
const NOISE_GLYPHS = [5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
const INK = "236, 233, 226";
// 颜色桶：暗墨、中墨、亮墨、朱砂、薄荷青
const COLORS = [`rgba(${INK}, 0.16)`, `rgba(${INK}, 0.42)`, `rgba(${INK}, 0.92)`, "#ff3b1d", "#6fcec8"] as const;
const GLITCH_WINDOWS: readonly (readonly [number, number])[] = [
  [700, 1000],
  [1450, 1720],
];

const DIM = 0;
const MID = 1;
const BRIGHT = 2;
const RED = 3;
const MINT = 4;
const EMPTY = -1;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// 符号场在这些元素周围留白，避免干扰文字
const QUIET_SELECTORS = ".intro-hero, .intro-meta, .intro-skip, .intro-ticker";

interface Layout {
  cell: number;
  dpr: number;
  cellPx: number;
  cols: number;
  rows: number;
  quiet: readonly Box[];
  ringX: number;
  ringY: number;
}

function hash(a: number, b: number, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

const encode = (glyph: number, color: number) => glyph * 8 + color;

/** 文字留白区，边缘按距离做抖动渐隐。 */
function isQuiet(layout: Layout, c: number, r: number, x: number, y: number): boolean {
  for (const box of layout.quiet) {
    if (x <= box.left || x >= box.right || y <= box.top || y >= box.bottom) continue;
    const edge = Math.min(x - box.left, box.right - x, y - box.top, box.bottom - y);
    if (edge > 20 || hash(c, r) <= edge / 20) return true;
  }
  return false;
}

/** 底纹：稀疏的加号点阵，密度随缓慢漂移的噪声起伏。 */
function baseCell(c: number, r: number, x: number, y: number, t: number): number {
  const n = valueNoise(x * 0.006 + t * 0.00012, y * 0.006 - t * 0.00006);
  if (c % 4 === 0 && r % 3 === 0) return encode(n > 0.55 ? 3 : 1, n > 0.72 ? MID : DIM);
  if (n > 0.68) return encode(n > 0.8 ? 4 : 2, DIM);
  if (n > 0.6 && hash(c, r) > 0.7) return encode(1, DIM);
  return EMPTY;
}

/** 同心波纹：从「2.0」色块向外扩散的符号环；没有波纹时返回 EMPTY。 */
function ringCell(layout: Layout, x: number, y: number, t: number): number {
  if (t <= RING_START_MS) return EMPTY;
  const dx = x - layout.ringX;
  const dy = (y - layout.ringY) * 1.15;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const front = (t - RING_START_MS) * 0.9;
  const phase = Math.cos((dist - (t - RING_START_MS) * 0.32) / 24);
  const ring = smoothstep(0.55, 1, phase) * smoothstep(front, front - 160, dist) * Math.exp(-dist / 760);
  if (ring > 0.62) return encode(5, dist > front - 320 && phase > 0.985 ? RED : BRIGHT);
  if (ring > 0.4) return encode(4, MID);
  if (ring > 0.22) return encode(3, MID);
  return EMPTY;
}

function cellAt(layout: Layout, c: number, r: number, t: number, frame: number): number {
  const x = c * layout.cell;
  const y = r * layout.cell;

  // 启动扫描：一道乱码带自上而下扫过，扫过的地方才出现图案
  const scanY = (t / 620) * (layout.rows * layout.cell + 160) - 80;
  if (y > scanY) return EMPTY;
  if (y > scanY - 70) {
    const glyph = NOISE_GLYPHS[Math.floor(hash(c, r, frame) * NOISE_GLYPHS.length)] ?? 5;
    return encode(glyph, hash(r, c, frame) > 0.85 ? MINT : MID);
  }
  if (isQuiet(layout, c, r, x, y)) return EMPTY;

  const ring = ringCell(layout, x, y, t);
  const code = ring === EMPTY ? baseCell(c, r, x, y, t) : ring;
  // 零星闪烁的薄荷青光标
  if (code !== EMPTY && hash(c, r, frame >> 1) > 0.996) return encode(code >> 3, MINT);
  return code;
}

function measureLayout(canvas: HTMLCanvasElement, stage: HTMLElement): Layout {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const cell = width < 640 ? 11 : 14;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  const quiet = Array.from(stage.querySelectorAll(QUIET_SELECTORS), (el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left - 24, top: box.top - 16, right: box.right + 24, bottom: box.bottom + 16 };
  });
  const rev = stage.querySelector(".intro-rev")?.getBoundingClientRect();
  return {
    cell,
    dpr,
    cellPx: Math.round(cell * dpr),
    cols: Math.ceil(width / cell) + 1,
    rows: Math.ceil(height / cell) + 1,
    quiet,
    ringX: rev ? rev.left + rev.width / 2 : width * 0.7,
    ringY: rev ? rev.top + rev.height / 2 : height * 0.5,
  };
}

/** 预渲染字形图集：每行一种颜色，每列一个符号。 */
function paintAtlas(atlas: HTMLCanvasElement, cellPx: number): void {
  const ctx = atlas.getContext("2d");
  if (!ctx) return;
  atlas.width = cellPx * GLYPHS.length;
  atlas.height = cellPx * COLORS.length;
  ctx.font = `600 ${Math.round(cellPx * 0.82)}px "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  COLORS.forEach((color, row) => {
    ctx.fillStyle = color;
    GLYPHS.forEach((glyph, col) => {
      ctx.fillText(glyph, col * cellPx + cellPx / 2, row * cellPx + cellPx / 2);
    });
  });
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  atlas: HTMLCanvasElement,
  layout: Layout,
  t: number,
  step: number,
): void {
  const { cell, cellPx, dpr, cols, rows } = layout;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const glitching = GLITCH_WINDOWS.some(([from, to]) => t >= from && t <= to);
  for (let r = 0; r < rows; r += 1) {
    // 故障窗口内整行错位，部分行染成朱砂色
    let shift = 0;
    let tint = EMPTY;
    if (glitching) {
      const band = Math.floor(r / 3);
      const roll = hash(band, step, 7);
      if (roll > 0.72) shift = Math.round((hash(band, step, 11) - 0.5) * 18);
      if (roll > 0.93) tint = RED;
    }
    const dy = Math.round(r * cell * dpr);
    for (let c = 0; c < cols; c += 1) {
      const code = cellAt(layout, c + shift, r, t, step);
      if (code === EMPTY) continue;
      const color = tint === EMPTY ? code & 7 : tint;
      ctx.drawImage(
        atlas,
        (code >> 3) * cellPx,
        color * cellPx,
        cellPx,
        cellPx,
        Math.round(c * cell * dpr),
        dy,
        cellPx,
        cellPx,
      );
    }
  }
}

export function mountGlyphField(canvas: HTMLCanvasElement, stage: HTMLElement): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const atlas = document.createElement("canvas");
  let layout = measureLayout(canvas, stage);
  paintAtlas(atlas, layout.cellPx);

  const onResize = () => {
    layout = measureLayout(canvas, stage);
    paintAtlas(atlas, layout.cellPx);
  };
  window.addEventListener("resize", onResize);

  const start = performance.now();
  let raf = 0;
  let lastStep = -1;
  let settled = false;
  const tick = (now: number) => {
    const t = now - start;
    const step = Math.floor(t / STEP_MS);
    // 角标乱码定格后文字宽度才确定，届时重新量一次留白区
    if (!settled && t > SETTLE_MS) {
      settled = true;
      onResize();
    }
    if (step !== lastStep) {
      lastStep = step;
      drawFrame(ctx, atlas, layout, t, step);
    }
    raf = window.requestAnimationFrame(tick);
  };
  raf = window.requestAnimationFrame(tick);

  return () => {
    window.cancelAnimationFrame(raf);
    window.removeEventListener("resize", onResize);
    canvas.width = 0;
    canvas.height = 0;
    atlas.width = 0;
    atlas.height = 0;
  };
}
