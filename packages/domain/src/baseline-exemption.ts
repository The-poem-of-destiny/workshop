import { cloneValue } from "./compat.ts";
import {
  CONTENT_CARRIER_KINDS,
  extractProjectEntries,
  markWorldbookNames,
  type ProjectEntryKind,
} from "./project-content.ts";
import { classifyVariableWriteRisk, normalizeVariablePath, type VariableUsage } from "./variable-usage.ts";
import {
  resolveWorldbookDlcCategory,
  sanitizeWorldbookGroupName,
  type WorldbookFormatContext,
} from "./worldbook-format.ts";

export type BaselineExemptionTier = "tier0_content_identical" | "tier1_blocking_unchanged";

export type BaselineExemptionReason =
  | "exempted_content_identical"
  | "exempted_blocking_unchanged"
  | "no_baseline"
  | "metadata_blocked"
  | "variable_usage_regressed"
  | "checker_incomplete"
  | "no_blocking_findings"
  | "dynamic_exec_or_io_requires_identical_content"
  | "red_variable_requires_identical_content"
  | "regex_reordered"
  | "start_pack_header_modified"
  | "unmapped_finding"
  | "new_or_changed_finding"
  | "related_entry_modified";

export type CheckerRawKeyLike =
  | { kind: "worldbook"; container: "array"; index: number }
  | { kind: "worldbook"; container: "object"; objectKey: string }
  | { kind: "regex"; index: number; singleObject?: boolean }
  | { kind: "start"; section: "opening" | "content"; index: number };

export interface CheckerFindingLike {
  ruleId: string;
  severity: string;
  title?: string;
  detail?: string;
  entryId?: string;
  book?: string;
  entry?: string;
  uid?: string | number | null;
  line?: number | null;
  column?: number | null;
  index?: number | null;
  carrierKind?: ProjectEntryKind | string;
  rawKey?: CheckerRawKeyLike | null;
  relatedEntryIds?: readonly string[];
  relatedRawKeys?: readonly CheckerRawKeyLike[];
  collisionSymbol?: string;
  riskEvidence?: Record<string, unknown> | null;
}

export interface CheckerReportLike {
  gate?: string | null;
  findings: readonly CheckerFindingLike[];
}

export interface ContentFileSnapshot {
  kind: ProjectEntryKind;
  text: string;
  sha256?: string | null;
}

export interface ResolvedFindingTarget {
  carrierKind: ProjectEntryKind;
  entryKey: string;
  relatedEntryKeys?: string[];
}

export interface BaselineExemptionOptions {
  /** Defaults to false: M1-M4 only exempt in Tier 0 (content 100% identical). */
  allowDynamicExecInTier1?: boolean;
  /** Defaults to false: red-tier VAR1/VAR3 only exempt in Tier 0. */
  allowRedVariableInTier1?: boolean;
}

export interface BaselineExemptionInput {
  hasBaseline: boolean;
  metadataGate: "pass" | "warn" | "block" | string | null | undefined;
  currentFiles: readonly ContentFileSnapshot[];
  baselineFiles: readonly ContentFileSnapshot[];
  currentHashes?: Partial<Record<ProjectEntryKind, string | null>> | null;
  baselineHashes?: Partial<Record<ProjectEntryKind, string | null>> | null;
  currentWorldbookContext?: WorldbookFormatContext | null;
  baselineWorldbookContext?: WorldbookFormatContext | null;
  currentVariableUsage?: VariableUsage | null;
  baselineVariableUsage?: VariableUsage | null;
  currentReport?: CheckerReportLike | null;
  baselineReport?: CheckerReportLike | null;
  /** Optional pre-indexed content snapshots to avoid redundant JSON.parse & indexing across renders. */
  currentIndex?: IndexedProjectContent | null;
  baselineIndex?: IndexedProjectContent | null;
  /**
   * Whether the server/checker can complete full variable extraction on the current submission.
   * When false (e.g. >200k script hitting CHECKER-LIMIT without remote extraction), removing or
   * downgrading any baseline write disclosure (including source="auto" and red-tier writes)
   * counts as a variable_usage regression so authors cannot erase disclosures via PATCH.
   */
  extractionComplete?: boolean;
}

