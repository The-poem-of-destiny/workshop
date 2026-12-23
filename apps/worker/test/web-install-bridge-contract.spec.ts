import type {
  InstallAmbiguousRepairKind,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallScan,
  ManualAssociation,
  ManualCandidatePage,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { INSTALL_WRITE_PROTOCOL, MANUAL_ASSOCIATION_PROTOCOL } from "@workshop/contracts/install";
import { MAX_AUTHOR_TOKEN_ESTIMATE } from "@workshop/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createHostContextTracker,
  hostConnectionStatus,
  installBlockReason,
  mergeInstallationScan,
} from "../web/src/features/installed/hostConnectionStatus";
import {
  createInstallBridge,
  InstallNotStartedError,
  isInstallScan,
  UncertainInstallError,
} from "../web/src/lib/install-bridge";

const HOST_ORIGIN = "https://tavern.example";

function wireClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeTokenEstimate(partial: Partial<WorldbookTokenEstimateContract> = {}): WorldbookTokenEstimateContract {
  return {
    schemaVersion: 1,
    constantTokens: 120,
    conditionalTokens: 80,
    disabledTokens: 40,
    constantCount: 2,
    conditionalCount: 1,
    disabledCount: 1,
    hasEjs: true,
    ejsEntryCount: 1,
    ...partial,
  };
}

function makeInstance(partial: Partial<InstallInstance> = {}): InstallInstance {
  return {
    instanceId: "inst-1",
    projectId: "proj-1",
    version: "v1",
    location: { worldbook: "命定之诗", character: "主角.png" },
    source: "native",
    state: "clean",
    entryCount: 4,
    regexCount: 2,
    startCount: 1,
    enabledRegexCount: 1,
    tokenEstimate: makeTokenEstimate(),
    authorTokenEstimate: {
      schemaVersion: 1,
      constant: { min: 100, max: 200 },
      peak: { min: 250, max: 400 },
      entries: {
        "uid:1": { constant: { min: 50, max: 80 }, peak: { min: 100, max: 150 } },
      },
    },
    ...partial,
  };
}

const ALL_REPAIR_KINDS: readonly InstallAmbiguousRepairKind[] = [
  "rebuild-index",
  "remove-book-entry",
  "remove-book-group",
  "remove-regex",
  "recover-record",
  "clear-pending",
  "prune-records",
  "remove-start-pack",
  "reset-start-container",
];

function makeFullScan(partial: Partial<InstallScan> = {}): InstallScan {
  const installed = makeTokenEstimate();
  const other = makeTokenEstimate({
    constantTokens: 300,
    conditionalTokens: 100,
    disabledTokens: 0,
    constantCount: 3,
    conditionalCount: 2,
    disabledCount: 0,
    hasEjs: false,
    ejsEntryCount: 0,
  });
  const total = makeTokenEstimate({
    constantTokens: installed.constantTokens + other.constantTokens,
    conditionalTokens: installed.conditionalTokens + other.conditionalTokens,
    disabledTokens: installed.disabledTokens + other.disabledTokens,
    constantCount: installed.constantCount + other.constantCount,
    conditionalCount: installed.conditionalCount + other.conditionalCount,
    disabledCount: installed.disabledCount + other.disabledCount,
    hasEjs: true,
    ejsEntryCount: 1,
  });
  return {
    instances: [makeInstance()],
    scope: {
      worldbooks: ["命定之诗"],
      character: "主角.png",
      regex: "current-character-only",
      otherCharacters: "not-scanned",
    },
    failures: [{ location: "受损世界书", reason: "读取超时" }],
    ambiguous: ALL_REPAIR_KINDS.map((kind, idx) => ({
      location: `命定之诗 / ${idx}`,
      reason: `异常原因 ${idx}`,
      guidance: "预览确认后可一键修复",
      targetName: `测试条目 ${idx}`,
      repair: {
        id: `${kind}:${idx}`,
        kind,
        label: "预览并修复",
        summary: `执行 ${kind}`,
        warning: "操作前建议备份",
        worldbook: "命定之诗",
        character: "主角.png",
        entryName: `条目 ${idx}`,
        regexId: `regex-${idx}`,
        instanceId: "inst-1",
      },
    })),
    tokenSummary: { total, installed, other },
    ...partial,
  };
}

type OutboundMessage = { payload: Record<string, unknown>; targetOrigin: string };

