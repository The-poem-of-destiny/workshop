type VariableTable = Record<string, unknown>;

export interface TavernHelperCharacterSnapshot {
  avatar?: unknown;
  extensions?: {
    tavern_helper?: unknown;
    [key: string]: unknown;
  };
}

export interface CharacterPersistenceApi {
  getCharacter?: (nameOrId: string) => Promise<TavernHelperCharacterSnapshot | null | undefined>;
  replaceCharacter?: (
    nameOrId: string,
    character: {
      extensions: {
        tavern_helper: {
          scripts: unknown[];
          variables: VariableTable;
          [key: string]: unknown;
        };
      };
    },
    options?: { render?: "debounced" | "immediate" | "none" },
  ) => Promise<unknown>;
  getCurrentCharacterId?: () => string | null | undefined;
  getCurrentCharacterName?: () => string | null | undefined;
}

export interface VariableHostApi {
  getVariables: (options: { type: "script"; script_id: string } | { type: "character" }) => VariableTable;
  updateVariablesWith: (
    updater: (variables: VariableTable) => VariableTable,
    options: { type: "script"; script_id: string } | { type: "character" },
  ) => VariableTable | Promise<VariableTable | undefined>;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function readLiveCharacterVariables(variablesApi: VariableHostApi): VariableTable | null {
  try {
    const live = variablesApi.getVariables({ type: "character" });
    if (live && typeof live === "object" && !Array.isArray(live)) {
      return cloneJson(live);
    }
  } catch {
    // Ignore when live character variables cannot be read.
  }
  return null;
}

function normalizeTavernHelper(raw: unknown): {
  scripts: unknown[];
  variables: VariableTable;
  extra: Record<string, unknown>;
} {
  let obj: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    try {
      obj = cloneJson(Object.fromEntries(raw) as Record<string, unknown>);
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === "object") {
    obj = cloneJson(raw as Record<string, unknown>);
  }
  const { scripts, variables, ...extra } = obj;
  return {
    scripts: Array.isArray(scripts) ? scripts : [],
    variables:
      variables && typeof variables === "object" && !Array.isArray(variables) ? (variables as VariableTable) : {},
    extra,
  };
}

function findScriptNode(nodes: unknown[], scriptId: string): Record<string, unknown> | null {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const record = node as Record<string, unknown>;
    if (record.type === "folder" && Array.isArray(record.scripts)) {
      const nested = findScriptNode(record.scripts, scriptId);
      if (nested) return nested;
      continue;
    }
    if (record.id === scriptId) {
      return record;
    }
  }
  return null;
}

interface CapturedCharacterIdentity {
  supportsId: boolean;
  capturedId: string | null;
  capturedName: string | null;
  readTarget: string;
}

function captureCharacterIdentity(persistence: CharacterPersistenceApi): CapturedCharacterIdentity {
  const supportsId = typeof persistence.getCurrentCharacterId === "function";
  const capturedId = supportsId ? nonEmptyString(persistence.getCurrentCharacterId!()) : null;
  const rawName =
    typeof persistence.getCurrentCharacterName === "function"
      ? nonEmptyString(persistence.getCurrentCharacterName())
      : null;
  const capturedName = rawName && rawName !== "current" ? rawName : null;
  const readTarget = supportsId ? (capturedId ?? "current") : (capturedName ?? "current");
  return { supportsId, capturedId, capturedName, readTarget };
}

/**
 * Bind `replaceCharacter`'s write target strictly to the character identity captured BEFORE
 * awaiting `getCharacter` and the returned snapshot's `avatar`, so a mid-await character switch
 * can never write character A's `tavern_helper` snapshot onto character B.
 *
 * - JS-Slash-Runner >= 4.12.2 (`supportsId`): uses `snapshot.avatar` (or `capturedId`).
 * - JS-Slash-Runner <= 4.8.9 (`!supportsId`): uses `capturedName` (or `snapshot.avatar` without `.png`),
 *   never `"current"` (which writes `ch_name: "current"` / `avatar_url: "current.png"`).
 */
function resolveBoundReplaceTarget(
  identity: CapturedCharacterIdentity,
  character: TavernHelperCharacterSnapshot,
): { kind: "target"; target: string } | { kind: "mismatch" } | { kind: "unresolved" } {
  const snapshotAvatar = nonEmptyString(character.avatar);
  if (identity.supportsId) {
    if (identity.capturedId && snapshotAvatar && snapshotAvatar !== identity.capturedId) {
      return { kind: "mismatch" };
    }
    const target = snapshotAvatar ?? identity.capturedId;
    return target ? { kind: "target", target } : { kind: "unresolved" };
  }
  const rawDerived =
    snapshotAvatar && snapshotAvatar.endsWith(".png") && snapshotAvatar.length > 4
      ? nonEmptyString(snapshotAvatar.slice(0, -4))
      : null;
  const snapshotName = rawDerived && rawDerived !== "current" ? rawDerived : null;
  if (identity.capturedName && snapshotName && snapshotName !== identity.capturedName) {
    return { kind: "mismatch" };
  }
  const target = identity.capturedName ?? snapshotName;
  return target ? { kind: "target", target } : { kind: "unresolved" };
}

export function resolveCharacterPersistenceApi(root: unknown = globalThis): CharacterPersistenceApi | undefined {
  if (!root || typeof root !== "object") return undefined;
  const candidate = root as CharacterPersistenceApi & { TavernHelper?: CharacterPersistenceApi };
  const extract = (source: CharacterPersistenceApi | undefined): CharacterPersistenceApi | undefined => {
    if (typeof source?.getCharacter !== "function" || typeof source?.replaceCharacter !== "function") return undefined;
    return {
      getCharacter: source.getCharacter,
      replaceCharacter: source.replaceCharacter,
      ...(typeof source.getCurrentCharacterId === "function"
        ? { getCurrentCharacterId: source.getCurrentCharacterId }
        : {}),
      ...(typeof source.getCurrentCharacterName === "function"
        ? { getCurrentCharacterName: source.getCurrentCharacterName }
        : {}),
    };
  };
  return extract(candidate) ?? extract(candidate.TavernHelper);
}

