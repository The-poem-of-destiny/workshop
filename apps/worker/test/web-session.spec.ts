import { afterEach, describe, expect, it, vi } from "vitest";
import { api, formatUserError, getSessionGeneration, setSessionToken, subscribeSessionChange } from "../web/src/api";
import {
  createHostContextTracker,
  installBlockReason,
  mergeInstallationScan,
} from "../web/src/features/installed/hostConnectionStatus";
import { findTokenEstimateIssue, tokenEstimateError } from "../web/src/features/projects/projectMetadata";
import { formatApiErrorMessage, formatClientUpdateTime } from "../web/src/lib/api-client";
import {
  createInstallBridge,
  InstallNotStartedError,
  isTauriHostOrigin,
  openDeviceLoginUrl,
  parseHostOrigin,
  UncertainInstallError,
} from "../web/src/lib/install-bridge";

const EMPTY_SCAN = {
  instances: [],
  scope: {
    worldbooks: [],
    character: null,
    regex: "current-character-only" as const,
    otherCharacters: "not-scanned" as const,
  },
  failures: [],
  ambiguous: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("preserves uncertain confirm receipts from new and legacy hosts without masking preflight failures", async () => {
  const origin = "https://host.test";
  let receive: (event: unknown) => void;
  vi.stubGlobal("window", {
    addEventListener: (_name: string, listener: typeof receive) => {
      receive = listener;
    },
    removeEventListener: vi.fn(),
    setTimeout,
  });
  let reply: { message: string; writeOutcome?: string };
  const source = {
    postMessage({ requestId, type }: { requestId: string; type: string }) {
      if (reply.message === "timeout") return;
      receive({ origin, source, data: { requestId, type: `${type}-result`, ok: false, ...reply } });
    },
  };
  const bridge = createInstallBridge({
    origin,
    timeoutMs: 10,
    source: source as unknown as Window,
    getInstallBlock: () => null,
  });
  try {
    for (const raw of ["TypeError: Failed to fetch", "AbortError"]) {
      reply = { message: `写入中途出错，部分条目可能已修改，请重新扫描检查。${raw}` };
      const legacy = await bridge.confirm("old").catch((reason) => reason);
      expect(legacy).toBeInstanceOf(UncertainInstallError);
      expect(legacy.writeOutcome).toBe("partial_write");
      expect(formatUserError(legacy)).toMatch(/重新扫描/);
      expect(formatUserError(legacy)).not.toMatch(/取消|重试/);
      reply = { message: raw, writeOutcome: "worldbook_written_binding_unconfirmed" };
      await expect(bridge.confirm("new")).rejects.toMatchObject({ writeOutcome: reply.writeOutcome });
    }
    reply = { message: "503 Service Unavailable" };
    await expect(bridge.confirm("preflight")).rejects.toThrow(reply.message);
    await expect(bridge.confirm("legacy")).rejects.not.toBeInstanceOf(InstallNotStartedError);
    await expect(bridge.confirm("preflight")).rejects.not.toBeInstanceOf(UncertainInstallError);
    reply.writeOutcome = "not_started";
    await expect(bridge.confirm("preflight")).rejects.toBeInstanceOf(InstallNotStartedError);
    reply.writeOutcome = "content_not_written";
    await expect(bridge.confirm("registration")).rejects.toBeInstanceOf(InstallNotStartedError);
    reply = { message: "timeout" };
    await expect(bridge.confirm("timeout")).rejects.toBeInstanceOf(UncertainInstallError);
  } finally {
    bridge.dispose();
  }
});

it("preserves conflict warnings when a worldbook label resembles a network or abort error", () => {
  for (const name of ["Load Failed", "Aborted Futures"]) {
    const warning = `安装位置存在冲突或无法识别的记录：目标世界书「${name}」（安装记录无法识别）。请在「已安装模组」开始扫描，查看「待核对内容」。`;
    expect(formatUserError(new Error(warning))).toBe(warning);
  }
  expect(formatUserError(new Error("Load Failed"))).toBe("网络连接失败，请检查网络后重试。");
  expect(formatUserError(new Error("AbortError"))).toBe("操作已取消，请重试。");
});

describe("host context attestation and duplicate-script circuit breaker", () => {
  it("accepts a single verified probe response and blocks install when build token or compatibility is missing", () => {
    const tracker = createHostContextTracker();
    const requestId = tracker.issueProbe("probe-1");
    const valid = tracker.receiveContext({
      type: "cw:context",
      requestId,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: "主世界书", additional: [], available: ["主世界书"] },
      installationScan: EMPTY_SCAN,
      clientVersion: "0.3.0",
      clientChannel: "stable",
      clientBuildToken: "valid_build_token_123456",
      installWriteProtocol: "workshop-release-v1",
      installCompatibility: { state: "compatible" },
    });
    expect(valid?.connected).toBe(true);
    expect(installBlockReason(valid, true)).toBeNull();
    for (const protocol of [undefined, "future", ["workshop-release-v1"]]) {
      const legacy = tracker.receiveContext({
        ...valid,
        type: "cw:context",
        requestId: tracker.issueProbe(),
        installWriteProtocol: protocol,
      });
      expect(legacy?.connected).toBe(true);
      expect(installBlockReason(legacy, true)).toContain("仍可浏览和扫描");
    }

    // User-initiated scan mode: initial host context may omit or null installationScan.
    const probeUnscanned = tracker.issueProbe("probe-unscanned");
    const unscanned = tracker.receiveContext({
      type: "cw:context",
      requestId: probeUnscanned,
      connected: true,
      characterName: "主角",
      characterAvatar: "主角-2.png",
      worldbooks: { primary: "主世界书", additional: [], available: ["主世界书"] },
      installationScan: null,
      clientVersion: "0.3.0",
      clientChannel: "stable",
      clientBuildToken: "valid_build_token_123456",
      installWriteProtocol: "workshop-release-v1",
      installCompatibility: { state: "compatible" },
    });
    expect(unscanned?.connected).toBe(true);
    expect(unscanned?.characterAvatar).toBe("主角-2.png");
    expect(unscanned?.installationScan).toBeNull();
    expect(installBlockReason(unscanned, true)).toBeNull();

    const probe2 = tracker.issueProbe("probe-2");
    const missingToken = tracker.receiveContext({
      type: "cw:context",
      requestId: probe2,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: "主世界书", additional: [], available: ["主世界书"] },
      installationScan: EMPTY_SCAN,
      clientVersion: "0.3.0",
      clientChannel: "stable",
      installCompatibility: { state: "compatible" },
    });
    expect(missingToken?.connected).toBe(true);
    expect(installBlockReason(missingToken, true)).toBeTruthy();

    // Legacy 0.2.0 client sends InstallInstance without startCount: handshake must still succeed and surface version_mismatch.
    const probeLegacy = tracker.issueProbe("probe-legacy");
    const legacyReply = tracker.receiveContext({
      type: "cw:context",
      requestId: probeLegacy,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: "主世界书", additional: [], available: ["主世界书"] },
      installationScan: {
        ...EMPTY_SCAN,
        instances: [
          {
            instanceId: "inst-1",
            projectId: "proj-1",
            version: "1",
            location: { worldbook: "主世界书", character: null },
            source: "native",
            state: "clean",
            entryCount: 2,
            regexCount: 0,
          },
        ],
      },
      clientVersion: "0.2.0",
      clientChannel: "stable",
      clientBuildToken: "legacy_token",
      installCompatibility: { state: "version_mismatch", required: "0.3.0" },
    });
    expect(legacyReply?.connected).toBe(true);
    expect(installBlockReason(legacyReply, true)).toContain("0.3.0");

    // Chat worldbook support: accepts string, null, or omitted chat field, and rejects invalid chat types.
    const probeChat = tracker.issueProbe("probe-chat");
    const chatReply = tracker.receiveContext({
      type: "cw:context",
      requestId: probeChat,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: "主世界书", additional: [], chat: "聊天世界书", available: ["主世界书", "聊天世界书"] },
      installationScan: null,
      clientVersion: "0.3.0",
      clientChannel: "stable",
      clientBuildToken: "valid_build_token_123456",
      installWriteProtocol: "workshop-release-v1",
      installCompatibility: { state: "compatible" },
    });
    expect(chatReply?.worldbooks?.chat).toBe("聊天世界书");

    const probeInvalidChat = tracker.issueProbe("probe-invalid-chat");
    expect(
      tracker.receiveContext({
        type: "cw:context",
        requestId: probeInvalidChat,
        connected: true,
        characterName: "主角",
        worldbooks: { primary: "主世界书", additional: [], chat: 123, available: ["主世界书"] },
        installationScan: null,
      }),
    ).toBeNull();
  });

  it("permanently locks the session when multiple scripts reply to the same live probe", () => {
    const duplicateTracker = createHostContextTracker();
    const requestId = duplicateTracker.issueProbe("probe-dup");
    const first = duplicateTracker.receiveContext({
      type: "cw:context",
      requestId,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: EMPTY_SCAN,
      clientVersion: "0.2.0",
      clientChannel: "stable",
      clientBuildToken: "valid_build_token_123456",
      installWriteProtocol: "workshop-release-v1",
      installCompatibility: { state: "compatible" },
    });
    expect(first?.connected).toBe(true);

    const second = duplicateTracker.receiveContext({
      type: "cw:context",
      requestId,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: EMPTY_SCAN,
      clientVersion: "0.2.0",
      clientChannel: "stable",
      clientBuildToken: "forged_token_123456",
      installCompatibility: { state: "compatible" },
    });
    expect(second).toMatchObject({ connected: false, duplicateHost: true });
    expect(installBlockReason(second, true)).toBeTruthy();

    // Subsequent probes in the same iframe session must not clear a latched conflict.
    const nextProbe = duplicateTracker.issueProbe("probe-after-lock");
    const recoveryAttempt = duplicateTracker.receiveContext({
      type: "cw:context",
      requestId: nextProbe,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: EMPTY_SCAN,
      clientVersion: "0.2.0",
      clientChannel: "stable",
      clientBuildToken: "valid_build_token_123456",
      installWriteProtocol: "workshop-release-v1",
      installCompatibility: { state: "compatible" },
    });
    expect(recoveryAttempt).toMatchObject({ connected: false, duplicateHost: true });

    // Sentinel duplicateHost alert arriving before a wrapper script's reply also latches permanently.
    const sentinelTracker = createHostContextTracker();
    const sentinelProbe = sentinelTracker.issueProbe("probe-sentinel");
    expect(
      sentinelTracker.receiveContext({
        type: "cw:context",
        requestId: sentinelProbe,
        connected: false,
        duplicateHost: true,
        error: "检测到多个客户端脚本",
      }),
    ).toMatchObject({ connected: false, duplicateHost: true });
    expect(
      sentinelTracker.receiveContext({
        type: "cw:context",
        requestId: sentinelProbe,
        connected: true,
        worldbooks: { primary: null, additional: [], available: [] },
        installationScan: EMPTY_SCAN,
        clientVersion: "0.2.0",
        clientChannel: "stable",
        clientBuildToken: "valid_build_token_123456",
        installCompatibility: { state: "compatible" },
      }),
    ).toMatchObject({ connected: false, duplicateHost: true });
  });

  it("ignores stale and unknown replies without granting access or locking a later verified probe", () => {
    const tracker = createHostContextTracker();
    const expired = tracker.issueProbe("expired");
    for (let n = 0; n < 32; n++) tracker.issueProbe("next-" + n);
    const reply = {
      type: "cw:context",
      connected: true,
      worldbooks: { primary: null, additional: [], available: [] },
      clientVersion: "0.3.0",
      clientChannel: "stable",
      clientBuildToken: "valid_build_token_123456",
      installWriteProtocol: "workshop-release-v1",
      installCompatibility: { state: "compatible" },
    };
    for (const requestId of [expired, "unissued", undefined]) {
      expect(tracker.receiveContext({ ...reply, requestId })).toBeNull();
      expect(tracker.receiveContext({ ...reply, requestId, duplicateHost: true })).toBeNull();
    }
    const verified = tracker.receiveContext({ ...reply, requestId: "next-31" });
    expect(installBlockReason(verified, true)).toBeNull();
  });
});

