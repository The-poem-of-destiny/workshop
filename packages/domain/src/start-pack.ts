import { hasOwn } from "./compat.ts";
import {
  formatWorkshopPackName,
  PACK_SLOTS,
  type StartAssetData,
  type StartContentChoice,
  type StartContentItemKind,
  type StartContentPack,
  type StartFieldBinding,
  type StartInlineContent,
  type StartLibraryContent,
  type StartOpening,
  type StartOrdinaryData,
  type StartPartnerData,
  type StartRarity,
  startChoiceName,
} from "./start-pack-types.ts";

export * from "./start-pack-types.ts";

const UNSAFE_KEYS = /* @__PURE__ */ new Set(["__proto__", "prototype", "constructor"]);
const ST_UNSET_SENTINEL = "__@@UNSET@@__";
const START_CONTENT_KINDS: readonly StartContentItemKind[] = ["equipment", "item", "asset", "skill", "partner"];

function isUnsafeKey(key: string): boolean {
  return UNSAFE_KEYS.has(key) || key in Object.prototype;
}
const RARITIES: readonly StartRarity[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic", "only"];
const ATTRIBUTE_NAMES = ["力量", "敏捷", "体质", "智力", "精神"] as const;
const STRING_FIELDS = ["gender", "race", "identity", "startLocation", "talentLevel"] as const;
const NUMERIC_FIELDS = ["age", "level", "money", "destinyPoints"] as const;
const START_FIELDS: readonly string[] = [
  ...STRING_FIELDS,
  ...NUMERIC_FIELDS,
  "basePoints.力量",
  "basePoints.敏捷",
  "basePoints.体质",
  "basePoints.智力",
  "basePoints.精神",
  "attributePoints.力量",
  "attributePoints.敏捷",
  "attributePoints.体质",
  "attributePoints.智力",
  "attributePoints.精神",
];
const TALENT_POINTS: Readonly<Record<string, number>> = {
  平庸: 20,
  普通: 22,
  出众: 25,
  卓越: 28,
  天纵奇才: 30,
};
const MAX_BASE_POINTS_PER_ATTR = 6;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto === null || proto === Object.prototype) return true;
  if (Object.getPrototypeOf(proto) !== null) return false;
  const ctor = Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
  return (
    typeof ctor === "function" && Function.prototype.toString.call(ctor) === Function.prototype.toString.call(Object)
  );
}

export function isStartContentPackCandidate(value: unknown): boolean {
  return isPlainObject(value) && hasOwn(value, "format") && value.format === "destiny-start-content";
}

class PackReader {
  readonly issues: string[] = [];

  fail(path: string, message: string): void {
    if (this.issues.length < 8) this.issues.push(`${path}：${message}`);
  }

  record(value: unknown, path: string, allowed?: readonly string[]): Record<string, unknown> {
    if (!isPlainObject(value)) {
      this.fail(path, "必须是普通对象");
      return {};
    }
    for (const key of Object.keys(value)) {
      if (isUnsafeKey(key)) this.fail(`${path}.${key}`, "不允许使用此对象键");
      else if (allowed && !allowed.includes(key)) this.fail(`${path}.${key}`, "包含不支持的字段");
    }
    return value;
  }

  own(record: Record<string, unknown>, key: string): unknown {
    return hasOwn(record, key) ? record[key] : undefined;
  }

  string(value: unknown, path: string, nonempty = false, trim = false): string {
    if (typeof value !== "string") {
      this.fail(path, "必须是字符串");
      return "";
    }
    const result = trim ? value.trim() : value;
    if (result === ST_UNSET_SENTINEL) this.fail(path, "不能使用酒馆保留的删除标记");
    if (nonempty && !result.trim()) this.fail(path, "不能为空");
    return result;
  }

  name(value: unknown, path: string, nonempty = true): string {
    const result = this.string(value, path, nonempty, true);
    if (isUnsafeKey(result)) this.fail(path, "不允许使用此名称");
    return result;
  }

