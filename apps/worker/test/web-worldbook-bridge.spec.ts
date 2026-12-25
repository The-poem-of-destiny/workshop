import type {
  RegexManagerSnapshot,
  RegexToggleResult,
  WorldbookManagerEntryDetail,
  WorldbookManagerSnapshot,
  WorldbookToggleResult,
} from "@workshop/contracts";
import { WORLDBOOK_MANAGER_PROTOCOL as CONTRACT_PROTOCOL } from "@workshop/contracts/worldbook-manager";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createHostContextTracker,
  isWorldbookManagerSupported,
} from "../web/src/features/installed/hostConnectionStatus";
import {
  createWorldbookBridge,
  isRegexManagerSnapshot,
  isRegexToggleResult,
  isWorldbookManagerEntryDetail,
  isWorldbookManagerSnapshot,
  isWorldbookToggleResult,
  WORLDBOOK_MANAGER_PROTOCOL,
} from "../web/src/lib/worldbook-bridge";

const HOST_ORIGIN = "https://tavern.example";

function makeSnapshot(): WorldbookManagerSnapshot {
  return {
    books: [
      {
        name: "命定之诗",
        entryCount: 2,
        enabledCount: 1,
        constantTokens: 200,
        conditionalTokens: 100,
        disabledTokens: 50,
        boundRoles: ["primary", "global"],
      },
    ],
    entries: [
      {
        bookName: "命定之诗",
        uid: 1,
        name: "[本体][变量]变量系统",
        enabled: true,
        strategyType: "constant",
        keys: [],
        secondaryKeys: [],
        positionType: "at_depth",
        role: "system",
        depth: 4,
        order: 100,
        tokenEstimate: 200,
        destinedMeta: {
          version: 1,
          relations: {
            dependencies: [],
            conflicts: [{ mode: "override", kind: "worldbook", target: "[旧系统]", reason: "替代旧规则" }],
          },
        },
        indentLevel: 0,
      },
    ],
    failures: [],
    worldbooks: {
      primary: "命定之诗",
      additional: ["扩展书"],
      chat: null,
      global: ["全局书"],
      available: ["命定之诗", "扩展书", "全局书"],
    },
  };
}

function makeDetail(): WorldbookManagerEntryDetail {
  return {
    ...makeSnapshot().entries[0]!,
    content: "这是条目正文内容",
    outletName: null,
    recursion: { preventIncoming: true, preventOutgoing: false, delayUntil: null },
    caseSensitive: false,
    matchWholeWords: null,
  };
}

function makeRegexSnapshot(): RegexManagerSnapshot {
  return {
    character: "主角卡",
    characterRegexEnabled: true,
    characterRegexes: [
      {
        id: "rx-1",
        scriptName: "界面美化",
        enabled: true,
        scope: "character",
        findRegex: "/<status>[\\s\\S]*?<\\/status>/g",
        replaceStringPreview: "<div>$1</div>",
        replacementLength: 14,
        source: ["ai_output"],
        destination: ["display"],
        workshopProjectId: "proj-1",
      },
    ],
    globalRegexes: [
      {
        id: "gx-1",
        scriptName: "全局净化",
        enabled: true,
        scope: "global",
        findRegex: "/<thinking>[\\s\\S]*?<\\/thinking>/g",
        source: ["ai_output"],
        destination: ["display"],
      },
    ],
    rewriteWarning: null,
  };
}

