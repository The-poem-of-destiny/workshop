import type { InstallFileSet, InstallInstance, InstallPreview, InstallProject } from "@workshop/contracts";
import { describe, expect, it, vi } from "vitest";
import { DiagnosticError } from "../web/src/api";
import {
  type BatchInstallTarget,
  type BatchUpdateOptions,
  runBatchQueue,
} from "../web/src/features/installed/batchQueue";
import { partitionBatchUpdateItems, selectBatchUpdateItems } from "../web/src/features/installed/batchUpdate";
import { previewOperations } from "../web/src/features/installed/installReview";
import { InstallNotStartedError, UncertainInstallError } from "../web/src/lib/install-bridge";

const installed: InstallInstance = {
  instanceId: "instance",
  projectId: "project",
  version: "old",
  location: { worldbook: "original", character: null },
  source: "native",
  state: "clean",
  entryCount: 1,
  regexCount: 0,
  startCount: 0,
};
const load = async () => ({ project: { id: installed.projectId, version: "new" }, files: { worldbook: "[]" } });

function host(changes: Partial<InstallPreview> = {}, onPreview?: () => void) {
  return {
    preview: vi.fn(async (): Promise<InstallPreview> => {
      onPreview?.();
      return {
        previewId: "pending",
        instanceId: installed.instanceId,
        instance: installed,
        action: "update",
        target: installed.location,
        changes: [],
        playerChanges: [],
        ...changes,
      };
    }),
    cancel: vi.fn(async () => ({ cancelled: true })),
    confirm: vi.fn(async () => ({
      instanceId: installed.instanceId,
      action: changes.action ?? "update",
      scan: {
        instances: [],
        scope: {
          worldbooks: [],
          character: null,
          regex: "current-character-only" as const,
          otherCharacters: "not-scanned" as const,
        },
        ambiguous: [],
        failures: [],
      },
    })),
  };
}

type Load = () => Promise<{ project: InstallProject; files: InstallFileSet }>;
const controls = () => ({ isCancelled: () => false, getInstallBlock: () => null, onCompleted: vi.fn() });
async function runUpdate(
  target: InstallInstance,
  load: Load,
  bridge: ReturnType<typeof host>,
  options: BatchUpdateOptions = {},
  isCancelled = () => false,
) {
  const c = controls();
  const summary = await runBatchQueue(
    [{ id: target.instanceId, title: "灯塔", project: target, target }],
    { ...c, ...previewOperations(bridge, c.getInstallBlock), isCancelled, load },
    options,
  );
  if (summary.cancelled) return { status: "cancelled", detail: undefined };
  return (summary.succeeded[0] ?? summary.skipped[0] ?? summary.failed[0] ?? summary.uncertain)!;
}
function install(
  items: { id: string; title: string; load: Load }[],
  target: BatchInstallTarget,
  bridge: ReturnType<typeof host>,
  c: ReturnType<typeof controls>,
) {
  return runBatchQueue(
    items.map(({ id, title, load }) => ({ id, title, target, project: load })),
    {
      ...c,
      ...previewOperations(bridge, c.getInstallBlock),
      isCancelled: () => c.isCancelled(),
      load: (read) => read(),
    },
  );
}

