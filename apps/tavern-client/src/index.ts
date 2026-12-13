/* SillyTavern script: Creative Workshop host, installer and bridge. */
import type { InstallIntent } from "@workshop/contracts/install";
import { hostJQuery, hostWindow, showAgreement, showOriginSettings } from "./dialogs.js";
import { createInstallManager } from "./install.js";
import type { RecordSet } from "./install-model.js";
import {
  SCRIPT_RUNTIME,
  saveCharacterVariables,
  saveScriptVariables,
  scriptVariables,
  workshopOrigin,
} from "./install-registry.js";
import { characterPackHost } from "./pack-host.js";
import { characterRegexHost } from "./regex-host.js";
import { createWorldbookUpdater } from "./worldbook-host.js";

const CLIENT_VERSION = __CW_CLIENT_VERSION__;
const CLIENT_BUILD_TOKEN = __CW_CLIENT_BUILD_TOKEN__;
const DEFAULT_ORIGIN = SCRIPT_RUNTIME.defaultOrigin;
const INSTANCE_ID = crypto.randomUUID();
const HOST_INSTANCES_KEY = Symbol.for("creative_workshop.official_host_instances");
const DUPLICATE_CLIENT_ERROR =
  "检测到酒馆中同时运行了多个创意工坊客户端脚本，已禁用安装功能。请移除全局或第三方工坊脚本，仅保留角色卡内置版本。";

const OPEN_BUTTON_NAME = "命定创意工坊";
const SETTINGS_BUTTON_NAME = "工坊设置";
const OVERLAY_ID = "cw-overlay";
const AGREEMENT_KEY = "cw_agreement_accepted";

let activeFrame: HTMLIFrameElement | null = null;
let cleanupResize: (() => void) | null = null;
let pendingOAuth: {
  state: string;
  frame: HTMLIFrameElement;
  timer: number;
} | null = null;

function clearPendingOAuth() {
  if (!pendingOAuth) return;
  hostWindow().clearTimeout(pendingOAuth.timer);
  pendingOAuth = null;
}

function isAllowedOAuthUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin === "https://discord.com" && parsed.pathname === "/oauth2/authorize") return true;
    return parsed.origin === workshopOrigin() && parsed.pathname.startsWith("/auth/");
  } catch {
    return false;
  }
}

const SCRIPT_CHANNEL = SCRIPT_RUNTIME.channel;

function isScriptAlive(): boolean {
  try {
    const host = hostWindow();
    if (window === host) return true;
    return Boolean(window.frameElement?.isConnected);
  } catch {
    return false;
  }
}

function hostInstanceMap(): Map<string, () => boolean> {
  const host = hostWindow() as Window & { [HOST_INSTANCES_KEY]?: Map<string, () => boolean> };
  if (!(host[HOST_INSTANCES_KEY] instanceof Map)) {
    host[HOST_INSTANCES_KEY] = new Map<string, () => boolean>();
  }
  return host[HOST_INSTANCES_KEY]!;
}

function liveOfficialInstanceCount(): number {
  const instances = hostInstanceMap();
  for (const [id, checkAlive] of instances) {
    let alive = false;
    try {
      alive = checkAlive();
    } catch {
      alive = false;
    }
    if (!alive) instances.delete(id);
  }
  return instances.size;
}

function getSillyTavernContext() {
  try {
    if (typeof SillyTavern !== "undefined" && typeof SillyTavern?.getContext === "function") {
      return SillyTavern.getContext();
    }
    const hostSt = (hostWindow() as Window & { SillyTavern?: typeof SillyTavern }).SillyTavern;
    return typeof hostSt?.getContext === "function" ? hostSt.getContext() : undefined;
  } catch {
    return undefined;
  }
}

const installations = createInstallManager({
  character() {
    const context = getSillyTavernContext();
    return context && context.characterId !== undefined
      ? (context.characters?.[Number(context.characterId)]?.avatar ?? null)
      : null;
  },
  names: () => getWorldbookNames(),
  bindings: () => getCharWorldbookNames("current"),
  book: (name) => getWorldbook(name),
  ...characterRegexHost(getTavernRegexes, updateTavernRegexesWith),
  ...characterPackHost(getVariables, (updater) => saveCharacterVariables(updater)),
  updateBook: createWorldbookUpdater(
    (name, update) => updateWorldbookWith(name, update),
    () => getSillyTavernContext(),
  ),
  createBook: (name) => createWorldbook(name, []),
  async bind(name) {
    const bindings = getCharWorldbookNames("current");
    if (bindings.primary !== name && !bindings.additional.includes(name)) {
      await rebindCharWorldbooks("current", { primary: bindings.primary, additional: [...bindings.additional, name] });
    }
  },
  records: () => (scriptVariables().cw_install_instances as Record<string, RecordSet>) ?? {},
  saveRecords: (records) =>
    saveScriptVariables((variables) => {
      variables.cw_install_instances = JSON.parse(
        JSON.stringify(records, (_key, value) =>
          value instanceof RegExp ? { $regexp: value.source, flags: value.flags } : value,
        ),
      );
    }),
  uuid: () => crypto.randomUUID(),
});

