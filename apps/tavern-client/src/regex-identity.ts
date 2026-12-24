import type { InstallIntent } from "@workshop/contracts/install";
import type { Discovery, Group, Identity, InstallHost, RecordSet, Row, Snapshot } from "./install-model.js";
import { identity, regexIdentity, stable, unversionedRegexProject } from "./install-model.js";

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
  const { id, script_name, ...fields } = row;
  return stable(fields);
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

function hasExistingProjectRegex(snapshot: Snapshot, found: Discovery, projectId: string): boolean {
  for (const row of snapshot.regex) {
    if (ruleIdentity(row.id, "")?.projectId === projectId) return true;
    try {
      if (regexIdentity(row)?.projectId === projectId) return true;
    } catch {
      if (unversionedRegexProject(row) === projectId) return true;
    }
  }
  for (const group of found.groups.values()) {
    if (
      group.instance.projectId === projectId &&
      group.regex.length > 0 &&
      (!group.instance.location.character || group.instance.location.character === snapshot.character)
    ) {
      return true;
    }
  }
  return false;
}

function matchedRules(previous: Row[], record: RecordSet | undefined, incoming: Row[], keys: string[]) {
  const matches = new Map<string, Row>();
  const unkeyed: Row[] = [];
  for (const row of previous) {
    const legacyKey = row.id && record?.regexRuleKeys?.[row.id];
    const key = ruleIdentity(row.id, "")?.key ?? legacyKey;
    if (key) {
      if (matches.has(key)) throw new Error("角色卡上的工坊正则编号重复，请重新扫描");
      matches.set(key, row);
    } else if (row.id && record && !record.pending && record.instance.state !== "baselineUnknown") unkeyed.push(row);
  }
  if (unkeyed.length) {
    const old = uniqueBehaviors(unkeyed);
    const next = uniqueBehaviors(incoming);
    const baseline = new Map(record?.baseline.regex.map((row) => [row.id, row]));
    incoming.forEach((row, i) => {
      const signature = regexBehavior(row);
      const prior = old.get(signature);
      if (!prior || !next.get(signature) || matches.has(keys[i]!)) return;
      if (stable(baseline.get(prior.id)) === stable(prior)) matches.set(keys[i]!, prior);
    });
  }
  return matches;
}

export function planRuleIds(
  host: InstallHost,
  snapshot: Snapshot,
  found: Discovery,
  intent: InstallIntent,
  old: Group | null | undefined,
  rows: Row[],
): { rows: Row[]; regexRuleKeys?: Record<string, string> } {
  if (intent.action === "uninstall") return { rows };
  const keys = intent.project?.regexKeys;
  const previous = old?.regex ?? [];
  const record = old ? snapshot.records[old.instance.instanceId] : undefined;
  // A surviving entry can veto a duplicate, but cannot authorize editing the card by itself.
  if (rows.length && old?.book.length && !previous.length) {
    const copies = new Set(old.book.map((row) => identity(row)?.regexCopy));
    if (
      snapshot.regex.some((row) => {
        const id = ruleIdentity(row.id, "");
        return id?.projectId === old.instance.projectId && id.regexCopy && copies.has(id.regexCopy);
      })
    )
      throw new Error(
        "正文引用的正则仍在角色卡上，但无法核实世界书索引。请从备份恢复索引后重新扫描，或先卸载书中这份作品，再核对独立正则后重装。",
      );
  }
  const projectId = intent.project?.id;
  if (!previous.length && rows.length > 0 && projectId && hasExistingProjectRegex(snapshot, found, projectId))
    throw new Error("当前角色卡已安装此作品的正则，请先核对并更新原安装");
  if (keys === undefined) {
    if (rows.length && (record?.regexRuleKeys || previous.some((row) => ruleIdentity(row.id, ""))))
      throw new Error("缺少工坊正则编号，请刷新工坊后重新获取作品");
    const existing = matchedRules(
      previous,
      record,
      rows,
      rows.map((_, i) => String(i)),
    );
    return { rows: rows.map((row, i) => ({ ...row, id: existing.get(String(i))?.id ?? host.uuid() })) };
  }
  if (
    !rows.length ||
    !Array.isArray(keys) ||
    keys.length !== rows.length ||
    keys.some((key) => typeof key !== "string" || !token.test(key)) ||
    new Set(keys).size !== rows.length
  )
    throw new Error("作品正则编号不完整或重复，请重新获取作品");
  const keyedProjectId = intent.project!.id;
  const matches = matchedRules(previous, record, rows, keys);
  const copies = new Set(
    previous.flatMap((row) => {
      const match = row.id && encoded.exec(row.id);
      return match ? [match[2]!] : [];
    }),
  );
  if (copies.size > 1) throw new Error("工坊正则来自不同安装，请重新扫描");
  const copyId = copies.values().next().value ?? old?.regexCopy ?? host.uuid().replace(/-/g, "");
  // A card-only pair has no book index. Mark the relationship on the rules
  // without changing the opening schema or replacing a retained preset ID.
  const paired = old
    ? Boolean(old.startSlot && !old.instance.location.worldbook)
    : Boolean(intent.files?.start && !intent.files.worldbook && !intent.bindWorldbook);
  const prefix = paired ? "cw2s" : "cw2";
  const occupied = new Set(snapshot.regex.map((row) => row.id));
  const legacyKeys: [string, string][] = [];
  const planned = rows.map((row, i) => {
    const key = keys[i]!;
    const prior = matches.get(key);
    if (prior?.id) {
      if (!encoded.test(prior.id)) legacyKeys.push([prior.id, key]);
      return { ...row, id: prior.id, enabled: prior.enabled };
    }
    const id = `${prefix}_${keyedProjectId}_${copyId}_${key}`;
    if (!encoded.test(id) || occupied.has(id)) throw new Error("无法分配唯一工坊正则编号");
    return { ...row, id };
  });
  return {
    rows: mergeRules(previous, previous, planned),
    ...(legacyKeys.length ? { regexRuleKeys: Object.fromEntries(legacyKeys) } : {}),
  };
}

export function standaloneRegexTarget(
  snapshot: Snapshot,
  intent: InstallIntent,
  old: Group | null | undefined,
  rows: Row[],
) {
  const character = snapshot.character;
  if (
    !character ||
    intent.action === "migrate" ||
    intent.files?.worldbook ||
    intent.bindWorldbook ||
    old?.instance.location.worldbook ||
    (old && snapshot.records[old.instance.instanceId])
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
  if (old && old.instance.instanceId !== identity.instanceId) return null;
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
      if (replacement) merged.push(...(insertions.get(row.id) ?? []), replacement);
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
  if (touched.some((row) => ids.has(row.id!))) throw new Error("角色正则与全局正则编号重复，请先核对");
}
