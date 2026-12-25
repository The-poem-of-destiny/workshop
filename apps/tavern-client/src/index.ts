/* SillyTavern script: Creative Workshop host, installer and bridge. */
import {
  INSTALL_WRITE_PROTOCOL,
  type InstallConfirmOptions,
  type InstallIntent,
  MANUAL_ASSOCIATION_PROTOCOL,
} from "@workshop/contracts/install";
import { WORLDBOOK_MANAGER_PROTOCOL } from "@workshop/contracts/worldbook-manager";
import { createComparisonCache } from "./comparison-cache.js";
import { describeWindowSizeFailure, logHelp, logProblem, setClientLabel, setWebRevision } from "./diagnostics.js";
import {
  hostWindow,
  overlayMountRoot,
  showAgreement,
  showCloseDialog,
  showHostToast,
  showOriginSettings,
} from "./dialogs.js";
import { createInstallManager } from "./install.js";
import { selectedCharacter } from "./install-discovery.js";
import { extractDiagnostic, InstallDiagnosticError } from "./install-error.js";
import type { InstallHost, RecordSet } from "./install-model.js";
import { readInstallRecords, saveInstallRecords, withInstallLock } from "./install-registry.js";
import { InstallWriteError } from "./installation.js";
import { createCloseGuard, hasNativeExternalOpener, openExternalUrlInHost, resolveHostOriginParam } from "./lib.js";
import { manualAccountIdentity } from "./manual-account-identity.js";
import { createManualAssociations } from "./manual-association.js";
import { nativeOpening, supportsOpeningSync } from "./opening-host.js";
import { createOriginSettings, SCRIPT_RUNTIME } from "./origin-settings.js";
import { readCharacterPacks } from "./pack-host.js";
import { characterRegexHost, characterRegexRewriteWarning, legacyPromptWarning } from "./regex-host.js";
import { monitorStartup, reportStartupBlocked } from "./startup.js";
import { createWorldbookUpdater, verifyWorldbookSave } from "./worldbook-host.js";
import { createWorldbookManager } from "./worldbook-manager.js";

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
const OVERLAY_STYLE = `
:host {
  all: initial !important;
  position: fixed !important;
  top: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  left: 0 !important;
  width: var(--cw-host-width, auto) !important;
  height: var(--cw-host-height, auto) !important;
  z-index: 2147483600 !important;
  display: block !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
  color-scheme: dark !important;
  font-family: system-ui, -apple-system, sans-serif !important;
  font-size: 14px !important;
  line-height: 1.4 !important;
  color: #f4f0e8 !important;
  -webkit-text-size-adjust: 100% !important;
}
.cw-backdrop {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 12px;
  display: flex;
  align-items: stretch;
  justify-content: center;
  background: rgba(6, 7, 10, 0.76);
  backdrop-filter: blur(6px);
}
.cw-card {
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(1720px, 100%);
  height: 100%;
  margin: 0;
  padding: 0;
  background: #111318;
  border: 1px solid rgba(200, 174, 130, 0.2);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 24px 72px rgba(0, 0, 0, 0.55);
}
.cw-bar {
  box-sizing: border-box;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0;
  padding: 0 env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
  background: #111318;
  border-bottom: 1px solid rgba(200, 174, 130, 0.2);
}
.cw-build-stamp {
  box-sizing: border-box;
  margin: 0 4px 0 14px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #9a958d;
  font: clamp(9px, 2.8vw, 11px)/16px system-ui, -apple-system, sans-serif;
  white-space: nowrap;
}
.cw-build-code {
  font-family: ui-monospace, monospace;
}
.cw-close {
  box-sizing: border-box;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  min-height: 40px;
  margin: 0;
  padding: 0 16px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: rgba(244, 240, 232, 0.92);
  font: 14px/1.2 system-ui, -apple-system, sans-serif;
  white-space: nowrap;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  touch-action: manipulation;
}
@media (hover: hover) {
  .cw-close:hover {
    background: rgba(40, 44, 56, 0.92);
    color: #ffffff;
  }
}
.cw-close:focus-visible {
  outline: 2px solid #e8cb99;
  outline-offset: -2px;
}
/* Probe the actual CSS features required by the embedded page before loading it. */
@layer cw-probe {
  @media (width >= 0px) {
    @supports (height: 1dvh) and (translate: 0) and (color: color-mix(in oklab, #000, #fff)) {
      .cw-frame { --cw-layout-ready: 1; }
    }
  }
}
.cw-frame {
  box-sizing: border-box;
  display: block;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  height: auto;
  margin: 0;
  padding: 0;
  border: 0;
  background: #111318;
}
.cw-startup {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: min(380px, 82%);
  max-height: 70%;
  overflow: auto;
  padding: 20px;
  border-radius: 12px;
  background: #22242b;
  box-shadow: 0 8px 36px #0009;
}
.cw-startup p { margin: 0 0 16px; line-height: 1.6; }
.cw-startup > button {
  cursor: pointer;
  min-height: 44px;
  padding: 0 16px;
  margin: 0 8px 8px 0;
  border: 1px solid #c8ae82;
  border-radius: 8px;
  background: transparent;
  color: #f4f0e8;
  font: inherit;
}
.cw-startup > button:first-of-type { background: #e8cb99; color: #111318; }
.cw-diag {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(200, 174, 130, 0.28);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.28);
  font-size: 12px;
}
.cw-diag summary {
  cursor: pointer;
  color: #e8cb99;
  user-select: none;
}
.cw-diag-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
.cw-diag-copy {
  cursor: pointer;
  padding: 4px 10px;
  border: 1px solid rgba(200, 174, 130, 0.45);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.08);
  color: #f4f0e8;
  font: 12px/1.4 system-ui, -apple-system, sans-serif;
}
.cw-diag-pre {
  margin: 8px 0 0;
  padding: 8px;
  max-height: 180px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.35);
  color: #e8dfcf;
  font: 11px/1.5 ui-monospace, monospace;
  user-select: text;
}
dialog::backdrop {
  background: rgba(0, 0, 0, 0.72);
}
@media (max-width: 768px), (pointer: coarse) {
  .cw-backdrop {
    padding: 0;
    background: #111318;
    backdrop-filter: none;
  }
  .cw-card {
    width: 100%;
    height: 100%;
    padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .cw-bar {
    padding: env(safe-area-inset-top, 0px) 0 0 0;
  }
}
`;

