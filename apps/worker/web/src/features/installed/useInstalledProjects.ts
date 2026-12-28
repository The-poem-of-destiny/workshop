import { WORKSHOP_LIMITS } from "@workshop/domain";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, getSessionGeneration, type ProjectSummary, subscribeSessionChange } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import {
  hasUsableAuthorTokenEstimate,
  readAuthorTokenEstimateCache,
  writeCachedAuthorTokenEstimates,
} from "./authorTokenEstimateCache";
import { type InstalledItem, installedFilters, installedItem } from "./installedStats";
import type { HostContext } from "./useHostConnection";

const EMPTY_INSTANCES: InstalledItem["instance"][] = [];

type Metadata = { project?: ProjectSummary | null; failed?: true };
export function useInstalledProjects(context: HostContext | null, enabled: boolean) {
  const [{ rows: registry, revision }, setRegistry] = useState(() => ({
    rows: new Map<string, Metadata>(),
    revision: 0,
  }));
  const [installedReload, setInstalledReload] = useState(0);
  const [installedLoading, setInstalledLoading] = useState(false);
  const checkRequested = useRef(false);
  const instances = context?.installationScan?.instances ?? EMPTY_INSTANCES;
  const registryKey = JSON.stringify([...new Set(instances.map((instance) => instance.projectId))].sort());
  const { begin, invalidate } = useSessionRequestGuard();
  const sessionGeneration = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  useEffect(() => {
    void installedReload;
    // A session change invalidates pending responses even if the installed registry is unchanged.
    void sessionGeneration;
    if (context?.connected && !enabled && !checkRequested.current) {
      setInstalledLoading(false);
      return;
    }
    const ids = JSON.parse(registryKey) as string[];
    setRegistry((prev) => ({ rows: new Map(), revision: prev.revision + 1 }));
    if (!context?.connected || !ids.length) {
      invalidate();
      setInstalledLoading(false);
      return;
    }
    checkRequested.current = false;
    const req = begin();
    setInstalledLoading(true);
    async function loadPage(batch: string[]) {
      const result = await api.projectsByIds(batch).catch(() => null);
      if (!req.isCurrent()) return;
      setRegistry(({ rows: previous, revision }) => {
        const next = new Map(previous);
        if (result) {
          for (const project of result.items) next.set(project.id, { ...previous.get(project.id), project });
          for (const id of result.missingIds) next.set(id, { ...previous.get(id), project: null });
        } else {
          for (const id of batch) next.set(id, { ...previous.get(id), failed: true });
        }
        return { rows: next, revision: result ? revision + 1 : revision };
      });
    }
    const pages: Promise<void>[] = [];
    const size = WORKSHOP_LIMITS.projectBatchMaxIds;
    for (let index = 0; index < ids.length; index += size) pages.push(loadPage(ids.slice(index, index + size)));
    void Promise.all(pages).then(() => {
      if (req.isCurrent()) setInstalledLoading(false);
    });
    return invalidate;
  }, [context?.connected, enabled, registryKey, installedReload, sessionGeneration, begin, invalidate]);
  const installedItems: InstalledItem[] = useMemo(() => {
    const cache = readAuthorTokenEstimateCache();
    return instances.map((instance) => {
      const { project, failed = false } = registry.get(instance.projectId) ?? {};
      return installedItem(instance, project, failed, cache);
    });
  }, [instances, registry]);
  const cacheEstimates = useEffectEvent(() => {
    // Only host data or a same-version online summary may update the cache.
    const updates = [];
    for (const { instance, project, versionState } of installedItems) {
      const estimate = hasUsableAuthorTokenEstimate(instance.authorTokenEstimate)
        ? instance.authorTokenEstimate
        : versionState === "current"
          ? project?.authorTokenEstimate
          : null;
      if (hasUsableAuthorTokenEstimate(estimate))
        updates.push({ projectId: instance.projectId, version: instance.version, estimate });
    }
    writeCachedAuthorTokenEstimates(updates);
  });
  useEffect(() => {
    // A failed metadata page must not replay earlier values over a newer download.
    void instances;
    void revision;
    cacheEstimates();
  }, [instances, revision]);
  const installedPending = installedItems.some((item) => item.project === undefined && !item.failed);
  const installedUpdateCount =
    installedPending || installedItems.some((item) => item.failed)
      ? null
      : installedItems.filter(installedFilters.updates).length;
  function reloadInstalledProjects(): void {
    checkRequested.current = true;
    setInstalledReload((value) => value + 1);
  }
  return {
    installedUpdateCount,
    installedItems,
    installedLoading: installedLoading || installedPending,
    reloadInstalledProjects,
  };
}
