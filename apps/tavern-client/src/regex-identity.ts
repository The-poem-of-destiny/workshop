import type { InstallIntent } from "@workshop/contracts/install";
import { projectRegex } from "./host-projection.js";
import type { Discovery, Group, Identity, InstallHost, RecordSet, Row, Snapshot } from "./install-model.js";
import { REGEX_RECORD, stable } from "./install-model.js";

// The helper retains a rule's ID but drops custom fields. Keep changing version
// information out of the ID so presets keep referring to the same rule.
const token = /^[0-9a-f]{32}$/;
const encoded = /^cw2s?_([A-Za-z0-9_-]{1,128})_([0-9a-f]{32})_([0-9a-f]{32})$/;
export function ruleIdentity(id: string | undefined, character: string): Identity | undefined {
  const match = id && encoded.exec(id);
  if (!match) return;
  const [, projectId, copyId, key] = match;
  return {
    projectId: projectId!,
    ...(id?.startsWith("cw2s_") ? { startSlot: "cw:" + projectId } : {}),
    regexCopy: copyId,
    key: key!,
    version: "unknown",
    format: "native",
    instanceId: `unrecorded:${projectId}:regex:${copyId}:${encodeURIComponent(character)}`,
  };
}

export function regexBehavior(row: Row) {
  const projected = projectRegex(row);
  const { id: _id, script_name: _scriptName, ...fields } = projected;
  return stable(fields);
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Deterministic 32-hex fallback keys for legacy-migrated releases whose `regexKeys`
 * was omitted (`undefined`). Guarantees trackable `cw2_` IDs without random UUID orphaning.
 */
export function synthesizeFallbackRegexKeys(rows: readonly Row[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const sig = regexBehavior(row);
    const occurrence = seen.get(sig) ?? 0;
    seen.set(sig, occurrence + 1);
    const material = `${sig}#${occurrence}`;
    return (
      fnv1a32(material, 0x811c9dc5) +
      fnv1a32(`1:${material}`, 0x9e3779b1) +
      fnv1a32(`2:${material}`, 0x85ebca6b) +
      fnv1a32(`3:${material}`, 0xc2b2ae35)
    );
  });
}

// Only an unambiguous, unmodified legacy rule may keep its original UUID.
// A name or an author-supplied ID is never proof of a match.
function uniqueBehaviors(rows: Row[]) {
  const lookup = new Map<string, Row | null>();
  for (const row of rows) {
    const key = regexBehavior(row);
    lookup.set(key, lookup.has(key) ? null : row);
  }
  return lookup;
}

function matchedRules(
  previous: Row[],
  record: RecordSet | undefined,
  incoming: Row[],
  keys: string[],
  allowBehaviorFallback: boolean,
) {
  const matches = new Map<string, Row>();
  const duplicateKeys = new Set<string>();
  const unkeyed: Row[] = [];
  for (const row of previous) {
    if (String(row.replace_string ?? "").startsWith(REGEX_RECORD)) continue;
    const legacyKey = row.id && record?.regexRuleKeys?.[row.id];
    const key = ruleIdentity(row.id, "")?.key ?? legacyKey;
    if (key) {
      if (duplicateKeys.has(key)) continue;
      if (matches.has(key)) {
        matches.delete(key);
        duplicateKeys.add(key);
        continue;
      }
      matches.set(key, row);
    } else if (
      row.id &&
      (allowBehaviorFallback || (record && !record.pending && record.instance.state !== "baselineUnknown"))
    ) {
      unkeyed.push(row);
    }
  }
  const behaviorPool = allowBehaviorFallback
    ? [...unkeyed, ...previous.filter((r) => !String(r.replace_string ?? "").startsWith(REGEX_RECORD))]
    : unkeyed;
  if (behaviorPool.length) {
    const old = uniqueBehaviors(behaviorPool);
    const next = uniqueBehaviors(incoming);
    const baseline = new Map(record?.baseline.regex.map((row) => [row.id, row]));
    incoming.forEach((row, i) => {
      const signature = regexBehavior(row);
      const prior = old.get(signature);
      if (!prior || !next.get(signature) || matches.has(keys[i]!)) return;
      if (allowBehaviorFallback || stable(baseline.get(prior.id)) === stable(prior)) {
        matches.set(keys[i]!, prior);
      }
    });
  }
  return matches;
}

export interface PlanRuleIdsOptions {
  previousRows?: Row[];
  ownedPreviousRows?: Row[];
  reusableCopyId?: string;
  peerCopyId?: string;
  forceFreshCopy?: boolean;
}

function normalizeCopyId(raw: string, attempt: number): string {
  const stripped = raw.replace(/-/g, "").toLowerCase();
  if (token.test(stripped)) return stripped;
  const material = `${raw}#${attempt}`;
  return (
    fnv1a32(material, 0x811c9dc5) +
    fnv1a32(`1:${material}`, 0x9e3779b1) +
    fnv1a32(`2:${material}`, 0x85ebca6b) +
    fnv1a32(`3:${material}`, 0xc2b2ae35)
  );
}