type WebBuildMessage = { type: string; requestId?: string; revision?: unknown; documentId?: unknown };
let acceptWebBuild: ((message: WebBuildMessage, detached?: boolean) => void) | null = null;
let closeGuard: ReturnType<typeof createCloseGuard> | null = null;
let requestOverlayClose: (() => void) | null = null;
let verifiedFrame: HTMLIFrameElement | null = null;
let activeFrame: HTMLIFrameElement | null = null;
let cleanupOverlayListeners: (() => void) | null = null;
let removeMenuActions: (() => void) | undefined;

const SCRIPT_CHANNEL = SCRIPT_RUNTIME.channel;
setClientLabel(CLIENT_VERSION + " " + SCRIPT_CHANNEL);
let startup: ReturnType<typeof monitorStartup> | undefined;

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
const installationHost: InstallHost = {
  character() {
    return selectedCharacter(getSillyTavernContext())?.avatar ?? null;
  },
  names: () => getWorldbookNames(),
  bindings: () => getCharWorldbookNames("current"),
  book: (name) => getWorldbook(name),
  verifyBookSave: (name) =>
    verifyWorldbookSave(name, getSillyTavernContext(), (url, init) => hostWindow().fetch(url, init)),
  // Resolve host globals lazily so an older helper without them fails the regex
  // operation with a reported error instead of aborting the whole script at load.
  ...characterRegexHost(
    (options) => getTavernRegexes(options),
    (updater, options) => updateTavernRegexesWith(updater, options),
    {
      context: getSillyTavernContext,
      request: (url, init) => hostWindow().fetch(url, init),
    },
  ),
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
  comparisonCache: createComparisonCache(),
  withInstallLock: (operation) =>
    withInstallLock(() => {
      if (liveOfficialInstanceCount() > 1) throw new Error(DUPLICATE_CLIENT_ERROR);
      return operation();
    }),
  uuid: () => randomUuid(),
};
const installations = createInstallManager(installationHost, { compatibilityMode: SCRIPT_CHANNEL === "compatibility" });
function manualBrowserStorage() {
  try {
    const id = getScriptId()?.trim();
    const host = hostWindow();
    const requestHeaders = getSillyTavernContext()?.getRequestHeaders;
    if (
      !id ||
      !requestHeaders ||
      !window.navigator.locks ||
      !globalThis.crypto?.subtle ||
      host.location.origin === "null"
    )
      return null;
    const storage = host.localStorage;
    // Accessing storage may throw in a restricted browser; don't announce support then.
    void storage.length;
    return { id, host, storage, requestHeaders };
  } catch {
    return null;
  }
}

