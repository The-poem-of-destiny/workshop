/* SillyTavern script: Creative Workshop host, installer and bridge. */
import { INSTALL_WRITE_PROTOCOL, type InstallIntent } from "@workshop/contracts/install";
import { hostJQuery, hostWindow, showAgreement, showCloseDialog, showOriginSettings } from "./dialogs.js";
import { createInstallManager } from "./install.js";
import { selectedCharacter } from "./install-discovery.js";
import type { RecordSet } from "./install-model.js";
import { readInstallRecords, saveInstallRecords, withInstallLock } from "./install-registry.js";
import { InstallWriteError } from "./installation.js";
import { createCloseGuard, hasNativeExternalOpener, openExternalUrlInHost, resolveHostOriginParam } from "./lib.js";
import { nativeOpening, supportsOpeningSync } from "./opening-host.js";
import { createOriginSettings, SCRIPT_RUNTIME } from "./origin-settings.js";
import { readCharacterPacks } from "./pack-host.js";
import { characterRegexHost, characterRegexRewriteWarning, legacyPromptWarning } from "./regex-host.js";
import { createWorldbookUpdater, verifyWorldbookSave } from "./worldbook-host.js";

const CLIENT_VERSION = __CW_CLIENT_VERSION__;
const CLIENT_BUILD_TOKEN = __CW_CLIENT_BUILD_TOKEN__;
const CLIENT_BUILT_AT = __CW_CLIENT_BUILT_AT__;
const originSettings = createOriginSettings(() => getSillyTavernContext()?.accountStorage);
const workshopOrigin = originSettings.current;
function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const INSTANCE_ID = randomUuid();
const HOST_INSTANCES_KEY = Symbol.for("creative_workshop.official_host_instances");
const DUPLICATE_CLIENT_ERROR =
  "检测到酒馆中同时运行了多个创意工坊客户端脚本，已禁用安装功能。请移除全局或第三方工坊脚本，仅保留角色卡内置版本。";

const OPEN_BUTTON_NAME = "命定创意工坊";
const SETTINGS_BUTTON_NAME = "工坊设置";
const OVERLAY_ID = "cw-overlay";
const AGREEMENT_KEY = "cw_agreement_accepted";

