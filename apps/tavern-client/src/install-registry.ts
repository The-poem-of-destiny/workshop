import { createCharacterVariableHost, resolveCharacterPersistenceApi } from "./character-variables-host.js";
import { detectCurrentScriptUrl, normalizeWorkshopOrigin, resolveScriptRuntime } from "./lib.js";

const ORIGIN_VARIABLE = "cw_worker_origin";

const characterVariableHost = createCharacterVariableHost(
  {
    getVariables: (options) => getVariables(options),
    updateVariablesWith: (updater, options) => updateVariablesWith(updater, options),
  },
  () => resolveCharacterPersistenceApi(),
);

export const SCRIPT_RUNTIME = (() => {
  try {
    const script = typeof document !== "undefined" ? document.currentScript : null;
    const src = script instanceof HTMLScriptElement ? script.src : null;
    return resolveScriptRuntime(detectCurrentScriptUrl(src, new Error().stack), __CW_DEFAULT_ORIGIN__);
  } catch {
    return { channel: "stable" as const, defaultOrigin: __CW_DEFAULT_ORIGIN__ };
  }
})();

export function scriptVariables(): Record<string, unknown> {
  try {
    return getVariables({ type: "script", script_id: getScriptId() }) ?? {};
  } catch {
    return {};
  }
}

export async function saveCharacterVariables(
  updater: (variables: Record<string, unknown>) => Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return characterVariableHost.updateCharacterVariables(updater);
}

export async function saveScriptVariables(updater: (variables: Record<string, unknown>) => void): Promise<void> {
  await characterVariableHost.updateScriptVariables(getScriptId(), (variables) => {
    updater(variables);
    return variables;
  });
}

export function workshopOrigin(): string {
  const variables = scriptVariables();
  return normalizeWorkshopOrigin(variables[ORIGIN_VARIABLE], SCRIPT_RUNTIME.defaultOrigin);
}
