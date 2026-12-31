import type { InstallInstance, InstallScan, ProjectSummary } from "@workshop/contracts";
import { hasPublishedUpdate, isInstalledVersionUnknown } from "./version-match";

export type InstallState =
  | "notInstalled"
  | "upToDate"
  | "updateAvailable"
  | "localChanged"
  | "comparisonUnknown"
  | "scanIncomplete"
  | "needsRepair"
  | "versionUnknown";

export function installBadgeState(state: InstallState) {
  if (state === "versionUnknown" || state === "comparisonUnknown") return "upToDate";
  if (state === "upToDate" || state === "updateAvailable" || state === "localChanged") return state;
  return null;
}

type ProjectVersion = Pick<ProjectSummary, "id" | "publishedVersionId" | "versionLabel">;
type ProjectInstallEntryTarget = Pick<ProjectSummary, "id" | "entries">;
export type InstallScanRegexScope = Pick<InstallScan, "instances" | "scope"> & Partial<Pick<InstallScan, "ambiguous">>;

/** Whether the detail install card should show the install / "安装到新位置" button. */
export function canInstallToNewLocation(
  project: ProjectInstallEntryTarget,
  installState: InstallState,
  scan: InstallScanRegexScope | null | undefined,
): boolean {
  if (installState === "notInstalled") return true;
  if (installState === "needsRepair") return false;
  if (project.entries.worldbook === 0) return false;
  const hasCurrentCardRegex =
    scan?.instances.some(
      (instance) =>
        instance.projectId === project.id &&
        instance.regexCount > 0 &&
        (!scan.scope.character || instance.location.character === scan.scope.character),
    ) ?? false;
  return !hasCurrentCardRegex;
}

// Index one host scan. Published versions can change independently on a catalogue refresh.
export function createInstallationStateLookup(
  scan: (Pick<InstallScan, "instances" | "failures"> & Partial<Pick<InstallScan, "ambiguous">>) | null | undefined,
) {
  const byProject = new Map<string, InstallInstance[]>();
  for (const instance of scan?.instances ?? []) {
    const group = byProject.get(instance.projectId);
    if (group) group.push(instance);
    else byProject.set(instance.projectId, [instance]);
  }
  const ambiguousProjects = new Set<string>();
  for (const item of scan?.ambiguous ?? []) {
    if (item.projectId) ambiguousProjects.add(item.projectId);
  }
  const incomplete = Boolean(scan?.failures.length);
  return (project: ProjectVersion): InstallState => {
    const instances = byProject.get(project.id);
    const hasAmbiguous = ambiguousProjects.has(project.id);
    if (!instances) return hasAmbiguous ? "needsRepair" : "notInstalled";
    if (hasAmbiguous) return "needsRepair";
    if (instances.some((instance) => hasPublishedUpdate(instance, project))) return "updateAvailable";
    if (instances.some((instance) => instance.state === "localChanged")) return "localChanged";
    if (instances.some(isInstalledVersionUnknown)) return "versionUnknown";
    if (incomplete) return "scanIncomplete";
    if (instances.some((instance) => instance.state === "baselineUnknown")) return "comparisonUnknown";
    return "upToDate";
  };
}