let setToolbarSpace: ((reserved: boolean) => void) | null = null;
type WebBuildMessage = { type: string; requestId?: string; revision?: unknown; documentId?: unknown };
let acceptWebBuild: ((message: WebBuildMessage, detached?: boolean) => void) | null = null;
let closeGuard: ReturnType<typeof createCloseGuard> | null = null;
let verifiedFrame: HTMLIFrameElement | null = null;
let activeFrame: HTMLIFrameElement | null = null;
let cleanupOverlayListeners: (() => void) | null = null;
let removeMenuActions: (() => void) | undefined;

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
  // Each TavernHelper script iframe has its own Map constructor.
  if (!host[HOST_INSTANCES_KEY]) {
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

function helperVersion() {
  try {
    return typeof getTavernHelperVersion === "function" ? getTavernHelperVersion() : undefined;
  } catch {
    return undefined;
  }
}

function openingAdapter() {
  const scripts = typeof getScriptTrees === "function" ? getScriptTrees : undefined;
  const sync = typeof replaceVariables === "function" ? replaceVariables : undefined;
  const ctx = getSillyTavernContext();
  if (
    !scripts ||
    !sync ||
    !ctx?.getOneCharacter ||
    !ctx.writeExtensionFieldBulk ||
    !ctx.getRequestHeaders ||
    !supportsOpeningSync(helperVersion())
  )
    return null;
  return nativeOpening({
    context: getSillyTavernContext,
    editor: () => hostWindow().document.querySelector<HTMLInputElement>("#character_json_data"),
    request: (url, init) => hostWindow().fetch(url, init),
    read: () => ({ scripts: scripts({ type: "character" }), variables: getVariables({ type: "character" }) }),
    replace: (variables) => sync(variables, { type: "character" }),
  });
}
const opening = openingAdapter();
const installations = createInstallManager(
  {
    character() {
      return selectedCharacter(getSillyTavernContext())?.avatar ?? null;
    },
    names: () => getWorldbookNames(),
    bindings: () => getCharWorldbookNames("current"),
    book: (name) => getWorldbook(name),
    verifyBookSave: (name) =>
      verifyWorldbookSave(name, getSillyTavernContext(), (url, init) => hostWindow().fetch(url, init)),
    ...characterRegexHost(getTavernRegexes, updateTavernRegexesWith, {
      context: getSillyTavernContext,
      request: (url, init) => hostWindow().fetch(url, init),
    }),
    regexRewriteWarning(character, rows) {
      try {
        const ctx = getSillyTavernContext();
        if (ctx?.writeExtensionFieldBulk && ctx.getRequestHeaders) return null;
        return legacyPromptWarning(ctx) ?? characterRegexRewriteWarning(ctx, character, rows, helperVersion());
      } catch {
        return null;
      }
    },
    packs: () => readCharacterPacks(getVariables),
    ...opening,
    updateBook: createWorldbookUpdater(
      (name, update) => updateWorldbookWith(name, update),
      () => getSillyTavernContext(),
    ),
    createBook: (name) => createWorldbook(name, []),
    records: () => readInstallRecords() as Record<string, RecordSet>,
    saveRecords: saveInstallRecords,
    withInstallLock: (operation) =>
      withInstallLock(() => {
        if (liveOfficialInstanceCount() > 1) throw new Error(DUPLICATE_CLIENT_ERROR);
        return operation();
      }),
    uuid: () => randomUuid(),
  },
  { compatibilityMode: SCRIPT_CHANNEL === "compatibility" },
);

async function checkInstallCompatibility(): Promise<{
  state: "compatible" | "version_mismatch" | "client_unverified" | "channel_unavailable" | "unverified";
  required?: string;
  publishedAt?: string;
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
        const publishedAt =
          typeof result.publishedAt === "string" && result.publishedAt.trim() ? result.publishedAt.trim() : undefined;
        if (result.compatible === true && result.required === CLIENT_VERSION) {
          return { state: "compatible", ...(publishedAt ? { publishedAt } : {}) };
        }
        if (result.compatible === false && result.reason === "channel_unavailable") {
          return { state: "channel_unavailable" };
        }
        if (result.compatible === false && result.reason === "client_unverified") {
          return { state: "client_unverified", ...(publishedAt ? { publishedAt } : {}) };
        }
        if (
          result.compatible === false &&
          result.reason === "version_mismatch" &&
          typeof result.required === "string"
        ) {
          return { state: "version_mismatch", required: result.required, ...(publishedAt ? { publishedAt } : {}) };
        }
      }
    }
  } catch {
    // A failed check does not authorize host writes.
  }
  return { state: "unverified" };
}

function resolveChatWorldbookName(): string | null {
  try {
    if (typeof getChatWorldbookName === "function") {
      const fromHelper = getChatWorldbookName("current");
      if (typeof fromHelper === "string" && fromHelper.trim().length > 0) return fromHelper;
    }
  } catch {
    // Fallback to SillyTavern context when helper API is unavailable or throws.
  }
  try {
    const ctx = getSillyTavernContext();
    const fromMeta = ctx?.chatMetadata?.world_info;
    if (typeof fromMeta === "string" && fromMeta.trim().length > 0) return fromMeta;
  } catch {
    // Ignore unreadable chat metadata.
  }
  return null;
}

async function contextPayload() {
  const bindings = getCharWorldbookNames("current");
  const character = selectedCharacter(getSillyTavernContext());
  return {
    connected: true,
    characterName: character?.name ?? null,
    characterAvatar: character?.avatar ?? null,
    worldbooks: {
      primary: bindings.primary,
      additional: bindings.additional || [],
      chat: resolveChatWorldbookName(),
      available: getWorldbookNames(),
    },
    installationScan: null,
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    clientVersion: CLIENT_VERSION,
    clientChannel: SCRIPT_CHANNEL,
    clientBuildToken: CLIENT_BUILD_TOKEN,
    clientBuiltAt: CLIENT_BUILT_AT,
    canOpenExternalUrl: hasNativeExternalOpener(hostWindow()),
  };
}

