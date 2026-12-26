import {
  type DestinedMeta,
  type DestinedMetaConflict,
  type DestinedMetaDependency,
  matchesRegexRelationTarget,
  matchesWorldbookRelationTarget,
  resolveSourcedRelations,
} from "./destined-meta.js";

export type ConflictSource = "destined_meta" | "legacy_title" | "requirements" | "heuristic";
export type ConflictMode = "conflict" | "override" | "dependency" | "heuristic";
export type ConflictTargetKind = "worldbook" | "regex";
export type ConflictScope = "worldbook" | "character_regex" | "global_regex";

type InstallPreviewRisks = {
  conflictPlan?: readonly { status: string }[];
  anomalies?: readonly { summary: string }[];
  notices?: readonly { message: string }[];
};

export function requiresManualConflictReview(preview: InstallPreviewRisks): boolean {
  return Boolean(preview.conflictPlan?.some((item) => item.status === "will_disable" || item.status === "unmatched"));
}

// Older pages only display and skip batch writes for warnings. New pages
// recognize these exact mirrors and handle the structured risks separately.
export function legacyInstallWarnings(preview: InstallPreviewRisks): Set<string> {
  const warnings = new Set<string>();
  for (const notice of preview.notices ?? []) warnings.add(notice.message.trim());
  for (const anomaly of preview.anomalies ?? []) warnings.add(anomaly.summary.trim());
  if (requiresManualConflictReview(preview)) {
    warnings.add("有冲突条目需要核对。若页面未提供选择，安装后原条目仍会保留，请手动检查。");
  }
  return warnings;
}

export interface ConflictIncomingWorldbookEntry {
  name: string;
  destinedMeta?: DestinedMeta | null;
  keys?: string[];
  positionType?: string;
  order?: number;
  enabled?: boolean;
}

export interface ConflictIncomingRegex {
  id?: string;
  scriptName: string;
  findRegex: string;
  source?: string[];
  destination?: string[];
  enabled?: boolean;
}

export type ConflictRequirementTarget =
  | { kind: "project"; projectId: string; versionConstraint?: string }
  | { kind: "original-entry"; entryKind: "worldbook" | "regex"; key: string; name?: string }
  | { kind: "external"; text: string };

export interface ConflictProjectRequirements {
  dependencies?: readonly ConflictRequirementTarget[];
  conflicts?: readonly { target: ConflictRequirementTarget; mode: "conflict" | "override" }[];
}

export interface HostWorldbookEntryForConflict {
  bookName: string;
  uid: number;
  name: string;
  enabled: boolean;
  workshopProjectId?: string | null;
  destinedMeta?: DestinedMeta | null;
}

export interface HostRegexForConflict {
  id: string;
  scriptName: string;
  enabled: boolean;
  findRegex: string;
  source?: string[];
  destination?: string[];
  workshopProjectId?: string | null;
}

export interface ConflictDetectionInput {
  incomingProjectId?: string | null;
  incomingWorldbookEntries?: readonly ConflictIncomingWorldbookEntry[];
  incomingRegexes?: readonly ConflictIncomingRegex[];
  requirements?: ConflictProjectRequirements | null;
  hostWorldbookEntries?: readonly HostWorldbookEntryForConflict[];
  hostCharacterRegexes?: readonly HostRegexForConflict[];
  hostGlobalRegexes?: readonly HostRegexForConflict[];
  installedProjectIds?: readonly string[];
}

export interface ConflictMatchItem {
  id: string;
  source: ConflictSource;
  mode: ConflictMode;
  targetKind: ConflictTargetKind;
  scope: ConflictScope;
  defaultChecked: boolean;
  canAutoDisable: boolean;
  targetEnabled?: boolean;
  reason: string;
  sourceEntryName?: string;
  bookName?: string;
  uid?: number;
  entryName?: string;
  regexId?: string;
  regexName?: string;
  projectId?: string;
  projectTitle?: string;
}

export interface ConflictDetectionResult {
  items: ConflictMatchItem[];
}

const SOURCE_PRIORITY: Record<ConflictSource, number> = {
  destined_meta: 4,
  requirements: 3,
  legacy_title: 2,
  heuristic: 1,
};

