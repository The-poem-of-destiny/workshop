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
    for (const project of new Set(owners.map((owner) => owner.projectId))) {
      suspect(`角色:${character} / ${id}`, "多份记录的正则归属冲突", {
        regexProject: project,
        guidance: "请核对当前角色的旧安装记录和世界书正则清单。工坊会保留这条正则。",
      });
    }
    return null;
  }
  return { add, resolve, conflicted };
}
