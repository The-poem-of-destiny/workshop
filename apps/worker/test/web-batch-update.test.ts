import type { InstallInstance, InstallIntent, InstallPreview } from "@workshop/contracts";
import { describe, expect, it, vi } from "vitest";
import { installJobs, runBatchQueue } from "../web/src/features/installed/batchQueue";
import { updateBatchItem } from "../web/src/features/installed/batchUpdate";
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
    const changes: Partial<InstallPreview>[] = [
      { instance: { ...installed, state: "baselineUnknown" } },
      { playerChanges: [{ kind: "worldbook", key: "entry", before: "original", after: "edited" }] },
      { target: { worldbook: "other", character: null } },
    ];
    for (const change of changes) {
      const bridge = host(change);
      expect((await updateBatchItem(installed, load, bridge, () => false)).status).toBe("skipped");
      expect(bridge.cancel).toHaveBeenCalledWith("pending");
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
});

describe("batch write boundary", () => {
  const controls = () => ({ isCancelled: () => false, getInstallBlock: () => null, onCompleted: vi.fn() });
  const target = { targetWorldbook: "B", bindWorldbook: true };
  function pair() {
    return ["P", "Q"].map((id) => ({
      id,
      title: id,
      load: vi.fn(async () => ({ project: { id, version: "1" }, files: { worldbook: "[]" } })),
    }));
  }

  it("does not dispatch Q or bind a book containing P after P's binding is uncertain", async () => {
    const items = pair();
    const contents: string[] = [];
    let bound = false;
    const bridge = host({ action: "install", instance: null, target: { worldbook: "B", character: null } });
    const install = {
      ...bridge,
      preview: vi.fn(async (intent: InstallIntent) => ({ ...(await bridge.preview()), previewId: intent.project!.id })),
      confirm: vi.fn(async (id: string) => {
        contents.push(id);
        if (id === "P") throw new UncertainInstallError("worldbook_written_binding_unconfirmed");
        bound = true;
        return bridge.confirm();
      }),
    };
    const c = controls();
    const result = await runBatchQueue(installJobs(items, target, install, c.isCancelled), c);
    expect(result.uncertain).toMatchObject({ id: "P", detail: expect.stringContaining("B") });
    expect(result.notRun.map((x) => x.id)).toEqual(["Q"]);
    expect(result.cancelled).toBe(false);
    expect(items[1]!.load).not.toHaveBeenCalled();
    expect(install.preview).toHaveBeenCalledTimes(1);
    expect(install.preview).toHaveBeenCalledWith(expect.objectContaining(target));
    expect(contents).toEqual(["P"]);
    expect(bound).toBe(false);
    expect(c.onCompleted).not.toHaveBeenCalled();
  });

  it("continues after download, preview, and explicitly pre-write confirmation failures", async () => {
    for (const phase of ["download", "preview", "preflight"]) {
      const items = pair(),
        bridge = host({ action: "install", instance: null }),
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
    for (const error of [new UncertainInstallError("partial_write"), new Error("503")]) {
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
      expect(result.notRun.map((x) => x.id)).toEqual(["Q"]);
      expect(bridge.preview).toHaveBeenCalledTimes(2);
      expect(c.onCompleted).toHaveBeenCalledTimes(1);
    }
  });

  it("does not advance after a success receipt for a different instance", async () => {
    const bridge = host(),
      c = controls();
    bridge.confirm.mockResolvedValueOnce({ ...(await host().confirm()), instanceId: "not-the-preview" });
    const items = pair();
    const result = await runBatchQueue(installJobs(items, target, bridge, c.isCancelled), c);
    expect(result.uncertain?.id).toBe("P");
    expect(items[1]!.load).not.toHaveBeenCalled();
    expect(c.onCompleted).not.toHaveBeenCalled();
  });

  it("binds once on success and distinguishes a manual stop before confirmation", async () => {
    const c = controls(),
      bridge = host({ action: "install", instance: null });
    const ok = await runBatchQueue(installJobs(pair(), target, bridge, c.isCancelled), c);
    expect(ok.succeeded.map((x) => x.id)).toEqual(["P", "Q"]);
    expect(bridge.preview).toHaveBeenLastCalledWith(expect.objectContaining({ bindWorldbook: false }));
    const stopped = host({}, () => {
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
});
