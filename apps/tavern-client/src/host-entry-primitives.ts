import { cloneValue, hasOwn } from "@workshop/domain";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import {
  type Discovery,
  identity,
  MANIFEST,
  REGEX_RECORD,
  type RecordSet,
  type Row,
  regexIdentity,
  stable,
  unversionedRegexProject,
} from "./install-model.js";
import { ruleIdentity } from "./regex-identity.js";
import { isIndex } from "./workshop-yaml.js";

/** Identify internal Workshop registry or legacy regex-manifest worldbook entries that must stay read-only to toggles. */
export function isInternalWorkshopSystemRow(row: Row): boolean {
  return isIndex(row) || String(row.content ?? "").startsWith(MANIFEST);
}

/** Identify any Workshop-managed worldbook row (internal system entries or owned mod entries). Fails closed on corrupt metadata. */
export function isProtectedWorkshopRow(row: Row): boolean {
  if (isInternalWorkshopSystemRow(row)) return true;
  try {
    return identity(row) !== null;
  } catch {
    return true;
  }
}

/** Identify internal Workshop regex marker rows stored in character/global regex lists. */
export function isInternalWorkshopSystemRegex(row: Row): boolean {
  const replaceString =
    typeof row.replace_string === "string"
      ? row.replace_string
      : typeof row.replaceString === "string"
        ? row.replaceString
        : "";
  return replaceString.startsWith(REGEX_RECORD);
}

/** Collect all known Workshop-owned regex IDs from install records, discovery groups, and incoming regex rules. */
export function collectProtectedRegexIds(
  records: Readonly<Record<string, RecordSet>>,
  found?: Discovery,
  incomingRegex?: readonly Row[],
): Set<string> {
  const ids = new Set<string>();
  const addId = (id: unknown) => {
    if (typeof id === "string" && id.trim().length > 0) ids.add(id);
  };
  for (const record of Object.values(records)) {
    for (const row of record.baseline?.regex ?? []) addId(row.id);
    for (const id of Object.keys(record.regexRuleKeys ?? {})) addId(id);
  }
  if (found) {
    for (const group of found.groups.values()) {
      for (const row of group.regex) addId(row.id);
    }
  }
  for (const row of incomingRegex ?? []) addId(row.id);
  return ids;
}

/** Identify any Workshop-managed regex script (internal system rows, known IDs, or owned mod rules). Fails closed on error. */
export function isProtectedWorkshopRegex(row: Row, protectedRegexIds?: ReadonlySet<string>): boolean {
  if (typeof row.id === "string" && protectedRegexIds?.has(row.id)) return true;
  if (isInternalWorkshopSystemRegex(row)) return true;
  if (ruleIdentity(row.id, "")) return true;
  try {
    if (regexIdentity(row)) return true;
  } catch {
    return true;
  }
  return Boolean(unversionedRegexProject(row));
}

/** Build stable current and disabled fingerprints for a worldbook row using the host projection. */
export function buildRowFingerprints(row: Row): {
  fingerprint: string;
  disabledFingerprint: string;
  enabled: boolean;
} {
  const projected = projectWorldbook(row);
  const enabled = projected.enabled !== false;
  return {
    fingerprint: stable(projected),
    disabledFingerprint: stable({ ...projected, enabled: false }),
    enabled,
  };
}

/** Build stable current and disabled fingerprints for a regex row using the host projection. */
export function buildRegexFingerprints(row: Row): {
  fingerprint: string;
  disabledFingerprint: string;
  enabled: boolean;
} {
  const projected = projectRegex(row);
  const enabled = Boolean(projected.enabled);
  return {
    fingerprint: stable(projected),
    disabledFingerprint: stable({ ...projected, enabled: false }),
    enabled,
  };
}

/** Parse a non-negative safe integer UID without coercing empty or whitespace strings to 0. */
export function parseExactUid(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

export type NativeEntryLookup =
  { status: "found"; key: string; entry: Row } | { status: "missing" } | { status: "ambiguous" };

export function findNativeEntry(entries: Record<string, unknown>, uid: number): NativeEntryLookup {
  const matches = Object.entries(entries).flatMap(([key, item]) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Row;
    return parseExactUid(row.uid === undefined ? key : row.uid) === uid ? [{ key, entry: row }] : [];
  });
  if (matches.length === 0) return { status: "missing" };
  if (matches.length > 1) return { status: "ambiguous" };
  return { status: "found", ...matches[0]! };
}

/** Read a worldbook row's raw title (`comment` preferred for native SillyTavern entries, falling back to `name`). */
export function readWorldbookRowName(row: Record<string, unknown>): string {
  const comment = typeof row.comment === "string" ? row.comment : "";
  if (comment) return comment;
  return typeof row.name === "string" ? row.name : "";
}

/** Exact-title comparison uses the same trimmed name in every host representation. */
export function readTrimmedWorldbookDisplayName(row: Record<string, unknown>): string {
  return readWorldbookRowName(row).trim() || (typeof row.name === "string" ? row.name.trim() : "");
}

/** Read whether a worldbook row is enabled across normalized (`enabled`) and native (`disable`) host shapes. */
export function readWorldbookRowEnabled(row: Record<string, unknown>): boolean {
  if (typeof row.enabled === "boolean") return row.enabled;
  if (typeof row.disable === "boolean") return !row.disable;
  return true;
}

/** Return a cloned worldbook row with `enabled` (and `disable` when present) updated without dropping unknown fields. */
export function setWorldbookRowEnabledPreservingFields(row: Row, enabled: boolean): Row {
  const next: Row = { ...cloneValue(row), enabled };
  if (hasOwn(next, "disable")) next.disable = !enabled;
  return next;
}

/** Return a cloned worldbook row disabled without dropping unknown fields. */
export function disableRowPreservingFields(row: Row): Row {
  return setWorldbookRowEnabledPreservingFields(row, false);
}

/** Read a regex row's script name across snake_case and camelCase host shapes. */
export function readRegexRowName(row: Row): string {
  if (typeof row.script_name === "string") return row.script_name;
  if (typeof row.scriptName === "string") return row.scriptName;
  return "";
}

/** Read whether a regex row is enabled across `enabled` and `disabled` host shapes. */
export function readRegexRowEnabled(row: Row): boolean {
  if (typeof row.enabled === "boolean") return row.enabled;
  if (typeof row.disabled === "boolean") return !row.disabled;
  return true;
}

/** Mutate a regex row's enable flag in place while preserving its native `enabled`/`disabled` schema convention. */
export function writeRegexRowEnabled(row: Row, enabled: boolean): void {
  const hasEnabled = hasOwn(row, "enabled");
  const hasDisabled = hasOwn(row, "disabled");
  if (hasEnabled) row.enabled = enabled;
  if (hasDisabled) row.disabled = !enabled;
  if (!hasEnabled && !hasDisabled) {
    if (hasOwn(row, "scriptName") && !hasOwn(row, "script_name")) {
      row.disabled = !enabled;
    } else {
      row.enabled = enabled;
    }
  }
}

/** Return a cloned regex row with its enable state updated while preserving all unrelated fields. */
export function setRegexRowEnabledPreservingFields(row: Row, enabled: boolean): Row {
  const next = cloneValue(row);
  writeRegexRowEnabled(next, enabled);
  return next;
}