const MODE_PRIORITY: Record<ConflictMode, number> = {
  override: 4,
  conflict: 3,
  dependency: 2,
  heuristic: 1,
};

const GENERIC_HTML_TAGS = new Set<string>([
  "a",
  "b",
  "br",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]);

function normalizeFindRegex(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/")) {
    const lastSlash = trimmed.lastIndexOf("/");
    if (lastSlash > 0) {
      const flags = trimmed.slice(lastSlash + 1);
      if (/^[a-zA-Z]*$/.test(flags)) {
        return trimmed.slice(1, lastSlash).trim();
      }
    }
  }
  return trimmed;
}

function extractSemanticXmlTags(findRegex: string): string[] {
  if (!findRegex || !findRegex.includes("<")) return [];
  const tags = new Set<string>();
  const pattern = /<\s*(?:\\\/|\/)?\s*([A-Za-z][A-Za-z0-9_:-]*)(?:\s*(?:\\\/|\/)?>|\s|[^>]*>)/g;
  let match = pattern.exec(findRegex);
  while (match !== null) {
    const name = (match[1] ?? "").toLowerCase();
    if (name.length > 0 && !GENERIC_HTML_TAGS.has(name)) {
      tags.add(name);
    }
    match = pattern.exec(findRegex);
  }
  return Array.from(tags);
}

function hasScopeDimensionOverlap(a?: readonly string[], b?: readonly string[]): boolean {
  if (!a || a.length === 0 || !b || b.length === 0) return true;
  const setA = new Set<string>(a);
  for (let i = 0; i < b.length; i += 1) {
    if (setA.has(b[i]!)) return true;
  }
  return false;
}

function defaultConflictReason(mode: "conflict" | "override", targetLabel: string): string {
  return mode === "override" ? `覆盖替代现有目标：${targetLabel}` : `与现有目标互斥：${targetLabel}`;
}

function buildWorldbookMatchItem(params: {
  source: ConflictSource;
  mode: "conflict" | "override";
  host: HostWorldbookEntryForConflict;
  reason: string;
  sourceEntryName?: string;
}): ConflictMatchItem {
  const canAutoDisable = params.host.enabled;
  const defaultChecked = params.source !== "heuristic" && params.host.enabled;
  return {
    id: `${params.source}:wb:${params.host.bookName}:${params.host.uid}`,
    source: params.source,
    mode: params.mode,
    targetKind: "worldbook",
    scope: "worldbook",
    defaultChecked,
    canAutoDisable,
    targetEnabled: params.host.enabled,
    reason: params.reason,
    ...(params.sourceEntryName ? { sourceEntryName: params.sourceEntryName } : {}),
    bookName: params.host.bookName,
    uid: params.host.uid,
    entryName: params.host.name,
  };
}

function buildRegexMatchItem(params: {
  source: ConflictSource;
  mode: "conflict" | "override" | "heuristic";
  scope: "character_regex" | "global_regex";
  host: HostRegexForConflict;
  reason: string;
  sourceEntryName?: string;
}): ConflictMatchItem {
  const isGlobal = params.scope === "global_regex";
  const canAutoDisable = !isGlobal && params.host.enabled;
  const defaultChecked =
    !isGlobal &&
    params.source !== "heuristic" &&
    (params.mode === "conflict" || params.mode === "override") &&
    params.host.enabled;
  return {
    id: `${params.source}:${params.scope}:${params.host.id}`,
    source: params.source,
    mode: params.mode,
    targetKind: "regex",
    scope: params.scope,
    defaultChecked,
    canAutoDisable,
    targetEnabled: params.host.enabled,
    reason: params.reason,
    ...(params.sourceEntryName ? { sourceEntryName: params.sourceEntryName } : {}),
    regexId: params.host.id,
    regexName: params.host.scriptName,
  };
}

function targetDedupKey(item: ConflictMatchItem): string {
  if (item.bookName !== undefined && item.uid !== undefined) {
    return `wb:${item.bookName}\0${item.uid}`;
  }
  if (item.regexId !== undefined) {
    return `regex:${item.scope}\0${item.regexId}`;
  }
  return `abstract:${item.mode}\0${item.targetKind}\0${item.entryName ?? item.regexName ?? item.projectId ?? item.id}`;
}