  number(value: unknown, path: string, integer = false, min?: number, max?: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.fail(path, "必须是有限数值");
      return 0;
    }
    if (integer && !Number.isInteger(value)) this.fail(path, "必须是整数");
    if (min !== undefined && value < min) this.fail(path, `不得小于 ${min}`);
    if (max !== undefined && value > max) this.fail(path, `不得大于 ${max}`);
    return value;
  }

  boolean(value: unknown, path: string): boolean {
    if (typeof value !== "boolean") {
      this.fail(path, "必须是布尔值");
      return false;
    }
    return value;
  }

  enum<const T extends string>(value: unknown, allowed: readonly T[], path: string): T {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      this.fail(path, `必须是 ${allowed.join(" / ")} 之一`);
      return allowed[0]!;
    }
    return value as T;
  }

  array(value: unknown, path: string): unknown[] {
    if (!Array.isArray(value)) {
      this.fail(path, "必须是数组");
      return [];
    }
    return value;
  }

  strings(value: unknown, path: string): string[] {
    return this.array(value, path).map((entry, index) => this.string(entry, `${path}[${index}]`));
  }

  effects(value: unknown, path: string): Record<string, string> {
    const record = this.record(value, path);
    return Object.fromEntries(
      Object.entries(record)
        .filter(([key]) => !isUnsafeKey(key))
        .map(([key, entry]) => {
          this.name(key, `${path}.${key}`);
          return [key, this.string(entry, `${path}.${key}`)];
        }),
    );
  }

  nestedEffects(value: unknown, path: string): Record<string, Record<string, string>> {
    const record = this.record(value, path);
    return Object.fromEntries(
      Object.entries(record)
        .filter(([key]) => !isUnsafeKey(key))
        .map(([key, entry]) => {
          this.name(key, `${path}.${key}`);
          return [key, this.effects(entry, `${path}.${key}`)];
        }),
    );
  }
}

function readOrdinary(
  reader: PackReader,
  value: unknown,
  path: string,
  kind: "equipment" | "item" | "skill",
  partial = false,
): StartOrdinaryData {
  const extra = kind === "equipment" ? "position" : kind === "item" ? "quantity" : "consume";
  const data = reader.record(value, path, ["name", "type", "tag", "rarity", "effect", "description", extra]);
  const own = (key: string) => reader.own(data, key);
  const base = {
    name: reader.name(partial && own("name") === undefined ? "" : own("name"), `${path}.name`, !partial),
    type: partial && own("type") === undefined ? "" : reader.string(own("type"), `${path}.type`, !partial),
    tag: own("tag") === undefined ? [] : reader.strings(own("tag"), `${path}.tag`),
    rarity:
      partial && own("rarity") === undefined
        ? ("common" as StartRarity)
        : reader.enum(own("rarity"), RARITIES, `${path}.rarity`),
    effect: partial && own("effect") === undefined ? {} : reader.effects(own("effect"), `${path}.effect`),
    description:
      partial && own("description") === undefined ? "" : reader.string(own("description"), `${path}.description`),
  };
  if (kind === "equipment") {
    return {
      ...base,
      position: own("position") === undefined ? "" : reader.string(own("position"), `${path}.position`),
    };
  }
  if (kind === "skill") {
    return { ...base, consume: own("consume") === undefined ? "" : reader.string(own("consume"), `${path}.consume`) };
  }
  return {
    ...base,
    quantity: own("quantity") === undefined ? 1 : reader.number(own("quantity"), `${path}.quantity`, true, 1),
  };
}