function installFakeWindow() {
  const listeners = new Set<(event: MessageEvent) => void>();
  const posted: Array<{ payload: Record<string, unknown>; targetOrigin: string }> = [];
  const fakeParent = {
    postMessage(payload: Record<string, unknown>, targetOrigin: string) {
      posted.push({ payload, targetOrigin });
    },
  } as unknown as Window;

  const fakeWindow = {
    addEventListener(type: string, listener: (event: MessageEvent) => void) {
      if (type === "message") listeners.add(listener);
    },
    removeEventListener(type: string, listener: (event: MessageEvent) => void) {
      if (type === "message") listeners.delete(listener);
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    parent: fakeParent,
  };

  vi.stubGlobal("window", fakeWindow);

  function dispatch(data: unknown, origin = HOST_ORIGIN, source: unknown = fakeParent) {
    const event = { origin, source, data } as MessageEvent;
    for (const listener of listeners) listener(event);
  }

  return { fakeParent, posted, dispatch, listeners };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("worldbook-bridge protocol & validators", () => {
  it("matches the contract protocol string", () => {
    expect(WORLDBOOK_MANAGER_PROTOCOL).toBe(CONTRACT_PROTOCOL);
  });

  it("validates well-formed payloads and rejects malformed ones", () => {
    expect(isWorldbookManagerSnapshot(makeSnapshot())).toBe(true);
    expect(isWorldbookManagerSnapshot({ books: [], entries: "bad", failures: [], worldbooks: {} })).toBe(false);

    expect(isWorldbookManagerEntryDetail(makeDetail())).toBe(true);
    expect(isWorldbookManagerEntryDetail({ ...makeDetail(), content: 123 })).toBe(false);

    const toggleRes: WorldbookToggleResult = {
      updated: [{ bookName: "命定之诗", uid: 1, name: "A", enabled: false }],
      skipped: [],
      failures: [],
      booksSaved: ["命定之诗"],
    };
    expect(isWorldbookToggleResult(toggleRes)).toBe(true);
    expect(isWorldbookToggleResult({ updated: [], skipped: [], failures: [], booksSaved: [1] })).toBe(false);

    expect(isRegexManagerSnapshot(makeRegexSnapshot())).toBe(true);
    expect(isRegexManagerSnapshot({ ...makeRegexSnapshot(), globalRegexes: [{ id: "x" }] })).toBe(false);

    const rxToggle: RegexToggleResult = {
      character: "主角卡",
      updated: [{ id: "rx-1", scriptName: "界面美化", enabled: false }],
      skipped: [],
      failures: [],
    };
    expect(isRegexToggleResult(rxToggle)).toBe(true);
    expect(isRegexToggleResult({ ...rxToggle, character: null })).toBe(false);
  });

  it("preserves destinedMeta author and multi-line Markdown description, and ignores invalid non-string values", async () => {
    const markdownDescription = ["### 机制说明", "", "- **第一条**：支持加粗与换行", "- `第二条`：支持代码与链接"].join(
      "\n",
    );

    const snapWithMeta = makeSnapshot();
    snapWithMeta.entries[0] = {
      ...snapWithMeta.entries[0]!,
      destinedMeta: {
        ...snapWithMeta.entries[0]!.destinedMeta!,
        author: "  星尘作者  ",
        description: markdownDescription,
      } as NonNullable<WorldbookManagerEntryDetail["destinedMeta"]>,
    };
    expect(isWorldbookManagerSnapshot(snapWithMeta)).toBe(true);

    const detailWithMeta: WorldbookManagerEntryDetail = {
      ...makeDetail(),
      destinedMeta: {
        ...makeDetail().destinedMeta!,
        author: "  星尘作者  ",
        description: markdownDescription,
      } as NonNullable<WorldbookManagerEntryDetail["destinedMeta"]>,
    };
    expect(isWorldbookManagerEntryDetail(detailWithMeta)).toBe(true);

    const { posted, dispatch, fakeParent } = installFakeWindow();
    const bridge = createWorldbookBridge({ origin: HOST_ORIGIN, source: fakeParent });

    // Valid author (trimmed) and multi-line Markdown description (preserved verbatim) in snapshotWorldbooks.
    const snapPromise = bridge.snapshotWorldbooks(["命定之诗"]);
    dispatch({
      type: "cw:wb-snapshot-result",
      requestId: posted[0]!.payload.requestId,
      ok: true,
      result: snapWithMeta,
    });
    const resolvedSnap = await snapPromise;
    expect(resolvedSnap.entries[0]!.destinedMeta).toMatchObject({
      version: 1,
      author: "星尘作者",
      description: markdownDescription,
    });

    // Valid author and multi-line Markdown description in readEntry.
    const detailPromise = bridge.readEntry("命定之诗", 1);
    dispatch({
      type: "cw:wb-read-entry-result",
      requestId: posted[1]!.payload.requestId,
      ok: true,
      result: detailWithMeta,
    });
    const resolvedDetail = await detailPromise;
    expect(resolvedDetail.destinedMeta).toMatchObject({
      version: 1,
      author: "星尘作者",
      description: markdownDescription,
    });

    // Invalid non-string or blank author/description are safely ignored without rejecting the payload.
    const invalidFieldsSnap = makeSnapshot();
    invalidFieldsSnap.entries[0] = {
      ...invalidFieldsSnap.entries[0]!,
      destinedMeta: {
        version: 1,
        author: 123,
        description: { markdown: "bad" },
        relations: invalidFieldsSnap.entries[0]!.destinedMeta!.relations,
      } as unknown as NonNullable<WorldbookManagerEntryDetail["destinedMeta"]>,
    };
    const invalidSnapPromise = bridge.snapshotWorldbooks(["命定之诗"]);
    dispatch({
      type: "cw:wb-snapshot-result",
      requestId: posted[2]!.payload.requestId,
      ok: true,
      result: invalidFieldsSnap,
    });
    const sanitizedSnap = await invalidSnapPromise;
    expect(sanitizedSnap.entries[0]!.destinedMeta).toEqual({
      version: 1,
      relations: makeSnapshot().entries[0]!.destinedMeta!.relations,
    });

    const blankFieldsDetail: WorldbookManagerEntryDetail = {
      ...makeDetail(),
      destinedMeta: {
        version: 1,
        author: "   ",
        description: "\n   \n",
      } as unknown as NonNullable<WorldbookManagerEntryDetail["destinedMeta"]>,
    };
    const blankDetailPromise = bridge.readEntry("命定之诗", 1);
    dispatch({
      type: "cw:wb-read-entry-result",
      requestId: posted[3]!.payload.requestId,
      ok: true,
      result: blankFieldsDetail,
    });
    const sanitizedDetail = await blankDetailPromise;
    expect(sanitizedDetail.destinedMeta).toEqual({ version: 1 });

    bridge.dispose();
  });

  it("sends protocol-tagged requests, validates origin/source, and resolves results", async () => {
    const { posted, dispatch, fakeParent } = installFakeWindow();
    const bridge = createWorldbookBridge({ origin: HOST_ORIGIN, source: fakeParent });

    const snapPromise = bridge.snapshotWorldbooks(["命定之诗"]);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.targetOrigin).toBe(HOST_ORIGIN);
    expect(posted[0]!.payload).toMatchObject({
      type: "cw:wb-snapshot",
      worldbookManagerProtocol: CONTRACT_PROTOCOL,
      worldbooks: ["命定之诗"],
    });
    const reqId = posted[0]!.payload.requestId as string;

    // Untrusted origin is ignored.
    dispatch(
      { type: "cw:wb-snapshot-result", requestId: reqId, ok: true, result: makeSnapshot() },
      "https://evil.test",
    );
    // Trusted origin resolves.
    dispatch({ type: "cw:wb-snapshot-result", requestId: reqId, ok: true, result: makeSnapshot() });
    await expect(snapPromise).resolves.toMatchObject({ books: [{ name: "命定之诗" }] });

    // Read entry
    const detailPromise = bridge.readEntry("命定之诗", 1);
    const detailReqId = posted[1]!.payload.requestId as string;
    expect(posted[1]!.payload).toMatchObject({
      type: "cw:wb-read-entry",
      worldbookManagerProtocol: CONTRACT_PROTOCOL,
      bookName: "命定之诗",
      uid: 1,
    });
    dispatch({ type: "cw:wb-read-entry-result", requestId: detailReqId, ok: true, result: makeDetail() });
    await expect(detailPromise).resolves.toMatchObject({ content: "这是条目正文内容" });

    // Toggle worldbooks
    const togglePromise = bridge.toggleWorldbooks([
      { bookName: "命定之诗", uid: 1, expectedName: "[本体][变量]变量系统", enabled: false },
    ]);
    const toggleReqId = posted[2]!.payload.requestId as string;
    expect(posted[2]!.payload).toMatchObject({
      type: "cw:wb-toggle",
      worldbookManagerProtocol: CONTRACT_PROTOCOL,
    });
    dispatch({
      type: "cw:wb-toggle-result",
      requestId: toggleReqId,
      ok: true,
      result: { updated: [], skipped: [], failures: [], booksSaved: [] },
    });
    await expect(togglePromise).resolves.toEqual({ updated: [], skipped: [], failures: [], booksSaved: [] });

    // Regex snapshot & toggle
    const rxSnapPromise = bridge.snapshotRegexes();
    const rxSnapReqId = posted[3]!.payload.requestId as string;
    dispatch({ type: "cw:regex-snapshot-result", requestId: rxSnapReqId, ok: true, result: makeRegexSnapshot() });
    await expect(rxSnapPromise).resolves.toMatchObject({ character: "主角卡" });

    const rxTogglePromise = bridge.toggleCharacterRegexes("主角卡", [
      { id: "rx-1", expectedName: "界面美化", enabled: false },
    ]);
    const rxToggleReqId = posted[4]!.payload.requestId as string;
    expect(posted[4]!.payload).toMatchObject({
      type: "cw:regex-toggle",
      expectedCharacter: "主角卡",
      worldbookManagerProtocol: CONTRACT_PROTOCOL,
    });
    dispatch({
      type: "cw:regex-toggle-result",
      requestId: rxToggleReqId,
      ok: true,
      result: { character: "主角卡", updated: [], skipped: [], failures: [] },
    });
    await expect(rxTogglePromise).resolves.toMatchObject({ character: "主角卡" });

    bridge.dispose();
  });

  it("rejects invalid results, host errors, and pending calls on dispose", async () => {
    const { posted, dispatch, fakeParent } = installFakeWindow();
    const bridge = createWorldbookBridge({ origin: HOST_ORIGIN, source: fakeParent });

    const invalidPromise = bridge.snapshotRegexes();
    dispatch({
      type: "cw:regex-snapshot-result",
      requestId: posted[0]!.payload.requestId,
      ok: true,
      result: { invalid: true },
    });
    await expect(invalidPromise).rejects.toThrow("格式无效");

    const errorPromise = bridge.readEntry("命定之诗", 99);
    dispatch({
      type: "cw:wb-read-entry-result",
      requestId: posted[1]!.payload.requestId,
      ok: false,
      message: "条目不存在",
    });
    await expect(errorPromise).rejects.toThrow("条目不存在");

    const disposedPromise = bridge.snapshotWorldbooks();
    bridge.dispose();
    await expect(disposedPromise).rejects.toThrow("已关闭");
    await expect(bridge.snapshotWorldbooks()).rejects.toThrow("已关闭");
  });

  it("parses worldbookManagerProtocol and worldbooks.global in HostContext", () => {
    const tracker = createHostContextTracker();
    const probe1 = tracker.issueProbe("probe-new");
    const modern = tracker.receiveContext({
      requestId: probe1,
      connected: true,
      characterName: "主角卡",
      worldbookManagerProtocol: CONTRACT_PROTOCOL,
      worldbooks: {
        primary: "主书",
        additional: ["附加书"],
        chat: "聊天书",
        global: ["全局书"],
        available: ["主书", "附加书", "聊天书", "全局书"],
      },
    });
    expect(modern?.worldbookManagerProtocol).toBe(CONTRACT_PROTOCOL);
    expect(modern?.worldbooks?.global).toEqual(["全局书"]);
    expect(isWorldbookManagerSupported(modern)).toBe(true);

    const probe2 = tracker.issueProbe("probe-legacy");
    const legacy = tracker.receiveContext({
      requestId: probe2,
      connected: true,
      characterName: "主角卡",
      worldbooks: {
        primary: "主书",
        additional: [],
        available: ["主书"],
      },
    });
    expect(legacy?.connected).toBe(true);
    expect(legacy?.worldbookManagerProtocol).toBeUndefined();
    expect(isWorldbookManagerSupported(legacy)).toBe(false);
  });
});
