import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, getSessionGeneration, type ProjectSummary, subscribeSessionChange } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { type ReleaseRefresh, recoveredRelease } from "../projects/usePublishedDetail";
import type { InstalledItem } from "./Installed";
import { readTokenEstimateCache, resolveInstanceTokenEstimates, writeCachedTokenEstimates } from "./tokenEstimateCache";
import type { HostContext } from "./useHostConnection";
import { hasPublishedUpdate } from "./version-match";

const EMPTY_INSTANCES: InstalledItem["instance"][] = [];

type InstalledProjectsOptions = HostContext | null;
export function useInstalledProjects(
  context: InstalledProjectsOptions,
  enabled: boolean,
  refresh?: ReadonlyMap<string, ReleaseRefresh>,
) {
  const [readAt, setReadAt] = useState(0);
  const [installedProjects, setInstalledProjects] = useState<Record<string, ProjectSummary | null | undefined>>({});
  const [installedFailed, setInstalledFailed] = useState<Record<string, true>>({});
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
    if (!context?.connected) {
      invalidate();
      setInstalledProjects({});
      setInstalledFailed({});
      setInstalledLoading(false);
      return;
    }
    if (!enabled && !checkRequested.current) {
      setInstalledLoading(false);
      return;
    }
    const ids = JSON.parse(registryKey) as string[];
    if (ids.length === 0) {
      invalidate();
      setInstalledProjects({});
      setInstalledFailed({});
      setInstalledLoading(false);
      return;
    }
    checkRequested.current = false;
    const req = begin();
    setReadAt(Date.now());
    setInstalledLoading(true);
    setInstalledProjects({});
    setInstalledFailed({});
    const batches: string[][] = [];
    for (let index = 0; index < ids.length; index += 50) batches.push(ids.slice(index, index + 50));
    void Promise.all(
      batches.map(async (batch) => {
        try {
          const result = await api.projectsByIds(batch);
          if (!req.isCurrent()) return;
          setInstalledProjects((previous) => ({
            ...previous,
            ...Object.fromEntries(result.items.map((project) => [project.id, project])),
            ...Object.fromEntries(result.missingIds.map((id) => [id, null])),
          }));
        } catch {
          if (!req.isCurrent()) return;
          setInstalledFailed((previous) => ({
            ...previous,
            ...Object.fromEntries(batch.map((id) => [id, true as const])),
          }));
        }
      }),
    ).then(() => {
      if (!req.isCurrent()) return;
      setInstalledLoading(false);
    });
    return invalidate;
  }, [context?.connected, enabled, registryKey, installedReload, sessionGeneration, begin, invalidate]);
  const installedItems: InstalledItem[] = useMemo(() => {
    const cache = readTokenEstimateCache();
    return instances.map((instance) => {
      const snapshot = installedProjects[instance.projectId];
      const project = snapshot && recoveredRelease(snapshot, refresh?.get(instance.projectId), readAt);
      return {
        instance,
        project,
        failed: Boolean(installedFailed[instance.projectId] || (snapshot && !project)),
        ...resolveInstanceTokenEstimates(instance, project, cache),
      };
    });
  }, [instances, installedProjects, installedFailed, refresh, readAt]);
  useEffect(() => {
    const updates = installedItems.flatMap(({ instance, project, authorTokenEstimate, aiTokenEstimate }) => {
      if (project?.publishedVersionId !== instance.version) return [];
      return [
        {
          projectId: instance.projectId,
          version: instance.version,
          authorTokenEstimate: project.authorTokenEstimate === undefined ? undefined : authorTokenEstimate,
          aiTokenEstimate: project.aiTokenEstimate === undefined ? undefined : aiTokenEstimate,
        },
      ];
    });
    writeCachedTokenEstimates(updates);
  }, [installedItems]);
  const installedPending = installedItems.some((item) => item.project === undefined && !item.failed);
  const installedUpdateCount =
    installedPending || installedItems.some((item) => item.failed)
      ? null
      : installedItems.filter((item) => hasPublishedUpdate(item.instance, item.project)).length;
  function reloadInstalledProjects(): void {
    checkRequested.current = true;
    setInstalledReload((value) => value + 1);
  }
  return {
    registryKey,
    installedUpdateCount,
    installedItems,
    installedLoading,
    installedPending,
    reloadInstalledProjects,
  };
}