function readAsset(reader: PackReader, value: unknown, path: string): StartAssetData {
  const data = reader.record(value, path, [
    "name",
    "rarity",
    "类型",
    "标签",
    "总空间",
    "结算",
    "描述",
    "位置",
    "内部资产",
    "_隐藏",
  ]);
  const own = (key: string) => reader.own(data, key);
  const internals = reader.record(own("内部资产"), `${path}.内部资产`);
  const 内部资产 = Object.fromEntries(
    Object.entries(internals)
      .filter(([key]) => !isUnsafeKey(key))
      .map(([name, item]) => {
        reader.name(name, `${path}.内部资产.${name}`);
        const itemPath = `${path}.内部资产.${name}`;
        const entry = reader.record(item, itemPath, ["品质", "标签", "数量", "效果", "描述", "总占用空间"]);
        return [
          name,
          {
            品质: reader.string(reader.own(entry, "品质"), `${itemPath}.品质`, true),
            标签: reader.strings(reader.own(entry, "标签"), `${itemPath}.标签`),
            数量: reader.number(reader.own(entry, "数量"), `${itemPath}.数量`, true, 1),
            效果: reader.effects(reader.own(entry, "效果"), `${itemPath}.效果`),
            描述: reader.string(reader.own(entry, "描述"), `${itemPath}.描述`),
            总占用空间: reader.string(reader.own(entry, "总占用空间"), `${itemPath}.总占用空间`),
          },
        ];
      }),
  );
  return {
    name: reader.name(own("name"), `${path}.name`),
    rarity: reader.enum(own("rarity"), RARITIES, `${path}.rarity`),
    类型: reader.string(own("类型"), `${path}.类型`, true),
    标签: reader.strings(own("标签"), `${path}.标签`),
    总空间: reader.string(own("总空间"), `${path}.总空间`),
    结算: reader.string(own("结算"), `${path}.结算`),
    描述: reader.string(own("描述"), `${path}.描述`),
    位置: reader.string(own("位置"), `${path}.位置`),
    内部资产,
    _隐藏: own("_隐藏") === undefined ? false : reader.boolean(own("_隐藏"), `${path}._隐藏`),
  };
}

function readPartner(reader: PackReader, value: unknown, path: string): StartPartnerData {
  const data = reader.record(value, path, [
    "name",
    "lifeLevel",
    "level",
    "race",
    "identity",
    "career",
    "personality",
    "like",
    "app",
    "cloth",
    "equip",
    "attributes",
    "stairway",
    "isContract",
    "affinity",
    "comment",
    "backgroundInfo",
    "skills",
  ]);
  const own = (key: string) => reader.own(data, key);
  const attributes = reader.record(own("attributes"), `${path}.attributes`, [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "mind",
  ]);
  const stairway = reader.record(own("stairway"), `${path}.stairway`, [
    "isOpen",
    "elements",
    "powers",
    "laws",
    "godlyRank",
    "godKingdom",
  ]);
  const kingdom =
    reader.own(stairway, "godKingdom") === undefined
      ? {}
      : reader.record(reader.own(stairway, "godKingdom"), `${path}.stairway.godKingdom`, ["name", "description"]);
  return {
    name: reader.name(own("name"), `${path}.name`),
    lifeLevel: reader.string(own("lifeLevel"), `${path}.lifeLevel`),
    level: reader.number(own("level"), `${path}.level`, true, 1, 25),
    race: reader.string(own("race"), `${path}.race`, true),
    identity: reader.strings(own("identity"), `${path}.identity`),
    career: reader.strings(own("career"), `${path}.career`),
    personality: reader.string(own("personality"), `${path}.personality`),
    like: reader.string(own("like"), `${path}.like`),
    app: reader.string(own("app"), `${path}.app`),
    cloth: reader.string(own("cloth"), `${path}.cloth`),
    equip: reader
      .array(own("equip"), `${path}.equip`)
      .map((entry, index) => readOrdinary(reader, entry, `${path}.equip[${index}]`, "equipment", true)),
    attributes: {
      strength: reader.number(reader.own(attributes, "strength"), `${path}.attributes.strength`, true, 0),
      dexterity: reader.number(reader.own(attributes, "dexterity"), `${path}.attributes.dexterity`, true, 0),
      constitution: reader.number(reader.own(attributes, "constitution"), `${path}.attributes.constitution`, true, 0),
      intelligence: reader.number(reader.own(attributes, "intelligence"), `${path}.attributes.intelligence`, true, 0),
      mind: reader.number(reader.own(attributes, "mind"), `${path}.attributes.mind`, true, 0),
    },
    stairway: {
      isOpen: reader.boolean(reader.own(stairway, "isOpen"), `${path}.stairway.isOpen`),
      elements:
        reader.own(stairway, "elements") === undefined
          ? {}
          : reader.nestedEffects(reader.own(stairway, "elements"), `${path}.stairway.elements`),
      powers:
        reader.own(stairway, "powers") === undefined
          ? {}
          : reader.nestedEffects(reader.own(stairway, "powers"), `${path}.stairway.powers`),
      laws:
        reader.own(stairway, "laws") === undefined
          ? {}
          : reader.nestedEffects(reader.own(stairway, "laws"), `${path}.stairway.laws`),
      godlyRank:
        reader.own(stairway, "godlyRank") === undefined
          ? ""
          : reader.string(reader.own(stairway, "godlyRank"), `${path}.stairway.godlyRank`),
      godKingdom: {
        name:
          reader.own(kingdom, "name") === undefined
            ? ""
            : reader.string(reader.own(kingdom, "name"), `${path}.stairway.godKingdom.name`),
        description:
          reader.own(kingdom, "description") === undefined
            ? ""
            : reader.string(reader.own(kingdom, "description"), `${path}.stairway.godKingdom.description`),
      },
    },
    isContract: reader.boolean(own("isContract"), `${path}.isContract`),
    affinity: reader.number(own("affinity"), `${path}.affinity`),
    comment: own("comment") === undefined ? "" : reader.string(own("comment"), `${path}.comment`),
    backgroundInfo:
      own("backgroundInfo") === undefined ? "" : reader.string(own("backgroundInfo"), `${path}.backgroundInfo`),
    skills: reader
      .array(own("skills"), `${path}.skills`)
      .map((entry, index) => readOrdinary(reader, entry, `${path}.skills[${index}]`, "skill")),
  };
}

