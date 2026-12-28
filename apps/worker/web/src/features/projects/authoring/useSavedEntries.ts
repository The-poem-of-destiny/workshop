import { CONTENT_CARRIER_KINDS, extractProjectEntries, type ProjectEntryKind } from "@workshop/domain";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  ApiError,
  api,
  formatUserError,
  getSessionGeneration,
  type PublishedBaseline,
  subscribeSessionChange,
} from "../../../api";

export type SavedEntry = { kind: ProjectEntryKind; key: string; name: string; detail: string };
export type SavedRawAssets = Partial<Record<ProjectEntryKind, unknown>>;

function describeEntry(item: ReturnType<typeof extractProjectEntries>[number], kind: ProjectEntryKind): SavedEntry {
  const { entry, entryKey, index } = item;
  const name =
    [entry.comment, entry.name, entry.scriptName].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    ) ?? "未命名条目";
  const keys = Array.isArray(entry.key) ? entry.key.filter((key): key is string => typeof key === "string") : [];
  const identity = entryKey.startsWith("index:")
    ? `文件内第 ${index + 1} 条`
    : `编号 ${entryKey.slice(entryKey.indexOf(":") + 1)}`;
  const detail = [identity, keys.length ? `关键词：${keys.slice(0, 3).join("、")}` : null].filter(Boolean).join(" · ");
  return { kind, key: entryKey, name, detail };
}

type DraftProvenance = "checking" | "confirmed" | "changed" | "unavailable" | null;

/** The list can display unverified entries. Checking and recovery need proof of the same draft revision. */
export function useSavedEntries(
  projectId: string,
  versionId: string | null,
  rowVersion: number,
  verifyRevision = false,
) {
  const [reload, setReload] = useState(0);
  const session = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const request = useMemo(
    () => ({ projectId, versionId, rowVersion, generation: reload, session, verifyRevision }),
    [projectId, versionId, rowVersion, reload, session, verifyRevision],
  );
  const [result, setResult] = useState<{
    request: typeof request;
    entries: SavedEntry[];
    rawAssets: SavedRawAssets;
    provenance: DraftProvenance;
    publishedBaseline: PublishedBaseline | null;
    remoteCheckerEnabled: boolean;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    const { projectId, versionId } = request;
    if (!versionId) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && getSessionGeneration() === request.session;
    function finishProof(
      provenance: DraftProvenance,
      meta?: { publishedBaseline?: PublishedBaseline | null; remoteCheckerEnabled?: boolean },
    ): void {
      if (!isCurrent()) return;
      setResult((current) =>
        current?.request === request
          ? {
              ...current,
              provenance,
              ...(meta?.publishedBaseline !== undefined ? { publishedBaseline: meta.publishedBaseline } : {}),
              ...(meta?.remoteCheckerEnabled !== undefined ? { remoteCheckerEnabled: meta.remoteCheckerEnabled } : {}),
            }
          : current,
      );
    }
    void Promise.all(
      CONTENT_CARRIER_KINDS.map(async (kind) => {
        try {
          const raw = await api.authorAsset(projectId, versionId, kind);
          return {
            kind,
            raw,
            entries: extractProjectEntries(raw, kind).map((item) => describeEntry(item, kind)),
          };
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 404) {
            return { kind, raw: undefined, entries: [] as SavedEntry[] };
          }
          throw reason;
        }
      }),
    )
      .then((assets) => {
        if (!isCurrent()) return;
        const rawAssets: SavedRawAssets = {};
        for (const asset of assets) {
          if (asset.raw !== undefined) rawAssets[asset.kind] = asset.raw;
        }
        setResult({
          request,
          entries: assets.flatMap((asset) => asset.entries),
          rawAssets,
          provenance: request.verifyRevision ? "checking" : null,
          publishedBaseline: null,
          remoteCheckerEnabled: false,
          error: null,
        });
        if (!request.verifyRevision) return;
        // File URLs identify a working version, which is mutable. Check the row *after*
        // all file requests finish so a same-count replacement cannot look current.
        void api.authorDraftIdentity(projectId, controller.signal).then(
          (fresh) =>
            finishProof(
              fresh?.project?.id === projectId &&
                fresh.workingVersionId === versionId &&
                fresh.rowVersion === request.rowVersion
                ? "confirmed"
                : "changed",
              {
                publishedBaseline: fresh?.publishedBaseline ?? null,
                remoteCheckerEnabled: Boolean(fresh?.remoteCheckerEnabled),
              },
            ),
          () => finishProof("unavailable"),
        );
      })
      .catch((reason: unknown) => {
        if (isCurrent()) {
          setResult({
            request,
            entries: [],
            rawAssets: {},
            provenance: "unavailable",
            publishedBaseline: null,
            remoteCheckerEnabled: false,
            error: formatUserError(reason),
          });
        }
      });
    return () => controller.abort();
  }, [request]);

  const current = result?.request === request ? result : null;
  return {
    entries: current?.entries ?? [],
    rawAssets: current?.rawAssets ?? {},
    verifiedFiles: current?.provenance === "confirmed" ? current.rawAssets : null,
    provenance: current?.provenance ?? null,
    publishedBaseline: current?.publishedBaseline ?? null,
    remoteCheckerEnabled: current?.remoteCheckerEnabled ?? false,
    error: current?.error ?? null,
    // The check panel above the list can still change height until the revision is verified.
    loading: Boolean(versionId && !current) || current?.provenance === "checking",
    refresh: () => setReload((value) => value + 1),
  };
}

export type SavedEntries = ReturnType<typeof useSavedEntries>;