function setupBridgeHarness(options?: {
  origin?: string;
  timeoutMs?: number;
  getInstallBlock?: () => string | null;
  onPostMessage?: (
    message: OutboundMessage,
    dispatch: (event: { origin: string; source: unknown; data: unknown }) => void,
    hostSource: unknown,
  ) => void;
}) {
  const origin = options?.origin ?? HOST_ORIGIN;
  const listeners = new Set<(event: unknown) => void>();
  vi.stubGlobal("window", {
    addEventListener: (name: string, listener: (event: unknown) => void) => {
      if (name === "message") listeners.add(listener);
    },
    removeEventListener: (name: string, listener: (event: unknown) => void) => {
      if (name === "message") listeners.delete(listener);
    },
    setTimeout,
  });
  const dispatch = (event: { origin: string; source: unknown; data: unknown }) => {
    for (const listener of [...listeners]) listener(event);
  };
  const sent: OutboundMessage[] = [];
  const hostSource = {
    postMessage(payload: Record<string, unknown>, targetOrigin: string) {
      const record = { payload: wireClone(payload), targetOrigin };
      sent.push(record);
      options?.onPostMessage?.(record, dispatch, hostSource);
    },
  };
  const bridge = createInstallBridge({
    origin,
    source: hostSource as unknown as Window,
    timeoutMs: options?.timeoutMs ?? 40,
    getInstallBlock: options?.getInstallBlock ?? (() => null),
  });
  return { bridge, sent, dispatch, hostSource, origin };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cw:scan contract validation (isInstallScan & bridge.scan)", () => {
  it("accepts a full tavern-client InstallScan wire payload and preserves legacy omission compatibility", async () => {
    const fullScan = wireClone(makeFullScan());
    expect(isInstallScan(fullScan)).toBe(true);

    const legacyMinimalScan = wireClone({
      instances: [
        {
          instanceId: "legacy-1",
          projectId: "proj-legacy",
          version: "0.1.0",
          location: { worldbook: "旧世界书", character: null },
          source: "legacy",
          state: "baselineUnknown",
          entryCount: 3,
          regexCount: 0,
        },
      ],
      scope: { worldbooks: ["旧世界书"], character: null },
      failures: [],
      ambiguous: [],
    });
    expect(isInstallScan(legacyMinimalScan)).toBe(true);

    const { bridge, sent } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:scan-result",
            requestId: payload.requestId,
            ok: true,
            result: fullScan,
          },
        });
      },
    });
    try {
      const result = await bridge.scan(["命定之诗"]);
      expect(result).toEqual(fullScan);
      expect(sent[0]?.payload).toMatchObject({ type: "cw:scan", worldbooks: ["命定之诗"] });
    } finally {
      bridge.dispose();
    }
  });

  it("rejects drifted scope, tokenSummary, tokenEstimate, counts, repair kinds, and authorTokenEstimate shapes", async () => {
    const base = makeFullScan();
    const baseInst = base.instances[0]!;
    const baseSummary = base.tokenSummary!;
    const tooManyEntries: Record<string, { constant: { min: number; max: number } }> = {};
    for (let i = 0; i < 2001; i += 1) {
      tooManyEntries[`k${i}`] = { constant: { min: 1, max: 1 } };
    }

    const malformedCases: Array<[string, unknown]> = [
      ["wrong scope.regex", { ...base, scope: { ...base.scope, regex: "all-characters" } }],
      ["null scope.regex", { ...base, scope: { ...base.scope, regex: null } }],
      ["wrong scope.otherCharacters", { ...base, scope: { ...base.scope, otherCharacters: "scanned" } }],
      ["null scope.otherCharacters", { ...base, scope: { ...base.scope, otherCharacters: null } }],
      [
        "tokenSummary missing other",
        { ...base, tokenSummary: { total: baseSummary.total, installed: baseSummary.installed } },
      ],
      [
        "tokenSummary negative token count",
        { ...base, tokenSummary: { ...baseSummary, total: { ...baseSummary.total, constantTokens: -1 } } },
      ],
      [
        "tokenSummary float count",
        { ...base, tokenSummary: { ...baseSummary, installed: { ...baseSummary.installed, conditionalCount: 1.5 } } },
      ],
      [
        "tokenSummary wrong schemaVersion",
        { ...base, tokenSummary: { ...baseSummary, other: { ...baseSummary.other, schemaVersion: 2 } } },
      ],
      [
        "tokenSummary non-boolean hasEjs",
        { ...base, tokenSummary: { ...baseSummary, total: { ...baseSummary.total, hasEjs: "true" } } },
      ],
      [
        "instance malformed tokenEstimate",
        { ...base, instances: [{ ...baseInst, tokenEstimate: { ...baseInst.tokenEstimate!, disabledTokens: -5 } }] },
      ],
      [
        "instance float tokenEstimate",
        { ...base, instances: [{ ...baseInst, tokenEstimate: { ...baseInst.tokenEstimate!, ejsEntryCount: 0.5 } }] },
      ],
      ["instance negative enabledRegexCount", { ...base, instances: [{ ...baseInst, enabledRegexCount: -1 }] }],
      ["instance float enabledRegexCount", { ...base, instances: [{ ...baseInst, enabledRegexCount: 1.2 }] }],
      ["instance string enabledRegexCount", { ...base, instances: [{ ...baseInst, enabledRegexCount: "1" }] }],
      ["instance negative entryCount", { ...base, instances: [{ ...baseInst, entryCount: -1 }] }],
      ["instance NaN regexCount", { ...base, instances: [{ ...baseInst, regexCount: Number.NaN }] }],
      ["instance float startCount", { ...base, instances: [{ ...baseInst, startCount: 1.5 }] }],
      [
        "authorTokenEstimate exceeds MAX_AUTHOR_TOKEN_ESTIMATE",
        {
          ...base,
          instances: [
            {
              ...baseInst,
              authorTokenEstimate: {
                schemaVersion: 1,
                constant: { min: 0, max: MAX_AUTHOR_TOKEN_ESTIMATE + 1 },
              },
            },
          ],
        },
      ],
      [
        "authorTokenEstimate min > max",
        {
          ...base,
          instances: [
            {
              ...baseInst,
              authorTokenEstimate: { schemaVersion: 1, constant: { min: 200, max: 100 } },
            },
          ],
        },
      ],
      [
        "authorTokenEstimate peak.max < constant.min",
        {
          ...base,
          instances: [
            {
              ...baseInst,
              authorTokenEstimate: {
                schemaVersion: 1,
                constant: { min: 300, max: 400 },
                peak: { min: 100, max: 200 },
              },
            },
          ],
        },
      ],
      [
        "authorTokenEstimate empty without entries",
        {
          ...base,
          instances: [{ ...baseInst, authorTokenEstimate: { schemaVersion: 1, entries: {} } }],
        },
      ],
      [
        "authorTokenEstimate empty entry key",
        {
          ...base,
          instances: [
            {
              ...baseInst,
              authorTokenEstimate: { schemaVersion: 1, entries: { "": { constant: { min: 10, max: 10 } } } },
            },
          ],
        },
      ],
      [
        "authorTokenEstimate entry key over 200 chars",
        {
          ...base,
          instances: [
            {
              ...baseInst,
              authorTokenEstimate: {
                schemaVersion: 1,
                entries: { ["x".repeat(201)]: { constant: { min: 10, max: 10 } } },
              },
            },
          ],
        },
      ],
      [
        "authorTokenEstimate over 2000 entries",
        {
          ...base,
          instances: [{ ...baseInst, authorTokenEstimate: { schemaVersion: 1, entries: tooManyEntries } }],
        },
      ],
      [
        "ambiguous prototype repair kind",
        {
          ...base,
          ambiguous: [
            {
              ...base.ambiguous[0]!,
              repair: { ...base.ambiguous[0]!.repair!, kind: "toString" },
            },
          ],
        },
      ],
    ];

    for (const [label, payload] of malformedCases) {
      expect(isInstallScan(payload), label).toBe(false);
    }

    // Bridge rejects malformed cw:scan-result payloads as invalid format.
    const { bridge } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:scan-result",
            requestId: payload.requestId,
            ok: true,
            result: { ...base, scope: { ...base.scope, regex: "invalid" } },
          },
        });
      },
    });
    try {
      await expect(bridge.scan()).rejects.toThrow("格式无效");
    } finally {
      bridge.dispose();
    }
  });
});

