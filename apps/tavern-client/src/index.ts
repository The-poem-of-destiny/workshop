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

const BUTTON_ID = "cw-open-button";
const FAB_ROOT_ID = "cw-fab-root";
const OVERLAY_ID = "cw-overlay";
const AGREEMENT_KEY = "cw_agreement_accepted";

let activeFrame: HTMLIFrameElement | null = null;
let cleanupResize: (() => void) | null = null;
let buttonObserver: MutationObserver | null = null;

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
    installationScan: await installations.scan(),
    clientVersion: CLIENT_VERSION,
    clientChannel: SCRIPT_CHANNEL,
    clientBuildToken: CLIENT_BUILD_TOKEN,
  };
}

function closeOverlay() {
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
  buttonObserver?.disconnect();
  buttonObserver = null;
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

function onMessage(
  event: MessageEvent<{
    type?: string;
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
  const handlers: Record<string, () => unknown> = {
    "cw:scan": () => installations.scan(),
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
      const bind = () => {
        if (host$(`#${BUTTON_ID}`).length && host$(`#${FAB_ROOT_ID}`).length) return;
        host$(`#${FAB_ROOT_ID}, #${BUTTON_ID}, #cw-settings-button`).remove();
        // SillyTavern sets `-webkit-transform: translateZ(0)` on `html`, which turns `html`
        // into the containing block for `position: fixed`. On mobile viewports `html` can
        // collapse to height 0, pushing `bottom`-anchored fixed buttons above the top edge.
        // Anchor a full-viewport (`100vw x 100dvh`) pointer-events-none root at (0,0) instead.
        const $fabRoot = host$(`<div id="${FAB_ROOT_ID}">`).css({
          position: "fixed",
          top: "0",
          left: "0",
          width: "100vw",
          height: "100dvh",
          pointerEvents: "none",
          zIndex: 2147483500,
        });
        const narrow = host.innerWidth <= 768;
        const $button = host$(`<button id="${BUTTON_ID}" type="button">命定创意工坊</button>`).css({
          position: "absolute",
          right: "18px",
          bottom: narrow
            ? "calc(72px + env(safe-area-inset-bottom, 0px))"
            : "calc(18px + env(safe-area-inset-bottom, 0px))",
          pointerEvents: "auto",
          border: "1px solid rgba(184,157,118,.5)",
          borderRadius: "999px",
          background: "#18191c",
          color: "#e8dfcf",
          padding: "10px 16px",
          font: "600 13px system-ui",
          cursor: "pointer",
          boxShadow: "0 8px 30px rgba(0,0,0,.35)",
        });
        $button.on("click", () => {
          try {
            void openWithAgreement();
          } catch (error) {
            console.error("[CreativeWorkshop] open failed", error);
          }
        });
        const $settings = host$(`<button id="cw-settings-button" type="button" aria-label="工坊设置">⚙</button>`).css({
          position: "absolute",
          right: "18px",
          bottom: narrow
            ? "calc(122px + env(safe-area-inset-bottom, 0px))"
            : "calc(68px + env(safe-area-inset-bottom, 0px))",
          pointerEvents: "auto",
          width: "36px",
          height: "36px",
          border: "1px solid rgba(184,157,118,.5)",
          borderRadius: "50%",
          background: "#18191c",
          color: "#e8dfcf",
          cursor: "pointer",
        });
        $settings.on("click", () => {
          void showOriginSettings(DEFAULT_ORIGIN).catch((error) =>
            console.error("[CreativeWorkshop] settings failed", error),
          );
        });
        $fabRoot.append($button, $settings);
        host$("body").append($fabRoot);
      };
      bind();
      buttonObserver = new MutationObserver(() => {
        if (!isScriptAlive()) {
          teardownHost();
          return;
        }
        bind();
      });
      buttonObserver.observe(host.document.body, { childList: true });
      hostInstanceMap().set(INSTANCE_ID, isScriptAlive);
      liveOfficialInstanceCount();
      host.addEventListener("message", onMessage);
      window.addEventListener("pagehide", teardownHost);
      window.addEventListener("unload", teardownHost);
      try {
        if (typeof replaceScriptButtons === "function") {
          const existing = typeof getScriptButtons === "function" ? getScriptButtons() : [];
          if (!Array.isArray(existing) || !existing.some((item) => item?.name === "命定创意工坊")) {
            replaceScriptButtons([{ name: "命定创意工坊", visible: true }]);
          }
        }
        if (typeof eventOn === "function" && typeof getButtonEvent === "function") {
          eventOn(getButtonEvent("命定创意工坊"), () => {
            void openWithAgreement().catch((error) => console.error("[CreativeWorkshop] open failed", error));
          });
        }
      } catch (error) {
        console.error("[CreativeWorkshop] script button bind failed", error);
      }
    });
  });
}

installButton();