describe("web session persistence", () => {
  function createMemoryStorage(initial?: Record<string, string>) {
    const values = new Map<string, string>(Object.entries(initial ?? {}));
    return {
      values,
      storage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
        removeItem: (key: string) => {
          values.delete(key);
        },
      },
    };
  }

  it("only reports a saved login if the new session can be read back", () => {
    const blocked = () => {
      throw new Error("storage blocked");
    };
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: blocked });
    expect(setSessionToken("new-session")).toBe(false);

    vi.stubGlobal("localStorage", { getItem: blocked, setItem: vi.fn() });
    expect(setSessionToken("new-session")).toBe(false);

    vi.stubGlobal("localStorage", { getItem: () => "previous-session", setItem: vi.fn() });
    expect(setSessionToken("new-session")).toBe(false);
  });

  it("retains the session when revocation fails and clears it after a successful retry", async () => {
    const local = createMemoryStorage();
    vi.stubGlobal("localStorage", local.storage);
    expect(setSessionToken("session-token")).toBe(true);
    expect(api.hasSession("session-token")).toBe(true);
    expect(api.hasSession("previous-session")).toBe(false);
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network failure"))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    await expect(api.logout()).rejects.toThrow();
    expect(api.hasSession()).toBe(true);
    await expect(api.logout()).rejects.toMatchObject({ status: 500 });
    expect(api.hasSession()).toBe(true);
    await api.logout();
    expect(api.hasSession()).toBe(false);
  });

  it("migrates a legacy sessionStorage token into localStorage on read and clears both stores on logout", () => {
    const local = createMemoryStorage();
    const legacy = createMemoryStorage({ cw_session_token: "legacy-token" });
    vi.stubGlobal("localStorage", local.storage);
    vi.stubGlobal("sessionStorage", legacy.storage);

    expect(api.hasSession("legacy-token")).toBe(true);
    expect(local.values.get("cw_session_token")).toBe("legacy-token");
    expect(legacy.values.has("cw_session_token")).toBe(false);

    // Even if a stale legacy token remains in sessionStorage, clearing removes both and does not resurrect it.
    legacy.values.set("cw_session_token", "stale-legacy-token");
    expect(setSessionToken(null)).toBe(true);
    expect(local.values.has("cw_session_token")).toBe(false);
    expect(legacy.values.has("cw_session_token")).toBe(false);
    expect(api.hasSession()).toBe(false);
  });

  it("retains the legacy sessionStorage token if localStorage migration fails and still clears it on logout", () => {
    const legacy = createMemoryStorage({ cw_session_token: "legacy-token" });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
      removeItem: vi.fn(),
    });
    vi.stubGlobal("sessionStorage", legacy.storage);

    expect(api.hasSession("legacy-token")).toBe(true);
    expect(legacy.values.get("cw_session_token")).toBe("legacy-token");

    const before = getSessionGeneration();
    expect(setSessionToken(null)).toBe(true);
    expect(legacy.values.has("cw_session_token")).toBe(false);
    expect(api.hasSession()).toBe(false);
    expect(getSessionGeneration()).toBe(before + 1);
  });

  it("advances session generation and notifies listeners on cross-tab localStorage session changes", () => {
    const local = createMemoryStorage();
    const legacy = createMemoryStorage();
    let onStorage: ((event: Partial<StorageEvent>) => void) | undefined;
    vi.stubGlobal("localStorage", local.storage);
    vi.stubGlobal("sessionStorage", legacy.storage);
    vi.stubGlobal("window", {
      addEventListener: (name: string, listener: (event: Partial<StorageEvent>) => void) => {
        if (name === "storage") onStorage = listener;
      },
      removeEventListener: vi.fn(),
    });

    const listener = vi.fn();
    const unsubscribe = subscribeSessionChange(listener);
    try {
      const before = getSessionGeneration();
      onStorage?.({ key: "other_key", storageArea: local.storage as unknown as Storage });
      onStorage?.({ key: "cw_session_token", storageArea: legacy.storage as unknown as Storage });
      expect(getSessionGeneration()).toBe(before);
      expect(listener).not.toHaveBeenCalled();

      onStorage?.({ key: "cw_session_token", storageArea: local.storage as unknown as Storage });
      expect(getSessionGeneration()).toBe(before + 1);
      expect(listener).toHaveBeenCalledTimes(1);

      onStorage?.({ key: null, storageArea: local.storage as unknown as Storage });
      expect(getSessionGeneration()).toBe(before + 2);
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });

  it("clears obsolete legacy sessionStorage tokens on shared read and cross-tab logout without resurrecting them", () => {
    const local = createMemoryStorage({ cw_session_token: "shared-token" });
    const legacy = createMemoryStorage({ cw_session_token: "tab-b-legacy-token" });
    let onStorage: ((event: Partial<StorageEvent>) => void) | undefined;
    vi.stubGlobal("localStorage", local.storage);
    vi.stubGlobal("sessionStorage", legacy.storage);
    vi.stubGlobal("window", {
      addEventListener: (name: string, listener: (event: Partial<StorageEvent>) => void) => {
        if (name === "storage") onStorage = listener;
      },
      removeEventListener: vi.fn(),
    });

    // Adopting a shared localStorage token clears any obsolete legacy sessionStorage token in this tab.
    expect(api.hasSession("shared-token")).toBe(true);
    expect(legacy.values.has("cw_session_token")).toBe(false);

    // Even if this tab still holds a legacy sessionStorage token when another tab logs out,
    // the storage event clears legacy storage before listeners inspect api.hasSession().
    local.values.delete("cw_session_token");
    legacy.values.set("cw_session_token", "tab-b-legacy-token");
    let sawSessionInListener: boolean | null = null;
    const unsubscribe = subscribeSessionChange(() => {
      sawSessionInListener = api.hasSession();
    });
    try {
      onStorage?.({
        key: "cw_session_token",
        newValue: null,
        storageArea: local.storage as unknown as Storage,
      });
      expect(sawSessionInListener).toBe(false);
      expect(api.hasSession()).toBe(false);
      expect(local.values.has("cw_session_token")).toBe(false);
      expect(legacy.values.has("cw_session_token")).toBe(false);
    } finally {
      unsubscribe();
    }
  });
});

