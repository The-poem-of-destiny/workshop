import type { InstallInstance, InstallPreview } from "@workshop/contracts";
import { describe, expect, it, vi } from "vitest";
import { DiagnosticError } from "../web/src/api";
import { installJobs, runBatchQueue } from "../web/src/features/installed/batchQueue";
import {
  partitionBatchUpdateItems,
  selectBatchUpdateItems,
  updateBatchItem,
} from "../web/src/features/installed/batchUpdate";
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

describe("bulk updates only write clean, previously selected installations", () => {
  it("skips edited or unverifiable installations and never guesses a first worldbook", async () => {
    const bridge = host();
    for (const item of [
      { ...installed, state: "localChanged" as const },
      { ...installed, state: "baselineUnknown" as const },
      { ...installed, location: { worldbook: null, character: "player" } },
    ]) {
      expect((await updateBatchItem(item, load, bridge, () => false)).status).toBe("skipped");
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
      const result = await updateBatchItem(instance, loadMixed, bridge, () => false);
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
      expect((await updateBatchItem(installed, loadCharacter, first, () => false)).status).toBe("skipped");
      expect(first.confirm).not.toHaveBeenCalled();

      const redirected = host({ instance: bound, target: other });
      expect((await updateBatchItem(bound, loadCharacter, redirected, () => false)).status).toBe("skipped");
      expect(redirected.cancel).toHaveBeenCalledWith("pending");
      expect(redirected.confirm).not.toHaveBeenCalled();

      const same = host({ instance: bound, target: bound.location });
      expect((await updateBatchItem(bound, loadCharacter, same, () => false)).status).toBe("succeeded");
    }
    const removal = host({ instance: bound, target: installed.location });
    expect((await updateBatchItem(bound, load, removal, () => false)).status).toBe("succeeded");
    expect(removal.confirm).toHaveBeenCalledWith("pending");
  });

  it("confirms a clean preview unless stopped while the host was checking it", async () => {
    let stopped = false;
    const bridge = host({}, () => {
      stopped = true;
    });
    expect((await updateBatchItem(installed, load, bridge, () => stopped)).status).toBe("cancelled");
    expect(bridge.cancel).toHaveBeenCalledWith("pending");
    expect(bridge.confirm).not.toHaveBeenCalled();
    expect((await updateBatchItem(installed, load, bridge, () => false)).status).toBe("succeeded");
    expect(bridge.confirm).toHaveBeenCalledWith("pending");
  });

  it("allows baselineUnknown updates only when explicitly opted in while still rejecting localChanged, verified diffs, drift, and warnings", async () => {
    const unknown: InstallInstance = { ...installed, state: "baselineUnknown" };
    // Real host previews for baselineUnknown list current owned entries with before: null.
    const hostUnknownPreview = host({
      instance: unknown,
      playerChanges: [{ kind: "worldbook", key: "k1", before: null, after: '{"content":"v1"}' }],
    });
    expect((await updateBatchItem(unknown, load, hostUnknownPreview, () => false)).status).toBe("skipped");
    expect(hostUnknownPreview.preview).not.toHaveBeenCalled();

    const optedIn = host({
      instance: unknown,
      playerChanges: [{ kind: "worldbook", key: "k1", before: null, after: '{"content":"v1"}' }],
    });
    expect((await updateBatchItem(unknown, load, optedIn, () => false, { allowBaselineUnknown: true })).status).toBe(
      "succeeded",
    );
    expect(optedIn.confirm).toHaveBeenCalledWith("pending");

    // Even with allowBaselineUnknown: true, localChanged, verified diffs, drift, and warnings are strictly rejected.
    const editedInstance: InstallInstance = { ...installed, state: "localChanged" };
    const editedBridge = host({ instance: editedInstance });
    expect(
      (await updateBatchItem(editedInstance, load, editedBridge, () => false, { allowBaselineUnknown: true })).status,
    ).toBe("skipped");
    expect(editedBridge.preview).not.toHaveBeenCalled();

    // A clean instance that drifted to baselineUnknown before preview must still be rejected even when opted in.
    const cleanDriftedToUnknown = host({ instance: { ...installed, state: "baselineUnknown" } });
    expect(
      (await updateBatchItem(installed, load, cleanDriftedToUnknown, () => false, { allowBaselineUnknown: true }))
        .status,
    ).toBe("skipped");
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
      const step = await updateBatchItem(unknown, load, bridge, () => false, { allowBaselineUnknown: true });
      expect(step.status).toBe("skipped");
      expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith("pending");
      expect(bridge.confirm).not.toHaveBeenCalled();
    }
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
    expect(selectBatchUpdateItems(plan, false).map((x) => x.id)).toEqual(["a", "d"]);
    expect(selectBatchUpdateItems(plan, true).map((x) => x.id)).toEqual(["a", "d", "b"]);
  });
});

describe("batch write boundary", () => {
  const controls = () => ({ isCancelled: () => false, getInstallBlock: () => null, onCompleted: vi.fn() });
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
    const result = await runBatchQueue(installJobs([item], target, bridge, c.isCancelled), c);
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
      const result = await runBatchQueue(installJobs(items, target, bridge, c.isCancelled), c);
      expect(result.failed.map((x) => x.id)).toEqual(["P"]);
      expect(result.succeeded.map((x) => x.id)).toEqual(["Q"]);
      expect(result.notRun).toEqual([]);
      expect(c.onCompleted).toHaveBeenCalledTimes(1);
    }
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
        run: () => updateBatchItem(installed, load, bridge, c.isCancelled),
      }));
      const result = await runBatchQueue(jobs, c);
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

  it("preserves clean Chinese detail and structured diagnostic on failed batch items", async () => {
    const items = pair();
    const bridge = host(newBookEntry);
    const c = controls();
    items[0]!.load.mockRejectedValueOnce(
      new DiagnosticError("世界书文件校验未通过，请重新获取整个版本。", "worldbook 文件 SHA-256 校验失败"),
    );
    const result = await runBatchQueue(installJobs(items, target, bridge, c.isCancelled), c);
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
    const result = await runBatchQueue(installJobs(items, target, bridge, c.isCancelled), c);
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
    const ok = await runBatchQueue(installJobs(pair(), options, bridge, c.isCancelled), c);
    expect(ok.succeeded.map((x) => x.id)).toEqual(["P", "Q"]);
    expect(bridge.preview).toHaveBeenNthCalledWith(1, expect.objectContaining({ createWorldbook: true }));
    expect(bridge.preview).toHaveBeenNthCalledWith(2, expect.objectContaining({ createWorldbook: false }));
    expect(bridge.preview).not.toHaveBeenCalledWith(expect.objectContaining({ bindWorldbook: true }));
  });

  it("distinguishes a manual stop before confirmation from an uncertain write", async () => {
    const c = controls();
    const stopped = host(newBookEntry, () => {
      c.isCancelled = () => true;
    });
    const manual = await runBatchQueue(
      installJobs(pair(), target, stopped, () => c.isCancelled()),
      c,
    );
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
    const skipped = await runBatchQueue(installJobs(pair().slice(0, 1), target, needsReview, c1.isCancelled), c1);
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
    const skippedUnmatched = await runBatchQueue(
      installJobs(pair().slice(0, 1), target, unmatchedReview, cUnmatched.isCancelled),
      cUnmatched,
    );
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
    const ok = await runBatchQueue(installJobs(pair().slice(0, 1), target, safeConflicts, c2.isCancelled), c2);
    expect(ok.succeeded.map((item) => item.id)).toEqual(["P"]);
    expect(safeConflicts.confirm).toHaveBeenCalledWith("pending");
  });
});