async function checkInstallCompatibility(): Promise<{
  state: "compatible" | "version_mismatch" | "client_unverified" | "channel_unavailable" | "unverified";
  required?: string;
}> {
  const url = new URL("/api/v1/client/compatibility", workshopOrigin());
  url.searchParams.set("version", CLIENT_VERSION);
  url.searchParams.set("channel", SCRIPT_CHANNEL);
  url.searchParams.set("token", CLIENT_BUILD_TOKEN);
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const result = await response.json();
      if (result?.channel === SCRIPT_CHANNEL) {
        if (result.compatible === true && result.required === CLIENT_VERSION) return { state: "compatible" };
        if (result.compatible === false && result.reason === "channel_unavailable") {
          return { state: "channel_unavailable" };
        }
        if (result.compatible === false && result.reason === "client_unverified") {
          return { state: "client_unverified" };
        }
        if (
          result.compatible === false &&
          result.reason === "version_mismatch" &&
          typeof result.required === "string"
        ) {
          return { state: "version_mismatch", required: result.required };
        }
      }
    }
  } catch {
    // A failed check does not authorize host writes.
  }
  return { state: "unverified" };
}

function resolveCharacterName(): string | null {
  const fromHelper = typeof getCurrentCharacterName === "function" ? getCurrentCharacterName() : null;
  if (fromHelper) return fromHelper;
  const fromHost = SillyTavern.getCurrentCharacterName?.();
  if (fromHost) return fromHost;
  const ctx = SillyTavern.getContext?.();
  return ctx && ctx.characterId !== undefined
    ? (ctx.characters?.[Number(ctx.characterId)]?.name ?? ctx.name2 ?? null)
    : null;
}

async function contextPayload() {
  const bindings = getCharWorldbookNames("current");
  return {
    connected: true,
    characterName: resolveCharacterName(),
    worldbooks: { primary: bindings.primary, additional: bindings.additional || [], available: getWorldbookNames() },
    installationScan: null,
    clientVersion: CLIENT_VERSION,
    clientChannel: SCRIPT_CHANNEL,
    clientBuildToken: CLIENT_BUILD_TOKEN,
  };
}

function closeOverlay() {
  clearPendingOAuth();
  installations.cancelAll();
  const closingFrame = activeFrame;
  activeFrame = null;
  cleanupResize?.();
  cleanupResize = null;
  if (closingFrame) {
    try {
      hostJQuery()(`#${OVERLAY_ID}`).remove();
    } catch {
      // Host DOM may already be tearing down.
    }
  }
}

function teardownHost() {
  closeOverlay();
  try {
    hostInstanceMap().delete(INSTANCE_ID);
    hostWindow().removeEventListener("message", onMessage);
  } catch {
    // Ignore teardown failures if parent window is unreachable.
  }
}

function send(frame: HTMLIFrameElement, payload: Record<string, unknown>) {
  if (activeFrame === frame) frame.contentWindow?.postMessage(payload, workshopOrigin());
}

