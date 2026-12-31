import type { ComparisonCache, SessionComparison } from "./install-model.js";
import { isPlainRecord } from "./pack-host.js";

// Card-only IDs do not encode a release. These bounded, optional hints may
// describe a live copy, never create one or authorize changing it.
export function createComparisonCache(
  options: { storage?: Pick<Storage, "getItem" | "setItem">; scriptId?: () => string } = {},
): ComparisonCache | undefined {
  try {
    const storage = options.storage ?? localStorage;
    const key = "cw_card_hints_v1:" + (options.scriptId ?? getScriptId)();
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
    return { get: (id) => read().get(id), set: change, delete: (id) => change(id) };
  } catch {
    return;
  }
}
