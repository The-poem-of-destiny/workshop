import { useLayoutEffect, useRef, useState } from "react";
import { api, formatUserErrorDetail, type MeResponse, type ProjectSummary, type ReportError } from "../../api";
import { canHideProject, resolveProjectRowVersion } from "./hideProject";

export function useHideProject(
  me: MeResponse["user"] | null,
  accountIsCurrent: (() => boolean) | undefined,
  setError: ReportError,
  onHidden: (project: ProjectSummary) => void,
) {
  const [target, setTarget] = useState<ProjectSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<symbol | null>(null);

  // A pending version lookup must never trigger a write for another account.
  // biome-ignore lint/correctness/useExhaustiveDependencies: account and role changes invalidate the entire operation.
  useLayoutEffect(() => {
    setTarget(null);
    setBusy(false);
    return () => {
      active.current = null;
    };
  }, [me?.id, me?.role]);

  async function confirm() {
    if (!accountIsCurrent || !me || !target || active.current || !canHideProject(target, me)) return;
    const operation = Symbol();
    active.current = operation;
    const current = () => active.current === operation && accountIsCurrent();
    setBusy(true);
    setError(null);
    try {
      const version = await resolveProjectRowVersion(target, me, current);
      if (version === null || !current()) return;
      await api.setVisibility(target.id, version, "private");
      if (!current()) return;
      setTarget(null);
      onHidden(target);
    } catch (reason) {
      if (current()) setError(formatUserErrorDetail(reason));
    } finally {
      if (active.current === operation) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return {
    target,
    busy,
    confirm,
    request(project: ProjectSummary) {
      if (!active.current && canHideProject(project, me)) setTarget(project);
    },
    cancel() {
      if (!active.current) setTarget(null);
    },
  };
}
