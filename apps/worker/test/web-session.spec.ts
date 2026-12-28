import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  api,
  captureSession,
  DiagnosticError,
  formatUserError,
  formatUserErrorDetail,
  getSessionGeneration,
  setSessionToken,
  subscribeSessionChange,
} from "../web/src/api";
import {
  createHostContextTracker,
  installBlockReason,
  mergeInstallationScan,
} from "../web/src/features/installed/hostConnectionStatus";
import { inspectTokenEstimate } from "../web/src/features/projects/projectMetadata";
import { formatApiErrorMessage, formatExceptionDiagnostic } from "../web/src/lib/api-errors";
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
  let reply: { message: string; writeOutcome?: string; diagnostic?: string };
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
      expect(legacy.message).toBe("部分内容可能已写入。请先重新扫描，核对实际内容后再操作。");
      expect(legacy.diagnostic).toBe(raw);
      expect(formatUserError(legacy)).toMatch(/重新扫描/);
      expect(formatUserError(legacy)).not.toMatch(/取消|重试|TypeError|Failed to fetch|AbortError/);
      reply = { message: raw, writeOutcome: "worldbook_written_binding_unconfirmed" };
      const unconfirmed = await bridge.confirm("new").catch((reason) => reason);
      expect(unconfirmed).toBeInstanceOf(UncertainInstallError);
      expect(unconfirmed.writeOutcome).toBe("worldbook_written_binding_unconfirmed");
      expect(unconfirmed.message).toMatch(/^世界书已写入，但无法确认是否绑定到原角色卡。/);
      expect(unconfirmed.message).not.toContain(raw);
      expect(unconfirmed.diagnostic).toBe(raw);
    }
    reply = {
      message: "写入中途出错，部分条目可能已修改，请重新扫描检查。",
      writeOutcome: "partial_write",
      diagnostic: "世界书条目「A」（第 1 条）：缺少必要字段",
    };
    const partialStructured = await bridge.confirm("partial-detail").catch((reason) => reason);
    expect(partialStructured).toBeInstanceOf(UncertainInstallError);
    expect(partialStructured.message).toBe("部分内容可能已写入。请先重新扫描，核对实际内容后再操作。");
    expect(partialStructured.diagnostic).toBe("世界书条目「A」（第 1 条）：缺少必要字段");

    reply = {
      message: "世界书已写入，但无法确认是否绑定到原角色卡。目标角色卡已切换",
      writeOutcome: "worldbook_written_binding_unconfirmed",
    };
    const bindingLegacy = await bridge.confirm("binding-detail").catch((reason) => reason);
    expect(bindingLegacy).toBeInstanceOf(UncertainInstallError);
    expect(bindingLegacy.message).toMatch(/更多 → 链接到世界书/);
    expect(bindingLegacy.message).not.toContain("目标角色卡已切换");
    expect(bindingLegacy.diagnostic).toBe("目标角色卡已切换");

    reply = { message: "503 Service Unavailable" };
    await expect(bridge.confirm("preflight")).rejects.toThrow(reply.message);
    await expect(bridge.confirm("legacy")).rejects.not.toBeInstanceOf(InstallNotStartedError);
    await expect(bridge.confirm("preflight")).rejects.not.toBeInstanceOf(UncertainInstallError);
    reply.writeOutcome = "not_started";
    await expect(bridge.confirm("preflight")).rejects.toBeInstanceOf(InstallNotStartedError);
    reply = {
      message: "作品内容尚未写入，请核对角色卡、安装位置和记录后重新预览。",
      writeOutcome: "content_not_written",
      diagnostic: "TypeError: storage unavailable",
    };
    const preflightDiag = await bridge.confirm("registration").catch((reason) => reason);
    expect(preflightDiag).toBeInstanceOf(InstallNotStartedError);
    expect(preflightDiag.diagnostic).toBe("TypeError: storage unavailable");
    reply = { message: "timeout" };
    const timedOut = await bridge.confirm("timeout").catch((reason) => reason);
    expect(timedOut).toBeInstanceOf(UncertainInstallError);
    expect(timedOut.diagnostic).toMatch(/超时/);
  } finally {
    bridge.dispose();
  }
});