describe("mergeInstallationScan", () => {
  it("merges scoped post-install scans without overwriting unscanned worldbooks and removes uninstalled items", () => {
    const previous = {
      ...EMPTY_SCAN,
      scope: { ...EMPTY_SCAN.scope, worldbooks: ["BookA", "BookB"], character: "hero.png" },
      instances: [
        {
          instanceId: "inst-a",
          projectId: "proj-a",
          version: "1",
          location: { worldbook: "BookA", character: "hero.png" },
          source: "native" as const,
          state: "clean" as const,
          entryCount: 3,
          regexCount: 1,
          startCount: 0,
        },
        {
          instanceId: "inst-b",
          projectId: "proj-b",
          version: "1",
          location: { worldbook: "BookB", character: null },
          source: "native" as const,
          state: "clean" as const,
          entryCount: 2,
          regexCount: 0,
          startCount: 0,
        },
      ],
    };

    // Installing proj-c into BookC scans only BookC; even if inst-a appears partially via character regex,
    // previous's full BookA record must be preserved.
    const afterInstallC = mergeInstallationScan(previous, {
      ...EMPTY_SCAN,
      scope: { ...EMPTY_SCAN.scope, worldbooks: ["BookC"], character: "hero.png" },
      instances: [
        {
          instanceId: "inst-a",
          projectId: "proj-a",
          version: "1",
          location: { worldbook: "BookA", character: "hero.png" },
          source: "native",
          state: "localChanged",
          entryCount: 0,
          regexCount: 1,
          startCount: 0,
        },
        {
          instanceId: "inst-c",
          projectId: "proj-c",
          version: "1",
          location: { worldbook: "BookC", character: null },
          source: "native",
          state: "clean",
          entryCount: 4,
          regexCount: 0,
          startCount: 0,
        },
      ],
    });
    expect(afterInstallC.scope.worldbooks).toEqual(["BookA", "BookB", "BookC"]);
    expect(afterInstallC.instances.find((i) => i.instanceId === "inst-a")).toMatchObject({
      state: "clean",
      entryCount: 3,
    });
    expect(afterInstallC.instances.find((i) => i.instanceId === "inst-b")).toBeTruthy();
    expect(afterInstallC.instances.find((i) => i.instanceId === "inst-c")).toMatchObject({
      state: "clean",
      entryCount: 4,
    });

    // Uninstalling inst-b from BookB removes inst-b while preserving BookA and BookC.
    const afterUninstallB = mergeInstallationScan(afterInstallC, {
      ...EMPTY_SCAN,
      scope: { ...EMPTY_SCAN.scope, worldbooks: ["BookB"], character: "hero.png" },
      instances: [],
    });
    expect(afterUninstallB.scope.worldbooks).toEqual(["BookA", "BookB", "BookC"]);
    expect(afterUninstallB.instances.map((i) => i.instanceId)).toEqual(["inst-a", "inst-c"]);
  });
});