export interface BaselineExemptionResult {
  eligible: boolean;
  tier: BaselineExemptionTier | null;
  reason: BaselineExemptionReason;
  matchedFingerprints: string[];
  unmatchedFingerprints: string[];
  matchedEntryKeys: string[];
}

export interface IndexedProjectContent {
  parsedByKind: Partial<Record<ProjectEntryKind, unknown>>;
  entriesByCompositeKey: Map<string, Record<string, unknown>>;
  worldbookByObjectKey: Map<string, string>;
  worldbookByArrayIndex: Map<number, string>;
  worldbookIsArray: boolean;
  regexByIndex: Map<number, string>;
  startOpeningByIndex: Map<number, string>;
  startContentByIndex: Map<number, string>;
  startEntryKeys: Set<string>;
}

const BLOCKING_ANY_SEVERITY_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL"]);
const BLOCKING_HIGH_RULES = new Set(["VAR1", "VAR3"]);
const INCOMPLETE_CHECKER_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL", "EJS-PARSE", "JS-PARSE"]);

export function isBlockingCheckerFinding(finding: Pick<CheckerFindingLike, "ruleId" | "severity">): boolean {
  if (!finding || typeof finding.ruleId !== "string") return false;
  if (/^M[1-4]$/.test(finding.ruleId) || BLOCKING_ANY_SEVERITY_RULES.has(finding.ruleId)) return true;
  return finding.severity === "high" && (/^L[1-7]$/.test(finding.ruleId) || BLOCKING_HIGH_RULES.has(finding.ruleId));
}

export function isDynamicExecOrIoFinding(finding: Pick<CheckerFindingLike, "ruleId">): boolean {
  return /^M[1-4]$/.test(finding.ruleId);
}

export function isRedVariableFinding(finding: Pick<CheckerFindingLike, "ruleId" | "riskEvidence">): boolean {
  if (finding.ruleId === "VAR3") return true;
  if (finding.ruleId !== "VAR1") return false;
  return finding.riskEvidence?.wideScopeTier === "red";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) out[key] = canonicalizeValue(child);
    }
    return out;
  }
  return value;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function normalizeComparableEntry(
  entry: Record<string, unknown>,
  options?: { omitUid?: boolean },
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(entry).sort()) {
    if (options?.omitUid && key === "uid") continue;
    const value = entry[key];
    if (value !== undefined) out[key] = canonicalizeValue(value);
  }
  return out;
}

function worldbookPrefixDiffers(
  currentContext?: WorldbookFormatContext | null,
  baselineContext?: WorldbookFormatContext | null,
): boolean {
  if (!currentContext || !baselineContext) return false;
  return (
    resolveWorldbookDlcCategory(baselineContext.projectType) !==
      resolveWorldbookDlcCategory(currentContext.projectType) ||
    sanitizeWorldbookGroupName(baselineContext.projectTitle) !== sanitizeWorldbookGroupName(currentContext.projectTitle)
  );
}

function normalizeBaselineWorldbookRaw(
  raw: unknown,
  currentContext?: WorldbookFormatContext | null,
  baselineContext?: WorldbookFormatContext | null,
): unknown {
  if (!worldbookPrefixDiffers(currentContext, baselineContext)) return raw;
  const clone = cloneValue(raw);
  markWorldbookNames(clone, currentContext ?? undefined, baselineContext ?? undefined);
  return clone;
}