function compareItemPriority(candidate: ConflictMatchItem, existing: ConflictMatchItem): number {
  const sourceDiff = SOURCE_PRIORITY[candidate.source] - SOURCE_PRIORITY[existing.source];
  if (sourceDiff !== 0) return sourceDiff;
  return MODE_PRIORITY[candidate.mode] - MODE_PRIORITY[existing.mode];
}

function mergeMatchItem(map: Map<string, ConflictMatchItem>, item: ConflictMatchItem): void {
  const key = targetDedupKey(item);
  const existing = map.get(key);
  if (!existing) {
    map.set(key, item);
    return;
  }
  if (compareItemPriority(item, existing) > 0) {
    map.set(key, item);
  }
}

interface ConflictHostState {
  worldbooks: readonly HostWorldbookEntryForConflict[];
  charRegexes: readonly HostRegexForConflict[];
  globalRegexes: readonly HostRegexForConflict[];
  installedProjectIds: ReadonlySet<string>;
}

function matchEntryConflictRelation(
  incomingName: string,
  source: "destined_meta" | "legacy_title",
  relation: DestinedMetaConflict,
  hostState: ConflictHostState,
  matches: Map<string, ConflictMatchItem>,
): void {
  const reason = relation.reason ?? defaultConflictReason(relation.mode, relation.target);
  if (relation.kind === "worldbook") {
    for (let h = 0; h < hostState.worldbooks.length; h += 1) {
      const host = hostState.worldbooks[h]!;
      if (!matchesWorldbookRelationTarget(host.name, relation.target, relation.match)) continue;
      mergeMatchItem(
        matches,
        buildWorldbookMatchItem({ source, mode: relation.mode, host, reason, sourceEntryName: incomingName }),
      );
    }
    return;
  }

  for (let h = 0; h < hostState.charRegexes.length; h += 1) {
    const host = hostState.charRegexes[h]!;
    if (!matchesRegexRelationTarget(host, relation.target, relation.match)) continue;
    mergeMatchItem(
      matches,
      buildRegexMatchItem({
        source,
        mode: relation.mode,
        scope: "character_regex",
        host,
        reason,
        sourceEntryName: incomingName,
      }),
    );
  }
  for (let h = 0; h < hostState.globalRegexes.length; h += 1) {
    const host = hostState.globalRegexes[h]!;
    if (!matchesRegexRelationTarget(host, relation.target, relation.match)) continue;
    mergeMatchItem(
      matches,
      buildRegexMatchItem({
        source,
        mode: relation.mode,
        scope: "global_regex",
        host,
        reason,
        sourceEntryName: incomingName,
      }),
    );
  }
}