function createTimeoutSignal(ms: number): { signal?: AbortSignal; clear: () => void } {
  if (typeof AbortController !== "function") return { clear: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
  };
}

async function manualStorage() {
  const browser = manualBrowserStorage();
  if (!browser) return null;
  const { id, host, storage, requestHeaders } = browser;
  const endpoint = new URL("/api/users/me", host.location.href);
  if (endpoint.origin !== host.location.origin || endpoint.origin === "null") return null;
  // The upstream Tavern endpoint derives the identity from the authenticated
  // session. Never infer it from a display name, character, cached accountStorage
  // handle, browser cookie, or the Workshop iframe.
  const origin = workshopOrigin();
  const timeout = createTimeoutSignal(4000);
  try {
    const response = await host.fetch(endpoint, {
      method: "GET",
      headers: requestHeaders(),
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      ...(timeout.signal ? { signal: timeout.signal } : {}),
    });
    if (!response.ok) return null;
    const account = manualAccountIdentity(await response.json());
    if (!account || origin !== workshopOrigin() || id !== getScriptId()?.trim()) return null;
    // Both the identity and this browser-local key are confined to the Tavern origin.
    return {
      storage,
      key: JSON.stringify(["cw-manual-local-v1", host.location.pathname, origin, SCRIPT_CHANNEL, id, ...account]),
    };
  } catch {
    return null;
  } finally {
    timeout.clear();
  }
}

const manualAssociations = createManualAssociations(installationHost, manualStorage);

function resolveGlobalWorldbookNames(): string[] {
  try {
    if (typeof getGlobalWorldbookNames === "function") {
      const names = getGlobalWorldbookNames();
      if (Array.isArray(names)) {
        return names.filter((name): name is string => typeof name === "string" && name.trim().length > 0);
      }
    }
  } catch {
    // Ignore when TavernHelper does not expose global worldbook names.
  }
  return [];
}

function resolveCharacterRegexEnabled(): boolean | null {
  try {
    if (typeof isCharacterTavernRegexesEnabled === "function") {
      const enabled = isCharacterTavernRegexesEnabled();
      if (typeof enabled === "boolean") return enabled;
    }
  } catch {
    // Ignore when TavernHelper does not expose character regex enable state.
  }
  return null;
}

const worldbookManager = createWorldbookManager({
  getContext: getSillyTavernContext,
  getCharWorldbookNames: () => getCharWorldbookNames("current"),
  getChatWorldbookName: resolveChatWorldbookName,
  getGlobalWorldbookNames: resolveGlobalWorldbookNames,
  getWorldbookNames: () => getWorldbookNames(),
  getWorldbook: (name) => getWorldbook(name),
  updateWorldbookWith: installationHost.updateBook,
  verifyWorldbookSave: (name) => installationHost.verifyBookSave!(name),
  isCharacterTavernRegexesEnabled: resolveCharacterRegexEnabled,
  getTavernRegexes,
  preflightRegex: installationHost.preflightRegex!,
  updateRegex: installationHost.updateRegex,
  regexRewriteWarning: (character, rows) => installationHost.regexRewriteWarning?.(character, rows) ?? null,
  withInstallLock: installationHost.withInstallLock!,
});

function sanitizeCompatDiagnosticToken(value: unknown, maxLength = 80): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().slice(0, maxLength);
  return !trimmed || /[\u0000-\u0020\u007f]/.test(trimmed) ? "" : trimmed;
}

type InstallCompatibilityResult = {
  state: "compatible" | "version_mismatch" | "client_unverified" | "channel_unavailable" | "unverified";
  required?: string;
  publishedAt?: string;
  diagnostic?: string;
};

function parseCompatSuccess(result: unknown): InstallCompatibilityResult {
  if (!result || typeof result !== "object") return { state: "unverified" };
  const record = result as Record<string, unknown>;
  if (record.channel !== SCRIPT_CHANNEL) return { state: "unverified" };
  const publishedAt =
    typeof record.publishedAt === "string" && record.publishedAt.trim() ? record.publishedAt.trim() : undefined;
  if (record.compatible === true && record.required === CLIENT_VERSION) {
    return { state: "compatible", ...(publishedAt ? { publishedAt } : {}) };
  }
  if (record.compatible === false && record.reason === "channel_unavailable") {
    return { state: "channel_unavailable" };
  }
  if (record.compatible === false && record.reason === "client_unverified") {
    return { state: "client_unverified", ...(publishedAt ? { publishedAt } : {}) };
  }
  if (record.compatible === false && record.reason === "version_mismatch" && typeof record.required === "string") {
    return { state: "version_mismatch", required: record.required, ...(publishedAt ? { publishedAt } : {}) };
  }
  return { state: "unverified" };
}

