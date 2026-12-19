import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, getSessionGeneration, type ProjectSummary, subscribeSessionChange } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import {
  hasUsableAuthorTokenEstimate,
  readAuthorTokenEstimateCache,
  resolveInstanceAuthorTokenEstimate,
  writeCachedAuthorTokenEstimates,
} from "./authorTokenEstimateCache";
import type { InstalledItem } from "./Installed";
import type { HostContext } from "./useHostConnection";
import { hasPublishedUpdate, isInstalledVersionCurrent } from "./version-match";

const EMPTY_INSTANCES: InstalledItem["instance"][] = [];

type InstalledProjectsOptions = HostContext | null;
export function useInstalledProjects(context: InstalledProjectsOptions, enabled: boolean) {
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
    const cache = readAuthorTokenEstimateCache();
    return instances.map((instance) => {
      const project = installedProjects[instance.projectId];
      return {
        instance,
        project,
        failed: Boolean(installedFailed[instance.projectId]),
        authorTokenEstimate: resolveInstanceAuthorTokenEstimate(instance, project, cache),
      };
    });
  }, [instances, installedProjects, installedFailed]);
  useEffect(() => {
    const updates: Array<{
      projectId: string;
      version: string;
      estimate: InstalledItem["authorTokenEstimate"];
    }> = [];
    for (const instance of instances) {
      if (hasUsableAuthorTokenEstimate(instance.authorTokenEstimate)) {
        updates.push({
          projectId: instance.projectId,
          version: instance.version,
          estimate: instance.authorTokenEstimate,
        });
        continue;
      }
      const project = installedProjects[instance.projectId];
      if (
        project &&
        isInstalledVersionCurrent(instance, project) &&
        hasUsableAuthorTokenEstimate(project.authorTokenEstimate)
      ) {
        updates.push({
          projectId: instance.projectId,
          version: instance.version,
          estimate: project.authorTokenEstimate,
        });
      }
    }
    writeCachedAuthorTokenEstimates(updates);
  }, [instances, installedProjects]);
  const installedPending = installedItems.some((item) => item.project === undefined && !item.failed);
  const installedUpdateCount =
    installedPending || Object.keys(installedFailed).length > 0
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