function matchEntryDependencyRelation(
  incoming: ConflictIncomingWorldbookEntry,
  source: "destined_meta" | "legacy_title",
  relation: DestinedMetaDependency,
  activeIncomingWb: readonly ConflictIncomingWorldbookEntry[],
  activeIncomingRegex: readonly ConflictIncomingRegex[],
  hostState: ConflictHostState,
  matches: Map<string, ConflictMatchItem>,
): void {
  const reason = relation.reason ?? `需要前置目标已启用：${relation.target}`;
  if (relation.kind === "worldbook") {
    const satisfied =
      hostState.worldbooks.some(
        (host) => host.enabled && matchesWorldbookRelationTarget(host.name, relation.target, relation.match),
      ) ||
      activeIncomingWb.some(
        (other) => other !== incoming && matchesWorldbookRelationTarget(other.name, relation.target, relation.match),
      );
    if (satisfied) return;
    const disabledHost = hostState.worldbooks.find(
      (host) => !host.enabled && matchesWorldbookRelationTarget(host.name, relation.target, relation.match),
    );
    mergeMatchItem(matches, {
      id: `${source}:dep:wb:${disabledHost ? `${disabledHost.bookName}:${disabledHost.uid}` : relation.target}`,
      source,
      mode: "dependency",
      targetKind: "worldbook",
      scope: "worldbook",
      defaultChecked: false,
      canAutoDisable: false,
      targetEnabled: false,
      reason,
      sourceEntryName: incoming.name,
      ...(disabledHost
        ? { bookName: disabledHost.bookName, uid: disabledHost.uid, entryName: disabledHost.name }
        : { entryName: relation.target }),
    });
    return;
  }

  const satisfied =
    hostState.charRegexes.some(
      (host) => host.enabled && matchesRegexRelationTarget(host, relation.target, relation.match),
    ) ||
    hostState.globalRegexes.some(
      (host) => host.enabled && matchesRegexRelationTarget(host, relation.target, relation.match),
    ) ||
    activeIncomingRegex.some((other) =>
      matchesRegexRelationTarget({ id: other.id ?? "", scriptName: other.scriptName }, relation.target, relation.match),
    );
  if (satisfied) return;

  const disabledChar = hostState.charRegexes.find(
    (host) => !host.enabled && matchesRegexRelationTarget(host, relation.target, relation.match),
  );
  const disabledGlobal = disabledChar
    ? undefined
    : hostState.globalRegexes.find(
        (host) => !host.enabled && matchesRegexRelationTarget(host, relation.target, relation.match),
      );
  const targetHost = disabledChar ?? disabledGlobal;
  mergeMatchItem(matches, {
    id: `${source}:dep:regex:${targetHost ? targetHost.id : relation.target}`,
    source,
    mode: "dependency",
    targetKind: "regex",
    scope: disabledGlobal ? "global_regex" : "character_regex",
    defaultChecked: false,
    canAutoDisable: false,
    targetEnabled: false,
    reason,
    sourceEntryName: incoming.name,
    ...(targetHost ? { regexId: targetHost.id, regexName: targetHost.scriptName } : { regexName: relation.target }),
  });
}

function evaluateReverseHostConflicts(
  activeIncomingWb: readonly ConflictIncomingWorldbookEntry[],
  activeIncomingRegex: readonly ConflictIncomingRegex[],
  hostWorldbooks: readonly HostWorldbookEntryForConflict[],
  matches: Map<string, ConflictMatchItem>,
): void {
  for (let h = 0; h < hostWorldbooks.length; h += 1) {
    const host = hostWorldbooks[h]!;
    if (!host.enabled) continue;
    const rels = resolveSourcedRelations(host.name, host.destinedMeta);
    for (let c = 0; c < rels.conflicts.length; c += 1) {
      const relation = rels.conflicts[c]!;
      if (relation.kind === "worldbook") {
        const hitIncoming = activeIncomingWb.find((incoming) =>
          matchesWorldbookRelationTarget(incoming.name, relation.target, relation.match),
        );
        if (!hitIncoming) continue;
        mergeMatchItem(
          matches,
          buildWorldbookMatchItem({
            source: relation.source,
            mode: relation.mode,
            host,
            reason:
              relation.reason ??
              `现有条目声明与「${hitIncoming.name}」${relation.mode === "override" ? "替代" : "互斥"}`,
            sourceEntryName: hitIncoming.name,
          }),
        );
      } else {
        const hitRegex = activeIncomingRegex.find((incoming) =>
          matchesRegexRelationTarget(
            { id: incoming.id ?? "", scriptName: incoming.scriptName },
            relation.target,
            relation.match,
          ),
        );
        if (!hitRegex) continue;
        mergeMatchItem(
          matches,
          buildWorldbookMatchItem({
            source: relation.source,
            mode: relation.mode,
            host,
            reason:
              relation.reason ??
              `现有条目声明与正则「${hitRegex.scriptName}」${relation.mode === "override" ? "替代" : "互斥"}`,
            sourceEntryName: hitRegex.scriptName,
          }),
        );
      }
    }
  }
}