async function readCompatErrorDiagnostic(response: Response): Promise<string | undefined> {
  const status = typeof response.status === "number" && response.status > 0 ? response.status : 0;
  let bodyCode = "";
  let bodyRequestId = "";
  try {
    const body: unknown = await response.json();
    const errObj =
      body && typeof body === "object" && !Array.isArray(body) ? (body as { error?: unknown }).error : null;
    if (errObj && typeof errObj === "object" && !Array.isArray(errObj)) {
      bodyCode = sanitizeCompatDiagnosticToken((errObj as { code?: unknown }).code, 64);
      bodyRequestId = sanitizeCompatDiagnosticToken((errObj as { requestId?: unknown }).requestId, 128);
    }
  } catch {
    // Non-JSON error response (e.g. proxy 502 HTML).
  }
  const headerRequestId = sanitizeCompatDiagnosticToken(
    response.headers?.get?.("x-request-id") || response.headers?.get?.("cf-ray"),
    128,
  );
  const requestId = bodyRequestId || headerRequestId;
  const head = [status > 0 ? `HTTP ${status}` : "", bodyCode ? `(${bodyCode})` : ""].filter(Boolean).join(" ");
  if (requestId) return head ? `${head} · ${requestId}` : requestId;
  return head || undefined;
}

async function checkInstallCompatibility(): Promise<InstallCompatibilityResult> {
  const url = new URL("/api/v1/client/compatibility", workshopOrigin());
  url.searchParams.set("version", CLIENT_VERSION);
  url.searchParams.set("channel", SCRIPT_CHANNEL);
  url.searchParams.set("token", CLIENT_BUILD_TOKEN);
  const timeout = createTimeoutSignal(5000);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      ...(timeout.signal ? { signal: timeout.signal } : {}),
    });
    if (response.ok) return parseCompatSuccess(await response.json());
    const diagnostic = await readCompatErrorDiagnostic(response);
    logProblem(
      "CW-VERIFY",
      "宿主通信",
      "无法核实安装权限，服务端返回异常，仍可浏览和扫描",
      new Error(diagnostic || `HTTP ${response.status}`),
      "warn",
    );
    return { state: "unverified", ...(diagnostic ? { diagnostic } : {}) };
  } catch (error) {
    logProblem("CW-VERIFY", "宿主通信", "无法核实安装权限，仍可浏览和扫描", error, "warn");
  } finally {
    timeout.clear();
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
      global: resolveGlobalWorldbookNames(),
      available: getWorldbookNames(),
    },
    installationScan: null,
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL,
    ...(manualBrowserStorage() ? { manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL } : {}),
    clientVersion: CLIENT_VERSION,
    clientChannel: SCRIPT_CHANNEL,
    clientBuildToken: CLIENT_BUILD_TOKEN,
    clientBuiltAt: CLIENT_BUILT_AT,
    canOpenExternalUrl: hasNativeExternalOpener(hostWindow()),
  };
}

