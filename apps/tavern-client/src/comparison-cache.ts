import { parseAuthorTokenEstimate } from "@workshop/domain";
import { installFingerprint } from "./install-discovery-helpers.js";
import {
  type ComparisonCache,
  isRow,
  type LegacyComparisonLookup,
  type RecordSet,
  type SessionComparison,
} from "./install-model.js";
import { isPlainRecord } from "./pack-host.js";

// Upgraded installations can use their last comparison once a live identity
// has been established. Read at most once per scan; no migration or rewrite.
function legacyLookup(storage: Pick<Storage, "getItem">, scriptId: string): LegacyComparisonLookup {
  let entries: Record<string, unknown> | undefined;
  return ({ instanceId, projectId, version, location }) => {
    try {
      if (!entries) {
        entries = {};
        const data = JSON.parse(storage.getItem("cw_install_baselines_v1:" + scriptId) ?? "null");
        if (data?.version === 1 && isPlainRecord(data.entries)) entries = data.entries;
      }
      const item = entries?.[instanceId];
      if (
        !isPlainRecord(item) ||
        item.instanceId !== instanceId ||
        item.projectId !== projectId ||
        item.character !== location.character ||
        item.worldbook !== location.worldbook ||
        typeof item.version !== "string" ||
        !item.version ||
        (version !== "unknown" && item.version !== version) ||
        !isPlainRecord(item.baseline)
      )
        return;
      const { book, regex, start } = item.baseline;
      if (
        !Array.isArray(book) ||
        !book.every(isRow) ||
        Boolean(book.length) !== Boolean(location.worldbook) ||
        !Array.isArray(regex) ||
        !regex.every(isRow) ||
        (start !== null && !isPlainRecord(start))
      )
        return;
      const estimate = parseAuthorTokenEstimate(item.authorTokenEstimate) ?? undefined;
      const fingerprint = installFingerprint(item.baseline as RecordSet["baseline"], estimate, location.character);
      return { version: item.version, fingerprint };
    } catch {
      return;
    }
  };
}

// Card-only IDs do not encode a release. These bounded, optional hints may
// describe a live copy, never create one or authorize changing it.
export function createComparisonCache(
  options: { storage?: Pick<Storage, "getItem" | "setItem">; scriptId?: () => string } = {},
): ComparisonCache | undefined {
  try {
    const storage = options.storage ?? localStorage;
    const scriptId = (options.scriptId ?? getScriptId)().trim();
    const key = "cw_card_hints_v1:" + scriptId;
    function read(): Map<string, SessionComparison> {
      try {
        const data: unknown = JSON.parse(storage.getItem(key) ?? "[]");
        const hints = new Map<string, SessionComparison>();
        if (Array.isArray(data))
          for (const pair of data) {
            if (!Array.isArray(pair)) continue;
            const [id, hint] = pair;
            if (typeof id !== "string" || !isPlainRecord(hint)) continue;
            const { version, regex, start } = hint;
            if (typeof version === "string" && version && typeof regex === "string" && typeof start === "string")
              hints.set(id, { version, regex, start });
          }
        return hints;
      } catch {
        return new Map();
      }
    }
    function change(id: string, hint?: SessionComparison) {
      const hints = read();
      if (!hints.delete(id) && !hint) return;
      if (hint) hints.set(id, { version: hint.version, regex: hint.regex, start: hint.start });
      try {
        storage.setItem(key, JSON.stringify([...hints].slice(-120)));
      } catch {
        // Card content and its verified receipt do not depend on a version hint.
      }
    }
    return {
      legacyLookup: () => legacyLookup(storage, scriptId),
      get: (id) => read().get(id),
      set: change,
      delete: (id) => change(id),
    };
  } catch {
    return;
  }
}