it("defaults write bridge operations to 90s timeout and read operations to 30s timeout", async () => {
  vi.useFakeTimers();
  const origin = "https://tavern.example";
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout,
  });
  const source = { postMessage: vi.fn() };
  const bridge = createInstallBridge({
    origin,
    source: source as unknown as Window,
    getInstallBlock: () => null,
  });
  try {
    const scanPromise = bridge.scan(["A"]).catch((reason) => reason);
    const confirmPromise = bridge.confirm("p1").catch((reason) => reason);
    let confirmSettled = false;
    void confirmPromise.then(() => {
      confirmSettled = true;
    });

    await vi.advanceTimersByTimeAsync(30_000);
    const scanErr = await scanPromise;
    expect(scanErr).toBeInstanceOf(Error);
    expect(scanErr.message).toContain("超时");
    expect(confirmSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(confirmSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const confirmErr = await confirmPromise;
    expect(confirmErr).toBeInstanceOf(UncertainInstallError);
  } finally {
    bridge.dispose();
    vi.useRealTimers();
  }
});

it("preserves conflict warnings when a worldbook label resembles a network or abort error", () => {
  for (const name of ["Load Failed", "Aborted Futures"]) {
    const warning = `安装位置存在冲突或无法识别的记录：目标世界书「${name}」（安装记录无法识别）。请在「已安装模组」开始扫描，查看「待核对内容」。`;
    expect(formatUserError(new Error(warning))).toBe(warning);
    expect(formatUserErrorDetail(new Error(warning))).toEqual({ message: warning, detail: null });
  }
});

it("maps only JSON-like SyntaxError to JSON format guidance and separates diagnostic details cleanly", () => {
  const jsonSyntax = new SyntaxError("Unexpected token } in JSON at position 12");
  expect(formatUserError(jsonSyntax)).toBe("JSON 格式有误，请检查括号、引号与逗号后重试。");
  const jsonResult = formatUserErrorDetail(jsonSyntax);
  expect(jsonResult.message).toBe("JSON 格式有误，请检查括号、引号与逗号后重试。");
  expect(jsonResult.detail).toMatch(/^SyntaxError: Unexpected token \} in JSON at position 12(?:\n|$)/);
  expect(formatUserErrorDetail(new SyntaxError("正则语法无效：未闭合的括号"))).toEqual({
    message: "正则语法无效：未闭合的括号",
    detail: null,
  });
  const fetchResult = formatUserErrorDetail(new TypeError("Failed to fetch"));
  expect(fetchResult.message).toBe("网络连接失败，请检查网络后重试。");
  expect(fetchResult.detail).toMatch(/^TypeError: Failed to fetch\n/);
  const embeddedResult = formatUserErrorDetail(
    new Error("世界书「A」写入失败：TypeError: Cannot read properties of undefined"),
  );
  expect(embeddedResult.message).toBe("操作未完成，请稍后重试。");
  expect(embeddedResult.detail).toMatch(/^世界书「A」写入失败：TypeError: Cannot read properties of undefined\n/);
  expect(
    formatUserErrorDetail(
      new DiagnosticError("世界书文件校验未通过，请重新获取整个版本。", "worldbook sha256 mismatch"),
    ),
  ).toEqual({
    message: "世界书文件校验未通过，请重新获取整个版本。",
    detail: "worldbook sha256 mismatch",
  });
  expect(formatUserErrorDetail(new Error("当前角色卡已切换，请重新预览"))).toEqual({
    message: "当前角色卡已切换，请重新预览",
    detail: null,
  });

  const api500 = new ApiError(500, "Internal Server Error", "internal_error", "Server error", {
    requestId: "req-42",
    endpoint: "https://user:pw@site.test/api/v1/items?token=secret",
  });
  const api500Detail = formatUserErrorDetail(api500);
  expect(api500Detail.message).toBe("服务器处理请求时出错，请稍后重试。");
  expect(api500Detail.detail).toContain("HTTP 500 (internal_error)");
  expect(api500Detail.detail).toContain("req-42");
  expect(api500Detail.detail).not.toContain("user:pw");
  expect(api500Detail.detail).not.toContain("token=secret");

  expect(formatUserErrorDetail(new ApiError(404, "Not Found", "not_found", "Project not found", null))).toEqual({
    message: "未找到该项目，可能已下架或已删除。",
    detail: null,
  });

  const wrapped = new DiagnosticError(
    "写入失败",
    "write step failed at https://u:p@host.test/step?token=diag_sec#frag",
    {
      cause: new TypeError("bad response from https://u:p@host.test/x?key=secret"),
    },
  );
  const wrappedDetail = formatUserErrorDetail(wrapped);
  expect(wrappedDetail.detail).toContain("write step failed at https://host.test/step");
  expect(wrappedDetail.detail).toContain("Caused by: TypeError: bad response from https://host.test/x");
  expect(wrappedDetail.detail).not.toContain("diag_sec");
  expect(wrappedDetail.detail).not.toContain("key=secret");

  const boundaryDetail = formatExceptionDiagnostic(new Error("组件渲染失败"));
  expect(boundaryDetail).toMatch(/^Error: 组件渲染失败\n/);
});

