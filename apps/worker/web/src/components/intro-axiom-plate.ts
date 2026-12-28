// 开场「公理圣球」字符印版与视线引导分镜：
//   加载离线烘焙的 /intro/axiom.bin（uint16 cols, uint16 rows + 每格 [glyph, color]），
//   桌面端把圣球推向右翼作建筑配重，左侧留大面积纯黑舞台承接「创意工坊 2.0」；手机端右缘局部出血。
//   分镜节奏与 IntroSplash 主标题严格咬合，引导视线而非抢夺注意力：
//     0.00–0.42s  视线聚拢：上导轨携小红点游标自右向左直抵副标题起点（0.38s 交接给标题红点）；四角裁切角标落位；圣球潜伏暗态。
//     0.56–1.05s  逐字联动：随「创→意→工→坊→2.0」砸入打下排版刻度，动能波自左向右点燃右侧圣球。
//     1.05–1.45s  冷静定格：底部细基准线向右延展收束，主标题独占绝对视觉中心。
//     1.45–1.72s  高潮共振：与标题爆裂同步，仅右侧圣球外翼与角标短暂闪白微颤，随后瞬时锁死退场。

export const AXIOM_GLYPHS = [
  " ",
  "·",
  "+",
  "o",
  "-",
  "×",
  ":",
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "V",
  "W",
  "X",
  "Y",
  "Z",
  ".",
  "/",
  "[",
  "]",
  "█",
  "∙",
  "•",
  "●",
  "⬤",
  "━",
] as const;

/** 网点字形按半径（占格宽比例）画实心圆，不走字体。 */
export const AXIOM_DOT_RADII: Readonly<Record<string, number>> = { "∙": 0.1, "•": 0.17, "●": 0.25, "⬤": 0.33 };

/** 颜色桶：0–3 为墨色四档透明度，4 朱砂，5 薄荷青。 */
export const AXIOM_COLORS = [
  ["--intro-ink", 0.15],
  ["--intro-ink", 0.36],
  ["--intro-ink", 0.66],
  ["--intro-ink", 0.97],
  ["--intro-accent", 1],
  ["--intro-alt", 1],
] as const;

export const AXIOM_MAX_LEVEL = 6;
export const AXIOM_ALT = 5;

const PLATE_URL = "/intro/axiom.bin";
const EMPTY = -1;
const DOT = 1;
const PLUS = 2;
const RING = 3;
const BLOCK = 47;
const SMALL_DOT = 48;
const BAR = 52;
const RED = 4;

const ORB_C = 135;
const ORB_R = 51;
const ORB_REACH = 74;

interface Plate {
  cols: number;
  rows: number;
  bytes: Uint8Array;
}

let cachedPlate: Plate | null = null;
let inflightLoad: Promise<void> | null = null;

export function preloadAxiomPlate(): Promise<void> {
  if (cachedPlate) return Promise.resolve();
  if (inflightLoad) return inflightLoad;
  inflightLoad = fetch(PLATE_URL)
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((buf) => {
      if (!buf || buf.byteLength < 4) return;
      const view = new DataView(buf);
      const cols = view.getUint16(0, true);
      const rows = view.getUint16(2, true);
      if (buf.byteLength < 4 + cols * rows * 2) return;
      cachedPlate = { cols, rows, bytes: new Uint8Array(buf, 4, cols * rows * 2) };
    })
    .catch(() => {
      inflightLoad = null;
    });
  return inflightLoad;
}