function parseJsonSafe(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

export function indexProjectContent(
  files: ReadonlyArray<{ kind: ProjectEntryKind; text: string | null }>,
  options?: {
    normalizeWorldbookTo?: WorldbookFormatContext | null;
    normalizeWorldbookFrom?: WorldbookFormatContext | null;
  },
): IndexedProjectContent | null {
  const parsedByKind: Partial<Record<ProjectEntryKind, unknown>> = {};
  const entriesByCompositeKey = new Map<string, Record<string, unknown>>();
  const worldbookByObjectKey = new Map<string, string>();
  const worldbookByArrayIndex = new Map<number, string>();
  const regexByIndex = new Map<number, string>();
  const startOpeningByIndex = new Map<number, string>();
  const startContentByIndex = new Map<number, string>();
  const startEntryKeys = new Set<string>();
  let worldbookIsArray = false;

  for (const file of files) {
    if (file.text === null) continue;
    const parsed = parseJsonSafe(file.text);
    if (!parsed.ok) return null;
    const raw =
      file.kind === "worldbook"
        ? normalizeBaselineWorldbookRaw(parsed.value, options?.normalizeWorldbookTo, options?.normalizeWorldbookFrom)
        : parsed.value;
    parsedByKind[file.kind] = raw;

    const refs = extractProjectEntries(raw, file.kind);
    if (file.kind === "worldbook") {
      const record = asRecord(raw);
      worldbookIsArray = Array.isArray(raw) || Array.isArray(record?.entries);
      for (const ref of refs) {
        entriesByCompositeKey.set(`worldbook\u0000${ref.entryKey}`, ref.entry);
        if (ref.objectKey !== undefined) {
          worldbookByObjectKey.set(ref.objectKey, ref.entryKey);
        } else {
          worldbookByArrayIndex.set(ref.index, ref.entryKey);
        }
      }
    } else if (file.kind === "regex") {
      for (const ref of refs) {
        entriesByCompositeKey.set(`regex\u0000${ref.entryKey}`, ref.entry);
        regexByIndex.set(ref.index, ref.entryKey);
      }
    } else if (file.kind === "start") {
      let openingIndex = 0;
      let contentIndex = 0;
      for (const ref of refs) {
        entriesByCompositeKey.set(`start\u0000${ref.entryKey}`, ref.entry);
        startEntryKeys.add(ref.entryKey);
        if (ref.entry.itemKind === "opening") {
          startOpeningByIndex.set(openingIndex++, ref.entryKey);
        } else {
          startContentByIndex.set(contentIndex++, ref.entryKey);
        }
      }
    }
  }

  return {
    parsedByKind,
    entriesByCompositeKey,
    worldbookByObjectKey,
    worldbookByArrayIndex,
    worldbookIsArray,
    regexByIndex,
    startOpeningByIndex,
    startContentByIndex,
    startEntryKeys,
  };
}

function resolveRawKey(
  rawKey: CheckerRawKeyLike,
  index: IndexedProjectContent,
): { carrierKind: ProjectEntryKind; entryKey: string } | null {
  if (rawKey.kind === "worldbook") {
    const entryKey =
      rawKey.container === "object"
        ? index.worldbookByObjectKey.get(rawKey.objectKey)
        : index.worldbookByArrayIndex.get(rawKey.index);
    return entryKey ? { carrierKind: "worldbook", entryKey } : null;
  }
  if (rawKey.kind === "regex") {
    const entryKey = index.regexByIndex.get(rawKey.index);
    return entryKey ? { carrierKind: "regex", entryKey } : null;
  }
  if (rawKey.kind === "start") {
    const entryKey =
      rawKey.section === "opening"
        ? index.startOpeningByIndex.get(rawKey.index)
        : index.startContentByIndex.get(rawKey.index);
    return entryKey ? { carrierKind: "start", entryKey } : null;
  }
  return null;
}

function inferKindFromBook(book: string | undefined): ProjectEntryKind | null {
  if (!book) return null;
  const trimmed = book.trim().toLowerCase();
  if (trimmed === "worldbook.json" || trimmed.includes("世界书")) return "worldbook";
  if (trimmed === "regex.json" || trimmed.includes("正则")) return "regex";
  if (trimmed === "start.json" || trimmed.includes("开局")) return "start";
  return null;
}

function resolveLegacyEntryId(
  entryId: string,
  hintKind: ProjectEntryKind | null,
  index: IndexedProjectContent,
): { carrierKind: ProjectEntryKind; entryKey: string } | null {
  const trimmed = entryId.trim();
  if (!trimmed) return null;

  const regexMatch = trimmed.match(/^\d+:.*?:regex:(\d+)$/);
  if (regexMatch) {
    const entryKey = index.regexByIndex.get(Number(regexMatch[1]));
    return entryKey ? { carrierKind: "regex", entryKey } : null;
  }

  const startMatch = trimmed.match(/^\d+:.*?:start:(opening|content):(.*)$/);
  if (startMatch) {
    const section = startMatch[1] as "opening" | "content";
    const suffix = startMatch[2]!;
    const directKey = `${section}:${suffix}`;
    if (index.startEntryKeys.has(directKey)) {
      return { carrierKind: "start", entryKey: directKey };
    }
    if (/^\d+$/.test(suffix)) {
      const byIndex =
        section === "opening"
          ? index.startOpeningByIndex.get(Number(suffix))
          : index.startContentByIndex.get(Number(suffix));
      if (byIndex) return { carrierKind: "start", entryKey: byIndex };
    }
    return null;
  }

  const firstColon = trimmed.indexOf(":");
  const lastColon = trimmed.lastIndexOf(":");
  if (firstColon > 0 && lastColon > firstColon) {
    const keyPart = trimmed.slice(lastColon + 1);
    const kind = hintKind ?? "worldbook";
    if (kind === "worldbook") {
      const byObject = index.worldbookByObjectKey.get(keyPart);
      if (byObject) return { carrierKind: "worldbook", entryKey: byObject };
      if (index.worldbookIsArray && /^\d+$/.test(keyPart)) {
        const byArray = index.worldbookByArrayIndex.get(Number(keyPart));
        if (byArray) return { carrierKind: "worldbook", entryKey: byArray };
      }
    }
  }
  return null;
}

export function mapFindingToDomainEntryKey(
  finding: CheckerFindingLike,
  index: IndexedProjectContent,
): ResolvedFindingTarget | null {
  const hintKind: ProjectEntryKind | null =
    finding.carrierKind === "worldbook" || finding.carrierKind === "regex" || finding.carrierKind === "start"
      ? finding.carrierKind
      : inferKindFromBook(finding.book);

  let primary: { carrierKind: ProjectEntryKind; entryKey: string } | null = null;
  if (finding.rawKey) {
    primary = resolveRawKey(finding.rawKey, index);
  }
  if (!primary && typeof finding.entryId === "string" && finding.entryId.trim()) {
    primary = resolveLegacyEntryId(finding.entryId, hintKind, index);
  }
  if (!primary) return null;

  let relatedEntryKeys: string[] | undefined;
  if (Array.isArray(finding.relatedRawKeys) && finding.relatedRawKeys.length > 0) {
    const resolvedKeys: string[] = [];
    for (const rawKey of finding.relatedRawKeys) {
      const mapped = resolveRawKey(rawKey, index);
      if (!mapped || mapped.carrierKind !== primary.carrierKind) return null;
      resolvedKeys.push(mapped.entryKey);
    }
    relatedEntryKeys = [...new Set(resolvedKeys)].sort((a, b) => a.localeCompare(b));
  } else if (Array.isArray(finding.relatedEntryIds) && finding.relatedEntryIds.length > 0) {
    const resolvedKeys: string[] = [];
    for (const relatedId of finding.relatedEntryIds) {
      const mapped = resolveLegacyEntryId(relatedId, primary.carrierKind, index);
      if (!mapped || mapped.carrierKind !== primary.carrierKind) return null;
      resolvedKeys.push(mapped.entryKey);
    }
    relatedEntryKeys = [...new Set(resolvedKeys)].sort((a, b) => a.localeCompare(b));
  }

  return {
    carrierKind: primary.carrierKind,
    entryKey: primary.entryKey,
    ...(relatedEntryKeys ? { relatedEntryKeys } : {}),
  };
}

function normalizedRiskEvidenceForFingerprint(
  evidence: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!evidence || typeof evidence !== "object") return null;
  const picked: Record<string, unknown> = {};
  for (const field of [
    "action",
    "target",
    "expression",
    "variableScope",
    "variablePath",
    "wideScopeTier",
    "wideScopeKind",
    "clearContainer",
  ]) {
    const value = evidence[field];
    if (value !== undefined && value !== null && value !== "") {
      picked[field] = value;
    }
  }
  return Object.keys(picked).length > 0 ? picked : null;
}

