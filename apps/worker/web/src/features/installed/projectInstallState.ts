import type { InstallInstance, InstallScan, ProjectSummary } from "@workshop/contracts";
import { hasPublishedUpdate, isInstalledVersionUnknown } from "./version-match";

export type InstallState =
  "notInstalled" | "upToDate" | "updateAvailable" | "localChanged" | "scanIncomplete" | "versionUnknown";

type ProjectVersion = Pick<ProjectSummary, "id" | "publishedVersionId" | "versionLabel">;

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