describe("cw:preview-install contract", () => {
  it("supports all 4 actions with installWriteProtocol header, warnings, bindingCharacter, diffs, and nullable instance", async () => {
    const actions: InstallIntent["action"][] = ["install", "update", "uninstall", "migrate"];
    const previews: Record<InstallIntent["action"], InstallPreview> = {
      install: {
        previewId: "prev-install",
        instanceId: "inst-new",
        action: "install",
        instance: null,
        target: { worldbook: "命定之诗", character: "主角.png" },
        bindingCharacter: "主角.png",
        playerChanges: [],
        changes: [
          { kind: "worldbook", key: "entry-1", before: null, after: '{"comment":"新增条目"}' },
          { kind: "regex", key: "rule-1", before: null, after: '{"script_name":"正则1"}' },
          { kind: "start", key: "opening:1", before: null, after: '{"name":"开局1"}' },
        ],
        warnings: ["写入正则将触发角色卡保存"],
      },
      update: {
        previewId: "prev-update",
        instanceId: "inst-1",
        action: "update",
        instance: makeInstance({ state: "localChanged" }),
        target: { worldbook: "命定之诗", character: "主角.png" },
        playerChanges: [{ kind: "worldbook", key: "entry-1", before: "old", after: "edited" }],
        changes: [{ kind: "worldbook", key: "entry-1", before: "edited", after: "v2" }],
      },
      uninstall: {
        previewId: "prev-uninstall",
        instanceId: "inst-1",
        action: "uninstall",
        instance: makeInstance(),
        target: { worldbook: "命定之诗", character: "主角.png" },
        playerChanges: [],
        changes: [{ kind: "start", key: "opening:1", before: '{"name":"开局1"}', after: null }],
      },
      migrate: {
        previewId: "prev-migrate",
        instanceId: "inst-1",
        action: "migrate",
        instance: makeInstance(),
        target: { worldbook: "目标世界书", character: "主角.png" },
        playerChanges: [],
        changes: [{ kind: "worldbook", key: "entry-1", before: "a", after: "a" }],
      },
    };

    const { bridge, sent } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        const intent = payload.intent as InstallIntent;
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:preview-install-result",
            requestId: payload.requestId,
            ok: true,
            result: wireClone(previews[intent.action]),
          },
        });
      },
    });

    try {
      for (const action of actions) {
        const result = await bridge.preview({ action, ...(action === "install" ? {} : { instanceId: "inst-1" }) });
        expect(result).toEqual(previews[action]);
      }
      expect(sent).toHaveLength(4);
      for (const entry of sent) {
        expect(entry.payload.type).toBe("cw:preview-install");
        expect(entry.payload.installWriteProtocol).toBe(INSTALL_WRITE_PROTOCOL);
      }
    } finally {
      bridge.dispose();
    }
  });

  it("rejects malformed preview payloads and blocks writes when getInstallBlock returns a reason", async () => {
    const { bridge } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:preview-install-result",
            requestId: payload.requestId,
            ok: true,
            result: {
              previewId: "prev-bad",
              instanceId: "inst-1",
              action: "update",
              instance: makeInstance({ enabledRegexCount: -2 }),
              target: { worldbook: "A", character: null },
              playerChanges: [],
              changes: [],
            },
          },
        });
      },
    });
    try {
      await expect(bridge.preview({ action: "update", instanceId: "inst-1" })).rejects.toThrow("格式无效");
    } finally {
      bridge.dispose();
    }

    const blocked = setupBridgeHarness({ getInstallBlock: () => "脚本未通过校验" });
    try {
      await expect(blocked.bridge.preview({ action: "install" })).rejects.toThrow("脚本未通过校验");
      expect(blocked.sent).toHaveLength(0);
    } finally {
      blocked.bridge.dispose();
    }
  });
});