function extractCollisionSymbol(finding: CheckerFindingLike): string | null {
  if (typeof finding.collisionSymbol === "string" && finding.collisionSymbol.trim()) {
    return finding.collisionSymbol.trim();
  }
  if (typeof finding.detail === "string") {
    const match = finding.detail.match(/^([^\s]+)\s+同时出现在：/);
    if (match?.[1]) return match[1];
  }
  return null;
}

/**
 * Deterministic, cross-version finding identity detached from bookOrder, entryOrder,
 * display labels, and filenames. For L6 symbol collisions, binds to sorted relatedEntryKeys
 * and collisionSymbol rather than list[0]'s entry or offset.
 */
export function computeFindingFingerprint(finding: CheckerFindingLike, resolved: ResolvedFindingTarget | null): string {
  const evidence = normalizedRiskEvidenceForFingerprint(finding.riskEvidence);
  if (finding.ruleId === "L6" && resolved) {
    const related = resolved.relatedEntryKeys?.length
      ? [...new Set(resolved.relatedEntryKeys)].sort((a, b) => a.localeCompare(b))
      : [resolved.entryKey];
    const symbol = extractCollisionSymbol(finding);
    return JSON.stringify(["L6", finding.severity, resolved.carrierKind, related, symbol]);
  }
  const position =
    typeof finding.index === "number" && Number.isFinite(finding.index)
      ? ["i", finding.index]
      : ["l", typeof finding.line === "number" && Number.isFinite(finding.line) ? finding.line : null];
  if (!resolved) {
    const fallbackScope =
      finding.entryId?.trim() ||
      [finding.book?.trim() ?? "", finding.entry?.trim() ?? ""].filter(Boolean).join("\u0000");
    return JSON.stringify([finding.ruleId, finding.severity, "unmapped", fallbackScope, position, evidence]);
  }
  return JSON.stringify([
    finding.ruleId,
    finding.severity,
    resolved.carrierKind,
    resolved.entryKey,
    position,
    evidence,
  ]);
}