describe("bulk updates only write clean, previously selected installations", () => {
  it("skips edited or unverifiable installations and never guesses a first worldbook", async () => {
    const bridge = host();
    for (const item of [
      { ...installed, state: "localChanged" as const },
      { ...installed, state: "baselineUnknown" as const },
      { ...installed, location: { worldbook: null, character: "player" } },
    ]) {
      expect((await runUpdate(item, load, bridge)).status).toBe("skipped");
    }
    expect(bridge.preview).not.toHaveBeenCalled();
    expect(bridge.confirm).not.toHaveBeenCalled();
  });

  it("cancels a newly unsafe preview rather than overwriting even if the list was clean", async () => {
    const instance = { ...installed, location: { ...installed.location, character: "player.png" }, regexCount: 1 };
    const loadMixed = async () => ({ ...(await load()), files: { worldbook: "[]", regex: "[]" } });
    const changes: Partial<InstallPreview>[] = [
      { instance: { ...instance, state: "baselineUnknown" } },
      { bindingCharacter: "other.png" },
      { playerChanges: [{ kind: "regex", key: "rule", before: "original", after: "edited" }] },
      { target: { ...instance.location, worldbook: "other" } },
    ];
    for (const change of changes) {
      const bridge = host({ instance, target: instance.location, ...change });
      const result = await runUpdate(instance, loadMixed, bridge);
      expect(result).toMatchObject({ status: "skipped", detail: expect.stringContaining("original") });
      expect(result).toHaveProperty("detail", expect.stringContaining("player.png"));
      expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith("pending");
      expect(bridge.confirm).not.toHaveBeenCalled();
    }
  });

  it("never guesses or redirects a character, but permits removing old character content", async () => {
    const bound = { ...installed, location: { ...installed.location, character: "original.png" }, regexCount: 1 };
    const other = { ...installed.location, character: "other.png" };
    for (const content of [{ regex: "[]" }, { start: "{}" }]) {
      const loadCharacter = async () => ({ ...(await load()), files: { worldbook: "[]", ...content } });
      const first = host({ target: other });
      expect((await runUpdate(installed, loadCharacter, first)).status).toBe("skipped");
      expect(first.confirm).not.toHaveBeenCalled();

      const redirected = host({ instance: bound, target: other });
      expect((await runUpdate(bound, loadCharacter, redirected)).status).toBe("skipped");
      expect(redirected.cancel).toHaveBeenCalledWith("pending");
      expect(redirected.confirm).not.toHaveBeenCalled();

      const same = host({ instance: bound, target: bound.location });
      expect((await runUpdate(bound, loadCharacter, same)).status).toBe("succeeded");
    }
    const removal = host({ instance: bound, target: installed.location });
    expect((await runUpdate(bound, load, removal)).status).toBe("succeeded");
    expect(removal.confirm).toHaveBeenCalledWith("pending");
  });

  it("adds a new opening but never replaces an independent opening through a clean regex copy", async () => {
    const location = { worldbook: null, character: "player.png" };
    const instance = { ...installed, location, entryCount: 0, regexCount: 1 };
    const loadPair = async () => ({ ...(await load()), files: { regex: "[]", start: "{}" } });
    const change = { kind: "start" as const, key: "opening", before: "player edit", after: "new" };
    const shared = host({
      instance,
      target: location,
      changes: [change],
      notices: [{ kind: "shared_scope", message: "另一份安装也会使用新内容。" }],
    });
    expect((await runUpdate(instance, loadPair, shared)).status).toBe("skipped");
    expect(shared.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(shared.confirm).not.toHaveBeenCalled();

    const fresh = host({ instance, target: location, changes: [{ ...change, before: null }] });
    expect((await runUpdate(instance, loadPair, fresh)).status).toBe("succeeded");
    expect(fresh.confirm).toHaveBeenCalledWith("pending");
  });

  it("confirms a clean preview unless stopped while the host was checking it", async () => {
    let stopped = false;
    const bridge = host({}, () => {
      stopped = true;
    });
    expect((await runUpdate(installed, load, bridge, {}, () => stopped)).status).toBe("cancelled");
    expect(bridge.cancel).toHaveBeenCalledWith("pending");
    expect(bridge.confirm).not.toHaveBeenCalled();
    const blocked = previewOperations(bridge, () => "扫描待核对");
    await expect(blocked.confirm(await bridge.preview())).rejects.toBeInstanceOf(InstallNotStartedError);
    expect(bridge.cancel).toHaveBeenCalledTimes(2);
    expect(bridge.confirm).not.toHaveBeenCalled();
    expect((await runUpdate(installed, load, bridge)).status).toBe("succeeded");
    expect(bridge.confirm).toHaveBeenCalledWith("pending");
  });

  it("keeps a second rule restored after the user approved a copy with one rule", async () => {
    const instance: InstallInstance = {
      ...installed,
      location: { ...installed.location, character: "player.png" },
      state: "baselineUnknown",
      regexCount: 1,
      startCount: 1,
    };
    const bridge = host({
      instance: { ...instance, regexCount: 2 },
      changes: [{ kind: "regex", key: "rule", before: "restored", after: null }],
    });
    const step = await runUpdate(instance, load, bridge, { allowBaselineUnknown: true });
    expect(step.status).toBe("skipped");
    expect(bridge.confirm).not.toHaveBeenCalled();
  });

  it("allows baselineUnknown updates only when explicitly opted in while still rejecting localChanged, verified diffs, drift, and warnings", async () => {
    const unknown: InstallInstance = { ...installed, state: "baselineUnknown" };
    // Real host previews for baselineUnknown list current owned entries with before: null.
    const optedIn = host({
      instance: unknown,
      playerChanges: [{ kind: "worldbook", key: "k1", before: null, after: '{"content":"v1"}' }],
    });
    expect((await runUpdate(unknown, load, optedIn)).status).toBe("skipped");
    expect(optedIn.preview).not.toHaveBeenCalled();
    expect((await runUpdate(unknown, load, optedIn, { allowBaselineUnknown: true })).status).toBe("succeeded");
    expect(optedIn.confirm).toHaveBeenCalledWith("pending");

    // Even with allowBaselineUnknown: true, localChanged, verified diffs, drift, and warnings are strictly rejected.
    const editedInstance: InstallInstance = { ...installed, state: "localChanged" };
    const editedBridge = host({ instance: editedInstance });
    expect((await runUpdate(editedInstance, load, editedBridge, { allowBaselineUnknown: true })).status).toBe(
      "skipped",
    );
    expect(editedBridge.preview).not.toHaveBeenCalled();

    // A clean instance that drifted to baselineUnknown before preview must still be rejected even when opted in.
    const cleanDriftedToUnknown = host({ instance: { ...installed, state: "baselineUnknown" } });
    expect((await runUpdate(installed, load, cleanDriftedToUnknown, { allowBaselineUnknown: true })).status).toBe(
      "skipped",
    );
    expect(cleanDriftedToUnknown.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(cleanDriftedToUnknown.confirm).not.toHaveBeenCalled();

    const rejectedPreviews: Partial<InstallPreview>[] = [
      { instance: { ...unknown, state: "localChanged" } },
      { instance: unknown, playerChanges: [{ kind: "worldbook", key: "k1", before: "orig", after: "edited" }] },
      { instance: { ...unknown, version: "drifted" } },
      { instance: { ...unknown, projectId: "other-project" } },
      { instance: unknown, target: { worldbook: "other-book", character: null } },
      { instance: unknown, warnings: ["旧版主机可能丢弃字段"] },
    ];
    for (const previewChange of rejectedPreviews) {
      const bridge = host(previewChange);
      const step = await runUpdate(unknown, load, bridge, { allowBaselineUnknown: true });
      expect(step.status).toBe("skipped");
      expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith("pending");
      expect(bridge.confirm).not.toHaveBeenCalled();
    }
  });

  it("allows localChanged overwrite only when explicitly opted in while rejecting newly drifted items and unconfirmed anomalies", async () => {
    const edited: InstallInstance = { ...installed, state: "localChanged" };
    const optedIn = host({
      instance: edited,
      playerChanges: [{ kind: "worldbook", key: "k1", before: "old", after: "edited" }],
      anomalies: [{ kind: "local_modified", scope: "worldbook", summary: "检测到 1 条本地修改" }],
      warnings: ["检测到 1 条本地修改"],
    });
    expect((await runUpdate(edited, load, optedIn)).status).toBe("skipped");
    expect(optedIn.preview).not.toHaveBeenCalled();
    expect((await runUpdate(edited, load, optedIn, { allowLocalChanged: true })).status).toBe("succeeded");
    expect(optedIn.confirm).toHaveBeenCalledWith("pending");

    // A clean item that drifted to localChanged before preview must still skip even if allowLocalChanged is set.
    const cleanDrifted = host({
      instance: { ...installed, state: "localChanged" },
      playerChanges: [{ kind: "worldbook", key: "k1", before: "old", after: "edited" }],
    });
    expect((await runUpdate(installed, load, cleanDrifted, { allowLocalChanged: true })).status).toBe("skipped");
    expect(cleanDrifted.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(cleanDrifted.confirm).not.toHaveBeenCalled();

    // Unconfirmed anomaly kinds (e.g., duplicate_entries) still skip to single preview.
    const unexpectedAnomaly = host({
      instance: edited,
      anomalies: [
        { kind: "local_modified", scope: "worldbook", summary: "检测到本地修改" },
        { kind: "duplicate_entries", scope: "worldbook", summary: "世界书存在重复条目" },
      ],
    });
    const skippedAnomaly = await runUpdate(edited, load, unexpectedAnomaly, {
      allowLocalChanged: true,
    });
    expect(skippedAnomaly).toMatchObject({ status: "skipped", detail: expect.stringContaining("重复条目") });
    expect(unexpectedAnomaly.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(unexpectedAnomaly.confirm).not.toHaveBeenCalled();
  });

  it("proceeds on unknown_ownership and shared_scope notices (attaching detail) while skipping host_write_risk", async () => {
    const noticeMsg = "检测到 1 条同名未归属正则，未自动删除；安装后如有重复效果请在酒馆正则面板关闭。";
    const sharedMsg = "当前角色卡上还有其他世界书共用该组件。";
    const nonBlockingBridge = host({
      notices: [
        { kind: "unknown_ownership", message: noticeMsg },
        { kind: "shared_scope", message: sharedMsg },
      ],
      warnings: [noticeMsg, sharedMsg],
    });
    const okStep = await runUpdate(installed, load, nonBlockingBridge);
    expect(okStep.status).toBe("succeeded");
    if (okStep.status === "succeeded") {
      expect(okStep.detail).toContain(noticeMsg);
      expect(okStep.detail).toContain(sharedMsg);
    }
    expect(nonBlockingBridge.confirm).toHaveBeenCalledWith("pending");

    const riskBridge = host({
      notices: [
        { kind: "unknown_ownership", message: noticeMsg },
        { kind: "host_write_risk", message: "旧版酒馆脚本写入正则可能丢失部分选项。" },
      ],
    });
    const skippedRisk = await runUpdate(installed, load, riskBridge);
    expect(skippedRisk).toMatchObject({ status: "skipped", detail: expect.stringContaining("可能丢失部分选项") });
    expect(riskBridge.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(riskBridge.confirm).not.toHaveBeenCalled();
  });

  it("partitions batch update items by state and selects execution targets accurately", () => {
    const items = [
      { id: "a", instance: { ...installed, instanceId: "a", state: "clean" as const } },
      { id: "b", instance: { ...installed, instanceId: "b", state: "baselineUnknown" as const } },
      { id: "c", instance: { ...installed, instanceId: "c", state: "localChanged" as const } },
      { id: "d", instance: { ...installed, instanceId: "d", state: "clean" as const } },
    ];
    const plan = partitionBatchUpdateItems(items);
    expect(plan.clean.map((x) => x.id)).toEqual(["a", "d"]);
    expect(plan.baselineUnknown.map((x) => x.id)).toEqual(["b"]);
    expect(plan.localChanged.map((x) => x.id)).toEqual(["c"]);
    expect(selectBatchUpdateItems(plan).map((x) => x.id)).toEqual(["a", "d"]);
    expect(selectBatchUpdateItems(plan, { includeBaselineUnknown: true }).map((x) => x.id)).toEqual(["a", "d", "b"]);
    expect(selectBatchUpdateItems(plan, { includeLocalChanged: true }).map((x) => x.id)).toEqual(["a", "d", "c"]);
    expect(
      selectBatchUpdateItems(plan, { includeBaselineUnknown: true, includeLocalChanged: true }).map((x) => x.id),
    ).toEqual(["a", "d", "b", "c"]);
  });
});

describe("batch write boundary", () => {
  const target = { targetWorldbook: "B", targetCharacter: "original.png" };
  const newBookEntry = { action: "install" as const, instance: null, target: { worldbook: "B", character: null } };
  function pair() {
    return ["P", "Q"].map((id) => ({
      id,
      title: id,
      load: vi.fn(async () => ({ project: { id, version: "1" }, files: { worldbook: "[]" } })),
    }));
  }

  it("cancels a mixed install if the host redirects it to another card", async () => {
    const bridge = host({ ...newBookEntry, target: { worldbook: "B", character: "other.png" } });
    const c = controls();
    const item = {
      id: "P",
      title: "P",
      load: async () => ({ ...(await load()), files: { worldbook: "[]", regex: "[]" } }),
    };
    const result = await install([item], target, bridge, c);
    expect(result.skipped.map((item) => item.id)).toEqual(["P"]);
    expect(bridge.cancel).toHaveBeenCalledWith("pending");
    expect(bridge.confirm).not.toHaveBeenCalled();
  });

  it("continues after download, preview, and explicitly pre-write confirmation failures", async () => {
    for (const phase of ["download", "preview", "preflight"]) {
      const items = pair(),
        bridge = host(newBookEntry),
        c = controls();
      if (phase === "download") items[0]!.load.mockRejectedValueOnce(new Error("503"));
      if (phase === "preview") bridge.preview.mockRejectedValueOnce(new Error("duplicate"));
      if (phase === "preflight") bridge.confirm.mockRejectedValueOnce(new InstallNotStartedError("503"));
      const result = await install(items, target, bridge, c);
      expect(result.failed.map((x) => x.id)).toEqual(["P"]);
      expect(result.succeeded.map((x) => x.id)).toEqual(["Q"]);
      expect(result.notRun).toEqual([]);
      expect(c.onCompleted).toHaveBeenCalledTimes(1);
    }
  });

  it("uses the same disambiguated book for skipped and uncertain updates, without changing the preview target", async () => {
    const copy = { ...installed, location: { worldbook: " 港湾", character: null } };
    const bridge = host({ instance: copy, target: copy.location });
    expect(await runUpdate({ ...copy, state: "localChanged" }, load, bridge)).toMatchObject({
      status: "skipped",
      detail: expect.stringContaining("〔空格〕港湾"),
    });
    bridge.confirm.mockRejectedValueOnce(new UncertainInstallError("partial_write"));
    const batch = await runUpdate(copy, load, bridge);
    expect(batch.detail).toContain("请勾选「〔空格〕港湾」");
    expect(bridge.preview).toHaveBeenCalledExactlyOnceWith({
      action: "update",
      instanceId: copy.instanceId,
      ...(await load()),
    });
  });

  it("retains earlier successes and pauses updates after a missing or unknown confirmation", async () => {
    for (const [error, expectedDiag] of [
      [new UncertainInstallError("partial_write", "世界书「original」写入被拒绝"), "世界书「original」写入被拒绝"],
      [new Error("503"), "503"],
    ] as const) {
      const bridge = host(),
        c = controls();
      bridge.confirm.mockResolvedValueOnce(await host().confirm()).mockRejectedValueOnce(error);
      const jobs = ["A", "P", "Q"].map((id) => ({
        id,
        title: id,
        target: installed,
        project: id,
      }));
      const result = await runBatchQueue(jobs, { ...c, ...previewOperations(bridge, c.getInstallBlock), load });
      expect(result.succeeded.map((x) => x.id)).toEqual(["A"]);
      expect(result.uncertain?.id).toBe("P");
      expect(result.uncertain?.detail).toContain("部分内容可能已写入");
      expect(result.uncertain?.detail).not.toContain(expectedDiag);
      expect(result.uncertain?.diagnostic).toBe(expectedDiag);
      expect(result.notRun.map((x) => x.id)).toEqual(["Q"]);
      expect(bridge.preview).toHaveBeenCalledTimes(2);
      expect(c.onCompleted).toHaveBeenCalledTimes(1);
    }
  });

  it("separates download diagnostics from the failure and previews the next item in the exact book", async () => {
    const items = pair();
    const bridge = host({ ...newBookEntry, target: { worldbook: " B", character: null } });
    const c = controls();
    items[0]!.load.mockRejectedValueOnce(
      new DiagnosticError("世界书文件校验未通过，请重新获取整个版本。", "worldbook 文件 SHA-256 校验失败"),
    );
    const options = { ...target, targetWorldbook: " B" };
    const result = await install(items, options, bridge, c);
    expect(bridge.preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ targetWorldbook: " B" }));
    expect(result.failed).toEqual([
      {
        id: "P",
        title: "P",
        status: "failed",
        detail: "世界书文件校验未通过，请重新获取整个版本。",
        diagnostic: "worldbook 文件 SHA-256 校验失败",
      },
    ]);
    expect(result.succeeded.map((x) => x.id)).toEqual(["Q"]);
  });

  it("does not advance after a success receipt for a different instance", async () => {
    const bridge = host(newBookEntry),
      c = controls();
    bridge.confirm.mockResolvedValueOnce({ ...(await host(newBookEntry).confirm()), instanceId: "not-the-preview" });
    const items = pair();
    const result = await install(items, target, bridge, c);
    expect(result.uncertain).toMatchObject({ id: "P", detail: expect.stringContaining("B") });
    expect(result.notRun.map((item) => item.id)).toEqual(["Q"]);
    expect(result.cancelled).toBe(false);
    expect(items[1]!.load).not.toHaveBeenCalled();
    expect(c.onCompleted).not.toHaveBeenCalled();
  });

  it("creates the book only once and never requests a binding", async () => {
    const c = controls();
    const bridge = host(newBookEntry);
    const options = { ...target, createWorldbook: true };
    const ok = await install(pair(), options, bridge, c);
    expect(ok.succeeded.map((x) => x.id)).toEqual(["P", "Q"]);
    expect(bridge.preview).toHaveBeenNthCalledWith(1, expect.objectContaining({ createWorldbook: true }));
    expect(bridge.preview).toHaveBeenNthCalledWith(2, expect.objectContaining({ createWorldbook: false }));
    expect(bridge.preview).not.toHaveBeenCalledWith(expect.objectContaining({ bindWorldbook: true }));
  });

  it("respects allowOverwriteAnomalies on batch install and never skips for unknown_ownership notices", async () => {
    const item = {
      id: "P",
      title: "作品 P",
      load: async () => ({ project: { id: "P", version: "2" }, files: { worldbook: "[]" } }),
    };
    const anomalyPreview = {
      ...newBookEntry,
      changes: [
        { kind: "worldbook", key: "e1", before: "old", after: "new" },
        { kind: "regex", key: "old-rule", before: "old-regex", after: null },
      ],
      anomalies: [{ kind: "existing_copy", scope: "worldbook", summary: "目标世界书已存在该作品的 1 条旧条目" }],
      notices: [{ kind: "unknown_ownership", message: "发现 1 条同名未确认归属正则，已保留原样。" }],
      warnings: ["发现 1 条同名未确认归属正则，已保留原样。", "目标世界书已存在该作品的 1 条旧条目"],
    } satisfies Partial<InstallPreview>;

    // Unchecked (default): skips cleanly pointing to single preview.
    const defaultBridge = host(anomalyPreview);
    const c1 = controls();
    const skippedRes = await install([item], target, defaultBridge, c1);
    expect(skippedRes.skipped).toHaveLength(1);
    expect(skippedRes.skipped[0]?.detail).toContain("目标世界书已存在该作品的 1 条旧条目");
    expect(defaultBridge.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(defaultBridge.confirm).not.toHaveBeenCalled();

    // Checked: proceeds and attaches unknown_ownership notice to succeeded detail.
    const optInBridge = host(anomalyPreview);
    const c2 = controls();
    const okRes = await install([item], { ...target, allowOverwriteAnomalies: true }, optInBridge, c2);
    expect(okRes.succeeded).toHaveLength(1);
    expect(okRes.succeeded[0]?.detail).toContain("发现 1 条同名未确认归属正则");
    expect(optInBridge.confirm).toHaveBeenCalledExactlyOnceWith("pending");

    const extraRisk = host({ ...anomalyPreview, warnings: [...anomalyPreview.warnings, "其他未知写入风险"] });
    const controlsWithRisk = controls();
    const unsafe = await install([item], { ...target, allowOverwriteAnomalies: true }, extraRisk, controlsWithRisk);
    expect(unsafe.skipped[0]?.detail).toContain("其他未知写入风险");
    expect(extraRisk.confirm).not.toHaveBeenCalled();

    // Without anomalies, unknown_ownership notice alone never skips batch install.
    const noticeOnlyBridge = host({
      ...newBookEntry,
      notices: [{ kind: "unknown_ownership", message: "发现 1 条未确认归属正则，已跳过修改。" }],
      warnings: ["发现 1 条未确认归属正则，已跳过修改。"],
    });
    const c3 = controls();
    const noticeRes = await install([item], target, noticeOnlyBridge, c3);
    expect(noticeRes.succeeded).toHaveLength(1);
    expect(noticeRes.succeeded[0]?.detail).toContain("未确认归属正则");

    // host_write_risk still skips even with allowOverwriteAnomalies: true.
    const riskBridge = host({
      ...anomalyPreview,
      notices: [{ kind: "host_write_risk", message: "旧版酒馆脚本写入存在选项丢失风险。" }],
    });
    const c4 = controls();
    const riskRes = await install([item], { ...target, allowOverwriteAnomalies: true }, riskBridge, c4);
    expect(riskRes.skipped).toHaveLength(1);
    expect(riskRes.skipped[0]?.detail).toContain("选项丢失风险");
    expect(riskBridge.confirm).not.toHaveBeenCalled();
  });

  it("distinguishes a manual stop before confirmation from an uncertain write", async () => {
    const c = controls();
    const stopped = host(newBookEntry, () => {
      c.isCancelled = () => true;
    });
    const manual = await install(pair(), target, stopped, c);
    expect(manual.cancelled).toBe(true);
    expect(manual.uncertain).toBeUndefined();
    expect(stopped.cancel).toHaveBeenCalledWith("pending");
    expect(stopped.confirm).not.toHaveBeenCalled();
  });

  it("skips batch install when conflictPlan contains will_disable or unmatched, and proceeds for already_disabled/unsupported", async () => {
    const c1 = controls();
    const needsReview = host({
      ...newBookEntry,
      conflictPlan: [
        {
          ruleIndex: 0,
          mode: "override",
          targetKind: "original-entry",
          entryKind: "worldbook",
          label: "核心数值",
          status: "will_disable",
          matches: [{ location: "主世界书", uid: 1, entryName: "核心数值" }],
        },
      ],
    });
    const skipped = await install(pair().slice(0, 1), target, needsReview, c1);
    expect(skipped.skipped).toEqual([
      expect.objectContaining({ id: "P", detail: expect.stringContaining("冲突条目") }),
    ]);
    expect(needsReview.cancel).toHaveBeenCalledWith("pending");
    expect(needsReview.confirm).not.toHaveBeenCalled();

    const cUnmatched = controls();
    const unmatchedReview = host({
      ...newBookEntry,
      conflictPlan: [
        {
          ruleIndex: 0,
          mode: "conflict",
          targetKind: "original-entry",
          entryKind: "worldbook",
          label: "缺失条目",
          status: "unmatched",
          reason: "未找到",
        },
      ],
    });
    const skippedUnmatched = await install(pair().slice(0, 1), target, unmatchedReview, cUnmatched);
    expect(skippedUnmatched.skipped).toEqual([
      expect.objectContaining({ id: "P", detail: expect.stringContaining("冲突条目") }),
    ]);
    expect(unmatchedReview.confirm).not.toHaveBeenCalled();

    const c2 = controls();
    const safeConflicts = host({
      ...newBookEntry,
      conflictPlan: [
        {
          ruleIndex: 0,
          mode: "conflict",
          targetKind: "original-entry",
          entryKind: "worldbook",
          label: "已关条目",
          status: "already_disabled",
        },
        {
          ruleIndex: 1,
          mode: "conflict",
          targetKind: "external",
          label: "外部提醒",
          status: "unsupported",
        },
      ],
    });
    const ok = await install(pair().slice(0, 1), target, safeConflicts, c2);
    expect(ok.succeeded.map((item) => item.id)).toEqual(["P"]);
    expect(safeConflicts.confirm).toHaveBeenCalledWith("pending");
  });
});