function readChoice(reader: PackReader, value: unknown, path: string): StartContentChoice {
  const data = reader.record(value, path);
  const source = reader.enum(reader.own(data, "source"), ["official", "inline"], `${path}.source`);
  const kind = reader.enum(reader.own(data, "kind"), START_CONTENT_KINDS, `${path}.kind`);
  reader.record(value, path, source === "official" ? ["source", "kind", "name"] : ["source", "kind", "data"]);
  if (source === "official") {
    return { source: "official", kind, name: reader.name(reader.own(data, "name"), `${path}.name`) };
  }
  if (kind === "asset") {
    return { source: "inline", kind, data: readAsset(reader, reader.own(data, "data"), `${path}.data`) };
  }
  if (kind === "partner") {
    return { source: "inline", kind, data: readPartner(reader, reader.own(data, "data"), `${path}.data`) };
  }
  const ordinary = readOrdinary(reader, reader.own(data, "data"), `${path}.data`, kind);
  if (Object.keys(ordinary.effect).length === 0) {
    reader.fail(`${path}.data.effect`, "请至少填写一项效果");
  }
  return { source: "inline", kind, data: ordinary };
}

function contentNamespace(kind: StartContentItemKind): string {
  return kind === "equipment" || kind === "item" ? "inventory" : kind;
}