export function collectReportFindingFingerprints(
  report: CheckerReportLike,
  contentIndex: IndexedProjectContent,
  options?: { blockingOnly?: boolean },
): { fingerprints: string[]; mappedCount: number; unmappedCount: number } {
  const fingerprints: string[] = [];
  let mappedCount = 0;
  let unmappedCount = 0;
  for (const finding of report.findings) {
    if (options?.blockingOnly && !isBlockingCheckerFinding(finding)) continue;
    const resolved = mapFindingToDomainEntryKey(finding, contentIndex);
    if (resolved) mappedCount += 1;
    else unmappedCount += 1;
    fingerprints.push(computeFindingFingerprint(finding, resolved));
  }
  return { fingerprints, mappedCount, unmappedCount };
}

export function hasVariableUsageConfirmationsRegressed(
  baselineUsage: VariableUsage | null | undefined,
  currentUsage: VariableUsage | null | undefined,
  options?: { includeAutoWrites?: boolean },
): boolean {
  const baselineEntries = baselineUsage?.entries ?? [];
  if (baselineEntries.length === 0) return false;
  const includeAutoWrites = options?.includeAutoWrites === true;

  const currentByKey = new Map<
    string,
    { hasWrite: boolean; hasManualWrite: boolean; hasClearContainerWrite: boolean }
  >();
  for (const entry of currentUsage?.entries ?? []) {
    const normalizedPath = normalizeVariablePath(entry.path, entry.scope);
    if (!normalizedPath) continue;
    const key = `${entry.scope}:${normalizedPath}`;
    const existing = currentByKey.get(key) ?? {
      hasWrite: false,
      hasManualWrite: false,
      hasClearContainerWrite: false,
    };
    if (entry.access === "write") {
      existing.hasWrite = true;
      if (entry.source === "manual") existing.hasManualWrite = true;
      if (entry.clearContainer === true) existing.hasClearContainerWrite = true;
    }
    currentByKey.set(key, existing);
  }

  for (const base of baselineEntries) {
    if (base.access !== "write") continue;
    const isManualWideWrite = base.source === "manual" && classifyVariableWriteRisk(base) !== null;
    if (!isManualWideWrite && !includeAutoWrites) continue;
    const normalizedPath = normalizeVariablePath(base.path, base.scope);
    if (!normalizedPath) continue;
    const curr = currentByKey.get(`${base.scope}:${normalizedPath}`);
    if (!curr || !curr.hasWrite) return true;
    if (isManualWideWrite && !curr.hasManualWrite) return true;
    if (base.clearContainer === true && !curr.hasClearContainerWrite) return true;
  }
  return false;
}