describe("cw:confirm-install contract", () => {
  it("accepts valid completion payload and classifies every error, timeout, invalid result, block, and dispose path", async () => {
    const validScan = wireClone(makeFullScan());
    let mode:
      | "ok"
      | "binding_unconfirmed"
      | "partial_write"
      | "not_started"
      | "content_not_written"
      | "legacy_uncertain"
      | "invalid_ok"
      | "timeout"
      | "hang" = "ok";

    const { bridge, sent } = setupBridgeHarness({
      timeoutMs: 20,
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        if (mode === "timeout" || mode === "hang") return;
        const replyMap: Record<string, Record<string, unknown>> = {
          ok: {
            ok: true,
            result: { instanceId: "inst-1", action: "install", scan: validScan },
          },
          binding_unconfirmed: {
            ok: false,
            writeOutcome: "worldbook_written_binding_unconfirmed",
            message: "请在酒馆角色管理中手动附加世界书",
            diagnostic: "binding verification failed",
          },
          partial_write: {
            ok: false,
            writeOutcome: "partial_write",
            message: "写入中途出错，部分条目可能已修改，请重新扫描检查。",
            diagnostic: "worldbook save failed",
          },
          not_started: {
            ok: false,
            writeOutcome: "not_started",
            message: "无法确认当前客户端可安装",
          },
          content_not_written: {
            ok: false,
            writeOutcome: "content_not_written",
            message: "预览后内容或角色状态已改变，请重新查看 diff",
            diagnostic: "snapshot mismatch",
          },
          legacy_uncertain: {
            ok: false,
            message: "写入中途出错，部分条目可能已修改，请重新扫描检查。NetworkError",
          },
          invalid_ok: {
            ok: true,
            result: {
              instanceId: "inst-1",
              action: "install",
              scan: { ...validScan, tokenSummary: { total: {}, installed: {}, other: {} } },
            },
          },
        };
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:confirm-install-result",
            requestId: payload.requestId,
            ...replyMap[mode],
          },
        });
      },
    });

    try {
      const ok = await bridge.confirm("prev-1");
      expect(ok).toEqual({ instanceId: "inst-1", action: "install", scan: validScan });
      expect(sent[0]?.payload).toMatchObject({
        type: "cw:confirm-install",
        previewId: "prev-1",
        installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      });

      mode = "binding_unconfirmed";
      const bindingErr = await bridge.confirm("prev-2").catch((e) => e);
      expect(bindingErr).toBeInstanceOf(UncertainInstallError);
      expect(bindingErr.writeOutcome).toBe("worldbook_written_binding_unconfirmed");
      expect(bindingErr.diagnostic).toBe("binding verification failed");

      mode = "partial_write";
      const partialErr = await bridge.confirm("prev-3").catch((e) => e);
      expect(partialErr).toBeInstanceOf(UncertainInstallError);
      expect(partialErr.writeOutcome).toBe("partial_write");
      expect(partialErr.diagnostic).toBe("worldbook save failed");

      mode = "not_started";
      const notStartedErr = await bridge.confirm("prev-4").catch((e) => e);
      expect(notStartedErr).toBeInstanceOf(InstallNotStartedError);
      expect(notStartedErr.message).toContain("无法确认当前客户端可安装");

      mode = "content_not_written";
      const contentNotWrittenErr = await bridge.confirm("prev-5").catch((e) => e);
      expect(contentNotWrittenErr).toBeInstanceOf(InstallNotStartedError);
      expect(contentNotWrittenErr.diagnostic).toBe("snapshot mismatch");

      mode = "legacy_uncertain";
      const legacyErr = await bridge.confirm("prev-6").catch((e) => e);
      expect(legacyErr).toBeInstanceOf(UncertainInstallError);
      expect(legacyErr.writeOutcome).toBe("partial_write");
      expect(legacyErr.diagnostic).toBe("NetworkError");

      mode = "invalid_ok";
      const invalidOkErr = await bridge.confirm("prev-7").catch((e) => e);
      expect(invalidOkErr).toBeInstanceOf(UncertainInstallError);
      expect(invalidOkErr.writeOutcome).toBe("partial_write");

      mode = "timeout";
      const timeoutErr = await bridge.confirm("prev-8").catch((e) => e);
      expect(timeoutErr).toBeInstanceOf(UncertainInstallError);
      expect(timeoutErr.writeOutcome).toBe("partial_write");

      mode = "hang";
      const pendingDispose = bridge.confirm("prev-9");
      bridge.dispose();
      const disposeErr = await pendingDispose.catch((e) => e);
      expect(disposeErr).toBeInstanceOf(UncertainInstallError);
      expect(disposeErr.writeOutcome).toBe("partial_write");
    } finally {
      bridge.dispose();
    }

    const blocked = setupBridgeHarness({ getInstallBlock: () => "当前版本不兼容" });
    try {
      const blockedErr = await blocked.bridge.confirm("prev-blocked").catch((e) => e);
      expect(blockedErr).toBeInstanceOf(InstallNotStartedError);
      expect(blockedErr.message).toBe("当前版本不兼容");
      expect(blocked.sent).toHaveLength(0);
    } finally {
      blocked.bridge.dispose();
    }
  });
});

