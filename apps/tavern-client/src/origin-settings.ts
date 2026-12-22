import { scriptVariables } from "./install-registry.js";
import { detectCurrentScriptUrl, normalizeWorkshopOrigin, resolveScriptRuntime } from "./lib.js";

export const SCRIPT_RUNTIME = (() => {
  const pinnedChannel = typeof __CW_CLIENT_CHANNEL__ === "string" ? __CW_CLIENT_CHANNEL__ : "";
  try {
    const script = typeof document !== "undefined" ? document.currentScript : null;
    const src = script instanceof HTMLScriptElement ? script.src : null;
    return resolveScriptRuntime(detectCurrentScriptUrl(src, new Error().stack), __CW_DEFAULT_ORIGIN__, pinnedChannel);
  } catch {
    return resolveScriptRuntime(null, __CW_DEFAULT_ORIGIN__, pinnedChannel);
  }
})();

// Never write settings through a character script. The assistant may re-save the
// whole card for a single variable. AccountStorage belongs to the current Tavern user.
type StorageApi = Pick<Storage, "getItem" | "setItem">;

export function createOriginSettings(readStorage: () => StorageApi | undefined) {
  const { channel, defaultOrigin } = SCRIPT_RUNTIME;
  const temporary = new Map<string | null, string>();
  function key() {
    try {
      const id = getScriptId()?.trim();
      return id ? JSON.stringify(["cw-origin-v1", channel, defaultOrigin, id]) : null;
    } catch {
      return null;
    }
  }
  function read() {
    const name = key();
    if (name) {
      try {
        const storage = readStorage();
        if (storage?.getItem && typeof storage.setItem === "function") {
          const saved = storage.getItem(name);
          return { name, storage, saved };
        }
      } catch {
        /* No persistent preference is available. */
      }
    }
    return { name, storage: undefined, saved: temporary.get(name) };
  }
  function current(state = read()) {
    return normalizeWorkshopOrigin(state.saved ?? scriptVariables().cw_worker_origin, defaultOrigin);
  }
  function open() {
    const state = read();
    const original = current(state);
    return {
      original,
      defaultOrigin,
      persistent: !!state.storage,
      save(value: unknown) {
        const next = normalizeWorkshopOrigin(value, defaultOrigin);
        const latest = read();
        if (latest.name !== state.name || latest.storage !== state.storage || current(latest) !== original)
          throw Error("服务地址或脚本已变更，请重新打开设置。");
        if (next === original) return;
        // An explicit reset must override the legacy script value even on reload.
        const saved = next === defaultOrigin ? "" : next;
        if (!state.name || !state.storage) {
          temporary.set(state.name, saved);
          return;
        }
        try {
          state.storage.setItem(state.name, saved);
          if (state.storage.getItem(state.name) === saved) return;
        } catch {
          /* Keep host diagnostics out of the dialog. */
        }
        throw Error("无法确认酒馆账号设置已保存，请重新打开设置核对。");
      },
    };
  }
  return { current, open };
}
export type OriginSettings = ReturnType<ReturnType<typeof createOriginSettings>["open"]>;