export function computeRegexReorderedKeys(currentRaw: unknown, baselineRaw: unknown): string[] {
  const current = currentRaw ? extractProjectEntries(currentRaw, "regex") : [];
  const previous = baselineRaw ? extractProjectEntries(baselineRaw, "regex") : [];
  const afterKeys = new Set(current.map((ref) => ref.entryKey));
  const previousRanks = new Map(
    previous
      .filter((ref) => afterKeys.has(ref.entryKey) && !ref.entryKey.startsWith("index:"))
      .map((ref, idx) => [ref.entryKey, idx + 1]),
  );
  const reordered: string[] = [];
  let currentRank = 0;
  for (const ref of current) {
    const beforeRank = previousRanks.get(ref.entryKey);
    if (beforeRank === undefined) continue;
    currentRank += 1;
    if (beforeRank !== currentRank) reordered.push(ref.entryKey);
  }
  return reordered;
}

function startPackHeader(raw: unknown): { id: unknown; name: unknown; officialContentVersion: unknown } | null {
  const record = asRecord(raw);
  if (!record) return null;
  return {
    id: record.id ?? null,
    name: record.name ?? null,
    officialContentVersion: record.officialContentVersion ?? null,
  };
}

export function hasStartPackHeaderChanged(currentRaw: unknown, baselineRaw: unknown): boolean {
  if (!currentRaw && !baselineRaw) return false;
  const currHeader = startPackHeader(currentRaw);
  const baseHeader = startPackHeader(baselineRaw);
  if (!currHeader || !baseHeader) return true;
  return canonicalJson(currHeader) !== canonicalJson(baseHeader);
}

export function areContentFilesIdentical(input: {
  currentFiles: readonly ContentFileSnapshot[];
  baselineFiles: readonly ContentFileSnapshot[];
  currentHashes?: Partial<Record<ProjectEntryKind, string | null>> | null;
  baselineHashes?: Partial<Record<ProjectEntryKind, string | null>> | null;
  currentWorldbookContext?: WorldbookFormatContext | null;
  baselineWorldbookContext?: WorldbookFormatContext | null;
  currentIndex?: IndexedProjectContent | null;
  baselineIndex?: IndexedProjectContent | null;
}): boolean {
  const currentByKind = new Map(input.currentFiles.map((file) => [file.kind, file]));
  const baselineByKind = new Map(input.baselineFiles.map((file) => [file.kind, file]));

  let comparedCount = 0;

  for (const kind of CONTENT_CARRIER_KINDS) {
    const currHash = input.currentHashes?.[kind] ?? currentByKind.get(kind)?.sha256 ?? null;
    const baseHash = input.baselineHashes?.[kind] ?? baselineByKind.get(kind)?.sha256 ?? null;
    const currFile = currentByKind.get(kind);
    const baseFile = baselineByKind.get(kind);

    const hasCurr = Boolean(currFile || currHash);
    const hasBase = Boolean(baseFile || baseHash);
    if (hasCurr !== hasBase) return false;
    if (!hasCurr) continue;
    comparedCount += 1;

    if (currHash && baseHash && currHash === baseHash) continue;
    if (!currFile || !baseFile) return false;
    if (currFile.text === baseFile.text) continue;

    const currCached = input.currentIndex?.parsedByKind[kind];
    const currParsed =
      currCached !== undefined ? { ok: true as const, value: currCached } : parseJsonSafe(currFile.text);
    if (!currParsed.ok) return false;

    const baseCached = input.baselineIndex?.parsedByKind[kind];
    let normalizedBase: unknown;
    if (baseCached !== undefined) {
      normalizedBase = baseCached;
    } else {
      const baseParsed = parseJsonSafe(baseFile.text);
      if (!baseParsed.ok) return false;
      normalizedBase =
        kind === "worldbook"
          ? normalizeBaselineWorldbookRaw(
              baseParsed.value,
              input.currentWorldbookContext,
              input.baselineWorldbookContext,
            )
          : baseParsed.value;
    }
    let normalizedCurr = currParsed.value;
    if (kind === "worldbook" && worldbookPrefixDiffers(input.currentWorldbookContext, input.baselineWorldbookContext)) {
      const currClone = cloneValue(currParsed.value);
      markWorldbookNames(currClone, input.currentWorldbookContext ?? undefined);
      normalizedCurr = currClone;
    }
    if (canonicalJson(normalizedCurr) !== canonicalJson(normalizedBase)) {
      return false;
    }
  }
  return comparedCount > 0;
}

function hasIncompleteCheckerFinding(report: CheckerReportLike): boolean {
  return report.findings.some((item) => INCOMPLETE_CHECKER_RULES.has(item.ruleId));
}