function closeOverlay() {
  installations.cancelAll();
  manualAssociations.reset();
  startup?.dispose();
  startup = undefined;
  setWebRevision();
  const closingFrame = activeFrame;
  activeFrame = null;
  verifiedFrame = null;
  cleanupOverlayListeners?.();
  closeGuard = null;
  requestOverlayClose = null;
  acceptWebBuild = null;
  cleanupOverlayListeners = null;
  if (closingFrame) {
    try {
      hostWindow().document.getElementById(OVERLAY_ID)?.remove();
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

async function showOverlay(): Promise<boolean> {
  const host = hostWindow();
  const hostDocument = host.document;

  closeOverlay();
  const previousFocus = hostDocument.activeElement;
  hostDocument.getElementById(OVERLAY_ID)?.remove();

  // Open Shadow DOM isolates the close bar, iframe shell and close dialog from
  // SillyTavern host/theme CSS while keeping the close bar in normal flex flow above the iframe.
  const overlay = hostDocument.createElement("div");
  overlay.id = OVERLAY_ID;
  const shadow = overlay.attachShadow({ mode: "open" });

  const style = hostDocument.createElement("style");
  style.textContent = OVERLAY_STYLE;

  const backdrop = hostDocument.createElement("div");
  backdrop.className = "cw-backdrop";

  const card = hostDocument.createElement("div");
  card.className = "cw-card";

  const frame = hostDocument.createElement("iframe");
  frame.className = "cw-frame";
  frame.title = "创意工坊";
  frame.setAttribute("frameborder", "0");
  frame.setAttribute("allow", "clipboard-write");

  let retry = false;
  let frameLoaded = false;
  const hostOriginParam = resolveHostOriginParam(host.location);
  closeGuard = createCloseGuard({
    nextId: randomUuid,
    ask: (requestId) => send(frame, { type: "cw:request-close-state", requestId }),
    confirm: (unknown, choose) => showCloseDialog(backdrop, unknown, choose),
    resume: () => {
      retry = false;
      startup?.focus();
    },
    close: () => {
      closeOverlay();
      if (retry) void openWindow();
    },
    unknownImmediately: !hostOriginParam,
  });
  const requestClose = closeGuard.request;
  function close() {
    retry = false;
    // No document was opened yet or on an unsupported engine, so there is nothing to discard.
    if (!frameLoaded) {
      closeOverlay();
      return true;
    }
    return requestClose();
  }
  requestOverlayClose = close;

  const bar = hostDocument.createElement("div");
  bar.className = "cw-bar";

  const closeButton = hostDocument.createElement("button");
  closeButton.type = "button";
  closeButton.className = "cw-close";
  closeButton.setAttribute("aria-label", "关闭创意工坊");
  closeButton.title = "关闭创意工坊 (Esc)";
  closeButton.textContent = "关闭工坊  ×";
  closeButton.addEventListener("click", (event) => {
    event.stopPropagation();
    close();
  });
  bar.append(closeButton);

  const channel = { stable: "稳定", staging: "预览", compatibility: "兼容" }[SCRIPT_CHANNEL];
  const builtAt = Date.parse(CLIENT_BUILT_AT);
  const buildCode = Number.isFinite(builtAt) ? ` #${Math.floor(builtAt / 1000).toString(36)}` : "";
  let buildStamp: HTMLElement | undefined;
  const showBuild = (revision?: string) => {
    setWebRevision(revision);
    try {
      if (!buildStamp) {
        const stamp = hostDocument.createElement("span");
        stamp.className = "cw-build-stamp";
        bar.insertBefore(stamp, closeButton);
        buildStamp = stamp;
      }
      const buildCodeEl = hostDocument.createElement("span");
      buildCodeEl.className = "cw-build-code";
      buildCodeEl.textContent = buildCode;
      buildStamp.textContent = "";
      buildStamp.append(
        hostDocument.createTextNode(`网页 ${revision?.slice(0, 8) ?? "未知"} · 脚本 ${CLIENT_VERSION} ${channel}`),
        buildCodeEl,
      );
      buildStamp.title = `网页 ${revision ?? "未知"} · 脚本 ${CLIENT_VERSION} ${channel} · ${CLIENT_BUILT_AT}`;
    } catch (error) {
      logProblem("CW-BUILD", "显示版本", "无法显示版本信息，继续打开工坊", error, "warn");
    }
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
    if (activeFrame !== frame) return;
    // Appending the iframe fires `load` for the initial about:blank document,
    // which inherits the host origin; posting there with the Workshop target origin
    // only logs a browser error. Cross-origin access throws once the site loads.
    try {
      if (frame.contentWindow?.location.href === "about:blank") return;
    } catch {
      // Cross-origin Workshop document: request its build stamp.
    }
    requestBuild();
  };
  frame.addEventListener("load", requestWebBuild);

  const mountRoot = overlayMountRoot(hostDocument);
  if (!mountRoot) throw new Error("宿主文档未就绪");
  card.append(bar, frame);
  backdrop.append(card);
  shadow.append(style, backdrop);
  activeFrame = frame;
  mountRoot.append(overlay);
  closeButton.focus();

  let removeViewportFallback: (() => void) | null = null;
  const onKeyDown = (event: KeyboardEvent) => {
    if (!overlay.isConnected) {
      cleanupOverlayListeners?.();
      cleanupOverlayListeners = null;
      return;
    }
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
    // Let Escape dismiss the confirmation first; do not affect a chat behind the overlay.
    event.stopPropagation();
    if (backdrop.querySelector("dialog[open]")) return;
    event.preventDefault();
    if (!event.repeat) close();
  };
  host.addEventListener("keydown", onKeyDown, true);
  cleanupOverlayListeners = () => {
    frame.removeEventListener("load", requestWebBuild);
    closeGuard?.dispose();
    removeViewportFallback?.();
    removeViewportFallback = null;
    host.removeEventListener("keydown", onKeyDown, true);
    if (previousFocus?.isConnected && "focus" in previousFocus) (previousFocus as HTMLElement).focus();
  };

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });

  const hasFrameSize = () => {
    const { width, height } = frame.getBoundingClientRect();
    return frame.isConnected && width > 0 && height > 0;
  };
  let fallbackApplied = false;
  const syncViewportFallback = () => {
    if (!overlay.isConnected) {
      removeViewportFallback?.();
      removeViewportFallback = null;
      return false;
    }
    if (typeof overlay.style?.setProperty !== "function") return false;
    const width = Math.floor(Number(host.innerWidth));
    const height = Math.floor(Number(host.innerHeight));
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
    overlay.style.setProperty("--cw-host-width", `${width}px`);
    overlay.style.setProperty("--cw-host-height", `${height}px`);
    return true;
  };
  if (!hasFrameSize()) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await new Promise<void>((resolve) => {
        if (typeof host.requestAnimationFrame === "function") {
          host.requestAnimationFrame(() => resolve());
        } else {
          setTimeout(resolve, 16);
        }
      });
      if (activeFrame !== frame) return false;
      if (hasFrameSize()) break;
      if (attempt === 0 && syncViewportFallback()) {
        fallbackApplied = true;
        host.addEventListener("resize", syncViewportFallback);
        removeViewportFallback = () => host.removeEventListener("resize", syncViewportFallback);
        if (hasFrameSize()) break;
      }
    }
    if (!hasFrameSize()) {
      throw new WindowSizeError(
        describeWindowSizeFailure(host, hostDocument, mountRoot, overlay, card, bar, frame, fallbackApplied),
      );
    }
  }

  const unsupported =
    typeof host.getComputedStyle === "function" &&
    host.getComputedStyle(frame).getPropertyValue("--cw-layout-ready").trim() !== "1";
  startup = monitorStartup(card, frame, () => {
    if (unsupported) {
      closeOverlay();
      void openWindow();
    } else if (requestClose()) retry = true;
  });

  if (unsupported) {
    startup.unsupportedLayout();
    reportStartupBlocked(workshopOrigin());
    return false;
  }
  const origin = workshopOrigin();
  const target = new URL("/", origin);
  target.searchParams.set("embed", "1");
  target.searchParams.set("hostToolbar", "1");
  target.searchParams.set("hostBuildStamp", "1");
  target.searchParams.set("clientVersion", CLIENT_VERSION);
  target.searchParams.set("clientChannel", SCRIPT_CHANNEL);
  if (hostOriginParam) {
    target.searchParams.set("hostOrigin", hostOriginParam);
  } else {
    startup.missingHostOrigin();
  }
  frame.setAttribute("referrerpolicy", "origin");
  frameLoaded = true;
  frame.src = target.toString();
  return true;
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
    manualAssociationProtocol?: unknown;
    worldbookManagerProtocol?: unknown;
    manual?: unknown;
    previewId?: string;
    conflictOptions?: InstallConfirmOptions;
    worldbooks?: unknown;
    bookName?: unknown;
    uid?: unknown;
    changes?: unknown;
    expectedCharacter?: unknown;
    repairIds?: unknown;
    requestId?: string;
    dirty?: unknown;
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

  if (!activeFrame?.isConnected || !event.source || event.source !== activeFrame.contentWindow) {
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

  if (data.type === "cw:diagnostic") {
    startup?.diagnostic(data);
    return;
  }
  if (isContextProbe) {
    if (requestId?.trim() && requestId.length <= 128 && !Array.isArray(data) && Object.keys(data).length === 2)
      startup?.receiveProbe();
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
      .catch((error) => {
        if (frame !== activeFrame) return;
        logProblem("CW-CONTEXT", "宿主通信", "网页已就绪，无法获取酒馆信息", error);
        send(frame, {
          type: "cw:context",
          ...(requestId !== undefined ? { requestId } : {}),
          connected: false,
          error: String(error?.message ?? error),
        });
      });
    return;
  }
  if (data.type === "cw:web-build" || data.type === "cw:web-build-ready" || data.type === "cw:web-build-hidden") {
    acceptWebBuild?.({ type: data.type, requestId, revision: data.revision, documentId: data.documentId });
    return;
  }
  if (data.type === "cw:toolbar-space") return;
  if (data.type === "cw:close-state") {
    closeGuard?.receive(data);
    return;
  }
  if (data.type === "cw:close") {
    if (Object.keys(data).length === 1) requestOverlayClose?.();
    return;
  }
  function localManual<T>(operation: () => T) {
    if (data?.manualAssociationProtocol !== MANUAL_ASSOCIATION_PROTOCOL || !manualBrowserStorage())
      throw new Error("该酒馆暂不支持手动关联。");
    if (liveOfficialInstanceCount() > 1) throw new Error(DUPLICATE_CLIENT_ERROR);
    return operation();
  }
  function localWorldbookManager<T>(operation: () => T) {
    if (data?.worldbookManagerProtocol !== WORLDBOOK_MANAGER_PROTOCOL)
      throw new Error("网页与工坊脚本的世界书管理协议不匹配，请刷新网页并更新脚本。");
    if (liveOfficialInstanceCount() > 1) throw new Error(DUPLICATE_CLIENT_ERROR);
    return operation();
  }
  const handlers: Record<string, () => unknown> = {
    "cw:manual-find": () => localManual(() => manualAssociations.find(data.manual)),
    "cw:manual-list": () => localManual(() => manualAssociations.list()),
    "cw:manual-associate": () => localManual(() => manualAssociations.associate(data.manual)),
    "cw:manual-unlink": () => localManual(() => manualAssociations.unlink(data.manual)),
    "cw:wb-snapshot": () => localWorldbookManager(() => worldbookManager.snapshotWorldbooks(data.worldbooks)),
    "cw:wb-read-entry": () =>
      localWorldbookManager(() =>
        worldbookManager.readEntry(String(data.bookName ?? ""), typeof data.uid === "number" ? data.uid : Number.NaN),
      ),
    "cw:wb-toggle": () => localWorldbookManager(() => worldbookManager.toggleWorldbooks(data.changes)),
    "cw:regex-snapshot": () => localWorldbookManager(() => worldbookManager.snapshotRegexes()),
    "cw:regex-toggle": () =>
      localWorldbookManager(() =>
        worldbookManager.toggleCharacterRegexes(String(data.expectedCharacter ?? ""), data.changes),
      ),
    "cw:scan": () => installations.scan(data.worldbooks),
    "cw:convert-legacy": () => installations.convertLegacy(data.worldbooks),
    "cw:repair-ambiguous": () => installations.repairAmbiguous(data.worldbooks, data.repairIds),
    "cw:preview-install": () => installations.preview(data.intent),
    "cw:confirm-install": () => installations.confirm(String(data.previewId ?? ""), data.conflictOptions),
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
      .catch((error) => {
        logProblem("CW-OPERATION", "宿主操作", "工坊请求执行失败", error);
        const diagnostic = extractDiagnostic(error);
        const rawMessage = String(error?.message ?? error);
        const payload =
          error instanceof InstallWriteError
            ? {
                writeOutcome: error.writeOutcome,
                message: error.receipt,
                ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}),
              }
            : error instanceof InstallDiagnosticError
              ? {
                  message: error.receipt,
                  ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}),
                }
              : {
                  message: rawMessage,
                  ...(diagnostic && diagnostic !== rawMessage ? { diagnostic } : {}),
                };
        send(frame, {
          type: `${data.type}-result`,
          requestId: data.requestId,
          ok: false,
          ...(notStarted ? { writeOutcome: "not_started" } : {}),
          ...payload,
        });
      });
  }
}

