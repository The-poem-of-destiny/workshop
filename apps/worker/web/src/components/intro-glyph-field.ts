// 开场背景的符号场（canvas 2D，按 24fps 步进刷新）：
// 渲染「公理圣球」离线字符印版与 FUI 视线引导分镜，复用主开场的两个故障撕裂窗口。

import {
  AXIOM_ALT,
  AXIOM_COLORS,
  AXIOM_DOT_RADII,
  AXIOM_GLYPHS,
  AXIOM_MAX_LEVEL,
  preloadAxiomPlate,
  sampleAxiomPlate,
} from "./intro-axiom-plate";

const STEP_MS = 1000 / 24;
const MAX_DPR = 2;
const SETTLE_MS = 1100;
const EMPTY = -1;
const OVERPRINT_CAP = 3;
const BRIGHT_TINT = 3;

const GLITCH_WINDOWS: readonly (readonly [number, number])[] = [
  [700, 1000],
  [1450, 1720],
];

// 小字区域整块让开；大字标题只压暗、不挖洞，让背景图形从字后自然穿过
const KNOCKOUT_SELECTORS = ".intro-kicker, .intro-index, .intro-meta, .intro-skip, .intro-ticker, .intro-side";
const OVERPRINT_SELECTORS = ".intro-title";

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Layout {
  isMobile: boolean;
  cell: number;
  dpr: number;
  cellPx: number;
  cols: number;
  rows: number;
  quiet: readonly Box[];
  overprint: readonly Box[];
}

function hash(a: number, b: number, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const encode = (glyph: number, color: number) => glyph * 8 + color;

/** 留白判定：小字区 10px 内抖动渐隐并清空；标题区降到暗档。返回允许的最高亮度档，-1 为清空。 */
function cellCap(layout: Layout, c: number, r: number, x: number, y: number): number {
  for (const box of layout.quiet) {
    if (x <= box.left || x >= box.right || y <= box.top || y >= box.bottom) continue;
    const edge = Math.min(x - box.left, box.right - x, y - box.top, box.bottom - y);
    if (edge > 10 || hash(c, r, 5) < edge / 10) return EMPTY;
  }
  for (const box of layout.overprint) {
    if (x > box.left && x < box.right && y > box.top && y < box.bottom) return OVERPRINT_CAP;
  }
  return AXIOM_MAX_LEVEL;
}

function cellAt(layout: Layout, c: number, r: number, t: number, frame: number): number {
  const cap = cellCap(layout, c, r, c * layout.cell, r * layout.cell);
  if (cap < 0) return EMPTY;
  const code = sampleAxiomPlate(c, r, layout.cols, layout.rows, layout.isMobile, t, frame, cap);
  if (code !== EMPTY && cap === AXIOM_MAX_LEVEL && hash(c, r, frame >> 1) > 0.997) {
    return encode(code >> 3, AXIOM_ALT);
  }
  return code;
}

function measureBoxes(stage: HTMLElement, selectors: string, padX: number, padY: number): Box[] {
  return Array.from(stage.querySelectorAll(selectors), (el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left - padX, top: box.top - padY, right: box.right + padX, bottom: box.bottom + padY };
  });
}

function measureLayout(canvas: HTMLCanvasElement, stage: HTMLElement): Layout {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const isMobile = width < 640;
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const cell = isMobile ? 7 : 8;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  return {
    isMobile,
    cell,
    dpr,
    cellPx: Math.round(cell * dpr),
    cols: Math.ceil(width / cell) + 1,
    rows: Math.ceil(height / cell) + 1,
    quiet: measureBoxes(stage, KNOCKOUT_SELECTORS, 12, 10),
    overprint: measureBoxes(stage, OVERPRINT_SELECTORS, 0, 0),
  };
}

/** 预渲染字形图集：每行一种颜色，每列一个符号（含实心块、细横线与调幅网点圆）。 */
function paintAtlas(atlas: HTMLCanvasElement, layout: Layout, stage: HTMLElement): void {
  const { cellPx } = layout;
  const style = getComputedStyle(stage);
  const ctx = atlas.getContext("2d");
  if (!ctx) return;
  atlas.width = cellPx * AXIOM_GLYPHS.length;
  atlas.height = cellPx * AXIOM_COLORS.length;
  ctx.font = `600 ${Math.round(cellPx * 0.82)}px "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  AXIOM_COLORS.forEach(([variable, alpha], row) => {
    ctx.fillStyle = style.getPropertyValue(variable).trim() || "#fff";
    ctx.globalAlpha = alpha;
    AXIOM_GLYPHS.forEach((glyph, col) => {
      const cx = col * cellPx + cellPx / 2;
      const cy = row * cellPx + cellPx / 2;
      const radius = AXIOM_DOT_RADII[glyph];
      if (glyph === "█") {
        ctx.fillRect(col * cellPx, row * cellPx, cellPx, cellPx);
      } else if (glyph === "━") {
        const h = Math.max(2, Math.round(cellPx * 0.28));
        ctx.fillRect(col * cellPx, Math.round(cy - h / 2), cellPx, h);
      } else if (radius) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * cellPx, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillText(glyph, cx, cy);
      }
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
  const shiftScale = 14 / cell;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const glitching = GLITCH_WINDOWS.some(([from, to]) => t >= from && t <= to);
  for (let r = 0; r < rows; r += 1) {
    // 故障窗口内整行错位，部分行提亮为亮墨（红色留给引导游标与锚点）
    let shift = 0;
    let tint = EMPTY;
    if (glitching) {
      const band = Math.floor(r / 3);
      const roll = hash(band, step, 7);
      if (roll > 0.72) shift = Math.round((hash(band, step, 11) - 0.5) * 18 * shiftScale);
      if (roll > 0.93) tint = BRIGHT_TINT;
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
  void preloadAxiomPlate();
  const atlas = document.createElement("canvas");
  let layout = measureLayout(canvas, stage);
  paintAtlas(atlas, layout, stage);

  const onResize = () => {
    layout = measureLayout(canvas, stage);
    paintAtlas(atlas, layout, stage);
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
