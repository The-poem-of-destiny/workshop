import type {
  InstallAmbiguousRepairKind,
  InstallAnomalyKind,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallPreviewNoticeKind,
  InstallScan,
  ManualAssociation,
  ManualCandidatePage,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { INSTALL_WRITE_PROTOCOL, MANUAL_ASSOCIATION_PROTOCOL } from "@workshop/contracts/install";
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
      projectId: idx === 0 ? "proj-1" : undefined,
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

  it("rejects malformed InstallScan shapes across failure categories", async () => {
    const base = makeFullScan();
    const baseInst = base.instances[0]!;
    const baseSummary = base.tokenSummary!;

    const malformedCases: Array<[string, unknown]> = [
      // Scope protocol drift
      ["scope.regex mismatch", { ...base, scope: { ...base.scope, regex: "all-characters" } }],
      ["scope.otherCharacters mismatch", { ...base, scope: { ...base.scope, otherCharacters: null } }],
      // tokenSummary & WorldbookTokenEstimate shape/type/range failures
      [
        "tokenSummary missing other",
        { ...base, tokenSummary: { total: baseSummary.total, installed: baseSummary.installed } },
      ],
      [
        "worldbookTokenEstimate wrong schemaVersion",
        { ...base, tokenSummary: { ...baseSummary, other: { ...baseSummary.other, schemaVersion: 2 } } },
      ],
      [
        "worldbookTokenEstimate non-boolean hasEjs",
        { ...base, tokenSummary: { ...baseSummary, total: { ...baseSummary.total, hasEjs: "true" } } },
      ],
      [
        "worldbookTokenEstimate negative or float count",
        { ...base, instances: [{ ...baseInst, tokenEstimate: { ...baseInst.tokenEstimate!, disabledTokens: -5 } }] },
      ],
      // Instance count type/range failures
      ["instance negative count", { ...base, instances: [{ ...baseInst, entryCount: -1 }] }],
      ["instance NaN/float count", { ...base, instances: [{ ...baseInst, regexCount: Number.NaN }] }],
      ["instance wrong-type optional count", { ...base, instances: [{ ...baseInst, enabledRegexCount: "1" }] }],
      // AuthorTokenEstimate authoritative parser wiring (full boundary matrix covered in @workshop/domain)
      [
        "authorTokenEstimate invalid payload",
        { ...base, instances: [{ ...baseInst, authorTokenEstimate: { schemaVersion: 1, entries: {} } }] },
      ],
      [
        "aiTokenEstimate invalid payload",
        { ...base, instances: [{ ...baseInst, aiTokenEstimate: { schemaVersion: 1, entries: {} } }] },
      ],
      // Prototype-key attack on ambiguous repair kinds & invalid optional projectId
      [
        "ambiguous prototype repair kind",
        {
          ...base,
          ambiguous: [{ ...base.ambiguous[0]!, repair: { ...base.ambiguous[0]!.repair!, kind: "toString" } }],
        },
      ],
      [
        "ambiguous non-string projectId",
        {
          ...base,
          ambiguous: [{ ...base.ambiguous[0]!, projectId: 42 }],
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
  it("supports all 4 actions with installWriteProtocol header, anomalies, notices, warnings, bindingCharacter, diffs, and nullable instance", async () => {
    const actions: InstallIntent["action"][] = ["install", "update", "uninstall", "migrate"];
    const allAnomalyKinds: readonly InstallAnomalyKind[] = [
      "existing_copy",
      "duplicate_entries",
      "duplicate_name_overwrite",
      "legacy_format",
      "interrupted_record",
      "corrupted_artifact",
      "local_modified",
      "baseline_unknown",
      "shared_card_component",
    ];
    const allNoticeKinds: readonly InstallPreviewNoticeKind[] = [
      "unknown_ownership",
      "host_write_risk",
      "shared_scope",
    ];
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
        anomalies: allAnomalyKinds.map((kind, idx) => ({
          kind,
          scope: (["worldbook", "regex", "start", "record"] as const)[idx % 4]!,
          summary: `异常摘要 ${idx}`,
          ...(idx % 2 === 0 ? { count: idx, location: "命定之诗" } : {}),
        })),
        notices: allNoticeKinds.map((kind, idx) => ({
          kind,
          message: `提示消息 ${idx}`,
        })),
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
    const basePreview = {
      previewId: "prev-bad",
      instanceId: "inst-1",
      action: "update",
      instance: makeInstance(),
      target: { worldbook: "A", character: null },
      playerChanges: [],
      changes: [],
    };
    const malformedPreviews: unknown[] = [
      { ...basePreview, instance: makeInstance({ enabledRegexCount: -2 }) },
      { ...basePreview, anomalies: [{ kind: "toString", scope: "worldbook", summary: "bad" }] },
      { ...basePreview, anomalies: [{ kind: "existing_copy", scope: "unknown", summary: "bad" }] },
      { ...basePreview, anomalies: [{ kind: "existing_copy", scope: "worldbook", summary: "bad", count: -1 }] },
      { ...basePreview, notices: [{ kind: "toString", message: "bad" }] },
      { ...basePreview, notices: [{ kind: "unknown_ownership", message: 123 }] },
    ];
    let currentPayload: unknown = malformedPreviews[0];
    const { bridge } = setupBridgeHarness({
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:preview-install-result",
            requestId: payload.requestId,
            ok: true,
            result: currentPayload,
          },
        });
      },
    });
    try {
      for (const bad of malformedPreviews) {
        currentPayload = bad;
        await expect(bridge.preview({ action: "update", instanceId: "inst-1" })).rejects.toThrow("格式无效");
      }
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
  it("accepts valid completion payload and rejects malformed ok, pending dispose, and blocked writes safely", async () => {
    const validScan = wireClone(makeFullScan());
    let mode: "ok" | "invalid_ok" | "hang" = "ok";

    const { bridge, sent } = setupBridgeHarness({
      timeoutMs: 20,
      onPostMessage: ({ payload }, dispatch, hostSource) => {
        if (mode === "hang") return;
        dispatch({
          origin: HOST_ORIGIN,
          source: hostSource,
          data: {
            type: "cw:confirm-install-result",
            requestId: payload.requestId,
            ok: true,
            result:
              mode === "ok"
                ? { instanceId: "inst-1", action: "install", scan: validScan }
                : {
                    instanceId: "inst-1",
                    action: "install",
                    scan: { ...validScan, tokenSummary: { total: {}, installed: {}, other: {} } },
                  },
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

      mode = "invalid_ok";
      const invalidOkErr = await bridge.confirm("prev-2").catch((e) => e);
      expect(invalidOkErr).toBeInstanceOf(UncertainInstallError);
      expect(invalidOkErr.writeOutcome).toBe("partial_write");

      mode = "hang";
      const pendingDispose = bridge.confirm("prev-3");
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

describe("cw:repair-ambiguous, cw:convert-legacy, and cw:cancel-install contracts", () => {
  it("validates wire payloads and response shapes for maintenance and cancel commands", async () => {
    const replies: Record<string, unknown> = {
      "cw:repair-ambiguous": { repaired: 2, skipped: 1 },
      "cw:convert-legacy": { converted: 3, skipped: 0 },
      "cw:cancel-install": { cancelled: true },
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

      // Negative/non-integer counts and wrong boolean types are rejected.
      replies["cw:repair-ambiguous"] = { repaired: -1, skipped: 0 };
      await expect(bridge.repairAmbiguous(["命定之诗"], ["id"])).rejects.toThrow("格式无效");
      replies["cw:convert-legacy"] = { converted: 1.5, skipped: 0 };
      await expect(bridge.convertLegacy(["命定之诗"])).rejects.toThrow("格式无效");
      replies["cw:cancel-install"] = { cancelled: "true" };
      await expect(bridge.cancel("prev-1")).rejects.toThrow("格式无效");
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

describe("cw:context status summaries, probe eviction, and disjoint/full tokenSummary merge", () => {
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

  it("maps hostConnectionStatus, channel_unavailable/unverified compatibility, and rejects malformed context scans", () => {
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
    expect(ok?.manualAssociationProtocol).toBe(MANUAL_ASSOCIATION_PROTOCOL);
    expect(hostConnectionStatus(ok, true)).toMatchObject({
      connectionStatus: "connected",
      connectionLabel: "已连接",
      installBlock: null,
    });

    const channelUnavailable = receive({ installCompatibility: { state: "channel_unavailable" } });
    expect(installBlockReason(channelUnavailable, true)).toContain("发布频道不可用");
    expect(hostConnectionStatus(channelUnavailable, true)).toMatchObject({
      connectionStatus: "connected",
      connectionLabel: "已连接 · 安装受限",
    });

    const unverified = receive({ installCompatibility: { state: "unverified" } });
    expect(installBlockReason(unverified, true)).toContain("未能验证");
    expect(installBlockReason(unverified, true)).toContain("请检查网络");

    const unverified500 = receive({
      installCompatibility: { state: "unverified", diagnostic: "HTTP 500 (internal_error) · req-compat-500" },
    });
    expect(unverified500?.installCompatibility?.diagnostic).toBe("HTTP 500 (internal_error) · req-compat-500");
    const reason500 = installBlockReason(unverified500, true);
    expect(reason500).toContain("服务器处理校验请求时出错");
    expect(reason500).toContain("错误编号：req-compat-500");
    expect(reason500).not.toContain("请检查网络");
    expect(reason500).not.toContain("internal_error");

    const unverified503 = receive({
      installCompatibility: { state: "unverified", diagnostic: "HTTP 503 · cf-ray-503" },
    });
    const reason503 = installBlockReason(unverified503, true);
    expect(reason503).toContain("暂时繁忙或正在恢复");
    expect(reason503).toContain("错误编号：cf-ray-503");
    expect(reason503).not.toContain("请检查网络");

    // Non-string diagnostic field is rejected by runtime contract parser.
    expect(receive({ installCompatibility: { state: "unverified", diagnostic: 123 } })).toBeNull();

    expect(
      hostConnectionStatus({ connected: false, duplicateHost: true, error: "检测到重复脚本" }, true),
    ).toMatchObject({ connectionStatus: "error" });

    // Malformed installationScan inside cw:context is rejected.
    expect(
      receive({
        installationScan: { ...makeFullScan(), scope: { ...makeFullScan().scope, otherCharacters: "scanned" } },
      }),
    ).toBeNull();
  });

  it("ignores evicted probes beyond the 32-probe window without locking a live connection", () => {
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
  });

  it("sums disjoint worldbook tokenSummary and replaces on full-scope rescan while clearing old failures", () => {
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

describe("source trust and exact-origin enforcement in createInstallBridge", () => {
  it("rejects non-canonical origins with paths, ignores spoofed origins/sources, and accepts trusted subframe sources", async () => {
    for (const invalid of ["", "https://tavern.example/path"]) {
      expect(() =>
        createInstallBridge({
          origin: invalid,
          source: {} as Window,
          getInstallBlock: () => null,
        }),
      ).toThrow("origin");
    }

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

  it("round-trips optional conflictPlan, conflictCandidates, conflictOptions, and conflictReport across preview and confirm", async () => {
    const validScan = wireClone(makeFullScan());
    const previewPayload: InstallPreview = {
      previewId: "pv-conflict",
      instanceId: "inst-1",
      action: "install",
      instance: null,
      target: { worldbook: "扩展书", character: null },
      playerChanges: [],
      changes: [],
      conflictPlan: [
        {
          ruleIndex: 0,
          mode: "override",
          targetKind: "original-entry",
          entryKind: "worldbook",
          label: "状态栏",
          status: "unmatched",
          reason: "未找到",
        },
        {
          ruleIndex: 1,
          mode: "override",
          targetKind: "original-entry",
          entryKind: "regex",
          label: "战斗美化",
          status: "will_disable",
          matches: [{ entryKind: "regex", location: "主角.png", regexId: "rx-1", entryName: "[本体]战斗美化" }],
        },
      ],
      conflictCandidates: [
        { entryKind: "worldbook", location: "主世界书", uid: 42, entryName: "旧状态栏" },
        { entryKind: "regex", location: "主角.png", regexId: "rx-1", entryName: "[本体]战斗美化" },
      ],
    };
    const confirmPayload = {
      instanceId: "inst-1",
      action: "install" as const,
      scan: validScan,
      conflictReport: [
        {
          label: "状态栏",
          mode: "override" as const,
          entryKind: "worldbook" as const,
          status: "disabled" as const,
          location: "主世界书",
          entryName: "旧状态栏",
        },
        {
          label: "战斗美化",
          mode: "override" as const,
          entryKind: "regex" as const,
          status: "disabled" as const,
          location: "主角.png",
          entryName: "[本体]战斗美化",
        },
      ],
    };
    const captured: Record<string, unknown>[] = [];
    const { bridge } = setupBridgeHarness({
      timeoutMs: 100,
      onPostMessage: ({ payload }, emit, trustedHost) => {
        captured.push(payload);
        if (payload.type === "cw:preview-install") {
          emit({
            origin: HOST_ORIGIN,
            source: trustedHost,
            data: { type: "cw:preview-install-result", requestId: payload.requestId, ok: true, result: previewPayload },
          });
        } else if (payload.type === "cw:confirm-install") {
          emit({
            origin: HOST_ORIGIN,
            source: trustedHost,
            data: { type: "cw:confirm-install-result", requestId: payload.requestId, ok: true, result: confirmPayload },
          });
        }
      },
    });
    try {
      const preview = await bridge.preview({ action: "install" } as InstallIntent);
      expect(preview.conflictPlan).toEqual(previewPayload.conflictPlan);
      expect(preview.conflictCandidates).toEqual(previewPayload.conflictCandidates);

      const confirmed = await bridge.confirm("pv-conflict", {
        disableConflictTargets: [
          { entryKind: "worldbook", location: "主世界书", uid: 42, ruleIndex: 0 },
          { entryKind: "regex", location: "主角.png", regexId: "rx-1", ruleIndex: 1 },
        ],
      });
      expect(confirmed.conflictReport).toEqual(confirmPayload.conflictReport);
      expect(captured[1]).toMatchObject({
        type: "cw:confirm-install",
        previewId: "pv-conflict",
        conflictOptions: {
          disableConflictTargets: [
            { entryKind: "worldbook", location: "主世界书", uid: 42, ruleIndex: 0 },
            { entryKind: "regex", location: "主角.png", regexId: "rx-1", ruleIndex: 1 },
          ],
        },
      });
    } finally {
      bridge.dispose();
    }
  });

  it("rejects malformed conflictPlan/conflictCandidates/conflictReport while keeping omitted legacy payloads valid", async () => {
    const validScan = wireClone(makeFullScan());
    const badPreviews = [
      {
        previewId: "pv-bad-1",
        instanceId: "inst-1",
        action: "install",
        instance: null,
        target: { worldbook: "扩展书", character: null },
        playerChanges: [],
        changes: [],
        conflictPlan: [
          {
            ruleIndex: 0,
            mode: "override",
            targetKind: "original-entry",
            entryKind: "invalid-kind",
            label: "状态栏",
            status: "unmatched",
          },
        ],
      },
      {
        previewId: "pv-bad-2",
        instanceId: "inst-1",
        action: "install",
        instance: null,
        target: { worldbook: "扩展书", character: null },
        playerChanges: [],
        changes: [],
        conflictCandidates: [{ location: "", uid: 1, entryName: "空书名" }],
      },
      {
        previewId: "pv-bad-3",
        instanceId: "inst-1",
        action: "install",
        instance: null,
        target: { worldbook: "扩展书", character: null },
        playerChanges: [],
        changes: [],
        conflictCandidates: [{ entryKind: "regex", location: "主角.png", regexId: "", entryName: "空正则ID" }],
      },
    ];
    let step = 0;
    const { bridge } = setupBridgeHarness({
      timeoutMs: 100,
      onPostMessage: ({ payload }, emit, trustedHost) => {
        if (payload.type === "cw:preview-install") {
          const result =
            step < badPreviews.length
              ? badPreviews[step++]
              : {
                  previewId: "pv-legacy",
                  instanceId: "inst-1",
                  action: "install",
                  instance: null,
                  target: { worldbook: "扩展书", character: null },
                  playerChanges: [],
                  changes: [],
                };
          emit({
            origin: HOST_ORIGIN,
            source: trustedHost,
            data: { type: "cw:preview-install-result", requestId: payload.requestId, ok: true, result },
          });
        } else if (payload.type === "cw:confirm-install") {
          const result =
            payload.previewId === "pv-bad-confirm"
              ? { instanceId: "inst-1", action: "install", scan: validScan, conflictReport: "not-an-array" }
              : { instanceId: "inst-1", action: "install", scan: validScan };
          emit({
            origin: HOST_ORIGIN,
            source: trustedHost,
            data: { type: "cw:confirm-install-result", requestId: payload.requestId, ok: true, result },
          });
        }
      },
    });
    try {
      await expect(bridge.preview({ action: "install" } as InstallIntent)).rejects.toThrow("格式无效");
      await expect(bridge.preview({ action: "install" } as InstallIntent)).rejects.toThrow("格式无效");
      await expect(bridge.preview({ action: "install" } as InstallIntent)).rejects.toThrow("格式无效");
      const legacyPreview = await bridge.preview({ action: "install" } as InstallIntent);
      expect(legacyPreview.conflictPlan).toBeUndefined();
      const legacyConfirmed = await bridge.confirm("pv-legacy");
      expect(legacyConfirmed.conflictReport).toBeUndefined();
      await expect(bridge.confirm("pv-bad-confirm")).rejects.toBeInstanceOf(UncertainInstallError);
    } finally {
      bridge.dispose();
    }
  });

  it("validates unmanaged groups on scan, duplicateCollisions on preview, and overwriteDuplicateTokens on confirm", async () => {
    const validScan = wireClone(
      makeFullScan({
        unmanaged: [
          {
            id: "unmanaged:wb:命定之诗:手导扩展",
            kind: "worldbook",
            location: { worldbook: "命定之诗", character: null },
            groupName: "手导扩展",
            entryCount: 3,
            enabledCount: 2,
            entryNames: ["[工坊][DLC][玩法机制][手导扩展]条目A"],
            tokenEstimate: makeTokenEstimate(),
          },
          {
            id: "unmanaged:regex:主角.png:",
            kind: "regex",
            location: { worldbook: null, character: "主角.png" },
            groupName: null,
            entryCount: 1,
            enabledCount: 1,
            entryNames: ["[WS]未分组正则"],
          },
        ],
      }),
    );
    expect(isInstallScan(validScan)).toBe(true);

    // Reject malformed unmanaged shapes.
    const badScans: unknown[] = [
      { ...validScan, unmanaged: [{ ...validScan.unmanaged![0]!, kind: "start" }] },
      { ...validScan, unmanaged: [{ ...validScan.unmanaged![0]!, enabledCount: -1 }] },
      { ...validScan, unmanaged: [{ ...validScan.unmanaged![0]!, tokenEstimate: { schemaVersion: 2 } }] },
    ];
    for (const bad of badScans) {
      expect(isInstallScan(bad)).toBe(false);
    }

    // mergeInstallationScan keeps unmanaged groups from unscanned worldbooks and replaces scanned scope.
    const merged = mergeInstallationScan(validScan, {
      instances: [],
      scope: {
        worldbooks: ["其他书"],
        character: "主角.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      unmanaged: [
        {
          id: "unmanaged:wb:其他书:新手动组",
          kind: "worldbook",
          location: { worldbook: "其他书", character: null },
          groupName: "新手动组",
          entryCount: 1,
          enabledCount: 1,
          entryNames: ["[工坊][DLC][角色][新手动组]条"],
        },
      ],
    });
    expect(merged.unmanaged?.map((item) => item.id)).toEqual([
      "unmanaged:wb:命定之诗:手导扩展",
      "unmanaged:wb:其他书:新手动组",
    ]);

    // When a rescan omits `unmanaged` (0 remaining), stale current-character regex and scanned-book groups are dropped.
    const mergedEmptyNext = mergeInstallationScan(validScan, {
      instances: [],
      scope: {
        worldbooks: ["其他书"],
        character: "主角.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
    });
    expect(mergedEmptyNext.unmanaged?.map((item) => item.id)).toEqual(["unmanaged:wb:命定之诗:手导扩展"]);
    const mergedAllCleared = mergeInstallationScan(validScan, {
      instances: [],
      scope: {
        worldbooks: ["命定之诗"],
        character: "主角.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
    });
    expect(mergedAllCleared.unmanaged).toBeUndefined();

    const previewPayload: InstallPreview = {
      previewId: "pv-dup",
      instanceId: "inst-new",
      action: "install",
      instance: null,
      target: { worldbook: "命定之诗", character: "主角.png" },
      playerChanges: [],
      changes: [],
      anomalies: [
        {
          kind: "duplicate_name_overwrite",
          scope: "worldbook",
          summary: "将覆盖 1 条同名未托管世界书条目",
          count: 1,
          location: "命定之诗",
        },
      ],
      duplicateCollisions: [
        {
          token: "dup-wb-1",
          kind: "worldbook",
          location: "命定之诗",
          entryName: "[工坊][DLC][角色][冲突]条目",
          ownerProjectId: "proj-other",
          count: 2,
        },
        {
          token: "dup-rx-1",
          kind: "regex",
          location: "主角.png",
          entryName: "[工坊][冲突]正则",
          ownerProjectId: "proj-other-2",
          count: 1,
        },
      ],
    };

    const badCollisions: unknown[] = [
      { ...previewPayload, duplicateCollisions: [{ ...previewPayload.duplicateCollisions![0]!, kind: "start" }] },
      { ...previewPayload, duplicateCollisions: [{ ...previewPayload.duplicateCollisions![0]!, count: 0 }] },
    ];
    let badIndex = 0;
    const captured: Record<string, unknown>[] = [];
    const { bridge } = setupBridgeHarness({
      timeoutMs: 100,
      onPostMessage: ({ payload }, emit, trustedHost) => {
        captured.push(payload);
        if (payload.type === "cw:preview-install") {
          const result = badIndex < badCollisions.length ? badCollisions[badIndex++] : wireClone(previewPayload);
          emit({
            origin: HOST_ORIGIN,
            source: trustedHost,
            data: { type: "cw:preview-install-result", requestId: payload.requestId, ok: true, result },
          });
        } else if (payload.type === "cw:confirm-install") {
          emit({
            origin: HOST_ORIGIN,
            source: trustedHost,
            data: {
              type: "cw:confirm-install-result",
              requestId: payload.requestId,
              ok: true,
              result: { instanceId: "inst-new", action: "install", scan: validScan },
            },
          });
        }
      },
    });
    try {
      for (let i = 0; i < badCollisions.length; i += 1) {
        await expect(bridge.preview({ action: "install" } as InstallIntent)).rejects.toThrow("格式无效");
      }
      const preview = await bridge.preview({ action: "install" } as InstallIntent);
      expect(preview.anomalies?.[0]?.kind).toBe("duplicate_name_overwrite");
      expect(preview.duplicateCollisions).toEqual(previewPayload.duplicateCollisions);

      await bridge.confirm("pv-dup", { overwriteDuplicateTokens: ["dup-wb-1"] });
      expect(captured.at(-1)).toMatchObject({
        type: "cw:confirm-install",
        previewId: "pv-dup",
        conflictOptions: { overwriteDuplicateTokens: ["dup-wb-1"] },
      });
    } finally {
      bridge.dispose();
    }
  });
});