class WindowSizeError extends Error {
  override name = "WindowSizeError";
}

async function openWindow(): Promise<boolean> {
  try {
    return await showOverlay();
  } catch (error) {
    closeOverlay();
    notifyHostError(error instanceof WindowSizeError ? "检查窗口尺寸" : "创建工坊窗口", error);
    return false;
  }
}

function notifyHostError(stage: string, error: unknown): void {
  const summary = error instanceof WindowSizeError ? "窗口尺寸异常" : stage + "失败";
  const message = summary + "，请重试。若仍失败，" + logHelp;
  const detail = logProblem("CW-WINDOW", stage, summary, error);
  try {
    const host = hostWindow() as Window & { toastr?: { error?: (msg: string, title?: string) => void } };
    if (typeof host.toastr?.error === "function") {
      host.toastr.error(message, "命定创意工坊");
      return;
    }
    showHostToast(message, "命定创意工坊", { detail });
  } catch {
    // Ignore secondary notification errors when host UI is unavailable.
  }
}

let asking = false;
async function openWithAgreement(): Promise<void> {
  if (asking) return;
  if (activeFrame?.isConnected) {
    startup?.focus();
    return;
  }
  let acceptedBefore = false;
  try {
    acceptedBefore = localStorage.getItem(AGREEMENT_KEY) === "true";
  } catch {
    // Storage can be disabled in embedded browsers. Always ask in that case.
  }
  let newlyAccepted = false;
  if (!acceptedBefore) {
    asking = true;
    try {
      if (!(await showAgreement())) return;
      newlyAccepted = true;
    } finally {
      asking = false;
    }
  }
  if (!(await openWindow())) return;
  if (newlyAccepted) {
    try {
      localStorage.setItem(AGREEMENT_KEY, "true");
    } catch {
      // The current acceptance still applies. The next open will ask again.
    }
  }
}

