export type WorldbookPositionGroupKey =
  | "before_character_definition"
  | "after_character_definition"
  | "before_example_messages"
  | "after_example_messages"
  | "before_author_note"
  | "after_author_note"
  | "at_depth"
  | "outlet"
  | "unspecified";

export interface WorldbookPositionGroupMeta {
  key: WorldbookPositionGroupKey;
  label: string;
  hint: string;
}

export const WORLDBOOK_POSITION_GROUPS: readonly WorldbookPositionGroupMeta[] = [
  { key: "before_character_definition", label: "角色定义前", hint: "位于角色设定之前" },
  { key: "after_character_definition", label: "角色定义后", hint: "位于角色设定之后" },
  { key: "before_example_messages", label: "示例消息前", hint: "位于示例对话之前" },
  { key: "after_example_messages", label: "示例消息后", hint: "位于示例对话之后" },
  { key: "before_author_note", label: "作者注释前", hint: "位于作者注释之前" },
  { key: "after_author_note", label: "作者注释后", hint: "位于作者注释之后" },
  { key: "at_depth", label: "按深度插入", hint: "穿插在最近聊天记录中（深度越小越靠后）" },
  { key: "outlet", label: "指定出口", hint: "由模板中的出口占位符决定位置" },
  { key: "unspecified", label: "未指定位置", hint: "未设置具体插入位置" },
] as const;

const POSITION_LABELS: Record<string, string> = Object.fromEntries(
  WORLDBOOK_POSITION_GROUPS.map((group) => [group.key, group.label]),
);

const POSITION_ALIASES: Record<string, WorldbookPositionGroupKey> = {
  before_char: "before_character_definition",
  after_char: "after_character_definition",
  before_character_definition: "before_character_definition",
  after_character_definition: "after_character_definition",
  before_author_note: "before_author_note",
  after_author_note: "after_author_note",
  at_depth: "at_depth",
  before_example_messages: "before_example_messages",
  after_example_messages: "after_example_messages",
  outlet: "outlet",
};

const LEGACY_POSITIONS: readonly WorldbookPositionGroupKey[] = [
  "before_character_definition",
  "after_character_definition",
  "before_author_note",
  "after_author_note",
  "at_depth",
  "before_example_messages",
  "after_example_messages",
  "outlet",
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function positionKey(raw: unknown) {
  if (typeof raw === "string") return POSITION_ALIASES[raw];
  if (typeof raw === "number" && Number.isInteger(raw)) return LEGACY_POSITIONS[raw];
}

export function normalizeWorldbookPositionKey(raw: unknown): WorldbookPositionGroupKey {
  return positionKey(raw) ?? "unspecified";
}

export function positionLabel(entry: Record<string, unknown>): string {
  const position = asRecord(entry.position);
  const raw = position?.type ?? entry.positionType ?? entry.position_type ?? entry.position;
  const key = positionKey(raw) ?? raw;
  if (typeof key === "string") return POSITION_LABELS[key] ?? key;
  return key === undefined || key === null ? "未指定" : "位置 " + String(key);
}