describe("host context attestation and duplicate-script circuit breaker", () => {
  const reply = {
    type: "cw:context",
    connected: true,
    characterName: "主角",
    characterAvatar: "主角-2.png",
    worldbooks: { primary: "主世界书", additional: [], available: ["主世界书"] },
    installationScan: EMPTY_SCAN,
    clientVersion: "0.3.0",
    clientChannel: "stable",
    clientBuildToken: "valid_build_token_123456",
    installWriteProtocol: "workshop-release-v1",
    installCompatibility: { state: "compatible" },
  };

  it("allows writes before the first scan only with a verified client and supported protocol", () => {
    const tracker = createHostContextTracker();
    const receive = (changes: Record<string, unknown>) =>
      tracker.receiveContext({ ...reply, requestId: tracker.issueProbe(), ...changes });
    const unscanned = receive({ installationScan: null, worldbooks: { ...reply.worldbooks, chat: "聊天世界书" } });
    expect(unscanned?.worldbooks?.chat).toBe("聊天世界书");
    expect(receive({ worldbooks: { ...reply.worldbooks, chat: 123 } })).toBeNull();
    expect(unscanned?.characterAvatar).toBe("主角-2.png");
    expect(installBlockReason(unscanned, true)).toBeNull();

    for (const changes of [
      { clientBuildToken: undefined },
      { installCompatibility: undefined },
      { installCompatibility: { state: "client_unverified" } },
      { installWriteProtocol: undefined },
      { installWriteProtocol: "future" },
      { installWriteProtocol: ["workshop-release-v1"] },
    ]) {
      const limited = receive(changes);
      expect(limited?.connected).toBe(true);
      expect(installBlockReason(limited, true)).toBeTruthy();
    }

    // Legacy scans lack startCount but can still be displayed.
    const legacyReply = receive({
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
      installWriteProtocol: undefined,
      installCompatibility: { state: "version_mismatch", required: "0.3.0" },
    });
    expect(legacyReply?.connected).toBe(true);
    expect(installBlockReason(legacyReply, true)).toContain("0.3.0");
  });

  it("does not restore writes from a pre-invalidation probe while rechecking compatibility", () => {
    const tracker = createHostContextTracker();
    const stale = tracker.issueProbe();
    tracker.invalidatePendingProbes();
    const fresh = tracker.issueProbe();
    expect(tracker.receiveContext({ ...reply, requestId: stale })).toBeNull();
    expect(installBlockReason(tracker.receiveContext({ ...reply, requestId: fresh }), true)).toBeNull();
    expect(tracker.receiveContext({ ...reply, requestId: stale })).toMatchObject({ duplicateHost: true });
  });

  it("blocks all future writes after two replies to a live probe or an explicit conflict", () => {
    for (const explicit of [false, true]) {
      const tracker = createHostContextTracker();
      const requestId = tracker.issueProbe();
      if (!explicit) expect(installBlockReason(tracker.receiveContext({ ...reply, requestId }), true)).toBeNull();
      const conflict = explicit
        ? { type: "cw:context", requestId, connected: false, duplicateHost: true }
        : { ...reply, requestId, clientBuildToken: "another_build_token" };
      expect(tracker.receiveContext(conflict)).toMatchObject({ connected: false, duplicateHost: true });
      for (const id of [requestId, tracker.issueProbe()]) {
        const later = tracker.receiveContext({ ...reply, requestId: id });
        expect(later).toMatchObject({ connected: false, duplicateHost: true });
        expect(installBlockReason(later, true)).toBeTruthy();
      }
    }
  });

  it("ignores unsolicited and superseded replies but still detects a second reply to an older probe", () => {
    const tracker = createHostContextTracker();
    const delayed = tracker.issueProbe();
    const live = tracker.issueProbe();
    expect(tracker.receiveContext({ ...reply, requestId: "unissued" })).toBeNull();
    expect(tracker.receiveContext({ ...reply, requestId: "unissued", duplicateHost: true })).toBeNull();
    const retry = tracker.issueProbe();
    const verified = tracker.receiveContext({ ...reply, requestId: live });
    expect(installBlockReason(verified, true)).toBeNull();
    const limited = tracker.receiveContext({
      ...reply,
      requestId: retry,
      installCompatibility: { state: "client_unverified" },
    });
    expect(limited?.installCompatibility?.state).toBe("client_unverified");
    expect(tracker.receiveContext({ ...reply, requestId: delayed })).toBeNull();
    expect(tracker.receiveContext({ ...reply, requestId: delayed })).toMatchObject({ duplicateHost: true });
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

  function signIn() {
    const { storage } = createMemoryStorage();
    vi.stubGlobal("localStorage", storage);
    expect(setSessionToken("first")).toBe(true);
    return storage;
  }

  function blocked() {
    throw new DOMException("Storage blocked", "SecurityError");
  }

  it("only reports a saved login if the new session can be read back", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: blocked });
    expect(setSessionToken("new-session")).toBe(false);

    vi.stubGlobal("localStorage", { getItem: blocked, setItem: vi.fn() });
    expect(setSessionToken("new-session")).toBe(false);

    vi.stubGlobal("localStorage", { getItem: () => "previous-session", setItem: vi.fn() });
    expect(setSessionToken("new-session")).toBe(false);
  });

  it("does not retry an acquisition under a different account", async () => {
    vi.stubGlobal("location", { search: "" });
    signIn();
    const fetch = vi.fn(async () => {
      setSessionToken("second");
      throw new TypeError("connection lost");
    });
    vi.stubGlobal("fetch", fetch);
    await expect(api.acquisitions("p", "v")).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not download a previous acquisition after signing back into the same account", async () => {
    signIn();
    const session = captureSession();
    const fetch = vi.fn().mockResolvedValue(new Response("file"));
    vi.stubGlobal("fetch", fetch);
    setSessionToken(null);
    expect(setSessionToken("first")).toBe(true);
    await expect(api.downloadFile("/file", session)).rejects.toThrow("登录状态已变化");
    expect(fetch).not.toHaveBeenCalled();
    await expect(api.downloadFile("/file", captureSession())).resolves.toHaveProperty("byteLength", 4);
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

  it("does not report a successful logout if browser storage becomes inaccessible", async () => {
    const storage = signIn();
    vi.stubGlobal("localStorage", { getItem: blocked, removeItem: blocked });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(api.logout()).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal("localStorage", storage);
    expect(api.hasSession("first")).toBe(true);
  });

  it.each(["getItem", "removeItem"])(
    "ends the revoked session in this tab even if %s fails at receipt",
    async (method) => {
      const storage = signIn();
      const generation = getSessionGeneration();
      vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
      const pending = api.logout();
      vi.stubGlobal("localStorage", { ...storage, [method]: blocked });
      await expect(pending).resolves.toBe("storage-unverified");
      vi.stubGlobal("localStorage", storage);
      expect(getSessionGeneration()).not.toBe(generation);
      expect(api.hasSession()).toBe(false);
      expect(setSessionToken("second")).toBe(true);
      expect(api.hasSession("second")).toBe(true);
    },
  );

  it("finishes an explicit logout for an already revoked session without clearing a newer login", async () => {
    const storage = signIn();
    const revoked = () => Response.json({ error: { code: "unauthorized" } }, { status: 401 });
    vi.stubGlobal(
      "fetch",
      vi.fn(revoked).mockImplementationOnce(() => new Response(null, { status: 401 })),
    );
    await expect(api.logout()).rejects.toMatchObject({ status: 401 });
    expect(api.hasSession("first")).toBe(true);
    const delayed = api.logout();
    storage.setItem("cw_session_token", "second"); // Another tab has written before its storage event arrives.
    await delayed;
    expect(api.hasSession("second")).toBe(true);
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

  function installStorageListener(
    local: ReturnType<typeof createMemoryStorage>,
    legacy: ReturnType<typeof createMemoryStorage>,
  ) {
    let onStorage: ((event: Partial<StorageEvent>) => void) | undefined;
    vi.stubGlobal("localStorage", local.storage);
    vi.stubGlobal("sessionStorage", legacy.storage);
    vi.stubGlobal("window", {
      addEventListener: (name: string, listener: (event: Partial<StorageEvent>) => void) => {
        if (name === "storage") onStorage = listener;
      },
      removeEventListener: vi.fn(),
    });
    return (e: Partial<StorageEvent>) => onStorage?.(e);
  }

  it("advances session generation and notifies listeners on cross-tab localStorage session changes", () => {
    const local = createMemoryStorage();
    const legacy = createMemoryStorage();
    const onStorage = installStorageListener(local, legacy);

    const listener = vi.fn();
    const unsubscribe = subscribeSessionChange(listener);
    try {
      const before = getSessionGeneration();
      onStorage({ key: "other_key", storageArea: local.storage as unknown as Storage });
      onStorage({ key: "cw_session_token", storageArea: legacy.storage as unknown as Storage });
      expect(getSessionGeneration()).toBe(before);
      expect(listener).not.toHaveBeenCalled();

      onStorage({ key: "cw_session_token", storageArea: local.storage as unknown as Storage });
      expect(getSessionGeneration()).toBe(before + 1);
      expect(listener).toHaveBeenCalledTimes(1);

      onStorage({ key: null, storageArea: local.storage as unknown as Storage });
      expect(getSessionGeneration()).toBe(before + 2);
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });

  it("clears obsolete legacy sessionStorage tokens on shared read and cross-tab logout without resurrecting them", () => {
    const local = createMemoryStorage({ cw_session_token: "shared-token" });
    const legacy = createMemoryStorage({ cw_session_token: "tab-b-legacy-token" });
    const onStorage = installStorageListener(local, legacy);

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
      onStorage({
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
});

describe("authoring validation formatting and token focus parity", () => {
  it("translates Discord slugs inside Zod fieldErrors and accepts legacy token estimates without a focus error", () => {
    const discordMessage = formatApiErrorMessage(400, "bad_request", "Invalid project metadata", {
      formErrors: [],
      fieldErrors: { discordThreadUrl: ["Discord 线程地址无效：not-discord-host"] },
    });
    expect(discordMessage).toContain("discord.com");
    expect(discordMessage).not.toContain("not-discord-host");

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
    const legacy = inspectTokenEstimate(legacyForm, legacyPrevious, worldbookEntries);
    expect(legacy.error).toBeNull();
    expect(legacy.issue).toBeNull();

    const reversedConstant = inspectTokenEstimate(
      { constantMin: "120", constantMax: "80", peakMin: "", peakMax: "", entries: {} },
      null,
    );
    expect(reversedConstant.issue).toMatchObject({ scope: "project", field: "constantMin" });
  });
});
