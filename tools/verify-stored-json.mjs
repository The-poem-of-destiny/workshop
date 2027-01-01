#!/usr/bin/env node
/**
 * Read-only audit for persisted JSON columns in a local SQLite / D1 export.
 * Usage: node tools/verify-stored-json.mjs <sqlite-file> [--json]
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const PROJECT_TYPES = new Set(["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"]);
const SECONDARY_TYPES = new Set(["角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"]);
const VARIABLE_SCOPES = new Set(["stat_data", "message", "chat", "global"]);
const VARIABLE_ACCESS = new Set(["read", "write"]);
const VARIABLE_SOURCES = new Set(["auto", "manual"]);
const ENTRY_KINDS = new Set(["worldbook", "regex", "start"]);
const SCORING_VERSIONS = new Set(["four-pool-v1", "five-pool-v2"]);
const POOLS = new Set(["recommended", "verified", "hot", "new", "underexposed"]);
const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[a-f0-9]{64}$/;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isTokenRange(value) {
  return isRecord(value) && isNonNegInt(value.min) && isNonNegInt(value.max);
}

function isRequirementTarget(value) {
  if (!isRecord(value)) return false;
  if (value.kind === "project") {
    return (
      typeof value.projectId === "string" &&
      (value.versionConstraint === undefined || typeof value.versionConstraint === "string")
    );
  }
  if (value.kind === "original-entry") {
    return (
      (value.entryKind === "worldbook" || value.entryKind === "regex") &&
      typeof value.key === "string" &&
      (value.name === undefined || typeof value.name === "string")
    );
  }
  if (value.kind === "external") {
    return typeof value.text === "string";
  }
  return false;
}

function validateIncludedTypes(value, projectType) {
  if (!Array.isArray(value)) return "must be a JSON array";
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== "string" || !SECONDARY_TYPES.has(item)) return `invalid included type: ${String(item)}`;
    if (item === projectType) return `included type duplicates primary project_type: ${item}`;
    if (seen.has(item)) return `duplicate included type: ${item}`;
    seen.add(item);
  }
  return null;
}

function validateTags(value) {
  if (!Array.isArray(value)) return "must be a JSON array";
  if (!value.every((item) => typeof item === "string")) return "must contain only strings";
  return null;
}

function validateRequirements(value) {
  if (!isRecord(value)) return "must be a JSON object";
  if (value.schemaVersion !== 1) return `unsupported schemaVersion: ${String(value.schemaVersion)}`;
  if (!Array.isArray(value.dependencies) || !value.dependencies.every(isRequirementTarget)) {
    return "invalid dependencies array";
  }
  if (
    !Array.isArray(value.conflicts) ||
    !value.conflicts.every(
      (item) =>
        isRecord(item) && isRequirementTarget(item.target) && (item.mode === "conflict" || item.mode === "override"),
    )
  ) {
    return "invalid conflicts array";
  }
  if (
    value.recommended !== undefined &&
    (!Array.isArray(value.recommended) ||
      !value.recommended.every(
        (item) =>
          isRecord(item) &&
          isRequirementTarget(item.target) &&
          (item.note === undefined || typeof item.note === "string"),
      ))
  ) {
    return "invalid recommended array";
  }
  if (typeof value.notes !== "string") return "notes must be a string";
  return null;
}

function validateVariableUsage(value) {
  if (!isRecord(value)) return "must be a JSON object";
  if (value.schemaVersion !== 1) return `unsupported schemaVersion: ${String(value.schemaVersion)}`;
  if (!Array.isArray(value.entries)) return "entries must be an array";
  for (let i = 0; i < value.entries.length; i += 1) {
    const entry = value.entries[i];
    if (!isRecord(entry)) return `entries[${i}] must be an object`;
    if (entry.scope !== undefined && (typeof entry.scope !== "string" || !VARIABLE_SCOPES.has(entry.scope))) {
      return `entries[${i}].scope is invalid`;
    }
    if (typeof entry.path !== "string") return `entries[${i}].path must be a string`;
    if (typeof entry.access !== "string" || !VARIABLE_ACCESS.has(entry.access)) {
      return `entries[${i}].access is invalid`;
    }
    if (entry.source !== undefined && (typeof entry.source !== "string" || !VARIABLE_SOURCES.has(entry.source))) {
      return `entries[${i}].source is invalid`;
    }
    if (entry.note !== undefined && typeof entry.note !== "string") return `entries[${i}].note must be a string`;
    if (entry.clearContainer !== undefined && typeof entry.clearContainer !== "boolean") {
      return `entries[${i}].clearContainer must be a boolean`;
    }
  }
  return null;
}

function validateTokenEstimate(value) {
  if (!isRecord(value)) return "must be a JSON object";
  if (value.schemaVersion !== 1) return `unsupported schemaVersion: ${String(value.schemaVersion)}`;
  for (const field of [
    "constantTokens",
    "conditionalTokens",
    "disabledTokens",
    "constantCount",
    "conditionalCount",
    "disabledCount",
    "ejsEntryCount",
  ]) {
    if (!isNonNegInt(value[field])) return `${field} must be a non-negative integer`;
  }
  if (typeof value.hasEjs !== "boolean") return "hasEjs must be a boolean";
  if (value.hasDisabledDynamic !== undefined && typeof value.hasDisabledDynamic !== "boolean")
    return "hasDisabledDynamic must be a boolean";
  if (value.aiTokenEstimate != null) {
    const issue = validateTokenAnnotation(value.aiTokenEstimate);
    if (issue) return `aiTokenEstimate: ${issue}`;
  }
  return null;
}

function validateTokenAnnotation(value) {
  if (!isRecord(value)) return "must be a JSON object";
  if (value.schemaVersion !== 1) return `unsupported schemaVersion: ${String(value.schemaVersion)}`;
  if (value.constant !== undefined && !isTokenRange(value.constant)) return "invalid constant range";
  if (value.peak !== undefined && !isTokenRange(value.peak)) return "invalid peak range";
  if (value.entries !== undefined) {
    if (!isRecord(value.entries)) return "entries must be an object";
    for (const [key, entry] of Object.entries(value.entries)) {
      if (!isRecord(entry)) return `entries[${key}] must be an object`;
      if (entry.constant !== undefined && !isTokenRange(entry.constant)) {
        return `entries[${key}].constant is invalid`;
      }
      if (entry.peak !== undefined && !isTokenRange(entry.peak)) {
        return `entries[${key}].peak is invalid`;
      }
    }
  }
  return null;
}

function validateEntryIndex(value) {
  if (!isRecord(value)) return "must be a JSON object";
  if (value.schemaVersion !== 1) return `unsupported schemaVersion: ${String(value.schemaVersion)}`;
  if (!Array.isArray(value.entries)) return "entries must be an array";
  const seen = new Set();
  for (let i = 0; i < value.entries.length; i += 1) {
    const entry = value.entries[i];
    if (!isRecord(entry)) return `entries[${i}] must be an object`;
    if (typeof entry.kind !== "string" || !ENTRY_KINDS.has(entry.kind)) return `entries[${i}].kind is invalid`;
    if (typeof entry.entryKey !== "string" || entry.entryKey.length === 0) return `entries[${i}].entryKey is invalid`;
    if (typeof entry.name !== "string") return `entries[${i}].name must be a string`;
    if (entry.contentHash !== undefined && (typeof entry.contentHash !== "string" || !HEX64.test(entry.contentHash))) {
      return `entries[${i}].contentHash is invalid`;
    }
    if (!isNonNegInt(entry.contentLength)) return `entries[${i}].contentLength is invalid`;
    const key = `${entry.kind}:${entry.entryKey}`;
    if (seen.has(key)) return `duplicate entry key: ${key}`;
    seen.add(key);
  }
  return null;
}

function validateRegexKeys(value) {
  if (!Array.isArray(value) || value.length === 0) return "must be a non-empty array";
  const seen = new Set();
  for (const key of value) {
    if (typeof key !== "string" || !HEX32.test(key)) return `invalid regex key: ${String(key)}`;
    if (seen.has(key)) return `duplicate regex key: ${key}`;
    seen.add(key);
  }
  return null;
}

const CONTRIBUTION_NUMERIC_FIELDS = [
  "downloads",
  "likes",
  "trend",
  "freshness",
  "endorsements",
  "categoryConfidence",
  "categoryScarcity",
];

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function validateBatchContributions(contributions, index) {
  if (!isRecord(contributions)) return `items[${index}].contributions must be an object`;
  for (const field of CONTRIBUTION_NUMERIC_FIELDS) {
    if (!isFiniteNumber(contributions[field])) {
      return `items[${index}].contributions.${field} must be a finite number`;
    }
  }
  if (contributions.contentChange !== undefined && !isFiniteNumber(contributions.contentChange)) {
    return `items[${index}].contributions.contentChange must be a finite number`;
  }
  if (contributions.exposurePressure !== null && !isFiniteNumber(contributions.exposurePressure)) {
    return `items[${index}].contributions.exposurePressure must be a finite number or null`;
  }
  return null;
}

function validateBatchRecommendations(recommendations, index) {
  if (!Array.isArray(recommendations)) return `items[${index}].recommendations must be an array`;
  for (let j = 0; j < recommendations.length; j += 1) {
    const rec = recommendations[j];
    if (!isRecord(rec)) return `items[${index}].recommendations[${j}] must be an object`;
    if (typeof rec.id !== "string") return `items[${index}].recommendations[${j}].id must be a string`;
    if (typeof rec.user_id !== "string") return `items[${index}].recommendations[${j}].user_id must be a string`;
    if (typeof rec.comment !== "string") return `items[${index}].recommendations[${j}].comment must be a string`;
    if (!isFiniteNumber(rec.contribution)) {
      return `items[${index}].recommendations[${j}].contribution must be a finite number`;
    }
  }
  return null;
}

function validateBatchItem(item, index, seen) {
  if (!isRecord(item)) return `items[${index}] must be an object`;
  if (typeof item.project_id !== "string" || !item.project_id) return `items[${index}].project_id is invalid`;
  if (typeof item.project_version_id !== "string" || !item.project_version_id) {
    return `items[${index}].project_version_id is invalid`;
  }
  if (item.rank !== index + 1) return `items[${index}].rank is non-continuous`;
  if (seen.has(item.project_id)) return `duplicate project_id: ${item.project_id}`;
  seen.add(item.project_id);
  if (typeof item.pool !== "string" || !POOLS.has(item.pool)) return `items[${index}].pool is invalid`;
  if (!isFiniteNumber(item.score)) return `items[${index}].score is invalid`;
  return (
    validateBatchContributions(item.contributions, index) ?? validateBatchRecommendations(item.recommendations, index)
  );
}

function validateRecommendationBatchResult(value) {
  if (!isRecord(value)) return "must be a JSON object";
  if (value.schemaVersion !== 1) return `unsupported schemaVersion: ${String(value.schemaVersion)}`;
  if (typeof value.scoringVersion !== "string" || !SCORING_VERSIONS.has(value.scoringVersion)) {
    return `invalid scoringVersion: ${String(value.scoringVersion)}`;
  }
  if (!Array.isArray(value.items)) return "items must be an array";
  if (value.items.length > 200) return "items exceeds maximum length 200";
  const seen = new Set();
  for (let i = 0; i < value.items.length; i += 1) {
    const error = validateBatchItem(value.items[i], i, seen);
    if (error) return error;
  }
  return null;
}

function checkColumn(raw, validator, target, failures) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    failures.push({
      ...target,
      reason: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    });
    return;
  }
  const error = validator(parsed);
  if (error) failures.push({ ...target, reason: error });
}

function existingColumns(db, table) {
  const rows = db.prepare(`PRAGMA table_info("${table}")`).all();
  return new Set(rows.map((row) => String(row.name)));
}

export function verifyStoredJsonDatabase(dbPath) {
  const resolved = resolve(dbPath);
  if (!existsSync(resolved)) {
    throw new Error(`SQLite database not found: ${resolved}`);
  }
  const db = new DatabaseSync(resolved, { readOnly: true });
  try {
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String(row.name)),
    );
    const scanned = {};
    const failures = [];

    if (tables.has("project_versions")) {
      const cols = existingColumns(db, "project_versions");
      const hasRegexKeys = cols.has("regex_keys");
      const rows = db
        .prepare(
          `SELECT id, project_id, project_type, included_types, tags, requirements, variable_usage,
                  token_estimate, author_token_estimate, entry_index${hasRegexKeys ? ", regex_keys" : ""}
           FROM project_versions`,
        )
        .all();
      scanned.project_versions = rows.length;
      for (const row of rows) {
        const rowId = String(row.id);
        if (typeof row.project_type !== "string" || !PROJECT_TYPES.has(row.project_type)) {
          failures.push({
            table: "project_versions",
            column: "project_type",
            rowId,
            reason: `invalid project_type: ${String(row.project_type)}`,
          });
        }
        checkColumn(
          String(row.included_types),
          (value) => validateIncludedTypes(value, row.project_type),
          { table: "project_versions", column: "included_types", rowId },
          failures,
        );
        checkColumn(String(row.tags), validateTags, { table: "project_versions", column: "tags", rowId }, failures);
        if (row.requirements !== null) {
          checkColumn(
            String(row.requirements),
            validateRequirements,
            { table: "project_versions", column: "requirements", rowId },
            failures,
          );
        }
        if (row.variable_usage !== null) {
          checkColumn(
            String(row.variable_usage),
            validateVariableUsage,
            { table: "project_versions", column: "variable_usage", rowId },
            failures,
          );
        }
        if (row.token_estimate !== null) {
          checkColumn(
            String(row.token_estimate),
            validateTokenEstimate,
            { table: "project_versions", column: "token_estimate", rowId },
            failures,
          );
        }
        if (row.author_token_estimate !== null) {
          checkColumn(
            String(row.author_token_estimate),
            validateTokenAnnotation,
            { table: "project_versions", column: "author_token_estimate", rowId },
            failures,
          );
        }
        if (row.entry_index !== null) {
          checkColumn(
            String(row.entry_index),
            validateEntryIndex,
            { table: "project_versions", column: "entry_index", rowId },
            failures,
          );
        }
        if (hasRegexKeys && row.regex_keys !== null) {
          checkColumn(
            String(row.regex_keys),
            validateRegexKeys,
            { table: "project_versions", column: "regex_keys", rowId },
            failures,
          );
        }
      }
    }

    if (tables.has("recommendation_batches")) {
      const rows = db.prepare("SELECT id, result FROM recommendation_batches WHERE result IS NOT NULL").all();
      scanned.recommendation_batches = rows.length;
      for (const row of rows) {
        checkColumn(
          String(row.result),
          validateRecommendationBatchResult,
          { table: "recommendation_batches", column: "result", rowId: String(row.id) },
          failures,
        );
      }
    }

    if (tables.has("user_notifications")) {
      const rows = db.prepare("SELECT id, payload FROM user_notifications").all();
      scanned.user_notifications = rows.length;
      for (const row of rows) {
        checkColumn(
          String(row.payload),
          (value) => (isRecord(value) ? null : "payload must be a JSON object"),
          { table: "user_notifications", column: "payload", rowId: String(row.id) },
          failures,
        );
      }
    }

    if (tables.has("audit_events")) {
      const rows = db.prepare("SELECT id, detail FROM audit_events WHERE detail IS NOT NULL").all();
      scanned.audit_events = rows.length;
      for (const row of rows) {
        checkColumn(
          String(row.detail),
          () => null,
          { table: "audit_events", column: "detail", rowId: String(row.id) },
          failures,
        );
      }
    }

    return { ok: failures.length === 0, scanned, failures };
  } finally {
    db.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const target = args.find((item) => !item.startsWith("--"));
  if (!target) {
    console.error("Usage: node tools/verify-stored-json.mjs <sqlite-file> [--json]");
    process.exit(2);
  }
  const report = verifyStoredJsonDatabase(target);
  if (asJson) {
    console.log(JSON.stringify(report));
  } else if (report.ok) {
    console.log(`verify-stored-json ok (${JSON.stringify(report.scanned)})`);
  } else {
    console.error(`verify-stored-json failed (${report.failures.length} issue(s)):`);
    for (const item of report.failures.slice(0, 50)) {
      console.error(`- [${item.table}.${item.column} row=${item.rowId}] ${item.reason}`);
    }
  }
  process.exitCode = report.ok ? 0 : 1;
}