function showOverlay() {
  const host = hostWindow();
  const hostDocument = host.document;
  const host$ = hostJQuery();

  closeOverlay();
  const applyResponsiveShell = (overlayEl: HTMLElement | undefined, cardEl: HTMLElement | undefined) => {
    if (!overlayEl || !cardEl) return;
    const narrow = host.innerWidth <= 768;
    overlayEl.style.padding = narrow ? "0" : "12px";
    cardEl.style.width = narrow ? "100vw" : "min(1720px, calc(100vw - 24px))";
    cardEl.style.height = narrow ? "100dvh" : "100%";
    cardEl.style.borderRadius = narrow ? "0" : "14px";
    cardEl.style.border = narrow ? "0" : "1px solid rgba(200, 174, 130, 0.2)";
  };

  const $overlay = host$(`<div id="${OVERLAY_ID}">`).css({
    position: "fixed",
    top: "0",
    left: "0",
    width: "100vw",
    height: "100dvh",
    zIndex: 2147483600,
    background: "rgba(6, 7, 10, .76)",
    display: "flex",
    alignItems: "stretch",
    justifyContent: "center",
    padding: "12px",
    boxSizing: "border-box",
    backdropFilter: "blur(6px)",
  });
  const $card = host$("<div>").css({
    position: "relative",
    display: "flex",
    flexDirection: "column",
    width: "min(1720px, calc(100vw - 24px))",
    height: "100%",
    background: "#111318",
    borderRadius: "14px",
    overflow: "hidden",
    boxShadow: "0 24px 72px rgba(0,0,0,.55)",
  });
  const $frame = host$("<iframe frameborder='0'>").css({
    flex: "1 1 0",
    minHeight: "0",
    width: "100%",
    border: "0",
    background: "#111318",
  });
  $card.append($frame);
  $overlay.append($card).appendTo(hostDocument.body);
  applyResponsiveShell($overlay[0], $card[0]);
  activeFrame = $frame[0];

  const onResize = () => {
    if (!$overlay[0]?.isConnected) {
      host.removeEventListener("resize", onResize);
      return;
    }
    applyResponsiveShell($overlay[0], $card[0]);
  };
  host.addEventListener("resize", onResize);
  cleanupResize = () => host.removeEventListener("resize", onResize);

  const close = () => closeOverlay();
  $overlay.on("click", (event: Event) => {
    if (event.target === $overlay[0]) close();
  });

  const origin = workshopOrigin();
  const target = new URL("/", origin);
  target.searchParams.set("embed", "1");
  target.searchParams.set("clientVersion", CLIENT_VERSION);
  target.searchParams.set("clientChannel", SCRIPT_CHANNEL);
  if (host.location.protocol === "https:" || host.location.protocol === "http:") {
    target.searchParams.set("hostOrigin", host.location.origin);
  }
  $frame.attr("referrerpolicy", "origin");
  $frame.attr("src", target.toString());
}

function handleOAuthCallbackMessage(data: {
  type?: string;
  source?: string;
  state?: string;
  code?: string;
  flowId?: string;
  error?: string;
  inviteUrl?: string;
}): boolean {
  if (
    !pendingOAuth ||
    data.source !== "creative-workshop-auth-callback" ||
    typeof data.state !== "string" ||
    data.state !== pendingOAuth.state ||
    (data.type !== "oauth-code" && data.type !== "oauth-error")
  ) {
    return false;
  }
  const targetFrame = pendingOAuth.frame;
  clearPendingOAuth();
  send(targetFrame, {
    type: "cw:oauth-result",
    resultType: data.type,
    state: data.state,
    ...(typeof data.code === "string" ? { code: data.code } : {}),
    ...(typeof data.flowId === "string" ? { flowId: data.flowId } : {}),
    ...(typeof data.error === "string" ? { error: data.error } : {}),
    ...(typeof data.inviteUrl === "string" ? { inviteUrl: data.inviteUrl } : {}),
  });
  return true;
}

function handleOpenOAuthRequest(frame: HTMLIFrameElement, data: { url?: string; state?: string }, requestId?: string) {
  const url = typeof data.url === "string" ? data.url : "";
  const state = typeof data.state === "string" ? data.state : "";
  if (!url || !state || !isAllowedOAuthUrl(url)) {
    send(frame, { type: "cw:open-oauth-result", requestId, ok: false, message: "无效的登录跳转地址" });
    return;
  }
  clearPendingOAuth();
  const popup = hostWindow().open(url, "cw-discord-login", "width=520,height=720");
  if (popup) {
    pendingOAuth = {
      state,
      frame,
      timer: hostWindow().setTimeout(() => clearPendingOAuth(), 10 * 60 * 1000),
    };
  }
  send(frame, { type: "cw:open-oauth-result", requestId, ok: true, result: { opened: Boolean(popup) } });
}