function evaluateEntryDeclarations(
  incomingEntries: readonly ConflictIncomingWorldbookEntry[],
  incomingRegexes: readonly ConflictIncomingRegex[],
  hostState: ConflictHostState,
  matches: Map<string, ConflictMatchItem>,
): void {
  const activeIncomingWb = incomingEntries.filter((entry) => entry.enabled !== false);
  const activeIncomingRegex = incomingRegexes.filter((regex) => regex.enabled !== false);

  for (let i = 0; i < activeIncomingWb.length; i += 1) {
    const incoming = activeIncomingWb[i]!;
    const rels = resolveSourcedRelations(incoming.name, incoming.destinedMeta);
    for (let c = 0; c < rels.conflicts.length; c += 1) {
      const relation = rels.conflicts[c]!;
      matchEntryConflictRelation(incoming.name, relation.source, relation, hostState, matches);
    }
    for (let d = 0; d < rels.dependencies.length; d += 1) {
      const relation = rels.dependencies[d]!;
      matchEntryDependencyRelation(
        incoming,
        relation.source,
        relation,
        activeIncomingWb,
        activeIncomingRegex,
        hostState,
        matches,
      );
    }
  }

  evaluateReverseHostConflicts(activeIncomingWb, activeIncomingRegex, hostState.worldbooks, matches);
}

function matchesOriginalEntryWorldbook(name: string, key: string, targetName?: string): boolean {
  return (
    matchesWorldbookRelationTarget(name, key) ||
    (Boolean(targetName) && matchesWorldbookRelationTarget(name, targetName!))
  );
}

function matchesOriginalEntryRegex(regex: HostRegexForConflict, key: string, targetName?: string): boolean {
  return (
    matchesRegexRelationTarget(regex, key) || (Boolean(targetName) && matchesRegexRelationTarget(regex, targetName!))
  );
}

function evaluateRequirementConflict(
  mode: "conflict" | "override",
  target: ConflictRequirementTarget,
  hostState: ConflictHostState,
  matches: Map<string, ConflictMatchItem>,
): void {
  if (target.kind === "original-entry") {
    const label = target.name?.trim() || target.key;
    const reason = defaultConflictReason(mode, label);
    if (target.entryKind === "worldbook") {
      for (let h = 0; h < hostState.worldbooks.length; h += 1) {
        const host = hostState.worldbooks[h]!;
        if (!matchesOriginalEntryWorldbook(host.name, target.key, target.name)) continue;
        mergeMatchItem(matches, buildWorldbookMatchItem({ source: "requirements", mode, host, reason }));
      }
      return;
    }
    for (let h = 0; h < hostState.charRegexes.length; h += 1) {
      const host = hostState.charRegexes[h]!;
      if (!matchesOriginalEntryRegex(host, target.key, target.name)) continue;
      mergeMatchItem(
        matches,
        buildRegexMatchItem({ source: "requirements", mode, scope: "character_regex", host, reason }),
      );
    }
    for (let h = 0; h < hostState.globalRegexes.length; h += 1) {
      const host = hostState.globalRegexes[h]!;
      if (!matchesOriginalEntryRegex(host, target.key, target.name)) continue;
      mergeMatchItem(
        matches,
        buildRegexMatchItem({ source: "requirements", mode, scope: "global_regex", host, reason }),
      );
    }
    return;
  }

  if (target.kind !== "project") return;
  const reason = defaultConflictReason(mode, `工坊作品 ${target.projectId}`);
  for (let h = 0; h < hostState.worldbooks.length; h += 1) {
    const host = hostState.worldbooks[h]!;
    if (host.workshopProjectId !== target.projectId) continue;
    mergeMatchItem(matches, buildWorldbookMatchItem({ source: "requirements", mode, host, reason }));
  }
  for (let h = 0; h < hostState.charRegexes.length; h += 1) {
    const host = hostState.charRegexes[h]!;
    if (host.workshopProjectId !== target.projectId) continue;
    mergeMatchItem(
      matches,
      buildRegexMatchItem({ source: "requirements", mode, scope: "character_regex", host, reason }),
    );
  }
  for (let h = 0; h < hostState.globalRegexes.length; h += 1) {
    const host = hostState.globalRegexes[h]!;
    if (host.workshopProjectId !== target.projectId) continue;
    mergeMatchItem(matches, buildRegexMatchItem({ source: "requirements", mode, scope: "global_regex", host, reason }));
  }
}