// Changing a character script's button list can trigger a full character
// save just by selecting the card. Only listen to existing script events.
function bindScriptActions() {
  const actions = [
    {
      name: OPEN_BUTTON_NAME,
      run: () => void openWithAgreement().catch((error) => notifyHostError("显示工坊协议", error)),
    },
    {
      name: SETTINGS_BUTTON_NAME,
      run: () =>
        void showOriginSettings(originSettings.open()).catch((error) => notifyHostError("打开工坊设置", error)),
    },
  ];
  try {
    if (typeof eventOn === "function" && typeof getButtonEvent === "function") {
      for (const action of actions) eventOn(getButtonEvent(action.name), action.run);
      const existing = typeof getScriptButtons === "function" ? getScriptButtons() : [];
      return actions.filter((action) => !existing.some((button) => button.name === action.name));
    }
  } catch (error) {
    logProblem("CW-BUTTON", "绑定脚本按钮", "使用酒馆菜单备用入口", error, "warn");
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
  // Hosts can insert the menu inside a wrapper or replace it after startup.
  // Once found, observe only the menu and its ancestor chain, not chat content.
  const MAX_REINSERTS = 8;
  const REINSERT_WINDOW_MS = 2000;
  const reinsertTimes: number[] = [];
  const observer = new MutationObserver(attach);
  function attach() {
    observer.disconnect();
    const menu = doc.getElementById("extensionsMenu") ?? doc.getElementById("extensions_menu");
    if (!menu) {
      if (doc.documentElement) observer.observe(doc.documentElement, { childList: true, subtree: true });
      return;
    }
    const needsInsert = buttons.some((button) => button.parentElement !== menu);
    if (needsInsert) {
      const now = Date.now();
      while (reinsertTimes.length > 0 && now - reinsertTimes[0]! >= REINSERT_WINDOW_MS) {
        reinsertTimes.shift();
      }
      if (reinsertTimes.length >= MAX_REINSERTS) {
        logProblem("CW-MENU", "挂载工坊入口", "扩展菜单频繁变动，已停止自动重插入口", undefined, "warn");
        return;
      }
      reinsertTimes.push(now);
      for (const button of buttons) {
        if (button.parentElement !== menu) menu.append(button);
      }
    }
    // Watching each ancestor itself detects both menu replacement and removal
    // of its containing wrapper without watching unrelated descendants.
    for (let current: HTMLElement | null = menu; current; current = current.parentElement) {
      observer.observe(current, { childList: true });
    }
  }
  attach();
  return () => {
    observer.disconnect();
    for (const button of buttons) button.remove();
  };
}

function whenReady(win: Window, fn: () => void) {
  const jq = win === window && typeof $ === "function" ? $ : win.$;
  if (typeof jq === "function") {
    jq(fn);
    return;
  }
  const doc = win.document;
  if (!doc || doc.readyState !== "loading") {
    fn();
    return;
  }
  doc.addEventListener("DOMContentLoaded", fn, { once: true });
}

function guardStartup(stage: string, start: () => void) {
  try {
    start();
  } catch (error) {
    notifyHostError(stage, error);
  }
}

guardStartup("初始化脚本入口", () => {
  whenReady(window, () =>
    guardStartup("连接酒馆", () => {
      const host = hostWindow();
      const mount = () =>
        guardStartup("挂载工坊入口", () => {
          const host$ = host.$;
          if (typeof host$ === "function") {
            host$("#cw-fab-root, #cw-open-button, #cw-settings-button").remove();
          } else if (typeof host.document?.querySelectorAll === "function") {
            for (const node of host.document.querySelectorAll("#cw-fab-root, #cw-open-button, #cw-settings-button")) {
              node.remove();
            }
          }
          hostInstanceMap().set(INSTANCE_ID, isScriptAlive);
          liveOfficialInstanceCount();
          host.addEventListener("message", onMessage);
          window.addEventListener("pagehide", teardownHost);
          window.addEventListener("unload", teardownHost);
          removeMenuActions = mountMissingActions(host.document);
        });
      if (host === window) mount();
      else whenReady(host, mount);
    }),
  );
});