describe("tauri://localhost origin and cw:open-external-url bridge", () => {
  it("accepts exact tauri://localhost while rejecting wildcard, null, and non-http(s) origins", () => {
    expect(parseHostOrigin("tauri://localhost")).toBe("tauri://localhost");
    expect(parseHostOrigin("https://tavern.example/path")).toBe("https://tavern.example");
    expect(parseHostOrigin("http://127.0.0.1:8000")).toBe("http://127.0.0.1:8000");

    for (const bad of ["*", "null", "tauri://other", "tauri://localhost/", "file:///tmp", "javascript:alert(1)"]) {
      expect(parseHostOrigin(bad)).toBeNull();
      expect(() =>
        createInstallBridge({
          origin: bad,
          source: {} as Window,
          getInstallBlock: () => null,
        }),
      ).toThrow();
    }
  });

  it("opens external URLs over a tauri://localhost bridge even when installs are blocked, and validates reply shape", async () => {
    const origin = "tauri://localhost";
    let receive: (event: unknown) => void;
    vi.stubGlobal("window", {
      addEventListener: (_name: string, listener: typeof receive) => {
        receive = listener;
      },
      removeEventListener: vi.fn(),
      setTimeout,
    });
    let replyResult: unknown = { opened: true };
    const sent: { payload: Record<string, unknown>; targetOrigin: string }[] = [];
    const source = {
      postMessage(payload: Record<string, unknown>, targetOrigin: string) {
        sent.push({ payload, targetOrigin });
        receive({
          origin,
          source,
          data: {
            requestId: payload.requestId,
            type: `${String(payload.type)}-result`,
            ok: true,
            result: replyResult,
          },
        });
      },
    };
    const bridge = createInstallBridge({
      origin,
      timeoutMs: 50,
      source: source as unknown as Window,
      getInstallBlock: () => "安装已受限",
    });
    try {
      await expect(bridge.openExternalUrl("https://discord.com/oauth2/authorize")).resolves.toEqual({ opened: true });
      expect(sent[0]?.targetOrigin).toBe("tauri://localhost");
      expect(sent[0]?.payload).toMatchObject({
        type: "cw:open-external-url",
        url: "https://discord.com/oauth2/authorize",
      });

      replyResult = { opened: "yes" };
      await expect(bridge.openExternalUrl("https://discord.com/oauth2/authorize")).rejects.toThrow("格式无效");
    } finally {
      bridge.dispose();
    }
  });

  it("reads optional canOpenExternalUrl in host context while staying compatible with older clients", () => {
    const tracker = createHostContextTracker();
    const probeNew = tracker.issueProbe("probe-new");
    const newCtx = tracker.receiveContext({
      type: "cw:context",
      requestId: probeNew,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: null,
      canOpenExternalUrl: true,
    });
    expect(newCtx?.canOpenExternalUrl).toBe(true);

    const probeOld = tracker.issueProbe("probe-old");
    const oldCtx = tracker.receiveContext({
      type: "cw:context",
      requestId: probeOld,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: null,
    });
    expect(oldCtx?.connected).toBe(true);
    expect(oldCtx?.canOpenExternalUrl).toBeUndefined();
  });

  it("recognizes Tauri desktop/mobile host origins and suppresses iframe window.open when host opener fails", async () => {
    expect(isTauriHostOrigin("tauri://localhost")).toBe(true);
    expect(isTauriHostOrigin("http://tauri.localhost")).toBe(true);
    expect(isTauriHostOrigin("https://tauri.localhost")).toBe(true);
    expect(isTauriHostOrigin("http://127.0.0.1:8000")).toBe(false);
    expect(isTauriHostOrigin("https://tavern.example")).toBe(false);
    expect(isTauriHostOrigin(null)).toBe(false);

    const url = "https://discord.com/oauth2/authorize?state=1";
    const fallbackOpen = vi.fn(() => ({ closed: false }));

    // Native opener succeeds: never calls iframe window.open.
    await expect(openDeviceLoginUrl(url, async () => "opened", fallbackOpen)).resolves.toBe(true);
    expect(fallbackOpen).not.toHaveBeenCalled();

    // Native opener fails (or Tauri host before cw:context arrives): never calls iframe window.open.
    await expect(openDeviceLoginUrl(url, async () => "failed", fallbackOpen)).resolves.toBe(false);
    expect(fallbackOpen).not.toHaveBeenCalled();

    // Native opener throws: treated as failed, never calls iframe window.open.
    await expect(
      openDeviceLoginUrl(
        url,
        async () => {
          throw new Error("bridge failed");
        },
        fallbackOpen,
      ),
    ).resolves.toBe(false);
    expect(fallbackOpen).not.toHaveBeenCalled();

    // Plain browser SillyTavern ("unsupported"): falls back to iframe window.open(url, "_blank").
    await expect(openDeviceLoginUrl(url, async () => "unsupported", fallbackOpen)).resolves.toBe(true);
    expect(fallbackOpen).toHaveBeenCalledTimes(1);
    expect(fallbackOpen).toHaveBeenCalledWith(url, "_blank");
  });

  it("formats friendly refresh guidance with script update and build timestamps for client_unverified and 426 errors", () => {
    const publishedAt = "2026-12-18T09:00:00.000Z";
    const clientBuiltAt = "2026-12-15T06:30:00.000Z";
    const publishedLabel = formatClientUpdateTime(publishedAt);
    const builtLabel = formatClientUpdateTime(clientBuiltAt);
    expect(publishedLabel).toBeTruthy();
    expect(builtLabel).toBeTruthy();

    const tracker = createHostContextTracker();
    const probeBoth = tracker.issueProbe("probe-both");
    const ctxBoth = tracker.receiveContext({
      type: "cw:context",
      requestId: probeBoth,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: null,
      clientVersion: "0.3.0",
      clientChannel: "compatibility",
      clientBuildToken: "stale_token_123456",
      clientBuiltAt,
      installCompatibility: { state: "client_unverified", publishedAt },
    });
    const blockBoth = installBlockReason(ctxBoth, true);
    expect(blockBoth).toContain(publishedLabel!);
    expect(blockBoth).toContain(builtLabel!);
    expect(blockBoth).toContain("旧版本");
    expect(blockBoth).toContain("请刷新酒馆页面或重启酒馆 App");

    // Newer or rolled-back build across year boundary includes year and does not label it "旧版本".
    const newerBuiltAt = "2027-01-02T04:00:00.000Z";
    const probeNewer = tracker.issueProbe("probe-newer");
    const ctxNewer = tracker.receiveContext({
      type: "cw:context",
      requestId: probeNewer,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: null,
      clientBuiltAt: newerBuiltAt,
      installCompatibility: { state: "client_unverified", publishedAt },
    });
    const blockNewer = installBlockReason(ctxNewer, true);
    expect(blockNewer).toContain(formatClientUpdateTime(publishedAt, true)!);
    expect(blockNewer).toContain(formatClientUpdateTime(newerBuiltAt, true)!);
    expect(blockNewer).toContain("构建的版本");
    expect(blockNewer).not.toContain("旧版本");

    const probePublishedOnly = tracker.issueProbe("probe-pub");
    const ctxPublishedOnly = tracker.receiveContext({
      type: "cw:context",
      requestId: probePublishedOnly,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: null,
      installCompatibility: { state: "client_unverified", publishedAt },
    });
    const blockPublishedOnly = installBlockReason(ctxPublishedOnly, true);
    expect(blockPublishedOnly).toContain(publishedLabel!);
    expect(blockPublishedOnly).toContain("旧缓存");

    const probeLegacy = tracker.issueProbe("probe-legacy");
    const ctxLegacy = tracker.receiveContext({
      type: "cw:context",
      requestId: probeLegacy,
      connected: true,
      characterName: "主角",
      worldbooks: { primary: null, additional: [], available: [] },
      installationScan: null,
      installCompatibility: { state: "client_unverified" },
    });
    const blockLegacy = installBlockReason(ctxLegacy, true);
    expect(blockLegacy).toContain("通常是工坊刚更新");
    expect(blockLegacy).toContain("请先刷新酒馆页面或重启酒馆 App");

    const acq426 = formatApiErrorMessage(
      426,
      "upgrade_required",
      "Client build cannot be verified for the current channel",
      { required: "0.3.0", received: "0.3.0", publishedAt },
    );
    expect(acq426).toContain(publishedLabel!);
    expect(acq426).toContain("请刷新酒馆页面或重启酒馆 App");
  });
});

