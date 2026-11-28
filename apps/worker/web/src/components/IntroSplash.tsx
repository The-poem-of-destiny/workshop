import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";

import { mountGlyphField } from "./intro-glyph-field";

// 时间轴（毫秒）与 intro.css 中的 animation-delay 对应；改动时两边一起调整。
const PLAY_MS = 2550;
const EXIT_MS = 780;
const FONT_WAIT_MS = 600;
const PROGRESS_START_MS = 250;
const PROGRESS_END_MS = 2250;

const SESSION_STORAGE_KEY = "workshop:intro-splash-seen:v2";
const REPLAY_QUERY_KEY = "intro";
const DISPLAY_FONT = '900 64px "WorkshopDisplay"';

const TITLE_CHARS = ["创", "意", "工", "坊"] as const;
const TOP_TICKER = "CREATIVE WORKSHOP + REV 2.0 + OPEN FOR CREATORS + BUILD / SHARE / REMIX + ";
const BOTTOM_TICKER = "WS-2.0 + CHARACTER / CORE SYSTEM / CONTENT / RULESET / EXPERIENCE + ";
const INDEX_LABELS = ["CHARACTER", "CORE SYSTEM", "CONTENT", "RULESET", "EXPERIENCE"] as const;
// 条码线宽固定写死，避免每次渲染随机抖动
const BARCODE = [3, 1, 1, 2, 1, 3, 2, 1, 1, 1, 3, 1, 2, 2, 1, 1, 3, 1, 1, 2, 1, 1, 2, 3, 1, 2, 1, 1, 3, 1];

const LATIN_NOISE = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&/<>+";
const DIGIT_NOISE = "0123456789";
const BLOCK_NOISE = "▓▒░█▚▞";

function replayRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).has(REPLAY_QUERY_KEY);
  } catch {
    return false;
  }
}

export function shouldPlayIntroSplash(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if (replayRequested()) return true;
  try {
    if (window.sessionStorage.getItem(SESSION_STORAGE_KEY) === "1") return false;
  } catch {
    // 隐私模式或受限 iframe 下无法读写 sessionStorage 时仍允许播放
  }
  return true;
}

function markIntroSplashSeen(): void {
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, "1");
  } catch {
    // 忽略存储受限异常
  }
}

function noiseFor(char: string, digitsOnly: boolean): string {
  if (char === " " || char === "." || char === "/" || char === "·") return char;
  const pool = digitsOnly ? DIGIT_NOISE : char.charCodeAt(0) > 0x2e80 ? BLOCK_NOISE : LATIN_NOISE;
  return pool[Math.floor(Math.random() * pool.length)] ?? char;
}