// A book gaining rules may share an identical book-backed release, never
// append to another copy or adopt a standalone rule with the same key.
function matchingPeerRules(snapshot: Snapshot, intent: InstallIntent, rows: Row[], copyId?: string) {
  const keys = intent.project?.regexKeys;
  if (!copyId || !keys || !intent.files?.worldbook) return;
  const peer = snapshot.regex.filter((row) => {
    const id = ruleIdentity(row.id, "");
    return id?.projectId === intent.project?.id && id?.regexCopy === copyId;
  });
  if (peer.length !== rows.length) return;
  const exact = peer.every((row, i) => {
    const id = `cw2_${intent.project!.id}_${copyId}_${keys[i]}`;
    const incoming = rows[i]!;
    return (
      !snapshot.globalRegexIds?.includes(id) &&
      stable(projectRegex(row)) === stable(projectRegex({ ...incoming, id })) &&
      (incoming.substitute_regex === undefined || incoming.substitute_regex === snapshot.regexSubstitutions?.[id])
    );
  });
  return exact ? peer : undefined;
}

function reservedRuleIds(snapshot: Snapshot, previous: Row[], projectId: string) {
  const removed = new Set(previous.map(stable));
  const occupied = new Set(snapshot.globalRegexIds ?? []);
  const occupiedCopies = new Set<string>();
  const idCounts = new Map<string, number>();
  for (const row of snapshot.regex) {
    if (!row.id) continue;
    idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1);
    if (removed.has(stable(row))) continue;
    occupied.add(row.id);
    const id = ruleIdentity(row.id, "");
    if (id?.projectId === projectId && id.regexCopy) occupiedCopies.add(id.regexCopy);
  }
  return { occupied, occupiedCopies, idCounts };
}

export function planRuleIds(
  allocate: () => string,
  snapshot: Snapshot,
  _found: Discovery,
  intent: InstallIntent,
  old: Group | null | undefined,
  rows: Row[],
  options: PlanRuleIdsOptions = {},
): { rows: Row[]; regexRuleKeys?: Record<string, string>; omittedKeysAnomaly?: boolean; shared?: boolean } {
  if (intent.action === "uninstall" || !rows.length) return { rows };
  const providedKeys = intent.project?.regexKeys;
  const previous = options.previousRows ?? old?.regex ?? [];
  const ownedPrevious = options.ownedPreviousRows ?? previous;
  const record = old ? snapshot.records[old.instance.instanceId] : undefined;

  // Present-but-malformed regexKeys is a Floor (2b) corrupted-package hard-block.
  if (providedKeys !== undefined) {
    if (
      !Array.isArray(providedKeys) ||
      providedKeys.length !== rows.length ||
      providedKeys.some((key) => typeof key !== "string" || !token.test(key)) ||
      new Set(providedKeys).size !== rows.length
    ) {
      throw new Error("作品正则数据不完整，请刷新页面重试；若多次失败请联系作者重新发布");
    }
  }

  const omittedKeys = providedKeys === undefined;
  const keys = omittedKeys ? synthesizeFallbackRegexKeys(rows) : providedKeys;
  const hadPriorKeyedRules = Boolean(
    record?.regexRuleKeys || previous.some((row) => Boolean(ruleIdentity(row.id, ""))),
  );
  const omittedKeysAnomaly = omittedKeys && hadPriorKeyedRules;

  const keyedProjectId = intent.project!.id;
  const matches = matchedRules(ownedPrevious, record, rows, keys, omittedKeys);

  const peer = !previous.length && !old?.regex.length && matchingPeerRules(snapshot, intent, rows, options.peerCopyId);
  if (peer) return { rows: peer, shared: true };
  const { occupied, occupiedCopies, idCounts } = reservedRuleIds(snapshot, previous, keyedProjectId);

  const paired = old
    ? Boolean(old.startSlot && !old.instance.location.worldbook)
    : Boolean(intent.files?.start && !intent.files.worldbook && !intent.bindWorldbook);
  const prefix = paired ? "cw2s" : "cw2";

  const candidateCopyId =
    options.forceFreshCopy || (omittedKeysAnomaly && !old?.regexCopy)
      ? undefined
      : (options.reusableCopyId ?? old?.regexCopy);

  const hasCollisionForCopy = (cid: string) =>
    occupiedCopies.has(cid) ||
    keys.some((key) => {
      const id = `${prefix}_${keyedProjectId}_${cid}_${key}`;
      return !encoded.test(id) || occupied.has(id);
    });

  let copyId =
    candidateCopyId && !hasCollisionForCopy(candidateCopyId) ? candidateCopyId : normalizeCopyId(allocate(), 0);
  for (let attempt = 1; attempt <= 16 && hasCollisionForCopy(copyId); attempt += 1) {
    copyId = normalizeCopyId(allocate(), attempt);
  }
  if (hasCollisionForCopy(copyId)) {
    throw new Error("无法分配唯一工坊正则编号");
  }

  const legacyKeys: [string, string][] = [];
  const usedIds = new Set<string>();
  const planned = rows.map((row, i) => {
    const key = keys[i]!;
    const prior = matches.get(key);
    const priorSafeToReuse = Boolean(
      prior?.id &&
        !options.forceFreshCopy &&
        !omittedKeys &&
        !occupied.has(prior.id) &&
        !usedIds.has(prior.id) &&
        (idCounts.get(prior.id) ?? 0) <= 1 &&
        !prior.id.startsWith("creative_workshop:") &&
        !String(prior.replace_string ?? "").startsWith(REGEX_RECORD),
    );
    if (priorSafeToReuse && prior?.id) {
      const nativePrior = ruleIdentity(prior.id, "");
      if (nativePrior) {
        if (nativePrior.regexCopy === copyId && Boolean(nativePrior.startSlot) === paired) {
          usedIds.add(prior.id);
          return { ...row, id: prior.id, enabled: prior.enabled };
        }
      } else {
        legacyKeys.push([prior.id, key]);
        usedIds.add(prior.id);
        return { ...row, id: prior.id, enabled: prior.enabled };
      }
    }
    const id = `${prefix}_${keyedProjectId}_${copyId}_${key}`;
    if (!encoded.test(id) || occupied.has(id) || usedIds.has(id)) throw new Error("无法分配唯一工坊正则编号");
    usedIds.add(id);
    const preservedEnabled =
      prior && (idCounts.get(String(prior.id ?? "")) ?? 0) <= 1 && !omittedKeysAnomaly ? prior.enabled : row.enabled;
    return { ...row, id, enabled: preservedEnabled };
  });

  return {
    rows: mergeRules(previous, previous, planned),
    ...(legacyKeys.length ? { regexRuleKeys: Object.fromEntries(legacyKeys) } : {}),
    ...(omittedKeysAnomaly ? { omittedKeysAnomaly: true } : {}),
  };
}

