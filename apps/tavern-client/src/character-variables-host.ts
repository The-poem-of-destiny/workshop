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

/**
 * Resolve the character identifier accepted by `replaceCharacter`:
 * - JS-Slash-Runner >= 4.12.2 exposes `getCurrentCharacterId()` and accepts avatar IDs or `"current"`.
 * - JS-Slash-Runner <= 4.8.9 (pre-`bf19f07`) does NOT accept `"current"` in `replaceCharacter`
 *   (passing `"current"` writes `ch_name: "current"` / `avatar_url: "current.png"`); it requires
 *   the character name from `getCurrentCharacterName()` (or derived from `character.avatar`).
 */
function resolveReplaceTarget(
  persistence: CharacterPersistenceApi,
  character: TavernHelperCharacterSnapshot,
): string | null {
  if (typeof persistence.getCurrentCharacterId === "function") {
    const id = persistence.getCurrentCharacterId();
    return typeof id === "string" && id.trim().length > 0 ? id : "current";
  }
  if (typeof persistence.getCurrentCharacterName === "function") {
    const name = persistence.getCurrentCharacterName();
    if (typeof name === "string" && name.trim().length > 0 && name !== "current") {
      return name;
    }
  }
  if (typeof character.avatar === "string" && character.avatar.endsWith(".png") && character.avatar.length > 4) {
    const derived = character.avatar.slice(0, -4);
    if (derived.trim().length > 0 && derived !== "current") {
      return derived;
    }
  }
  return null;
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
        let character: TavernHelperCharacterSnapshot | null | undefined;
        try {
          character = await persistence.getCharacter("current");
        } catch {
          character = null;
        }
        const target = character ? resolveReplaceTarget(persistence, character) : null;
        if (character && target) {
          const current = cloneJson(variablesApi.getVariables({ type: "character" }) ?? {});
          const nextVariables = cloneJson(updater(current) ?? current);
          const { scripts, extra } = normalizeTavernHelper(character.extensions?.tavern_helper);
          await persistence.replaceCharacter(
            target,
            {
              extensions: {
                tavern_helper: {
                  ...extra,
                  scripts,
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
        let character: TavernHelperCharacterSnapshot | null | undefined;
        try {
          character = await persistence.getCharacter("current");
        } catch {
          character = null;
        }
        const target = character ? resolveReplaceTarget(persistence, character) : null;
        if (character && target) {
          const {
            scripts,
            variables: diskVariables,
            extra,
          } = normalizeTavernHelper(character.extensions?.tavern_helper);
          const scriptNode = findScriptNode(scripts, scriptId);
          if (scriptNode) {
            const currentScriptVars = cloneJson(
              variablesApi.getVariables({ type: "script", script_id: scriptId }) ?? {},
            );
            const nextScriptVars = cloneJson(updater(currentScriptVars) ?? currentScriptVars);
            scriptNode.data = nextScriptVars;
            let liveCharacterVariables = diskVariables;
            try {
              const live = variablesApi.getVariables({ type: "character" });
              if (live && typeof live === "object" && !Array.isArray(live)) {
                liveCharacterVariables = cloneJson(live);
              }
            } catch {
              // Keep diskVariables if live character variables cannot be read.
            }
            await persistence.replaceCharacter(
              target,
              {
                extensions: {
                  tavern_helper: {
                    ...extra,
                    scripts,
                    variables: liveCharacterVariables,
                  },
                },
              },
              { render: "none" },
            );
            return nextScriptVars;
          }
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
