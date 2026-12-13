import { setSessionToken } from "../api";

interface PreviewFontOption {
  id: string;
  label: string;
  group: "sans" | "serif";
  family: string;
  checkFamily?: string;
  cssUrl?: string;
}

const PREVIEW_FONTS: readonly PreviewFontOption[] = [
  {
    id: "system-sans",
    label: "系统无衬线（默认）",
    group: "sans",
    family: "var(--font-sans-ui)",
  },
  {
    id: "noto-sans-cjk",
    label: "思源黑体 Noto Sans CJK",
    group: "sans",
    family: '"Noto Sans CJK", var(--font-sans-ui)',
    checkFamily: "Noto Sans CJK",
    cssUrl: "https://fontsapi.zeoseven.com/69/main/result.css",
  },
  {
    id: "harmonyos-medium",
    label: "鸿蒙黑体 HarmonyOS Medium",
    group: "sans",
    family: '"HarmonyOS_Medium", var(--font-sans-ui)',
    checkFamily: "HarmonyOS_Medium",
    cssUrl: "https://s1.hdslb.com/bfs/static/jinkela/long/font/medium.css",
  },
  {
    id: "harmonyos-regular",
    label: "鸿蒙黑体 HarmonyOS Regular",
    group: "sans",
    family: '"HarmonyOS_Regular", var(--font-sans-ui)',
    checkFamily: "HarmonyOS_Regular",
    cssUrl: "https://s1.hdslb.com/bfs/static/jinkela/long/font/regular.css",
  },
  {
    id: "smiley-sans",
    label: "得意黑 Smiley Sans",
    group: "sans",
    family: '"Smiley Sans Oblique", var(--font-sans-ui)',
    checkFamily: "Smiley Sans Oblique",
    cssUrl: "https://fontsapi.zeoseven.com/92/main/result.css",
  },
  {
    id: "sarasa-mono-sc",
    label: "更纱黑体 Sarasa Mono SC",
    group: "sans",
    family: '"Sarasa Mono SC", var(--font-sans-ui)',
    checkFamily: "Sarasa Mono SC",
    cssUrl: "https://fontsapi.zeoseven.com/159/main/result.css",
  },
  {
    id: "maple-mono-cn",
    label: "Maple Mono NF CN",
    group: "sans",
    family: '"Maple Mono NF CN", var(--font-sans-ui)',
    checkFamily: "Maple Mono NF CN",
    cssUrl: "https://fontsapi.zeoseven.com/442/main/result.css",
  },
  {
    id: "builtin-noto-serif",
    label: "思源宋体（本站内置子集）",
    group: "serif",
    family: '"WorkshopNotoSerif", "WorkshopSerif", "Source Han Serif SC", "Noto Serif SC", serif',
  },
  {
    id: "noto-serif-cjk",
    label: "思源宋体 Noto Serif CJK（完整）",
    group: "serif",
    family: '"Noto Serif CJK", "Source Han Serif SC", serif',
    checkFamily: "Noto Serif CJK",
    cssUrl: "https://fontsapi.zeoseven.com/285/main/result.css",
  },
  {
    id: "lxgw-wenkai",
    label: "霞鹜文楷 LXGW WenKai",
    group: "serif",
    family: '"LXGW WenKai", serif',
    checkFamily: "LXGW WenKai",
    cssUrl: "https://fontsapi.zeoseven.com/292/main/result.css",
  },
  {
    id: "kinghwa-oldsong",
    label: "京華老宋体 KingHwaOldSong",
    group: "serif",
    family: '"KingHwaOldSong", serif',
    checkFamily: "KingHwaOldSong",
    cssUrl: "https://fontsapi.zeoseven.com/309/main/result.css",
  },
  {
    id: "huiwen-mincho",
    label: "汇文明朝体 Huiwen-mincho",
    group: "serif",
    family: '"Huiwen-mincho", serif',
    checkFamily: "Huiwen-mincho",
    cssUrl: "https://fontsapi.zeoseven.com/256/main/result.css",
  },
  {
    id: "zhuque-fangsong",
    label: "朱雀仿宋 Zhuque Fangsong",
    group: "serif",
    family: '"Zhuque Fangsong (technical preview)", serif',
    checkFamily: "Zhuque Fangsong (technical preview)",
    cssUrl: "https://fontsapi.zeoseven.com/7/main/result.css",
  },
];

const FONT_STORAGE_KEY = "cw_preview_font_state";
const WATERMARK_STORAGE_KEY = "cw_preview_watermark_mode";
const loadedFontUrls = new Set<string>();

interface PreviewFontState {
  fontId: string;
  scope: "cards" | "all";
  size: string;
  weight: string;
}

const DEFAULT_FONT_STATE: PreviewFontState = {
  fontId: "noto-sans-cjk",
  scope: "all",
  size: "16px",
  weight: "400",
};

