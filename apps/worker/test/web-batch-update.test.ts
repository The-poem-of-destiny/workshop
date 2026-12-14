import type { InstallInstance, InstallPreview } from "@workshop/contracts";
import { describe, expect, it, vi } from "vitest";
import { updateBatchItem } from "../web/src/features/installed/batchUpdate";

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
      action: "update" as const,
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
