import { PACK_KINDS, PACK_SLOTS, type PackKind } from "@workshop/domain/start-pack";

type VariableTable = Record<string, unknown>;

const OBJECT_CONSTRUCTOR_SOURCE = Function.prototype.toString.call(Object);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto === null || proto === Object.prototype) return true;
  if (Object.getPrototypeOf(proto) !== null) return false;
  const ctor = Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
  return typeof ctor === "function" && Function.prototype.toString.call(ctor) === OBJECT_CONSTRUCTOR_SOURCE;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function inspectExternalPackContainer(
  kind: PackKind,
  rawContainer: unknown,
): { ok: true; external: Record<string, unknown> } | { ok: false; reason: string } {
  const slot = PACK_SLOTS[kind];
  if (!slot) return { ok: false, reason: `未知受控槽位：${String(kind)}` };
  if (rawContainer === null || rawContainer === undefined) return { ok: true, external: {} };
  if (!isPlainRecord(rawContainer)) {
    return { ok: false, reason: `角色变量 ${slot.containerKey} 不是有效对象` };
  }
  if (
    kind === "start" &&
    "user" in rawContainer &&
    rawContainer.user !== null &&
    rawContainer.user !== undefined &&
    !isPlainRecord(rawContainer.user)
  ) {
    return { ok: false, reason: "角色个人开局设定（dp_content.user）结构异常" };
  }
  const externalValue = rawContainer[slot.externalField];
  if (externalValue === undefined) return { ok: true, external: {} };
  if (!isPlainRecord(externalValue)) {
    return { ok: false, reason: `角色外部设定列表（${slot.containerKey}.${slot.externalField}）结构损坏` };
  }
  return { ok: true, external: externalValue };
}

export function writeExternalPackSlot(
  kind: PackKind,
  rawContainer: unknown,
  projectId: string,
  pack: unknown | null,
): Record<string, unknown> {
  const slot = PACK_SLOTS[kind];
  const inspected = inspectExternalPackContainer(kind, rawContainer);
  if (!inspected.ok) throw new Error(inspected.reason);
  const base: Record<string, unknown> = isPlainRecord(rawContainer) ? cloneJson(rawContainer) : {};
  if (kind === "start" && !("user" in base)) base.user = null;
  const nextExternal: Record<string, unknown> = { ...cloneJson(inspected.external) };
  const slotKey = `${slot.idPrefix}${projectId}`;
  if (pack === null) {
    delete nextExternal[slotKey];
  } else {
    nextExternal[slotKey] = cloneJson(pack);
  }
  base[slot.externalField] = nextExternal;
  return base;
}

export function characterPackHost(
  get: (options: { type: "character" }) => VariableTable,
  update: (updater: (variables: VariableTable) => VariableTable, options: { type: "character" }) => unknown,
) {
  return {
    packs(): Record<PackKind, unknown> {
      const variables = get({ type: "character" }) ?? {};
      const result = {} as Record<PackKind, unknown>;
      for (const kind of PACK_KINDS) {
        const slot = PACK_SLOTS[kind];
        const raw = variables[slot.containerKey];
        result[kind] = raw === undefined ? null : cloneJson(raw);
      }
      return result;
    },
    async updatePack(kind: PackKind, updater: (current: unknown) => unknown): Promise<void> {
      const slot = PACK_SLOTS[kind];
      if (!slot) throw new Error(`未知受控槽位：${String(kind)}`);
      await update(
        (variables) => {
          const raw = variables[slot.containerKey];
          const current = raw === undefined ? null : cloneJson(raw);
          const next = updater(current);
          variables[slot.containerKey] = next === undefined ? null : cloneJson(next);
          return variables;
        },
        { type: "character" },
      );
    },
  };
}