function readFontState(): PreviewFontState {
  try {
    const raw = localStorage.getItem(FONT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FONT_STATE };
    const parsed = JSON.parse(raw) as Partial<PreviewFontState>;
    return {
      fontId: PREVIEW_FONTS.some((f) => f.id === parsed.fontId) ? (parsed.fontId as string) : DEFAULT_FONT_STATE.fontId,
      scope: parsed.scope === "all" ? "all" : "cards",
      size: typeof parsed.size === "string" ? parsed.size : "",
      weight: typeof parsed.weight === "string" ? parsed.weight : "",
    };
  } catch {
    return { ...DEFAULT_FONT_STATE };
  }
}

function ensureFontStylesheet(url: string): Promise<void> {
  if (loadedFontUrls.has(url)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.referrerPolicy = "no-referrer";
    link.href = url;
    link.dataset.previewFont = "1";
    link.addEventListener("load", () => {
      loadedFontUrls.add(url);
      resolve();
    });
    link.addEventListener("error", () => reject(new Error(`Failed to load ${url}`)));
    document.head.append(link);
  });
}

function mountFontSwitcher(bar: HTMLElement): void {
  const divider = document.createElement("span");
  divider.style.cssText = "width:1px;height:16px;background:#454952;margin:0 4px";
  bar.append(divider);

  const label = document.createElement("span");
  label.textContent = "标题字体";
  label.style.color = "#c8c5bd";
  bar.append(label);

  const fontSelect = document.createElement("select");
  fontSelect.setAttribute("aria-label", "标题字体预览");
  const sansGroup = document.createElement("optgroup");
  sansGroup.label = "无衬线 / 现代";
  const serifGroup = document.createElement("optgroup");
  serifGroup.label = "有衬线 / 楷体 / 复古";
  for (const font of PREVIEW_FONTS) {
    const opt = document.createElement("option");
    opt.value = font.id;
    opt.textContent = font.label;
    (font.group === "sans" ? sansGroup : serifGroup).append(opt);
  }
  fontSelect.append(sansGroup, serifGroup);
  bar.append(fontSelect);

  const scopeSelect = document.createElement("select");
  scopeSelect.setAttribute("aria-label", "字体作用范围");
  for (const [val, text] of [
    ["cards", "仅卡片标题"],
    ["all", "全部标题"],
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = text;
    scopeSelect.append(opt);
  }
  bar.append(scopeSelect);

  const sizeSelect = document.createElement("select");
  sizeSelect.setAttribute("aria-label", "卡片标题字号");
  for (const [val, text] of [
    ["", "字号默认 (16px)"],
    ["15px", "15px"],
    ["16px", "16px"],
    ["17px", "17px"],
    ["18px", "18px"],
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = text;
    sizeSelect.append(opt);
  }
  bar.append(sizeSelect);

  const weightSelect = document.createElement("select");
  weightSelect.setAttribute("aria-label", "卡片标题字重");
  for (const [val, text] of [
    ["", "字重默认 (400)"],
    ["400", "400 常规"],
    ["500", "500 中等"],
    ["600", "600 半粗"],
    ["700", "700 粗体"],
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = text;
    weightSelect.append(opt);
  }
  bar.append(weightSelect);

  const status = document.createElement("span");
  status.style.cssText = "color:#9fa3ad;font-size:12px";
  bar.append(status);

  const state = readFontState();
  fontSelect.value = state.fontId;
  scopeSelect.value = state.scope;
  sizeSelect.value = state.size;
  weightSelect.value = state.weight;

  let applySeq = 0;
  async function applyFontState(): Promise<void> {
    const seq = ++applySeq;
    const option = PREVIEW_FONTS.find((f) => f.id === state.fontId) ?? PREVIEW_FONTS[0];
    if (!option) return;
    const rootStyle = document.documentElement.style;
    try {
      localStorage.setItem(FONT_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in private mode.
    }

    if (option.cssUrl) {
      status.textContent = "加载中…";
      try {
        await ensureFontStylesheet(option.cssUrl);
        if (option.checkFamily && document.fonts?.load) {
          await document.fonts.load(
            `${state.weight || "600"} 16px "${option.checkFamily}"`,
            "命定之诗创意工坊世界书角色扩展",
          );
        }
      } catch {
        if (seq === applySeq) status.textContent = "CDN 加载失败";
        return;
      }
      if (seq !== applySeq) return;
      status.textContent = "已加载";
    } else {
      status.textContent = "";
    }

    if (option.id === "system-sans") {
      rootStyle.removeProperty("--font-card-title");
    } else {
      rootStyle.setProperty("--font-card-title", option.family);
    }

    if (state.scope === "all") {
      rootStyle.setProperty("--font-serif-title", option.family);
    } else {
      rootStyle.removeProperty("--font-serif-title");
    }

    if (state.size) {
      rootStyle.setProperty("--card-title-size", state.size);
    } else {
      rootStyle.removeProperty("--card-title-size");
    }

    if (state.weight) {
      rootStyle.setProperty("--card-title-weight", state.weight);
    } else {
      rootStyle.removeProperty("--card-title-weight");
    }
  }

  fontSelect.addEventListener("change", () => {
    state.fontId = fontSelect.value;
    void applyFontState();
  });
  scopeSelect.addEventListener("change", () => {
    state.scope = scopeSelect.value === "all" ? "all" : "cards";
    void applyFontState();
  });
  sizeSelect.addEventListener("change", () => {
    state.size = sizeSelect.value;
    void applyFontState();
  });
  weightSelect.addEventListener("change", () => {
    state.weight = weightSelect.value;
    void applyFontState();
  });

  void applyFontState();
}

function mountWatermarkSwitcher(bar: HTMLElement): void {
  const divider = document.createElement("span");
  divider.style.cssText = "width:1px;height:16px;background:#454952;margin:0 4px";
  bar.append(divider);

  const label = document.createElement("span");
  label.textContent = "徽章装饰";
  label.style.color = "#c8c5bd";
  bar.append(label);

  const select = document.createElement("select");
  select.setAttribute("aria-label", "品牌徽章装饰预览");
  for (const [val, text] of [
    ["all", "开启（顶栏局部）"],
    ["off", "关闭"],
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = text;
    select.append(opt);
  }
  const saved = localStorage.getItem(WATERMARK_STORAGE_KEY) || "all";
  select.value = saved;
  document.documentElement.dataset.watermarkMode = saved;
  select.addEventListener("change", () => {
    document.documentElement.dataset.watermarkMode = select.value;
    try {
      localStorage.setItem(WATERMARK_STORAGE_KEY, select.value);
    } catch {
      // Ignore storage quota errors in private mode.
    }
  });
  bar.append(select);
}

export async function mountDebugBar(): Promise<void> {
  let accounts: { role: string; token: string }[] = [];
  let accountError = "";
  try {
    const response = await fetch("/__preview/accounts");
    if (!response.ok) throw new Error("Local preview accounts are unavailable");
    const loaded: unknown = await response.json();
    if (
      !Array.isArray(loaded) ||
      !loaded.length ||
      loaded.some((item) => typeof item?.role !== "string" || typeof item?.token !== "string" || !item.token)
    ) {
      throw new Error("Local preview accounts are invalid");
    }
    accounts = loaded;
  } catch {
    accountError = "本地预览账号未就绪；请使用 pnpm preview:debug 启动。当前为匿名浏览。";
  }
  const params = new URLSearchParams(location.search);
  const requestedRole = params.get("debug-role") ?? "anonymous";
  const account = accounts.find((item) => item.role === requestedRole);
  const role = account ? requestedRole : "anonymous";
  if (requestedRole !== "anonymous" && !account && !accountError) {
    accountError = "所选本地预览账号不可用，当前为匿名浏览。";
  }
  if (accountError) {
    const url = new URL(location.href);
    params.set("debug-role", "anonymous");
    params.set("debug-view", "browse");
    url.search = params.toString();
    history.replaceState(null, "", url);
  }
  setSessionToken(account?.token ?? null);
  const bar = document.createElement("nav");
  bar.setAttribute("aria-label", "本地 Debug");
  bar.style.cssText =
    "display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid #60636b;background:#202226;color:#fff;font:13px sans-serif";
  const title = document.createElement("strong");
  title.textContent = "本地 Debug";
  bar.append(title);
  const scenes = [
    ["anonymous", "browse", "匿名浏览"],
    ["member", "browse", "用户浏览"],
    ["member", "projects", "我的项目 / 编辑"],
    ["member", "create", "创建项目"],
    ["member", "subs", "订阅"],
    ["reviewer", "admin", "审核工作台"],
    ["owner", "tools", "站长工具"],
  ] as const;
  const select = document.createElement("select");
  select.setAttribute("aria-label", "预览界面");
  for (const [sceneRole, view, label] of scenes) {
    const option = document.createElement("option");
    option.value = `${sceneRole}:${view}`;
    option.textContent = label;
    option.disabled = sceneRole !== "anonymous" && !accounts.some((item) => item.role === sceneRole);
    option.selected = sceneRole === role && view === (params.get("debug-view") ?? "browse");
    select.append(option);
  }
  select.addEventListener("change", () => {
    const [nextRole, view] = select.value.split(":");
    if (!nextRole || !view) return;
    const url = new URL(location.href);
    url.searchParams.set("debug-role", nextRole);
    url.searchParams.set("debug-view", view);
    location.assign(url);
  });
  bar.append(select);
  const reset = document.createElement("button");
  reset.type = "button";
  reset.textContent = "重置布局";
  reset.addEventListener("click", () => {
    localStorage.removeItem("cw_catalogue_layout");
    localStorage.removeItem("cw_sidebar_collapsed");
    localStorage.removeItem(FONT_STORAGE_KEY);
    localStorage.removeItem(WATERMARK_STORAGE_KEY);
    location.reload();
  });
  bar.append(reset);
  mountFontSwitcher(bar);
  mountWatermarkSwitcher(bar);
  if (accountError) {
    const error = document.createElement("span");
    error.setAttribute("role", "alert");
    error.textContent = accountError;
    bar.append(error);
  }
  document.body.prepend(bar);
}
