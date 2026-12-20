import type { InstallInstance, InstallIntent, InstallPreview } from "@workshop/contracts";
import { describe, expect, it, vi } from "vitest";
import { installJobs, runBatchQueue } from "../web/src/features/installed/batchQueue";
import { updateBatchItem } from "../web/src/features/installed/batchUpdate";
import { localChangeRisk, matchesInstallIntent } from "../web/src/features/installed/installReview";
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

it("keeps unknown originals distinct from proven edits, including before uninstall", async () => {
  const diff = { kind: "worldbook" as const, key: "entry", before: null, after: "local" };
  for (const action of ["update", "uninstall"] as const) {
    const preview = await host({ action }).preview();
    const intent = { action, instanceId: installed.instanceId };
    expect(matchesInstallIntent(intent, preview)).toBe(true);
    expect(matchesInstallIntent(intent, { ...preview, instanceId: "another" })).toBe(false);
    expect(matchesInstallIntent(intent, { ...preview, action: "migrate" })).toBe(false);
    expect(localChangeRisk(preview)).toBeNull();
    expect(localChangeRisk({ ...preview, playerChanges: [diff] })).toBe("edited");
    expect(localChangeRisk({ ...preview, instance: { ...installed, state: "localChanged" } })).toBe("edited");
    const unknown = { ...preview, instance: { ...installed, state: "baselineUnknown" as const } };
    expect(localChangeRisk(unknown)).toBe("unknown");
    expect(localChangeRisk({ ...unknown, playerChanges: [diff] })).toBe("unknown");
  }
});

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
      { instance: { ...installed, state: "localChanged" } },
      { bindingCharacter: "other.png" },
      { playerChanges: [{ kind: "worldbook", key: "entry", before: "original", after: "edited" }] },
      { target: { worldbook: "other", character: null } },
    ];
    for (const change of changes) {
      const bridge = host(change);
      const result = await updateBatchItem(installed, load, bridge, () => false);
      expect(result).toMatchObject({ status: "skipped", detail: expect.stringContaining("original") });
      expect(bridge.cancel).toHaveBeenCalledWith("pending");
      expect(bridge.confirm).not.toHaveBeenCalled();
    }
  });

  it("keeps the complete installation if just one part changed, and reports its location", async () => {
    const instance = { ...installed, location: { ...installed.location, character: "player.png" }, regexCount: 1 };
    const release = { ...(await load()), files: { worldbook: "[]", regex: "[]" } };
    const bridge = host({
      instance,
      target: instance.location,
      playerChanges: [{ kind: "regex", key: "rule", before: "original", after: "edited" }],
    });
    const result = await updateBatchItem(
      instance,
      async () => release,
      bridge,
      () => false,
    );
    expect(bridge.preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(release));
    expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith("pending");
    expect(bridge.confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "skipped", detail: expect.stringContaining("player.png") });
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
  const target = { targetWorldbook: "B", bindWorldbook: true, targetCharacter: "original.png" };
  const newBookEntry = { action: "install" as const, instance: null, target: { worldbook: "B", character: null } };
  const withBinding = { ...newBookEntry, bindingCharacter: target.targetCharacter };
  function pair() {
    return ["P", "Q"].map((id) => ({
      id,
      title: id,
      load: vi.fn(async () => ({ project: { id, version: "1" }, files: { worldbook: "[]" } })),
    }));
  }

  it("skips a whole warned install and leaves creation and binding available for the next book", async () => {
    const bridge = host({ ...withBinding, warnings: [] });
    const c = controls();
    const jobs = pair();
    const mixed = { project: { id: "P", version: "1" }, files: { worldbook: "[]", regex: "[]" } };
    jobs[0]!.load.mockResolvedValueOnce(mixed);
    bridge.preview.mockResolvedValueOnce({
      ...(await host(withBinding).preview()),
      previewId: "unsafe",
      target: { worldbook: "B", character: target.targetCharacter },
      warnings: ["lossy regex rewrite"],
    });
    const options = { ...target, createWorldbook: true };
    const summary = await runBatchQueue(installJobs(jobs, options, bridge, c.isCancelled), c);
    expect(summary.skipped).toMatchObject([{ id: "P", detail: expect.stringContaining("lossy regex rewrite") }]);
    expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith("unsafe");
    expect(bridge.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({ createWorldbook: true, bindWorldbook: true }),
    );
    expect(bridge.confirm).toHaveBeenCalledExactlyOnceWith("pending");
    expect(summary.succeeded.map((item) => item.id)).toEqual(["Q"]);
  });

  it("skips a warned update even when the new version removes its last regex file", async () => {
    const c = controls();
    const old = { ...installed, location: { ...installed.location, character: target.targetCharacter }, regexCount: 1 };
    const bridge = host();
    bridge.preview.mockResolvedValueOnce({
      ...(await host().preview()),
      instance: old,
      previewId: "unsafe",
      warnings: ["lossy regex rewrite"],
    });
    const jobs = [old, installed].map((instance, i) => ({
      id: String(i),
      title: "update",
      run: () => updateBatchItem(instance, load, bridge, c.isCancelled),
    }));
    const summary = await runBatchQueue(jobs, c);
    expect(summary.skipped).toMatchObject([{ id: "0", detail: expect.stringContaining("lossy regex rewrite") }]);
    expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith("unsafe");
    expect(bridge.confirm).toHaveBeenCalledExactlyOnceWith("pending");
    expect(summary.succeeded.map((item) => item.id)).toEqual(["1"]);
  });

  it("pins the card before the first download and skips redirected writes without blocking standalone books", async () => {
    const options = { ...target, bindWorldbook: false };
    const bridge = host(newBookEntry);
    const jobs = [
      {
        id: "P",
        title: "P",
        load: async () => {
          options.targetCharacter = "other.png";
          bridge.preview.mockResolvedValueOnce({
            ...(await host(newBookEntry).preview()),
            previewId: "redirected",
            target: { worldbook: "B", character: options.targetCharacter },
          });
          return { project: { id: "P", version: "1" }, files: { worldbook: "[]", regex: "[]" } };
        },
      },
      pair()[1]!,
    ];
    const c = controls();
    const result = await runBatchQueue(installJobs(jobs, options, bridge, c.isCancelled), c);
    expect(result.skipped.map((item) => item.id)).toEqual(["P"]);
    expect(result.succeeded.map((item) => item.id)).toEqual(["Q"]);
    expect(bridge.cancel).toHaveBeenCalledWith("redirected");
    expect(bridge.confirm).toHaveBeenCalledTimes(1);
    expect(bridge.confirm).toHaveBeenCalledWith("pending");
  });

  it("only installs character content with a known original card, leaving standalone books available", async () => {
    const jobs = [
      {
        id: "P",
        title: "P",
        load: async () => ({ project: { id: "P", version: "1" }, files: { start: "{}" } }),
      },
      pair()[1]!,
    ];
    for (const targetCharacter of [null, target.targetCharacter]) {
      const bridge = host(newBookEntry);
      if (targetCharacter)
        bridge.preview.mockResolvedValueOnce(
          await host({ ...newBookEntry, target: { worldbook: null, character: targetCharacter } }).preview(),
        );
      const c = controls();
      const options = { ...target, bindWorldbook: false, targetCharacter };
      const result = await runBatchQueue(installJobs(jobs, options, bridge, c.isCancelled), c);
      expect(result.succeeded.map((item) => item.id)).toEqual(targetCharacter ? ["P", "Q"] : ["Q"]);
      expect(bridge.confirm).toHaveBeenCalledTimes(targetCharacter ? 2 : 1);
    }
  });

  it("never authorizes a different action, worldbook, existing installation or unverified binding", async () => {
    for (const change of [
      { action: "update" as const },
      { target: installed.location },
      { instance: installed },
      { bindingCharacter: "other.png" },
      { bindingCharacter: undefined },
    ]) {
      const bridge = host({ ...withBinding, ...change });
      const c = controls();
      const result = await runBatchQueue(installJobs(pair(), target, bridge, c.isCancelled), c);
      expect(result.skipped.map((item) => item.id)).toEqual(["P", "Q"]);
      expect(bridge.confirm).not.toHaveBeenCalled();
      expect(bridge.cancel).toHaveBeenCalledTimes(2);
    }
  });

  it("does not dispatch Q or bind a book containing P after P's binding is uncertain", async () => {
    const items = pair();
    const contents: string[] = [];
    let bound = false;
    const bridge = host(withBinding);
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
    expect(install.preview).toHaveBeenCalledWith(
      expect.objectContaining({ targetWorldbook: "B", bindWorldbook: true }),
    );
    expect(contents).toEqual(["P"]);
    expect(bound).toBe(false);
    expect(c.onCompleted).not.toHaveBeenCalled();
  });

  it("continues after download, preview, and explicitly pre-write confirmation failures", async () => {
    for (const phase of ["download", "preview", "preflight"]) {
      const items = pair(),
        bridge = host(withBinding),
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
    const bridge = host(withBinding),
      c = controls();
    bridge.confirm.mockResolvedValueOnce({ ...(await host(withBinding).confirm()), instanceId: "not-the-preview" });
    const items = pair();
    const result = await runBatchQueue(installJobs(items, target, bridge, c.isCancelled), c);
    expect(result.uncertain?.id).toBe("P");
    expect(items[1]!.load).not.toHaveBeenCalled();
    expect(c.onCompleted).not.toHaveBeenCalled();
  });

  it("binds once on success and distinguishes a manual stop before confirmation", async () => {
    const c = controls(),
      bridge = host(newBookEntry);
    bridge.preview.mockResolvedValueOnce(await host(withBinding).preview());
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