function closeOverlay() {
  installations.cancelAll();
  const closingFrame = activeFrame;
  activeFrame = null;
  verifiedFrame = null;
  cleanupOverlayListeners?.();
  closeGuard = null;
  setToolbarSpace = null;
  acceptWebBuild = null;
  cleanupOverlayListeners = null;
  if (closingFrame) {
    try {
      hostJQuery()(`#${OVERLAY_ID}`).remove();
    } catch {
      // Host DOM may already be tearing down.
    }
  }
}

function teardownHost() {
  removeMenuActions?.();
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

  if (activeFrame?.isConnected) {
    activeFrame.focus();
    return;
  }
  closeOverlay();
  const previousFocus = hostDocument.activeElement;
  const flush = host.matchMedia("(max-width: 768px), (pointer: coarse)");
  const applyResponsiveShell = (overlayEl: HTMLElement | undefined, cardEl: HTMLElement | undefined) => {
    if (!overlayEl || !cardEl) return;
    const narrow = flush.matches;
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
  $frame.attr("title", "创意工坊");
  $frame.attr("allow", "clipboard-write");
  const frame = $frame[0];
  closeGuard = createCloseGuard({
    nextId: randomUuid,
    ask: (requestId) => send(frame, { type: "cw:request-close-state", requestId }),
    confirm: (unknown, choose) => showCloseDialog($overlay[0], unknown, choose),
    resume: () => frame.focus(),
    close: closeOverlay,
  });
  const close = closeGuard.request;
  const $bar = host$("<div>").css({
    display: "flex",
    flexShrink: "0",
    alignItems: "center",
    justifyContent: "space-between",
    background: "#111318",
    top: "0",
    left: "0",
    right: "0",
    zIndex: 1,
    paddingRight: "env(safe-area-inset-right, 0px)",
    borderBottom: "1px solid rgba(200, 174, 130, .2)",
  });
  const $closeButton = host$("<button type='button'>")
    .attr("aria-label", "关闭创意工坊")
    .attr("title", "关闭创意工坊 (Esc)")
    .text("关闭工坊  ×")
    .css({
      minHeight: "40px",
      flexShrink: "0",
      border: "0",
      background: "transparent",
      color: "rgba(244, 240, 232, 0.92)",
      font: "14px/1.2 system-ui",
      padding: "0 16px",
      cursor: "pointer",
    })
    .on("mouseenter", () => {
      $closeButton.css({
        background: "rgba(40, 44, 56, 0.92)",
        color: "#ffffff",
      });
    })
    .on("mouseleave", () => {
      $closeButton.css({
        background: "transparent",
        color: "rgba(244, 240, 232, 0.92)",
      });
    })
    .on("click", (event: Event) => {
      event.stopPropagation();
      close();
    });
  const channel = { stable: "稳定", staging: "预览", compatibility: "兼容" }[SCRIPT_CHANNEL];
  const builtAt = Date.parse(CLIENT_BUILT_AT);
  const buildCode = Number.isFinite(builtAt) ? ` #${Math.floor(builtAt / 1000).toString(36)}` : "";
  const $buildStamp = host$("<span>").css({
    marginLeft: "calc(14px + env(safe-area-inset-left, 0px))",
    marginRight: "4px",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "#9a958d",
    font: "clamp(9px, 2.8vw, 11px)/16px system-ui",
    whiteSpace: "nowrap",
  });
  const $buildCode = host$("<span>").text(buildCode).css({ fontFamily: "ui-monospace, monospace" });
  const showBuild = (revision?: string) => {
    $buildStamp.text(`网页 ${revision?.slice(0, 8) ?? "未知"} · 脚本 ${CLIENT_VERSION} ${channel}`).append($buildCode);
    $buildStamp.attr("title", `网页 ${revision ?? "未知"} · 脚本 ${CLIENT_VERSION} ${channel} · ${CLIENT_BUILT_AT}`);
  };
  showBuild();
  // Bind responses to both a fresh challenge and one document, not the WindowProxy
  // retained across navigations. The load fallback also handles pages that never announce.
  let pendingBuild: { requestId: string; documentId?: string } | undefined;
  let visibleDocument: string | undefined;
  const hiddenDocuments = new Set<string>();
  const requestBuild = (documentId?: string) => {
    visibleDocument = undefined;
    showBuild();
    pendingBuild = { requestId: randomUuid(), ...(documentId ? { documentId } : {}) };
    send(frame, { type: "cw:request-web-build", ...pendingBuild });
  };
  acceptWebBuild = ({ type, requestId, revision, documentId }, detached = false) => {
    if (typeof documentId !== "string" || !/^[a-f0-9]{32}$/.test(documentId)) return;
    if (type === "cw:web-build-hidden") {
      const matches = documentId === visibleDocument || documentId === pendingBuild?.documentId;
      if (detached && !matches) return;
      hiddenDocuments.add(documentId);
      if (matches) {
        pendingBuild = undefined;
        visibleDocument = undefined;
        showBuild();
      }
      return;
    }
    if (hiddenDocuments.has(documentId)) return;
    if (type === "cw:web-build-ready") {
      requestBuild(documentId);
      return;
    }
    if (
      !pendingBuild ||
      requestId !== pendingBuild.requestId ||
      (pendingBuild.documentId && pendingBuild.documentId !== documentId) ||
      typeof revision !== "string" ||
      !/^[a-f0-9]{40}$/.test(revision)
    )
      return;
    pendingBuild = undefined;
    visibleDocument = documentId;
    showBuild(revision);
  };
  const requestWebBuild = () => {
    if (activeFrame === frame) requestBuild();
  };
  frame.addEventListener("load", requestWebBuild);
  $bar.append($buildStamp, $closeButton);
  $card.append($bar, $frame);
  $overlay.append($card).appendTo(hostDocument.body);
  applyResponsiveShell($overlay[0], $card[0]);
  // Keep the touch iframe at (0,0). Until the page reserves its own top band,
  // put the bar after the iframe so even an older page stays usable.
  let reserved: boolean | null = null;
  const placeToolbar = () => {
    const bottom = reserved === null && flush.matches;
    $bar.css({
      position: reserved ? "absolute" : "static",
      order: bottom ? "1" : "0",
      paddingTop: bottom ? "0" : "env(safe-area-inset-top, 0px)",
      paddingBottom: bottom ? "env(safe-area-inset-bottom, 0px)" : "0",
    });
  };
  setToolbarSpace = (next) => {
    if (reserved === next) return;
    reserved = next;
    placeToolbar();
  };
  placeToolbar();
  activeFrame = frame;
  $closeButton[0].focus();

  const onResize = () => {
    if (!$overlay[0]?.isConnected) {
      cleanupOverlayListeners?.();
      cleanupOverlayListeners = null;
      return;
    }
    applyResponsiveShell($overlay[0], $card[0]);
    if (reserved === null) placeToolbar();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!$overlay[0]?.isConnected) {
      cleanupOverlayListeners?.();
      cleanupOverlayListeners = null;
      return;
    }
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
    // Let Escape dismiss the confirmation first; do not affect a chat behind the overlay.
    event.stopPropagation();
    if ($overlay[0].querySelector("dialog[open]")) return;
    event.preventDefault();
    if (!event.repeat) close();
  };
  flush.addEventListener("change", onResize);
  host.addEventListener("resize", onResize);
  host.addEventListener("keydown", onKeyDown, true);
  cleanupOverlayListeners = () => {
    frame.removeEventListener("load", requestWebBuild);
    closeGuard?.dispose();
    flush.removeEventListener("change", onResize);
    host.removeEventListener("resize", onResize);
    host.removeEventListener("keydown", onKeyDown, true);
    if (previousFocus?.isConnected && "focus" in previousFocus) (previousFocus as HTMLElement).focus();
  };

  $overlay.on("click", (event: Event) => {
    if (event.target === $overlay[0]) close();
  });

  const origin = workshopOrigin();
  const target = new URL("/", origin);
  target.searchParams.set("embed", "1");
  target.searchParams.set("hostToolbar", "1");
  target.searchParams.set("hostBuildStamp", "1");
  target.searchParams.set("clientVersion", CLIENT_VERSION);
  target.searchParams.set("clientChannel", SCRIPT_CHANNEL);
  const hostOriginParam = resolveHostOriginParam(host.location);
  if (hostOriginParam) {
    target.searchParams.set("hostOrigin", hostOriginParam);
  }
  $frame.attr("referrerpolicy", "origin");
  $frame.attr("src", target.toString());
}

