import type { UploadResponse } from "@workshop/contracts";
import { useState } from "react";
import { ApiError, type AuthorProject, api, getSessionGeneration } from "../../../api";

export type CoverWrite = {
  operation: symbol;
  versionId: string;
  before: number;
  session: number;
  state: "uploading" | "saved" | "rejected" | "unverified";
  receipt?: UploadResponse;
  snapshot?: AuthorProject | null;
};

export function coverAssetUrl(key: string): string {
  return `/api/v1/assets/${key}`;
}

// Survives leaving and reentering "My Projects". The request belongs to the workspace,
// while a pending preview and unsaved text belong only to the editor that opened it.
export function useCoverWrites() {
  const [writes, setWrites] = useState<ReadonlyMap<string, CoverWrite>>(new Map());

  async function upload(
    id: string,
    versionId: string,
    before: number,
    file: File,
    crop: Parameters<typeof api.uploadFile>[5],
  ): Promise<UploadResponse> {
    const session = getSessionGeneration();
    const write: CoverWrite = { operation: Symbol(), versionId, before, session, state: "uploading" };
    setWrites((current) => new Map([...current].filter(([, other]) => other.session === session)).set(id, write));
    function settle(state: "saved" | "rejected" | "unverified", receipt?: UploadResponse) {
      if (session !== getSessionGeneration()) return;
      const settled = { ...write, state, receipt };
      setWrites((current) => (current.get(id) === write ? new Map(current).set(id, settled) : current));
      void reconcile(id, settled);
    }
    try {
      const receipt = await api.uploadFile(id, versionId, before, "cover", file, crop);
      settle("saved", receipt);
      return receipt;
    } catch (reason) {
      // The server may have saved even when the client never received the response.
      const refused =
        reason instanceof ApiError &&
        reason.status >= 400 &&
        reason.status < 500 &&
        reason.status !== 408 &&
        reason.status !== 412;
      settle(refused ? "rejected" : "unverified");
      throw reason;
    }
  }

  async function reconcile(id: string, write: CoverWrite): Promise<AuthorProject | null | undefined> {
    try {
      const { items } = await api.myProjects();
      if (write.session !== getSessionGeneration()) return;
      const snapshot = items.find((item) => item.project.id === id) ?? null;
      // This read began after the response. Older/stale reads must not displace the receipt.
      if (snapshot && snapshot.rowVersion < (write.receipt?.rowVersion ?? write.before)) return;
      setWrites((current) => {
        const previous = current.get(id);
        if (
          previous?.operation !== write.operation ||
          (snapshot && previous.snapshot && previous.snapshot.rowVersion > snapshot.rowVersion)
        )
          return current;
        return new Map(current).set(id, { ...previous, snapshot });
      });
      return snapshot;
    } catch {
      // An exact receipt can still advance the list. Otherwise its row offers a retry.
    }
  }

  return { writes, upload, reconcile };
}

export function coverListItem(item: AuthorProject, write: CoverWrite | undefined): AuthorProject {
  if (write?.snapshot && write.snapshot.rowVersion > item.rowVersion) {
    return { ...write.snapshot, collectionIds: item.collectionIds };
  }
  const receipt = write?.receipt;
  if (!write || !receipt || item.rowVersion !== write.before || item.workingVersionId !== write.versionId) return item;
  // Never pair unsynchronized metadata or a different version with the receipt's write lock.
  return {
    ...item,
    rowVersion: receipt.rowVersion,
    project: { ...item.project, coverUrl: coverAssetUrl(receipt.r2Key), ...receipt.coverCrop },
  };
}
