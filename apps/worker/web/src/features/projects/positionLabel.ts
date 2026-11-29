const POSITION_LABELS: Record<string, string> = {
  before_character_definition: "角色定义前",
  after_character_definition: "角色定义后",
  before_author_note: "作者注释前",
  after_author_note: "作者注释后",
  at_depth: "按深度插入",
  before_example_messages: "示例消息前",
  after_example_messages: "示例消息后",
  outlet: "指定出口",
};

const POSITION_ALIASES: Record<string, string> = {
  before_char: "before_character_definition",
  after_char: "after_character_definition",
};

const LEGACY_POSITIONS = [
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

export function positionLabel(entry: Record<string, unknown>): string {
  const position = asRecord(entry.position);
  const raw = position?.type ?? entry.positionType ?? entry.position_type ?? entry.position;
  if (typeof raw === "string") {
    const normalized = POSITION_ALIASES[raw] ?? raw;
    return POSITION_LABELS[normalized] ?? normalized;
  }
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < LEGACY_POSITIONS.length) {
    const normalized = LEGACY_POSITIONS[raw] ?? "";
    return normalized ? (POSITION_LABELS[normalized] ?? normalized) : `位置 ${raw}`;
  }
  if (raw === undefined || raw === null) return "未指定";
  return `位置 ${String(raw)}`;
}
