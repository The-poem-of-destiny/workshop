type VariableTable = Record<string, unknown>;

export interface TavernHelperCharacterSnapshot {
  extensions?: {
    tavern_helper?: unknown;
    [key: string]: unknown;
  };
}

export interface CharacterPersistenceApi {
  getCharacter?: (nameOrId: "current") => Promise<TavernHelperCharacterSnapshot | null | undefined>;
  replaceCharacter?: (
    nameOrId: "current",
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

export function resolveCharacterPersistenceApi(root: unknown = globalThis): CharacterPersistenceApi | undefined {
  if (!root || typeof root !== "object") return undefined;
  const candidate = root as CharacterPersistenceApi & { TavernHelper?: CharacterPersistenceApi };
  if (typeof candidate.getCharacter === "function" && typeof candidate.replaceCharacter === "function") {
    return { getCharacter: candidate.getCharacter, replaceCharacter: candidate.replaceCharacter };
  }
  if (
    typeof candidate.TavernHelper?.getCharacter === "function" &&
    typeof candidate.TavernHelper?.replaceCharacter === "function"
  ) {
    return {
      getCharacter: candidate.TavernHelper.getCharacter,
      replaceCharacter: candidate.TavernHelper.replaceCharacter,
    };
  }
  return undefined;
}

/**
 * TavernHelper's `updateVariablesWith` for `{ type: "character" }` and `{ type: "script" }`
 * mutates Pinia/Vue refs synchronously and returns before its deep watcher finishes
 * `POST /api/characters/edit`. Rapid consecutive writes (`persistPending` -> `updatePack` ->
 * `persistComplete`) or an immediate page reload therefore race and leave torn state on disk.
 *
 * When TavernHelper's `getCharacter` + `replaceCharacter` are available, we serialize writes
 * and persist the updated `tavern_helper` payload directly via `replaceCharacter("current", ..., { render: "none" })`,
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
    updater: (variables: VariableTable) => VariableTable,
  ): Promise<VariableTable> {
    return enqueue(async () => {
      const persistence = getPersistence();
      if (typeof persistence?.getCharacter === "function" && typeof persistence?.replaceCharacter === "function") {
        const current = cloneJson(variablesApi.getVariables({ type: "character" }) ?? {});
        const nextVariables = cloneJson(updater(current));
        const character = await persistence.getCharacter("current");
        const { scripts, extra } = normalizeTavernHelper(character?.extensions?.tavern_helper);
        await persistence.replaceCharacter(
          "current",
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
      const fallback = await variablesApi.updateVariablesWith(updater, { type: "character" });
      return fallback ?? {};
    });
  }

  async function updateScriptVariables(
    scriptId: string,
    updater: (variables: VariableTable) => VariableTable,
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
        if (character) {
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
            const nextScriptVars = cloneJson(updater(currentScriptVars));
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
              "current",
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
      const fallback = await variablesApi.updateVariablesWith(updater, { type: "script", script_id: scriptId });
      return fallback ?? {};
    });
  }

  return {
    updateCharacterVariables,
    updateScriptVariables,
  };
}