describe("cw:repair-ambiguous, cw:convert-legacy, cw:cancel-install, cw:open-external-url contracts", () => {
  it("validates wire payloads and response shapes for maintenance and host utility commands", async () => {
    const replies: Record<string, unknown> = {
      "cw:repair-ambiguous": { repaired: 2, skipped: 1 },
      "cw:convert-legacy": { converted: 3, skipped: 0 },
      "cw:cancel-install": { cancelled: true },
      "cw:open-external-url": { opened: true },
    };
    const { bridge, sent } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        const type = String(payload.type);
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: `${type}-result`,
            requestId: payload.requestId,
            ok: true,
            result: replies[type],
          },
        });
      },
    });
    try {
      await expect(bridge.repairAmbiguous(["命定之诗"], ["rebuild-index:命定之诗"])).resolves.toEqual({
        repaired: 2,
        skipped: 1,
      });
      await expect(bridge.convertLegacy(["命定之诗"])).resolves.toEqual({ converted: 3, skipped: 0 });
      await expect(bridge.cancel("prev-1")).resolves.toEqual({ cancelled: true });
      await expect(bridge.openExternalUrl("https://discord.com/oauth2/authorize")).resolves.toEqual({ opened: true });

      expect(sent[0]?.payload).toMatchObject({
        type: "cw:repair-ambiguous",
        worldbooks: ["命定之诗"],
        repairIds: ["rebuild-index:命定之诗"],
        installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      });
      expect(sent[1]?.payload).toMatchObject({
        type: "cw:convert-legacy",
        worldbooks: ["命定之诗"],
        installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      });
      expect(sent[2]?.payload).toMatchObject({ type: "cw:cancel-install", previewId: "prev-1" });
      expect(sent[3]?.payload).toMatchObject({
        type: "cw:open-external-url",
        url: "https://discord.com/oauth2/authorize",
      });

      // Negative/non-integer counts and wrong boolean types are rejected.
      replies["cw:repair-ambiguous"] = { repaired: -1, skipped: 0 };
      await expect(bridge.repairAmbiguous(["命定之诗"], ["id"])).rejects.toThrow("格式无效");
      replies["cw:convert-legacy"] = { converted: 1.5, skipped: 0 };
      await expect(bridge.convertLegacy(["命定之诗"])).rejects.toThrow("格式无效");
      replies["cw:cancel-install"] = { cancelled: "true" };
      await expect(bridge.cancel("prev-1")).rejects.toThrow("格式无效");
      replies["cw:open-external-url"] = { opened: 1 };
      await expect(bridge.openExternalUrl("https://discord.com")).rejects.toThrow("格式无效");
    } finally {
      bridge.dispose();
    }
  });
});