function evaluateRequirementDependency(
  target: ConflictRequirementTarget,
  hostState: ConflictHostState,
  matches: Map<string, ConflictMatchItem>,
): void {
  if (target.kind === "original-entry") {
    const label = target.name?.trim() || target.key;
    if (target.entryKind === "worldbook") {
      const satisfied = hostState.worldbooks.some(
        (host) => host.enabled && matchesOriginalEntryWorldbook(host.name, target.key, target.name),
      );
      if (satisfied) return;
      const disabledHost = hostState.worldbooks.find(
        (host) => !host.enabled && matchesOriginalEntryWorldbook(host.name, target.key, target.name),
      );
      mergeMatchItem(matches, {
        id: `requirements:dep:wb:${disabledHost ? `${disabledHost.bookName}:${disabledHost.uid}` : target.key}`,
        source: "requirements",
        mode: "dependency",
        targetKind: "worldbook",
        scope: "worldbook",
        defaultChecked: false,
        canAutoDisable: false,
        targetEnabled: false,
        reason: `作品依赖前置世界书条目：${label}`,
        ...(disabledHost
          ? { bookName: disabledHost.bookName, uid: disabledHost.uid, entryName: disabledHost.name }
          : { entryName: label }),
      });
      return;
    }

    const satisfied =
      hostState.charRegexes.some((host) => host.enabled && matchesOriginalEntryRegex(host, target.key, target.name)) ||
      hostState.globalRegexes.some((host) => host.enabled && matchesOriginalEntryRegex(host, target.key, target.name));
    if (satisfied) return;
    const disabledChar = hostState.charRegexes.find(
      (host) => !host.enabled && matchesOriginalEntryRegex(host, target.key, target.name),
    );
    const disabledGlobal = disabledChar
      ? undefined
      : hostState.globalRegexes.find(
          (host) => !host.enabled && matchesOriginalEntryRegex(host, target.key, target.name),
        );
    const targetHost = disabledChar ?? disabledGlobal;
    mergeMatchItem(matches, {
      id: `requirements:dep:regex:${targetHost ? targetHost.id : target.key}`,
      source: "requirements",
      mode: "dependency",
      targetKind: "regex",
      scope: disabledGlobal ? "global_regex" : "character_regex",
      defaultChecked: false,
      canAutoDisable: false,
      targetEnabled: false,
      reason: `作品依赖前置正则：${label}`,
      ...(targetHost ? { regexId: targetHost.id, regexName: targetHost.scriptName } : { regexName: label }),
    });
    return;
  }

  if (target.kind !== "project") return;
  const satisfied =
    hostState.installedProjectIds.has(target.projectId) ||
    hostState.worldbooks.some((host) => host.enabled && host.workshopProjectId === target.projectId) ||
    hostState.charRegexes.some((host) => host.enabled && host.workshopProjectId === target.projectId);
  if (satisfied) return;
  mergeMatchItem(matches, {
    id: `requirements:dep:project:${target.projectId}`,
    source: "requirements",
    mode: "dependency",
    targetKind: "worldbook",
    scope: "worldbook",
    defaultChecked: false,
    canAutoDisable: false,
    targetEnabled: false,
    projectId: target.projectId,
    reason: `作品依赖未安装或未启用的前置作品：${target.projectId}`,
  });
}

function evaluateRequirements(
  requirements: ConflictProjectRequirements,
  hostState: ConflictHostState,
  matches: Map<string, ConflictMatchItem>,
): void {
  const conflicts = requirements.conflicts ?? [];
  for (let i = 0; i < conflicts.length; i += 1) {
    const item = conflicts[i]!;
    evaluateRequirementConflict(item.mode, item.target, hostState, matches);
  }
  const dependencies = requirements.dependencies ?? [];
  for (let i = 0; i < dependencies.length; i += 1) {
    evaluateRequirementDependency(dependencies[i]!, hostState, matches);
  }
}