/** 文字先乱码跳动，再从左到右依次定格。直接写 DOM，避免每帧触发 React 渲染。 */
function Scramble({
  text,
  delay,
  duration,
  digits = false,
  className,
}: {
  text: string;
  delay: number;
  duration: number;
  digits?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    let lastFrame = -1;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start - delay;
      if (elapsed >= duration) {
        el.textContent = text;
        return;
      }
      const frame = Math.floor(elapsed / 48);
      if (elapsed >= 0 && frame !== lastFrame) {
        lastFrame = frame;
        const settled = Math.floor((elapsed / duration) * (text.length + 1));
        let out = text.slice(0, settled);
        for (let i = settled; i < text.length; i += 1) out += noiseFor(text[i] ?? "", digits);
        el.textContent = out;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [text, delay, duration, digits]);

  return <span ref={ref} className={className} />;
}

function LoadingMeter() {
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const countRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(Math.max((now - start - PROGRESS_START_MS) / (PROGRESS_END_MS - PROGRESS_START_MS), 0), 1);
      // 先快后慢再冲线，像真实加载
      const eased = t < 0.7 ? (t / 0.7) * 0.82 : 0.82 + ((t - 0.7) / 0.3) ** 2 * 0.18;
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${eased})`;
      if (countRef.current) countRef.current.textContent = String(Math.round(eased * 100)).padStart(3, "0");
      if (t < 1) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="intro-meter">
      <div className="intro-meter-label">
        <span>LOADING</span>
        <b>
          <span ref={countRef}>000</span>%
        </b>
      </div>
      <span className="intro-meter-track">
        <span ref={fillRef} className="intro-meter-fill" />
      </span>
    </div>
  );
}

function GlyphField() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const stage = canvas?.closest<HTMLElement>(".intro");
    if (!canvas || !stage) return;
    return mountGlyphField(canvas, stage);
  }, []);
  return <canvas ref={ref} className="intro-field" />;
}

function Marquee({ text, className }: { text: string; className: string }) {
  const run = text.repeat(4);
  return (
    <div className={className}>
      <span>
        {run}
        {run}
      </span>
    </div>
  );
}

function IntroStage() {
  return (
    <div className="intro-content" aria-hidden="true">
      <GlyphField />
      <Marquee text={TOP_TICKER} className="intro-ticker" />
      <Marquee text={BOTTOM_TICKER} className="intro-ticker intro-ticker--bottom" />
      <span className="intro-side">WS—2.0 / CREATIVE WORKSHOP / 2026</span>

      <div className="intro-meta intro-meta--tl">
        <Scramble text="CREATIVE WORKSHOP" delay={150} duration={520} className="intro-meta-strong" />
        <Scramble text="VOL.02 / INDEX" delay={300} duration={480} className="intro-meta-dim" />
      </div>
      <div className="intro-meta intro-meta--tr">
        <Scramble text="REV 2.0" delay={240} duration={420} className="intro-meta-strong" />
        <Scramble text="OPEN FOR CREATORS" delay={380} duration={520} className="intro-meta-dim" />
      </div>

      <div className="intro-hero">
        <p className="intro-kicker">
          <span className="intro-kicker-dot" />
          <span>命定之诗与黄昏之歌</span>
        </p>
        <div className="intro-headline">
          <div className="intro-title">
            {TITLE_CHARS.map((char, i) => (
              <span key={char} className="intro-title-char" style={{ "--i": i } as CSSProperties}>
                {char}
              </span>
            ))}
            <span className="intro-title-ghost intro-title-ghost--a">{TITLE_CHARS.join("")}</span>
            <span className="intro-title-ghost intro-title-ghost--b">{TITLE_CHARS.join("")}</span>
          </div>
          <div className="intro-rev">
            <span className="intro-rev-block" />
            <Scramble text="2.0" delay={1020} duration={360} digits className="intro-rev-number" />
          </div>
        </div>
        <p className="intro-index">
          {INDEX_LABELS.map((label, i) => (
            <span key={label} style={{ "--i": i } as CSSProperties}>
              <b>{String(i + 1).padStart(2, "0")}</b>
              {label}
            </span>
          ))}
        </p>
      </div>

      <div className="intro-meta intro-meta--bl">
        <LoadingMeter />
        <span className="intro-hazard" />
      </div>
      <div className="intro-meta intro-meta--br">
        <span className="intro-barcode">
          {BARCODE.map((width, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定装饰序列，顺序永不变化
            <span key={i} style={{ width: `${width}px` }} />
          ))}
        </span>
        <Scramble text="№ 002 · WS-2.0" delay={520} duration={480} className="intro-meta-dim" />
      </div>
    </div>
  );
}

export function IntroSplash({ blocked }: { blocked: boolean }) {
  const [visible, setVisible] = useState<boolean>(() => shouldPlayIntroSplash());
  const [ready, setReady] = useState(false);
  const [exiting, setExiting] = useState(false);
  const exitingRef = useRef(false);

  const dismiss = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
  }, []);

  const active = visible && !blocked;

  // 等标题字体就绪再开播，避免中途换字形；字体迟迟不来也只等 FONT_WAIT_MS
  useEffect(() => {
    if (!active || ready) return;
    let cancelled = false;
    const go = () => {
      if (!cancelled) setReady(true);
    };
    const timer = window.setTimeout(go, FONT_WAIT_MS);
    document.fonts?.load(DISPLAY_FONT, "命定之诗与黄昏之歌创意工坊2.0").then(go, go);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, ready]);

  useEffect(() => {
    if (!active || !ready) return;
    markIntroSplashSeen();
    const timer = window.setTimeout(dismiss, PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [active, ready, dismiss]);

  useEffect(() => {
    if (!exiting) return;
    const timer = window.setTimeout(() => setVisible(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [exiting]);

  useEffect(() => {
    if (!active || exiting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.key === "Tab") return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, exiting, dismiss]);

  if (!active) return null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点击任意位置跳过；键盘与读屏用户使用下方的跳过按钮或任意键
    // biome-ignore lint/a11y/useKeyWithClickEvents: 键盘跳过由 window keydown 统一处理
    <div
      className="intro"
      data-ready={ready ? "" : undefined}
      data-exiting={exiting ? "" : undefined}
      onClick={dismiss}
    >
      <span className="intro-panel intro-panel--top" />
      <span className="intro-panel intro-panel--bottom" />
      <span className="intro-flash" />
      <span className="intro-invert" />
      <span className="intro-seam" />
      {ready ? <IntroStage /> : null}
      <button
        type="button"
        className="intro-skip"
        aria-label="跳过开场动画"
        onClick={(event) => {
          event.stopPropagation();
          dismiss();
        }}
      >
        SKIP
      </button>
    </div>
  );
}