describe("cw:manual-* protocol contracts", () => {
  const validAssociation: ManualAssociation = {
    id: "assoc-1",
    projectId: "proj-1",
    title: "示例模组",
    scope: { kind: "worldbook", name: "命定之诗" },
    count: 2,
  };
  const validPage: ManualCandidatePage = {
    scanId: "scan-1",
    candidates: [
      { token: "1", label: "条目 A", locator: "101", group: "示例模组", suggested: true, selected: true },
      { token: "2", label: "条目 B", locator: "102", suggested: false, selected: false },
    ],
    total: 2,
    offset: 0,
    association: validAssociation,
    needsReview: 0,
    selectedTokens: ["1"],
  };

  it("sends exact manualAssociationProtocol wire messages and validates all 4 manual responses", async () => {
    const replies: Record<string, unknown> = {
      "cw:manual-find": wireClone(validPage),
      "cw:manual-list": wireClone({ associations: [validAssociation] }),
      "cw:manual-associate": wireClone({ association: validAssociation }),
      "cw:manual-unlink": { removed: true },
    };
    const { bridge, sent } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        const type = String(payload.type);
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: `${type}-result`,
            requestId: payload.requestId,
            ok: true,
            result: replies[type],
          },
        });
      },
    });
    try {
      await expect(
        bridge.findManual({ projectId: "proj-1", title: "示例模组", scope: { kind: "worldbook", name: "命定之诗" } }),
      ).resolves.toEqual(validPage);
      await expect(bridge.findManual({ scanId: "scan-1", query: "条目", offset: 0 })).resolves.toEqual(validPage);
      await expect(bridge.listManual()).resolves.toEqual({ associations: [validAssociation] });
      await expect(bridge.associateManual("scan-1", ["1", "2"])).resolves.toEqual({ association: validAssociation });
      await expect(bridge.unlinkManual("assoc-1")).resolves.toEqual({ removed: true });

      expect(sent[0]?.payload).toMatchObject({
        type: "cw:manual-find",
        manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
        manual: { projectId: "proj-1", title: "示例模组", scope: { kind: "worldbook", name: "命定之诗" } },
      });
      expect(sent[1]?.payload).toMatchObject({
        type: "cw:manual-find",
        manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
        manual: { scanId: "scan-1", query: "条目", offset: 0 },
      });
      expect(sent[2]?.payload).toMatchObject({
        type: "cw:manual-list",
        manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
      });
      expect(sent[3]?.payload).toMatchObject({
        type: "cw:manual-associate",
        manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
        manual: { scanId: "scan-1", tokens: ["1", "2"] },
      });
      expect(sent[4]?.payload).toMatchObject({
        type: "cw:manual-unlink",
        manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
        manual: "assoc-1",
      });

      // Reject drifted manual responses.
      replies["cw:manual-unlink"] = { removed: false };
      await expect(bridge.unlinkManual("assoc-1")).rejects.toThrow("格式无效");
      replies["cw:manual-associate"] = { association: { ...validAssociation, count: 0 } };
      await expect(bridge.associateManual("scan-1", ["1"])).rejects.toThrow("格式无效");
      replies["cw:manual-list"] = {
        associations: Array.from({ length: 61 }, (_, i) => ({ ...validAssociation, id: `a-${i}` })),
      };
      await expect(bridge.listManual()).rejects.toThrow("格式无效");
      replies["cw:manual-find"] = {
        ...validPage,
        candidates: Array.from({ length: 41 }, () => validPage.candidates[0]!),
      };
      await expect(bridge.findManual({ scanId: "scan-1" })).rejects.toThrow("格式无效");
    } finally {
      bridge.dispose();
    }
  });
});