function onMessage(
  event: MessageEvent<{
    type?: string;
    source?: string;
    state?: string;
    url?: string;
    code?: string;
    flowId?: string;
    error?: string;
    inviteUrl?: string;
    intent: InstallIntent;
    previewId?: string;
    worldbooks?: unknown;
    requestId?: string;
  } | null>,
) {
  if (!isScriptAlive()) {
    teardownHost();
    return;
  }
  if (event.origin !== workshopOrigin()) return;
  const data = event.data;
  if (!data || typeof data !== "object" || typeof data.type !== "string") return;
  if (handleOAuthCallbackMessage(data)) return;

  const requestId = typeof data.requestId === "string" ? data.requestId : undefined;
  const isContextProbe = data.type === "cw:ready" || data.type === "cw:request-context";

  if (!activeFrame || event.source !== activeFrame.contentWindow) {
    if (isContextProbe && event.source && typeof (event.source as Window).postMessage === "function") {
      (event.source as Window).postMessage(
        {
          type: "cw:context",
          ...(requestId !== undefined ? { requestId } : {}),
          connected: false,
          duplicateHost: true,
          error: DUPLICATE_CLIENT_ERROR,
        },
        event.origin,
      );
    }
    return;
  }

  const frame = activeFrame;
  const origin = event.origin;

  if (isContextProbe) {
    if (liveOfficialInstanceCount() > 1) {
      send(frame, {
        type: "cw:context",
        ...(requestId !== undefined ? { requestId } : {}),
        connected: false,
        duplicateHost: true,
        error: DUPLICATE_CLIENT_ERROR,
      });
      return;
    }
    void Promise.all([contextPayload(), checkInstallCompatibility()])
      .then(([payload, installCompatibility]) =>
        send(frame, {
          type: "cw:context",
          ...(requestId !== undefined ? { requestId } : {}),
          ...payload,
          installCompatibility,
        }),
      )
      .catch((error) =>
        send(frame, {
          type: "cw:context",
          ...(requestId !== undefined ? { requestId } : {}),
          connected: false,
          error: String(error?.message ?? error),
        }),
      );
    return;
  }
  if (data.type === "cw:close") {
    closeOverlay();
    return;
  }
  if (data.type === "cw:open-oauth") {
    handleOpenOAuthRequest(frame, data, requestId);
    return;
  }
  const handlers: Record<string, () => unknown> = {
    "cw:scan": () => installations.scan(data.worldbooks),
    "cw:convert-legacy": () => installations.convertLegacy(data.worldbooks),
    "cw:preview-install": () => installations.preview(data.intent),
    "cw:confirm-install": () => installations.confirm(String(data.previewId ?? "")),
    "cw:cancel-install": () => installations.cancel(String(data.previewId ?? "")),
  };
  const handler = handlers[data.type];
  if (handler) {
    Promise.resolve()
      .then(async () => {
        if (
          data.type === "cw:preview-install" ||
          data.type === "cw:confirm-install" ||
          data.type === "cw:convert-legacy"
        ) {
          if (liveOfficialInstanceCount() > 1) throw new Error(DUPLICATE_CLIENT_ERROR);
          const compatibility = await checkInstallCompatibility();
          if (compatibility.state !== "compatible")
            throw new Error("无法确认当前客户端可安装。请检查网络或更新工坊脚本后重开工坊。");
        }
        if (activeFrame !== frame || workshopOrigin() !== origin) throw new Error("会话已关闭");
        return handler();
      })
      .then((result) => send(frame, { type: `${data.type}-result`, requestId: data.requestId, ok: true, result }))
      .catch((error) =>
        send(frame, {
          type: `${data.type}-result`,
          requestId: data.requestId,
          ok: false,
          message: String(error?.message ?? error),
        }),
      );
  }
}

async function openWithAgreement(): Promise<void> {
  if (localStorage.getItem(AGREEMENT_KEY) !== "true") {
    const accepted = await showAgreement();
    if (!accepted) return;
    localStorage.setItem(AGREEMENT_KEY, "true");
  }
  showOverlay();
}

function installButton() {
  const ready = typeof $ === "function" ? $ : hostJQuery();
  ready(() => {
    const host = hostWindow();
    const host$ = hostJQuery();
    host$(() => {
      host$("#cw-fab-root, #cw-open-button, #cw-settings-button").remove();
      hostInstanceMap().set(INSTANCE_ID, isScriptAlive);
      liveOfficialInstanceCount();
      host.addEventListener("message", onMessage);
      window.addEventListener("pagehide", teardownHost);
      window.addEventListener("unload", teardownHost);
      try {
        if (typeof replaceScriptButtons === "function") {
          const existing = typeof getScriptButtons === "function" ? getScriptButtons() : [];
          const buttons = Array.isArray(existing) ? [...existing] : [];
          let changed = false;
          if (!buttons.some((item) => item?.name === OPEN_BUTTON_NAME)) {
            buttons.push({ name: OPEN_BUTTON_NAME, visible: true });
            changed = true;
          }
          if (!buttons.some((item) => item?.name === SETTINGS_BUTTON_NAME)) {
            buttons.push({ name: SETTINGS_BUTTON_NAME, visible: false });
            changed = true;
          }
          if (changed) replaceScriptButtons(buttons);
        }
        if (typeof eventOn === "function" && typeof getButtonEvent === "function") {
          eventOn(getButtonEvent(OPEN_BUTTON_NAME), () => {
            void openWithAgreement().catch((error) => console.error("[CreativeWorkshop] open failed", error));
          });
          eventOn(getButtonEvent(SETTINGS_BUTTON_NAME), () => {
            void showOriginSettings(DEFAULT_ORIGIN).catch((error) =>
              console.error("[CreativeWorkshop] settings failed", error),
            );
          });
        }
      } catch (error) {
        console.error("[CreativeWorkshop] script button bind failed", error);
      }
    });
  });
}

installButton();
