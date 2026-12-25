import type { Suspect } from "./install-discovery-helpers.js";
import type { Identity, Snapshot } from "./install-model.js";

// Keep all evidence until the complete manifests have been parsed. Neither storage
// order nor worldbook order decides ownership when a UUID has competing claims.
export function collectRuleClaims({ records, character }: Snapshot) {
  const claims = new Map<string, Identity[]>();
  const conflicted = new Set<string>();
  function add(id: string, claim: Identity) {
    const previous = claims.get(id);
    if (previous) previous.push(claim);
    else claims.set(id, [claim]);
  }
  for (const [instanceId, record] of Object.entries(records)) {
    if (!character || record.instance.location.character !== character) continue;
    for (const [index, row] of record.baseline.regex.entries()) {
      if (row.id)
        add(row.id, {
          instanceId,
          projectId: record.instance.projectId,
          version: record.instance.version,
          key: String(row.extensions?.cw_entry_key ?? index),
          format: record.instance.source,
        });
    }
  }
  function resolve(id: string, suspect: Suspect): Identity | null | undefined {
    const owners = claims.get(id);
    const first = owners?.[0];
    if (!owners || !first) return undefined;
    // A local baseline uses positional keys. An old manifest can use a different
    // key for the same UUID, but must agree on project and version.
    const manifests = owners.filter((owner) => !owner.instanceId);
    if (
      owners.length - manifests.length <= 1 &&
      owners.every((owner) => owner.projectId === first.projectId && owner.version === first.version) &&
      manifests.every((owner) => owner.key === manifests[0]?.key)
    )
      return first;
    for (const owner of owners) if (owner.instanceId) conflicted.add(owner.instanceId);
    const projects = new Set(owners.map((owner) => owner.projectId));
    if (projects.size === 1) {
      const [onlyProject] = projects;
      suspect(`角色:${character} / ${id}`, "多份记录的正则归属冲突", {
        projectId: onlyProject,
        guidance: "同一作品存在多份冲突的旧安装记录，重新安装或更新该作品时可自动清理覆盖，也可在此手动核对。",
      });
    } else {
      suspect(`角色:${character} / ${id}`, "多份记录的正则归属冲突", {
        guidance: "多份不同作品的旧记录同时引用了这条正则。工坊会原样保留该正则，请核对后在酒馆「正则」面板手动处理。",
      });
    }
    return null;
  }
  return { add, resolve, conflicted, claims };
}