export function standaloneRegexTarget(
  snapshot: Snapshot,
  intent: InstallIntent,
  old: Group | null | undefined,
  rows: Row[],
  cleanupRecordIds: ReadonlySet<string> = new Set(),
) {
  const character = snapshot.character;
  if (
    !character ||
    intent.action === "migrate" ||
    intent.files?.worldbook ||
    intent.bindWorldbook ||
    old?.instance.location.worldbook ||
    (old && snapshot.records[old.instance.instanceId] && !cleanupRecordIds.has(old.instance.instanceId))
  )
    return null;
  const owned = intent.action === "uninstall" ? old?.regex : rows;
  const identity = ruleIdentity(owned?.[0]?.id, character);
  if (!identity || !owned?.every((row) => ruleIdentity(row.id, character)?.instanceId === identity.instanceId))
    return null;
  if (
    (intent.files?.start || old?.start) &&
    (!identity.startSlot || !owned.every((row) => ruleIdentity(row.id, character)?.startSlot === identity.startSlot))
  )
    return null;
  return identity.instanceId ?? null;
}

// Keep surviving rules in place. Insert additions before their next surviving dependency.
export function mergeRules(current: Row[], previous: Row[], next: Row[]) {
  const owned = new Set(previous.map((row) => stable(row)));
  const ids = new Set(previous.map((row) => row.id));
  const replacements = new Map(next.map((row) => [row.id, row]));
  const insertions = new Map<string | undefined, Row[]>();
  let pending: Row[] = [];
  for (const row of next) {
    if (!ids.has(row.id)) pending.push(row);
    else if (pending.length) {
      insertions.set(row.id, pending);
      pending = [];
    }
  }
  const merged: Row[] = [];
  for (const row of current) {
    if (!owned.has(stable(row))) merged.push(row);
    else {
      const replacement = replacements.get(row.id);
      if (replacement) {
        replacements.delete(row.id);
        merged.push(...(insertions.get(row.id) ?? []), replacement);
      }
    }
  }
  return merged.concat(pending);
}

export function globalRuleIds(host: InstallHost): string[] | null {
  try {
    return host.globalRegexIds?.().slice().sort() ?? [];
  } catch {
    return null;
  }
}

export function verifyRuleScope(host: InstallHost, previous: Row[], next: Row[], snapshot?: Snapshot) {
  const touched = [...previous, ...next].filter((row) => row.id);
  if (!touched.length) return;
  const global = snapshot ? snapshot.globalRegexIds : globalRuleIds(host);
  if (!global) return;
  const ids = new Set(global);
  if (touched.some((row) => ids.has(row.id!))) throw new Error("角色正则与全局正则状态已变化，请重新预览");
}