function readOpening(reader: PackReader, value: unknown, path: string): StartOpening {
  const data = reader.record(value, path, ["id", "name", "text", "character", "selections"]);
  const text = reader.record(reader.own(data, "text"), `${path}.text`, ["value", "mode"]);
  const characterData = reader.record(reader.own(data, "character"), `${path}.character`, START_FIELDS);
  const character: Record<string, StartFieldBinding> = {};

  for (const [field, raw] of Object.entries(characterData)) {
    if (!START_FIELDS.includes(field)) continue;
    const fieldPath = `${path}.character.${field}`;
    const binding = reader.record(
      raw,
      fieldPath,
      field === "startLocation" ? ["value", "mode", "match"] : ["value", "mode"],
    );
    let parsedValue: string | number;
    if ((STRING_FIELDS as readonly string[]).includes(field)) {
      const str = reader.string(reader.own(binding, "value"), `${fieldPath}.value`, true);
      if (field === "talentLevel" && !hasOwn(TALENT_POINTS, str)) {
        reader.fail(`${fieldPath}.value`, "天赋档位不存在");
      }
      parsedValue = str;
    } else if (field === "level") {
      parsedValue = reader.number(reader.own(binding, "value"), `${fieldPath}.value`, true, 1, 10);
    } else {
      parsedValue = reader.number(
        reader.own(binding, "value"),
        `${fieldPath}.value`,
        true,
        0,
        field.startsWith("basePoints.") ? MAX_BASE_POINTS_PER_ATTR : undefined,
      );
    }
    const mode = reader.enum(reader.own(binding, "mode"), ["required", "recommended"], `${fieldPath}.mode`);
    character[field] =
      field === "startLocation"
        ? {
            value: parsedValue,
            mode,
            match: reader.enum(reader.own(binding, "match"), ["exact", "subtree"], `${fieldPath}.match`),
          }
        : { value: parsedValue, mode };
  }

  const selections = reader.array(reader.own(data, "selections"), `${path}.selections`).map((item, index) => {
    const itemPath = `${path}.selections[${index}]`;
    const record = reader.record(item, itemPath, ["content", "placement", "mode"]);
    const content = readChoice(reader, reader.own(record, "content"), `${itemPath}.content`);
    const mode = reader.enum(reader.own(record, "mode"), ["required", "recommended"], `${itemPath}.mode`);
    if (content.kind === "equipment") {
      const placement =
        reader.own(record, "placement") === undefined
          ? "equipped"
          : reader.enum(reader.own(record, "placement"), ["equipped", "inventory"], `${itemPath}.placement`);
      return { content, placement, mode };
    }
    if (hasOwn(record, "placement")) reader.fail(`${itemPath}.placement`, "仅装备允许指定穿戴或背包去向");
    return { content, mode };
  });

  const seenSelections = new Map<string, number>();
  selections.forEach((selection, index) => {
    const key = `${contentNamespace(selection.content.kind)}:${startChoiceName(selection.content)}`;
    const previous = seenSelections.get(key);
    if (previous !== undefined) {
      reader.fail(
        `${path}.selections[${index}].content`,
        `名称与 selections[${previous}] 重复：${startChoiceName(selection.content)}`,
      );
    } else {
      seenSelections.set(key, index);
    }
  });

  let bp = 0;
  let ap = 0;
  for (const attr of ATTRIBUTE_NAMES) {
    bp += Number(character[`basePoints.${attr}`]?.value ?? 0);
    ap += Number(character[`attributePoints.${attr}`]?.value ?? 0);
  }
  if (bp > 0) {
    const talent = character.talentLevel;
    if (!talent) reader.fail(`${path}.character.talentLevel`, "绑定非零基础点时必须同时绑定天赋");
    else if (bp > (TALENT_POINTS[String(talent.value)] ?? 0)) {
      reader.fail(`${path}.character`, "绑定的基础点超过绑定天赋提供的点数");
    }
  }
  if (ap > 0) {
    const level = character.level;
    if (!level) reader.fail(`${path}.character.level`, "绑定非零额外点时必须同时绑定等级");
    else if (ap > Math.max(0, Number(level.value) - 1)) {
      reader.fail(`${path}.character`, "绑定的额外点超过绑定等级提供的点数");
    }
  }

  return {
    id: reader.name(reader.own(data, "id"), `${path}.id`),
    name: reader.string(reader.own(data, "name"), `${path}.name`, true, true),
    text: {
      value: reader.string(reader.own(text, "value"), `${path}.text.value`, true),
      mode: reader.enum(reader.own(text, "mode"), ["required", "recommended"], `${path}.text.mode`),
    },
    character,
    selections,
  };
}

function readLibraryContent(reader: PackReader, value: unknown, path: string): StartLibraryContent {
  const data = reader.record(value, path, ["id", "category", "content"]);
  const content = readChoice(reader, reader.own(data, "content"), `${path}.content`);
  if (content.source !== "inline") reader.fail(`${path}.content.source`, "内容库条目必须包含完整内嵌内容");
  return {
    id: reader.name(reader.own(data, "id"), `${path}.id`),
    category: reader.string(reader.own(data, "category"), `${path}.category`, true, true),
    content: content as StartInlineContent,
  };
}

