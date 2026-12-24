import type { InstallInstance, InstallScan, ProjectSummary } from "@workshop/contracts";
import { hasPublishedUpdate, isInstalledVersionUnknown } from "./version-match";

export type InstallState =
  "notInstalled" | "upToDate" | "updateAvailable" | "localChanged" | "scanIncomplete" | "versionUnknown";

type ProjectVersion = Pick<ProjectSummary, "id" | "publishedVersionId" | "versionLabel">;
type ProjectInstallEntryTarget = Pick<ProjectSummary, "id" | "entries">;
export type InstallScanRegexScope = Pick<InstallScan, "instances" | "scope">;

/** Whether the detail install card should show the install / "安装到新位置" button. */
export function canInstallToNewLocation(
  project: ProjectInstallEntryTarget,
  installState: InstallState,
  scan: InstallScanRegexScope | null | undefined,
): boolean {
  if (installState === "notInstalled") return true;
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
export function createInstallationStateLookup(scan: Pick<InstallScan, "instances" | "failures"> | null | undefined) {
  const byProject = new Map<string, InstallInstance[]>();
  for (const instance of scan?.instances ?? []) {
    const group = byProject.get(instance.projectId);
    if (group) group.push(instance);
    else byProject.set(instance.projectId, [instance]);
  }
  const incomplete = Boolean(scan?.failures.length);
  return (project: ProjectVersion): InstallState => {
    const instances = byProject.get(project.id);
    if (!instances) return "notInstalled";
    if (instances.some((instance) => hasPublishedUpdate(instance, project))) return "updateAvailable";
    if (instances.some((instance) => instance.state === "localChanged")) return "localChanged";
    if (instances.some(isInstalledVersionUnknown)) return "versionUnknown";
    if (incomplete || instances.some((instance) => instance.state === "baselineUnknown")) return "scanIncomplete";
    return "upToDate";
  };
}