/**
 * TavernHelper's `updateVariablesWith` for `{ type: "character" }` and `{ type: "script" }`
 * mutates Pinia/Vue refs synchronously and returns before its deep watcher finishes
 * `POST /api/characters/edit`. Rapid consecutive writes (`persistPending` -> `updatePack` ->
 * `persistComplete`) or an immediate page reload therefore race and leave torn state on disk.
 *
 * When TavernHelper's `getCharacter` + `replaceCharacter` are available, we serialize writes
 * and persist the updated `tavern_helper` payload directly via `replaceCharacter(target, ..., { render: "none" })`,
 * which awaits `/api/characters/edit`, refreshes the character from disk, and calls `store.forceReload()`
 * under `ignoreUpdates` (avoiding any competing background watcher save).
 */
function readLiveScriptVariables(variablesApi: VariableHostApi, scriptId: string): VariableTable | null {
  try {
    return cloneJson(variablesApi.getVariables({ type: "script", script_id: scriptId }) ?? {});
  } catch {
    return null;
  }
}

async function loadBoundCharacter(
  persistence: CharacterPersistenceApi,
  identity: CapturedCharacterIdentity,
  mismatchMessage: string,
): Promise<{
  target: string;
  scripts: unknown[];
  diskVariables: VariableTable;
  extra: Record<string, unknown>;
} | null> {
  if (typeof persistence.getCharacter !== "function") return null;
  let character: TavernHelperCharacterSnapshot | null | undefined;
  try {
    character = await persistence.getCharacter(identity.readTarget);
  } catch {
    return null;
  }
  if (!character) return null;
  const bound = resolveBoundReplaceTarget(identity, character);
  if (bound.kind === "mismatch") throw new Error(mismatchMessage);
  if (bound.kind !== "target") return null;
  const { scripts, variables: diskVariables, extra } = normalizeTavernHelper(character.extensions?.tavern_helper);
  return { target: bound.target, scripts, diskVariables, extra };
}

export function createCharacterVariableHost(
  variablesApi: VariableHostApi,
  getPersistence: () => CharacterPersistenceApi | null | undefined,
) {
  let writeQueue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = writeQueue.then(task, task);
    writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function updateCharacterVariables(
    updater: (variables: VariableTable) => VariableTable | undefined,
  ): Promise<VariableTable> {
    return enqueue(async () => {
      const persistence = getPersistence();
      if (typeof persistence?.getCharacter === "function" && typeof persistence?.replaceCharacter === "function") {
        // Capture identity and live variables synchronously BEFORE awaiting getCharacter.
        const identity = captureCharacterIdentity(persistence);
        const liveBefore = readLiveCharacterVariables(variablesApi);
        const loaded = await loadBoundCharacter(
          persistence,
          identity,
          "角色卡已切换，已取消变量写入以避免覆盖其他角色",
        );
        if (loaded) {
          const current = liveBefore ?? loaded.diskVariables;
          const nextVariables = cloneJson(updater(current) ?? current);
          await persistence.replaceCharacter(
            loaded.target,
            {
              extensions: {
                tavern_helper: {
                  ...loaded.extra,
                  scripts: loaded.scripts,
                  variables: nextVariables,
                },
              },
            },
            { render: "none" },
          );
          return nextVariables;
        }
      }
      const fallback = await variablesApi.updateVariablesWith((vars) => updater(vars) ?? vars, { type: "character" });
      return fallback ?? {};
    });
  }

  async function updateScriptVariables(
    scriptId: string,
    updater: (variables: VariableTable) => VariableTable | undefined,
  ): Promise<VariableTable> {
    return enqueue(async () => {
      const persistence = getPersistence();
      if (typeof persistence?.getCharacter === "function" && typeof persistence?.replaceCharacter === "function") {
        // Capture identity and live variables synchronously BEFORE awaiting getCharacter.
        const identity = captureCharacterIdentity(persistence);
        const liveCharBefore = readLiveCharacterVariables(variablesApi);
        const liveScriptBefore = readLiveScriptVariables(variablesApi, scriptId);
        const loaded = await loadBoundCharacter(
          persistence,
          identity,
          "角色卡已切换，已取消脚本变量写入以避免覆盖其他角色",
        );
        const scriptNode = loaded ? findScriptNode(loaded.scripts, scriptId) : null;
        if (loaded && scriptNode) {
          const fallbackScriptData =
            scriptNode.data && typeof scriptNode.data === "object" && !Array.isArray(scriptNode.data)
              ? cloneJson(scriptNode.data as VariableTable)
              : {};
          const currentScriptVars = liveScriptBefore ?? fallbackScriptData;
          const nextScriptVars = cloneJson(updater(currentScriptVars) ?? currentScriptVars);
          scriptNode.data = nextScriptVars;
          await persistence.replaceCharacter(
            loaded.target,
            {
              extensions: {
                tavern_helper: {
                  ...loaded.extra,
                  scripts: loaded.scripts,
                  variables: liveCharBefore ?? loaded.diskVariables,
                },
              },
            },
            { render: "none" },
          );
          return nextScriptVars;
        }
      }
      const fallback = await variablesApi.updateVariablesWith((vars) => updater(vars) ?? vars, {
        type: "script",
        script_id: scriptId,
      });
      return fallback ?? {};
    });
  }

  return {
    updateCharacterVariables,
    updateScriptVariables,
  };
}
