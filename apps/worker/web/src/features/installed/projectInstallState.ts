import type { InstallInstance, InstallScan, ProjectSummary } from "@workshop/contracts";
import { installedVersionState } from "./version-match";

export type InstallState =
  | "notInstalled"
  | "upToDate"
  | "updateAvailable"
  | "localChanged"
  | "scanIncomplete"
  | "needsRepair"
  | "versionUnknown";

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
  const empty: readonly InstallInstance[] = [];
  const copiesFor = (id: string) => byProject.get(id) ?? empty;
  function installationState(project: ProjectVersion): InstallState {
    if (ambiguousProjects.has(project.id)) return "needsRepair";
    const instances = copiesFor(project.id);
    if (!instances.length) return "notInstalled";
    let state: InstallState = incomplete ? "scanIncomplete" : "upToDate";
    for (const instance of instances) {
      const version = installedVersionState(instance, project);
      if (version === "update") return "updateAvailable";
      if (instance.state === "localChanged") state = "localChanged";
      else if (version === "unknown" && state !== "localChanged") state = "versionUnknown";
      else if (instance.state === "baselineUnknown" && state === "upToDate") state = "scanIncomplete";
    }
    return state;
  }
  return { installationState, copiesFor };
}