export function hash(a: number, b: number, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const code = (g: number, color: number) => g * 8 + color;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - (1 - clamp01(v)) ** 3;
const inClimax = (t: number) => t >= 1450 && t <= 1720;

function rawAt(p: Plate, pc: number, pr: number): number {
  if (pc < 0 || pr < 0 || pc >= p.cols || pr >= p.rows) return EMPTY;
  const i = (pr * p.cols + pc) * 2;
  const g = p.bytes[i] ?? 255;
  if (g === 255) return EMPTY;
  const col = p.bytes[i + 1] ?? 0;
  // 去掉底版中心红准星，朱砂色只留给视线引导游标与极少锚点
  if (col === RED && Math.abs(pc - ORB_C) <= 4 && Math.abs(pr - ORB_R) <= 3) return EMPTY;
  return code(g, col);
}

/** 0–0.44s 上导轨：从右侧向左侧标题起点收束的视线引导线 + 红点游标。 */
function topLeadingRail(c: number, cLeft: number, cRight: number, t: number): number {
  if (t >= 520 || c < cLeft || c > cRight) return EMPTY;
  const head = Math.round(cRight - (cRight - cLeft) * easeOut(t / 390));
  if (t < 420 && Math.abs(c - head) <= 1) return code(BLOCK, RED);
  if (c > head && c <= head + 18 && (c & 1) === 0) return code(BAR, t < 380 ? 2 : 0);
  if (c > head + 18 && c % 4 === 0 && t < 440) return code(DOT, 0);
  return EMPTY;
}

/** 0.28s 硬切出现的舞台裁切角标。 */
function stageCorners(
  c: number,
  r: number,
  cLeft: number,
  cRight: number,
  rTop: number,
  rBot: number,
  t: number,
  step: number,
): number {
  if (t < 280 || (r !== rTop && r !== rBot)) return EMPTY;
  if (c === cLeft || c === cRight) return code(PLUS, inClimax(t) && (step & 1) === 0 ? 3 : 1);
  if ((c > cLeft && c <= cLeft + 2) || (c < cRight && c >= cRight - 2)) return code(BAR, inClimax(t) ? 2 : 0);
  return EMPTY;
}

/** 0.56–1.15s 逐字砸入同步刻度（560 + i*85ms）。 */
function letterTicks(c: number, r: number, cLeft: number, cRight: number, rBot: number, t: number): number {
  if (t < 560) return EMPTY;
  const span = cRight - cLeft;
  for (let i = 0; i < 5; i += 1) {
    const slamT = 560 + i * 85;
    if (t < slamT) continue;
    const anchor = Math.round(cLeft + ((i + 0.5) / 5) * span);
    if (Math.abs(c - anchor) > 1) continue;
    if (t - slamT < 130) return code(BAR, i === 4 ? AXIOM_ALT : 3);
    if (c === anchor && r === rBot) return code(DOT, 0);
  }
  return EMPTY;
}

/** 视口坐标系里的视线导轨、舞台裁切角标与逐字排版刻度。 */
function guideLayer(
  c: number,
  r: number,
  cols: number,
  rows: number,
  isMobile: boolean,
  t: number,
  step: number,
): number {
  const cLeft = Math.round(cols * (isMobile ? 0.06 : 0.11));
  const cRight = Math.round(cols * (isMobile ? 0.88 : 0.78));
  const rTop = Math.round(rows * (isMobile ? 0.37 : 0.34));
  const rBot = Math.round(rows * (isMobile ? 0.65 : 0.67));
  if (r !== rTop && r !== rBot) return EMPTY;

  if (r === rTop) {
    const rail = topLeadingRail(c, cLeft, cRight, t);
    if (rail !== EMPTY) return rail;
  }
  const corner = stageCorners(c, r, cLeft, cRight, rTop, rBot, t, step);
  if (corner !== EMPTY) return corner;

  const tick = letterTicks(c, r, cLeft, cRight, rBot, t);
  if (tick !== EMPTY) return tick;

  // 1.05s 后底部极细水平基准线：将视线自然收束至右侧圣球
  if (t >= 1050 && r === rBot && c > cLeft + 3 && c < cRight - 3) {
    const draw = easeOut((t - 1050) / 260);
    if (c <= cLeft + (cRight - cLeft) * draw && c % 4 === 0) return code(DOT, 0);
  }
  return EMPTY;
}

/** 圣球唤醒波：标题砸入前潜伏暗态；0.70–1.22s 随标题动能自左向右点燃；高潮外翼共振。 */
function sampleSphere(p: Plate, pc: number, pr: number, t: number, step: number): number {
  let dx = 0;
  if (inClimax(t) && Math.abs(pc - ORB_C) <= ORB_REACH) {
    const band = Math.floor(pr / 8);
    if (hash(band, step >> 1, 17) > 0.65) dx = Math.round((hash(band, step >> 1, 29) - 0.5) * 6);
  }
  const base = rawAt(p, pc - dx, pr);
  if (base === EMPTY) return EMPTY;

  const g = base >> 3;
  const col = base & 7;
  const waveX = 68 + easeOut((t - 700) / 520) * 142;

  if (t < 700) {
    if (g === BLOCK || g === BAR) return t >= 220 ? code(g, 0) : EMPTY;
    if (col < 2 || ((pc + pr) & 1) === 1) return EMPTY;
    return code(SMALL_DOT, 0);
  }

  if (pc > waveX) {
    if (col < 2 || ((pc + pr) & 1) === 1) return EMPTY;
    return code(SMALL_DOT, 0);
  }

  const dist = waveX - pc;
  if (t < 1260 && dist >= 0 && dist < 4 && g !== BLOCK && g !== BAR) {
    return code(dist < 1.5 ? RING : PLUS, 3);
  }

  if (inClimax(t) && (g === BAR || (col >= 3 && (step & 1) === 0))) {
    return code(g, 3);
  }

  return base;
}

/**
 * 视口格 → 公理圣球组合采样：
 * - 桌面端 focus=0.43，圣球居右翼作建筑配重；手机端 focus=0.52，右缘局部出血；
 * - 标题区内图形压暗至最暗档，小字区由调用方整块让开。
 */
export function sampleAxiomPlate(
  c: number,
  r: number,
  cols: number,
  rows: number,
  isMobile: boolean,
  t: number,
  step: number,
  cap: number,
): number {
  const guide = guideLayer(c, r, cols, rows, isMobile, t, step);
  if (guide !== EMPTY) return cap >= AXIOM_MAX_LEVEL ? guide : EMPTY;

  const p = cachedPlate;
  if (!p) return EMPTY;
  const scale = Math.max(cols / p.cols, rows / p.rows);
  const focus = isMobile ? 0.52 : 0.43;
  const yShift = isMobile ? 0 : Math.round(rows * 0.06);
  const pr = Math.floor((r + yShift - (rows - p.rows * scale) / 2) / scale);
  const pc = Math.floor((c - (cols / 2 - p.cols * scale * focus)) / scale);

  const out = sampleSphere(p, pc, pr, t, step);
  if (out === EMPTY || cap >= AXIOM_MAX_LEVEL) return out;
  return cap >= 2 ? (out >> 3) * 8 : EMPTY;
}