function emptyExemptionResult(
  reason: BaselineExemptionReason,
  extra?: Partial<BaselineExemptionResult>,
): BaselineExemptionResult {
  return {
    eligible: false,
    tier: null,
    reason,
    matchedFingerprints: [],
    unmatchedFingerprints: [],
    matchedEntryKeys: [],
    ...extra,
  };
}

function collectBlockingFingerprintSet(report: CheckerReportLike, index: IndexedProjectContent): Set<string> {
  const set = new Set<string>();
  for (const item of report.findings) {
    if (!isBlockingCheckerFinding(item)) continue;
    const resolved = mapFindingToDomainEntryKey(item, index);
    if (resolved) set.add(computeFindingFingerprint(item, resolved));
  }
  return set;
}

function verifyTier1ReferencedEntries(
  referencedEntries: ReadonlyMap<string, { kind: ProjectEntryKind; entryKey: string }>,
  currentIndex: IndexedProjectContent,
  baselineIndex: IndexedProjectContent,
  matchedFingerprints: string[],
): BaselineExemptionResult {
  const matchedEntryKeys: string[] = [];
  for (const [compositeKey, ref] of referencedEntries) {
    const currEntry = currentIndex.entriesByCompositeKey.get(compositeKey);
    const baseEntry = baselineIndex.entriesByCompositeKey.get(compositeKey);
    if (!currEntry || !baseEntry) {
      return emptyExemptionResult("related_entry_modified", { matchedFingerprints });
    }
    const omitUid = ref.kind === "worldbook" && !ref.entryKey.startsWith("uid:");
    const currComparable = normalizeComparableEntry(currEntry, { omitUid });
    const baseComparable = normalizeComparableEntry(baseEntry, { omitUid });
    if (JSON.stringify(currComparable) !== JSON.stringify(baseComparable)) {
      return emptyExemptionResult("related_entry_modified", { matchedFingerprints });
    }
    matchedEntryKeys.push(`${ref.kind}:${ref.entryKey}`);
  }
  return {
    eligible: true,
    tier: "tier1_blocking_unchanged",
    reason: "exempted_blocking_unchanged",
    matchedFingerprints,
    unmatchedFingerprints: [],
    matchedEntryKeys: matchedEntryKeys.sort((a, b) => a.localeCompare(b)),
  };
}

function hasRegexSequenceChanged(currentRaw: unknown, baselineRaw: unknown): boolean {
  const current = currentRaw ? extractProjectEntries(currentRaw, "regex") : [];
  const previous = baselineRaw ? extractProjectEntries(baselineRaw, "regex") : [];
  if (current.length !== previous.length) return true;
  for (let i = 0; i < current.length; i += 1) {
    if (current[i]!.entryKey !== previous[i]!.entryKey) return true;
  }
  return false;
}