describe("authoring validation formatting and token focus parity", () => {
  it("translates Discord slugs inside Zod fieldErrors and aligns legacy token estimates with tokenEstimateError", () => {
    const discordMessage = formatApiErrorMessage(400, "bad_request", "Invalid project metadata", {
      formErrors: [],
      fieldErrors: { discordThreadUrl: ["Discord 线程地址无效：not-discord-host"] },
    });
    expect(discordMessage).toBe("请输入 discord.com 域名下的讨论串链接。");

    const changelogMessage = formatApiErrorMessage(400, "bad_request", "Invalid project metadata", {
      formErrors: [],
      fieldErrors: { changelog: ["更新日志不能超过 50000 个字符"] },
    });
    expect(changelogMessage).toBe("更新日志不能超过 50000 个字符");

    const legacyPrevious = {
      schemaVersion: 1 as const,
      constant: { min: 50, max: 100 },
      peak: { min: 80, max: 80 },
      entries: { "uid:1": { peak: { min: 80, max: 80 } } },
    };
    const legacyForm = {
      constantMin: "50",
      constantMax: "100",
      peakMin: "80",
      peakMax: "",
      entries: { "uid:1": { constantMin: "", constantMax: "", peakMin: "80", peakMax: "" } },
    };
    const worldbookEntries = [
      { entryKey: "uid:1", name: "旧条目", enabled: true, staticTokens: 100, hasEjs: false, isPureDynamic: false },
    ];
    expect(tokenEstimateError(legacyForm, legacyPrevious)).toBeNull();
    expect(findTokenEstimateIssue(legacyForm, legacyPrevious, worldbookEntries)).toBeNull();

    const reversedConstant = findTokenEstimateIssue(
      { constantMin: "120", constantMax: "80", peakMin: "", peakMax: "", entries: {} },
      null,
    );
    expect(reversedConstant).toMatchObject({ scope: "project", field: "constantMin" });
  });
});