function evaluateHeuristicRegexConflicts(
  incomingRegexes: readonly ConflictIncomingRegex[],
  hostRegexes: readonly HostRegexForConflict[],
  scope: "character_regex" | "global_regex",
  matches: Map<string, ConflictMatchItem>,
): void {
  const activeIncoming = incomingRegexes.filter((regex) => regex.enabled !== false);
  for (let i = 0; i < activeIncoming.length; i += 1) {
    const incoming = activeIncoming[i]!;
    const normIncoming = normalizeFindRegex(incoming.findRegex);
    const incomingTags = extractSemanticXmlTags(incoming.findRegex);

    for (let h = 0; h < hostRegexes.length; h += 1) {
      const host = hostRegexes[h]!;
      if (!host.enabled) continue;
      const normHost = normalizeFindRegex(host.findRegex);

      if (normIncoming.length > 0 && normIncoming === normHost) {
        mergeMatchItem(
          matches,
          buildRegexMatchItem({
            source: "heuristic",
            mode: "heuristic",
            scope,
            host,
            reason: `正则「${incoming.scriptName}」与现有${scope === "global_regex" ? "全局" : "角色"}正则「${host.scriptName}」匹配规则相同`,
            sourceEntryName: incoming.scriptName,
          }),
        );
        continue;
      }

      if (incomingTags.length === 0) continue;
      if (
        !hasScopeDimensionOverlap(incoming.source, host.source) ||
        !hasScopeDimensionOverlap(incoming.destination, host.destination)
      ) {
        continue;
      }

      const hostTags = extractSemanticXmlTags(host.findRegex);
      if (hostTags.length === 0) continue;
      const hostTagSet = new Set<string>(hostTags);
      const sharedTags: string[] = [];
      for (let t = 0; t < incomingTags.length; t += 1) {
        const tag = incomingTags[t]!;
        if (hostTagSet.has(tag)) sharedTags.push(tag);
      }

      if (sharedTags.length > 0) {
        mergeMatchItem(
          matches,
          buildRegexMatchItem({
            source: "heuristic",
            mode: "heuristic",
            scope,
            host,
            reason: `正则「${incoming.scriptName}」与现有${scope === "global_regex" ? "全局" : "角色"}正则「${host.scriptName}」操作相同标签 <${sharedTags.join(">, <")}>`,
            sourceEntryName: incoming.scriptName,
          }),
        );
      }
    }
  }
}

/**
 * Unified pure conflict detection engine shared by installation preview and the worldbook manager.
 */
export function detectConflicts(input: ConflictDetectionInput): ConflictDetectionResult {
  const incomingProjectId = input.incomingProjectId ?? null;
  const hostWorldbooks = (input.hostWorldbookEntries ?? []).filter(
    (entry) => !(incomingProjectId && entry.workshopProjectId === incomingProjectId),
  );
  const hostCharRegexes = (input.hostCharacterRegexes ?? []).filter(
    (regex) => !(incomingProjectId && regex.workshopProjectId === incomingProjectId),
  );
  const hostGlobalRegexes = (input.hostGlobalRegexes ?? []).filter(
    (regex) => !(incomingProjectId && regex.workshopProjectId === incomingProjectId),
  );
  const incomingEntries = input.incomingWorldbookEntries ?? [];
  const incomingRegexes = input.incomingRegexes ?? [];
  const installedProjectIds = new Set<string>(input.installedProjectIds ?? []);

  const hostState: ConflictHostState = {
    worldbooks: hostWorldbooks,
    charRegexes: hostCharRegexes,
    globalRegexes: hostGlobalRegexes,
    installedProjectIds,
  };

  const matches = new Map<string, ConflictMatchItem>();

  evaluateEntryDeclarations(incomingEntries, incomingRegexes, hostState, matches);

  if (input.requirements) {
    evaluateRequirements(input.requirements, hostState, matches);
  }

  evaluateHeuristicRegexConflicts(incomingRegexes, hostCharRegexes, "character_regex", matches);
  evaluateHeuristicRegexConflicts(incomingRegexes, hostGlobalRegexes, "global_regex", matches);

  const items = Array.from(matches.values()).sort((a, b) => {
    if (a.defaultChecked !== b.defaultChecked) return a.defaultChecked ? -1 : 1;
    const sourceDiff = SOURCE_PRIORITY[b.source] - SOURCE_PRIORITY[a.source];
    if (sourceDiff !== 0) return sourceDiff;
    const modeDiff = MODE_PRIORITY[b.mode] - MODE_PRIORITY[a.mode];
    if (modeDiff !== 0) return modeDiff;
    return a.id.localeCompare(b.id);
  });

  return { items };
}