function evaluateTier1BlockingExemption(
  input: BaselineExemptionInput,
  currentBlocking: readonly CheckerFindingLike[],
  currentReport: CheckerReportLike,
  baselineReport: CheckerReportLike,
  options?: BaselineExemptionOptions,
): BaselineExemptionResult {
  if (hasIncompleteCheckerFinding(currentReport) || hasIncompleteCheckerFinding(baselineReport)) {
    return emptyExemptionResult("checker_incomplete");
  }
  if (currentBlocking.length === 0) return emptyExemptionResult("no_blocking_findings");
  if (!options?.allowDynamicExecInTier1 && currentBlocking.some(isDynamicExecOrIoFinding)) {
    return emptyExemptionResult("dynamic_exec_or_io_requires_identical_content");
  }
  if (!options?.allowRedVariableInTier1 && currentBlocking.some(isRedVariableFinding)) {
    return emptyExemptionResult("red_variable_requires_identical_content");
  }

  const currentIndex = input.currentIndex !== undefined ? input.currentIndex : indexProjectContent(input.currentFiles);
  const baselineIndex =
    input.baselineIndex !== undefined
      ? input.baselineIndex
      : indexProjectContent(input.baselineFiles, {
          normalizeWorldbookTo: input.currentWorldbookContext,
          normalizeWorldbookFrom: input.baselineWorldbookContext,
        });
  if (!currentIndex || !baselineIndex) return emptyExemptionResult("checker_incomplete");

  const baselineBlockingSet = collectBlockingFingerprintSet(baselineReport, baselineIndex);
  const matchedFingerprints: string[] = [];
  const unmatchedFingerprints: string[] = [];
  const referencedEntries = new Map<string, { kind: ProjectEntryKind; entryKey: string }>();
  let hasRegexBlocker = false;
  let hasStartBlocker = false;

  for (const item of currentBlocking) {
    const resolved = mapFindingToDomainEntryKey(item, currentIndex);
    if (!resolved) return emptyExemptionResult("unmapped_finding");
    const fingerprint = computeFindingFingerprint(item, resolved);
    if (baselineBlockingSet.has(fingerprint)) matchedFingerprints.push(fingerprint);
    else unmatchedFingerprints.push(fingerprint);

    if (resolved.carrierKind === "regex") hasRegexBlocker = true;
    if (resolved.carrierKind === "start") hasStartBlocker = true;
    const keysToCheck = resolved.relatedEntryKeys?.length
      ? [...new Set([resolved.entryKey, ...resolved.relatedEntryKeys])]
      : [resolved.entryKey];
    for (const entryKey of keysToCheck) {
      referencedEntries.set(`${resolved.carrierKind}\u0000${entryKey}`, { kind: resolved.carrierKind, entryKey });
    }
  }

  if (unmatchedFingerprints.length > 0) {
    return emptyExemptionResult("new_or_changed_finding", { matchedFingerprints, unmatchedFingerprints });
  }
  if (hasRegexBlocker) {
    const reordered = computeRegexReorderedKeys(currentIndex.parsedByKind.regex, baselineIndex.parsedByKind.regex);
    const sequenceChanged = hasRegexSequenceChanged(currentIndex.parsedByKind.regex, baselineIndex.parsedByKind.regex);
    const hasIndexFallbackRegex = [...referencedEntries.values()].some(
      (ref) => ref.kind === "regex" && ref.entryKey.startsWith("index:"),
    );
    if (reordered.length > 0 || sequenceChanged || hasIndexFallbackRegex) {
      return emptyExemptionResult("regex_reordered", { matchedFingerprints });
    }
  }
  if (hasStartBlocker) {
    if (hasStartPackHeaderChanged(currentIndex.parsedByKind.start, baselineIndex.parsedByKind.start)) {
      return emptyExemptionResult("start_pack_header_modified", { matchedFingerprints });
    }
  }

  return verifyTier1ReferencedEntries(referencedEntries, currentIndex, baselineIndex, matchedFingerprints);
}

export function evaluateBaselineBlockingExemption(
  input: BaselineExemptionInput,
  options?: BaselineExemptionOptions,
): BaselineExemptionResult {
  if (!input.hasBaseline) return emptyExemptionResult("no_baseline");
  if (input.metadataGate === "block") return emptyExemptionResult("metadata_blocked");

  const currentReport = input.currentReport;
  const extractionComplete =
    input.extractionComplete ?? Boolean(currentReport && !hasIncompleteCheckerFinding(currentReport));
  if (
    hasVariableUsageConfirmationsRegressed(input.baselineVariableUsage, input.currentVariableUsage, {
      includeAutoWrites: !extractionComplete,
    })
  ) {
    return emptyExemptionResult("variable_usage_regressed");
  }

  const currentBlocking = (currentReport?.findings ?? []).filter(isBlockingCheckerFinding);

  // Tier 0: all content files are 100% identical (after worldbook prefix normalization when title/type changed).
  if (
    areContentFilesIdentical({
      currentFiles: input.currentFiles,
      baselineFiles: input.baselineFiles,
      currentHashes: input.currentHashes,
      baselineHashes: input.baselineHashes,
      currentWorldbookContext: input.currentWorldbookContext,
      baselineWorldbookContext: input.baselineWorldbookContext,
      currentIndex: input.currentIndex,
      baselineIndex: input.baselineIndex,
    })
  ) {
    return {
      eligible: true,
      tier: "tier0_content_identical",
      reason: "exempted_content_identical",
      matchedFingerprints: [],
      unmatchedFingerprints: [],
      matchedEntryKeys: [],
    };
  }

  // Tier 1: content changed, so both reports must be complete and cleanly comparable.
  const baselineReport = input.baselineReport;
  if (!currentReport || !baselineReport) return emptyExemptionResult("checker_incomplete");
  return evaluateTier1BlockingExemption(input, currentBlocking, currentReport, baselineReport, options);
}