function checkUniqueIds(reader: PackReader, entries: readonly { id: string }[], path: string): void {
  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    const previous = seen.get(entry.id);
    if (previous !== undefined) reader.fail(`${path}[${index}].id`, `ID 与 ${path}[${previous}] 重复`);
    else seen.set(entry.id, index);
  });
}

export function parseStartContentPack(
  raw: unknown,
): { ok: true; value: StartContentPack } | { ok: false; error: string } {
  const reader = new PackReader();
  const data = reader.record(raw, "pack", [
    "format",
    "schemaVersion",
    "id",
    "name",
    "officialContentVersion",
    "contents",
    "openings",
  ]);
  if (reader.own(data, "format") !== "destiny-start-content") {
    reader.fail("pack.format", "必须是 destiny-start-content（请从角色卡自定义开局的「分享导出」生成）");
  }
  if (reader.own(data, "schemaVersion") !== 1) {
    reader.fail("pack.schemaVersion", "仅支持 schemaVersion 1");
  }
  const id = reader.name(reader.own(data, "id"), "pack.id");
  if (id !== String(reader.own(data, "id") ?? "")) {
    reader.fail("pack.id", "包 ID 不能包含首尾空白");
  }
  const name = reader.string(reader.own(data, "name"), "pack.name", true, true);
  const officialContentVersion = reader.string(
    reader.own(data, "officialContentVersion"),
    "pack.officialContentVersion",
    true,
  );
  const contents = reader
    .array(reader.own(data, "contents"), "pack.contents")
    .map((entry, index) => readLibraryContent(reader, entry, `pack.contents[${index}]`));
  const openings = reader
    .array(reader.own(data, "openings"), "pack.openings")
    .map((entry, index) => readOpening(reader, entry, `pack.openings[${index}]`));
  checkUniqueIds(reader, contents, "pack.contents");
  checkUniqueIds(reader, openings, "pack.openings");

  if (reader.issues.length > 0) {
    return { ok: false, error: `开局设定包格式不正确：${reader.issues[0]}` };
  }
  return {
    ok: true,
    value: {
      format: "destiny-start-content",
      schemaVersion: 1,
      id,
      name,
      officialContentVersion,
      contents,
      openings,
    },
  };
}

export function formatWorkshopPackId(projectId?: string | null, fallbackId = "cw:preview"): string {
  const cleanProjectId = typeof projectId === "string" ? projectId.trim() : "";
  if (cleanProjectId && !isUnsafeKey(cleanProjectId)) {
    return `${PACK_SLOTS.start.idPrefix}${cleanProjectId}`;
  }
  const cleanFallback = fallbackId.trim();
  return cleanFallback && !isUnsafeKey(cleanFallback) ? cleanFallback : "cw:preview";
}

/** Mutates or constructs a canonical Workshop StartContentPack with `[工坊]` name and `cw:<projectId>` ID. */
export function normalizeStartContentPack(raw: unknown, projectId?: string | null): StartContentPack {
  const parsed = parseStartContentPack(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  const pack = parsed.value;
  return {
    ...pack,
    id: formatWorkshopPackId(projectId, pack.id),
    name: formatWorkshopPackName(pack.name),
  };
}

export function removeStartPackEntry(
  raw: unknown,
  entryKey: string,
): { found: boolean; remaining: number; serialized: string } {
  const parsed = parseStartContentPack(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  const pack = parsed.value;
  let found = false;

  if (entryKey.startsWith("opening:")) {
    const targetId = entryKey.slice("opening:".length);
    const nextOpenings = pack.openings.filter((item) => item.id !== targetId);
    if (nextOpenings.length !== pack.openings.length) {
      found = true;
      pack.openings = nextOpenings;
    }
  } else if (entryKey.startsWith("content:")) {
    const targetId = entryKey.slice("content:".length);
    const nextContents = pack.contents.filter((item) => item.id !== targetId);
    if (nextContents.length !== pack.contents.length) {
      found = true;
      pack.contents = nextContents;
    }
  }

  const remaining = pack.openings.length + pack.contents.length;
  return {
    found,
    remaining,
    serialized: remaining > 0 ? JSON.stringify(pack) : "",
  };
}