async function verifyFrame(frame: HTMLIFrameElement) {
  const result = await checkInstallCompatibility();
  if (frame === activeFrame) {
    if (result.state === "compatible") verifiedFrame = frame;
    else if (result.state !== "unverified") verifiedFrame = null;
  }
  return result;
}

function onMessage(
  event: MessageEvent<{
    type?: string;
    intent: InstallIntent;
    installWriteProtocol?: unknown;
    previewId?: string;
    worldbooks?: unknown;
    repairIds?: unknown;
    requestId?: string;
    dirty?: unknown;
    reserved?: unknown;
    revision?: unknown;
    documentId?: unknown;
    url?: unknown;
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
    // A pagehide can arrive after Chromium has detached the sending document.
    // This exact-origin exception can only clear the matching active document ID;
    // version assertions and all other protocol messages still require frame identity.
    if (event.source === null && activeFrame?.isConnected && data.type === "cw:web-build-hidden") {
      acceptWebBuild?.({ type: data.type, documentId: data.documentId }, true);
      return;
    }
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
    void Promise.all([contextPayload(), verifyFrame(frame)])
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
  if (data.type === "cw:web-build" || data.type === "cw:web-build-ready" || data.type === "cw:web-build-hidden") {
    acceptWebBuild?.({ type: data.type, requestId, revision: data.revision, documentId: data.documentId });
    return;
  }
  if (data.type === "cw:toolbar-space") {
    if (!Array.isArray(data) && Object.keys(data).length === 2 && typeof data.reserved === "boolean")
      setToolbarSpace?.(data.reserved);
    return;
  }
  if (data.type === "cw:close-state") {
    closeGuard?.receive(data);
    return;
  }
  if (data.type === "cw:close") {
    if (Object.keys(data).length === 1) closeGuard?.request();
    return;
  }
  const handlers: Record<string, () => unknown> = {
    "cw:scan": () => installations.scan(data.worldbooks),
    "cw:convert-legacy": () => installations.convertLegacy(data.worldbooks),
    "cw:repair-ambiguous": () => installations.repairAmbiguous(data.worldbooks, data.repairIds),
    "cw:preview-install": () => installations.preview(data.intent),
    "cw:confirm-install": () => installations.confirm(String(data.previewId ?? "")),
    "cw:cancel-install": () => installations.cancel(String(data.previewId ?? "")),
    "cw:open-external-url": () => openExternalUrlInHost(hostWindow(), data.url, workshopOrigin()),
  };
  const handler = handlers[data.type];
  if (handler) {
    let notStarted = data.type === "cw:confirm-install";
    Promise.resolve()
      .then(async () => {
        if (
          data.type === "cw:preview-install" ||
          data.type === "cw:confirm-install" ||
          data.type === "cw:repair-ambiguous" ||
          data.type === "cw:convert-legacy"
        ) {
          if (liveOfficialInstanceCount() > 1) throw new Error(DUPLICATE_CLIENT_ERROR);
          if (data.installWriteProtocol !== INSTALL_WRITE_PROTOCOL)
            throw new Error("网页与工坊脚本的写入协议不匹配，请刷新网页并更新脚本。仍可浏览和扫描。");
          if (
            data.type === "cw:preview-install" &&
            (data.intent?.action === "install" || data.intent?.action === "update") &&
            !data.intent?.project?.entries
          )
            throw new Error("缺少所选版本的条目数量，请重新获取整个版本。");
          // Confirmation must use the stored plan, never a second action supplied by the frame.
          const action =
            data.type === "cw:confirm-install"
              ? installations.previewAction(String(data.previewId ?? ""))
              : data.intent?.action;
          const local =
            data.type === "cw:repair-ambiguous" ||
            data.type === "cw:convert-legacy" ||
            action === "uninstall" ||
            action === "migrate";
          if (!(local && verifiedFrame === frame) && (await verifyFrame(frame)).state !== "compatible")
            throw new Error("无法确认当前客户端可安装。请检查网络或更新工坊脚本后重开工坊。");
        }
        if (activeFrame !== frame || workshopOrigin() !== origin) throw new Error("会话已关闭");
        // Only the checks above are guaranteed not to have entered the write handler.
        notStarted = false;
        return handler();
      })
      .then((result) => send(frame, { type: `${data.type}-result`, requestId: data.requestId, ok: true, result }))
      .catch((error) =>
        send(frame, {
          type: `${data.type}-result`,
          requestId: data.requestId,
          ok: false,
          ...(notStarted ? { writeOutcome: "not_started" } : {}),
          ...(error instanceof InstallWriteError
            ? { writeOutcome: error.writeOutcome, message: error.receipt }
            : { message: String(error?.message ?? error) }),
        }),
      );
  }
}

async function openWithAgreement(): Promise<void> {
  let acceptedBefore = false;
  try {
    acceptedBefore = localStorage.getItem(AGREEMENT_KEY) === "true";
  } catch {
    // Storage can be disabled in embedded browsers. Always ask in that case.
  }
  if (!acceptedBefore) {
    const accepted = await showAgreement();
    if (!accepted) return;
    try {
      localStorage.setItem(AGREEMENT_KEY, "true");
    } catch {
      // The current acceptance still applies. The next open will ask again.
    }
  }
  showOverlay();
}

// Changing a character script's button list can trigger a full character
// save just by selecting the card. Only listen to existing script events.
function bindScriptActions() {
  const actions = [
    {
      name: OPEN_BUTTON_NAME,
      run: () => void openWithAgreement().catch((error) => console.error("[CreativeWorkshop] open failed", error)),
    },
    {
      name: SETTINGS_BUTTON_NAME,
      run: () =>
        void showOriginSettings(originSettings.open()).catch((error) =>
          console.error("[CreativeWorkshop] settings failed", error),
        ),
    },
  ];
  try {
    if (typeof eventOn === "function" && typeof getButtonEvent === "function") {
      for (const action of actions) eventOn(getButtonEvent(action.name), action.run);
      const existing = typeof getScriptButtons === "function" ? getScriptButtons() : [];
      return actions.filter((action) => !existing.some((button) => button.name === action.name));
    }
  } catch (error) {
    console.error("[CreativeWorkshop] script button bind failed", error);
  }
  return actions;
}

function mountMissingActions(doc: Document) {
  const buttons = bindScriptActions().map(({ name, run }) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "list-group-item flex-container flexGap5";
    button.style.cssText = "background:transparent;border:0;color:inherit;font:inherit;padding:5px;cursor:pointer";
    button.textContent = name;
    button.onclick = run;
    return button;
  });
  if (!buttons.length) return;
  // SillyTavern can create the extensions menu after the script starts.
  const observer = new MutationObserver(attach);
  function attach() {
    const menu = doc.getElementById("extensionsMenu");
    if (!menu) return;
    observer.disconnect();
    menu.append(...buttons);
  }
  observer.observe(doc.body, { childList: true });
  attach();
  return () => {
    observer.disconnect();
    for (const button of buttons) button.remove();
  };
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
      removeMenuActions = mountMissingActions(host.document);
    });
  });
}

installButton();