describe("cw:context tracker, hostConnectionStatus, installBlockReason, and mergeInstallationScan", () => {
  const baseContext = {
    type: "cw:context",
    connected: true,
    characterName: "主角",
    characterAvatar: "主角.png",
    worldbooks: { primary: "命定之诗", additional: ["扩展书"], chat: "聊天书", available: ["命定之诗", "扩展书"] },
    installationScan: null,
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
    clientVersion: "0.4.0",
    clientChannel: "stable",
    clientBuildToken: "build_token_abc",
    clientBuiltAt: "2026-04-01T00:00:00.000Z",
    canOpenExternalUrl: false,
    installCompatibility: { state: "compatible", publishedAt: "2026-04-01T00:00:00.000Z" },
  };

  it("handles all installCompatibility states, protocol mismatches, and connection status summaries", () => {
    expect(hostConnectionStatus(null, true)).toMatchObject({
      connectionStatus: "connecting",
      connectionLabel: "连接中",
    });
    expect(hostConnectionStatus(null, false)).toMatchObject({
      connectionStatus: "disconnected",
      connectionLabel: "未连接",
    });

    const tracker = createHostContextTracker();
    const receive = (overrides: Record<string, unknown> = {}) =>
      tracker.receiveContext(wireClone({ ...baseContext, requestId: tracker.issueProbe(), ...overrides }));

    const ok = receive();
    expect(ok?.connected).toBe(true);
    expect(ok?.manualAssociationProtocol).toBe(MANUAL_ASSOCIATION_PROTOCOL);
    expect(hostConnectionStatus(ok, true)).toMatchObject({
      connectionStatus: "connected",
      connectionLabel: "已连接",
      installBlock: null,
    });

    const mismatch = receive({ installCompatibility: { state: "version_mismatch", required: "0.5.0" } });
    expect(installBlockReason(mismatch, true)).toContain("0.5.0");
    expect(hostConnectionStatus(mismatch, true)).toMatchObject({
      connectionStatus: "connected",
      connectionLabel: "已连接 · 安装受限",
    });

    const unverifiedClient = receive({
      installCompatibility: { state: "client_unverified", publishedAt: "2026-04-02T00:00:00.000Z" },
    });
    expect(installBlockReason(unverifiedClient, true)).toBeTruthy();

    const channelUnavailable = receive({ installCompatibility: { state: "channel_unavailable" } });
    expect(installBlockReason(channelUnavailable, true)).toContain("发布频道不可用");

    const unverified = receive({ installCompatibility: { state: "unverified" } });
    expect(installBlockReason(unverified, true)).toContain("未能验证");

    const badProtocol = receive({ installWriteProtocol: "workshop-release-v99" });
    expect(installBlockReason(badProtocol, true)).toContain("写入协议不匹配");

    // Malformed installationScan inside cw:context is rejected.
    expect(
      receive({
        installationScan: { ...makeFullScan(), scope: { ...makeFullScan().scope, otherCharacters: "scanned" } },
      }),
    ).toBeNull();
  });

  it("enforces duplicate host circuit breaker and ignores evicted probes beyond the 32-probe window", () => {
    // Evicted probe is ignored without locking a live connection.
    const tracker = createHostContextTracker();
    const oldest = tracker.issueProbe("probe-0");
    for (let i = 1; i <= 32; i += 1) tracker.issueProbe(`probe-${i}`);
    expect(tracker.receiveContext(wireClone({ ...baseContext, requestId: oldest }))).toBeNull();
    expect(
      tracker.receiveContext(
        wireClone({ type: "cw:context", requestId: oldest, connected: false, duplicateHost: true }),
      ),
    ).toBeNull();
    const live = tracker.receiveContext(wireClone({ ...baseContext, requestId: "probe-32" }));
    expect(installBlockReason(live, true)).toBeNull();

    // 2nd reply to the same requestId permanently locks the tracker.
    const dupReply = tracker.receiveContext(wireClone({ ...baseContext, requestId: "probe-32" }));
    expect(dupReply).toMatchObject({ connected: false, duplicateHost: true });
    expect(hostConnectionStatus(dupReply, true)).toMatchObject({ connectionStatus: "error" });
    const afterLock = tracker.receiveContext(wireClone({ ...baseContext, requestId: tracker.issueProbe() }));
    expect(afterLock).toMatchObject({ connected: false, duplicateHost: true });

    // Explicit duplicateHost: true also permanently locks a fresh tracker.
    const explicitTracker = createHostContextTracker();
    const p1 = explicitTracker.issueProbe();
    const locked = explicitTracker.receiveContext({
      type: "cw:context",
      requestId: p1,
      connected: false,
      duplicateHost: true,
      error: "检测到重复脚本",
    });
    expect(locked).toEqual({ connected: false, duplicateHost: true, error: "检测到重复脚本" });
    expect(
      explicitTracker.receiveContext(wireClone({ ...baseContext, requestId: explicitTracker.issueProbe() })),
    ).toEqual(locked);
  });

  it("preserves and recomputes tokenSummary accurately across partial, full, and disjoint mergeInstallationScan calls", () => {
    const instA = makeInstance({
      instanceId: "inst-a",
      projectId: "proj-a",
      location: { worldbook: "BookA", character: "hero.png" },
      tokenEstimate: makeTokenEstimate({ constantTokens: 100, conditionalTokens: 0, disabledTokens: 0 }),
    });
    const instB = makeInstance({
      instanceId: "inst-b",
      projectId: "proj-b",
      location: { worldbook: "BookB", character: null },
      tokenEstimate: makeTokenEstimate({ constantTokens: 200, conditionalTokens: 0, disabledTokens: 0 }),
    });
    const previous: InstallScan = {
      instances: [instA, instB],
      scope: {
        worldbooks: ["BookA", "BookB"],
        character: "hero.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [{ location: "BookA", reason: "old failure" }],
      ambiguous: [],
      tokenSummary: {
        total: makeTokenEstimate({ constantTokens: 800, conditionalTokens: 0, disabledTokens: 0 }),
        installed: makeTokenEstimate({ constantTokens: 300, conditionalTokens: 0, disabledTokens: 0 }),
        other: makeTokenEstimate({ constantTokens: 500, conditionalTokens: 0, disabledTokens: 0 }),
      },
    };

    // Disjoint new worldbook BookC sums previous.other + next.other and recomputes installed + total.
    const instC = makeInstance({
      instanceId: "inst-c",
      projectId: "proj-c",
      location: { worldbook: "BookC", character: null },
      tokenEstimate: makeTokenEstimate({ constantTokens: 150, conditionalTokens: 0, disabledTokens: 0 }),
    });
    const afterDisjoint = mergeInstallationScan(previous, {
      instances: [instC],
      scope: {
        worldbooks: ["BookC"],
        character: "hero.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      tokenSummary: {
        total: makeTokenEstimate({ constantTokens: 350, conditionalTokens: 0, disabledTokens: 0 }),
        installed: makeTokenEstimate({ constantTokens: 150, conditionalTokens: 0, disabledTokens: 0 }),
        other: makeTokenEstimate({ constantTokens: 200, conditionalTokens: 0, disabledTokens: 0 }),
      },
    });
    expect(afterDisjoint.scope.worldbooks).toEqual(["BookA", "BookB", "BookC"]);
    expect(afterDisjoint.tokenSummary?.installed.constantTokens).toBe(450);
    expect(afterDisjoint.tokenSummary?.other.constantTokens).toBe(700);
    expect(afterDisjoint.tokenSummary?.total.constantTokens).toBe(1150);

    // Full-scope rescan replaces tokenSummary directly and clears old BookA failure.
    const fullNext: InstallScan = {
      instances: [instB, instC],
      scope: {
        worldbooks: ["BookA", "BookB", "BookC"],
        character: "hero.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      tokenSummary: {
        total: makeTokenEstimate({ constantTokens: 999, conditionalTokens: 0, disabledTokens: 0 }),
        installed: makeTokenEstimate({ constantTokens: 350, conditionalTokens: 0, disabledTokens: 0 }),
        other: makeTokenEstimate({ constantTokens: 649, conditionalTokens: 0, disabledTokens: 0 }),
      },
    };
    const afterFull = mergeInstallationScan(afterDisjoint, fullNext);
    expect(afterFull.tokenSummary).toEqual(fullNext.tokenSummary);
    expect(afterFull.failures).toEqual([]);
  });
});

describe("origin and source validation in createInstallBridge", () => {
  it("rejects wildcard, null, and non-origin strings when creating a bridge", () => {
    for (const invalid of [
      "*",
      "null",
      "",
      "https://tavern.example/path",
      "javascript:alert(1)",
      "file:///etc/passwd",
    ]) {
      expect(() =>
        createInstallBridge({
          origin: invalid,
          source: {} as Window,
          getInstallBlock: () => null,
        }),
      ).toThrow("origin");
    }
  });

  it("ignores messages from wrong origins or untrusted sources and accepts trusted host/child-frame sources", async () => {
    const validScan = wireClone(makeFullScan());
    const { bridge, dispatch, hostSource } = setupBridgeHarness({
      timeoutMs: 100,
      onPostMessage: ({ payload }, emit, trustedHost) => {
        const requestId = payload.requestId;
        // 1. Spoofed origin with trusted source -> ignored
        emit({
          origin: "https://evil.example",
          source: trustedHost,
          data: { type: "cw:scan-result", requestId, ok: false, message: "spoofed origin" },
        });
        // 2. Trusted origin with untrusted source -> ignored
        emit({
          origin: HOST_ORIGIN,
          source: { parent: {} },
          data: { type: "cw:scan-result", requestId, ok: false, message: "spoofed source" },
        });
        // 3. Trusted origin with TavernHelper script subframe whose parent === trustedHost -> accepted
        emit({
          origin: HOST_ORIGIN,
          source: { parent: trustedHost },
          data: { type: "cw:scan-result", requestId, ok: true, result: validScan },
        });
      },
    });
    try {
      await expect(bridge.scan()).resolves.toEqual(validScan);
      // Unsolicited message with unknown requestId is safely ignored.
      dispatch({
        origin: HOST_ORIGIN,
        source: hostSource,
        data: { type: "cw:scan-result", requestId: "unknown", ok: true, result: validScan },
      });
    } finally {
      bridge.dispose();
    }
  });
});
