import { cloneValue, hasOwn } from "@workshop/domain";
import { checkCharacterFilename } from "./character-target.js";
import { coerceSubstituteRegex } from "./host-projection.js";
import { type Row, stable } from "./install-model.js";

type Context = ReturnType<NonNullable<typeof SillyTavern.getContext>>;
export type RegexPersistence = {
  context: () => Context | undefined;
  request: typeof fetch;
  editor?: () => { value: string } | null;
};

const placement = [
  ["user_input", 1],
  ["ai_output", 2],
  ["slash_command", 3],
  ["world_info", 5],
  ["reasoning", 6],
] as const;

export function rawRule(row: Row) {
  const source = row.source as Row,
    destination = row.destination as Row;
  return {
    id: row.id,
    scriptName: row.script_name,
    disabled: !row.enabled,
    runOnEdit: row.run_on_edit,
    findRegex: row.find_regex,
    trimStrings: row.trim_strings,
    replaceString: row.replace_string,
    placement: placement.filter(([key]) => source[key] === true).map(([, value]) => value),
    substituteRegex: coerceSubstituteRegex(row.substitute_regex ?? row.substituteRegex),
    minDepth: row.min_depth,
    maxDepth: row.max_depth,
    markdownOnly: destination.display,
    promptOnly: destination.prompt,
  };
}

function selected(ctx: Context | undefined) {
  const id = ctx?.characterId;
  const card = id != null && String(id).trim() ? ctx?.characters?.[Number(id)] : undefined;
  if (
    !card?.avatar?.trim() ||
    card.shallow ||
    !card.data ||
    ctx?.characters?.filter((c) => c?.avatar === card.avatar).length !== 1
  )
    throw Error("无法确定当前角色卡，请重新扫描");
  checkCharacterFilename(card.avatar);
  const raw = card.data.extensions?.regex_scripts ?? [];
  if (!Array.isArray(raw)) throw Error("当前角色正则列表格式异常");
  return { avatar: card.avatar, raw, card };
}

async function readRules(io: RegexPersistence, ctx: Context, avatar: string) {
  const response = await io.request("/api/characters/get", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: ctx.getRequestHeaders!(),
    body: JSON.stringify({ avatar_url: avatar }),
  });
  if (!response.ok) throw Error("无法从酒馆读取角色卡，请重新扫描");
  const card = (await response.json()) as NonNullable<Context["characters"]>[number];
  if (card?.avatar !== avatar || !card.data || card.shallow) throw Error("无法核实角色卡文件，请重新扫描");
  const raw = card.data.extensions?.regex_scripts ?? [];
  if (!Array.isArray(raw)) throw Error("无法核实角色卡正则列表");
  return raw;
}

function preserveRaw(raw: Row[], before: Row[], next: Row[]) {
  if (before.length !== raw.length) throw Error("角色正则与已保存内容不一致，请重新加载");
  const prior = new Map<string | undefined, number[]>();
  for (const [i, row] of before.entries()) {
    if (!raw[i] || raw[i]!.id !== row.id) throw Error("角色正则顺序已改变，请重新扫描");
    const indices = prior.get(row.id) ?? [];
    indices.push(i);
    prior.set(row.id, indices);
  }
  const used = new Map<string | undefined, number>();
  const ambiguous = "正则编号缺失或重复，无法安全修改，请先核对角色卡";
  const result = next.map((row) => {
    const indices = prior.get(row.id);
    const offset = used.get(row.id) ?? 0;
    used.set(row.id, offset + 1);
    if (!indices) {
      if (offset || !row.id) throw Error(ambiguous);
      return rawRule(row);
    }
    const index = indices[offset];
    if (index === undefined) throw Error(ambiguous);
    const original = before[index]!;
    if (stable(original) === stable(row)) return raw[index]!;
    if (!row.id || indices.length !== 1) throw Error(ambiguous);

    // The helper normalizes defaults and hides fields. Patch only visible changes
    // onto the verified raw rule, including when the only change is its name.
    const previous: Row = rawRule(original);
    const updated: Row = { ...raw[index] };
    const incomingRaw = rawRule(row);
    const hasExplicitSubstitute = hasOwn(row, "substitute_regex") || hasOwn(row, "substituteRegex");
    for (const [key, value] of Object.entries(incomingRaw)) {
      if (key === "substituteRegex") {
        if (hasExplicitSubstitute && stable(value) !== stable(updated[key])) {
          updated[key] = value;
        }
        continue;
      }
      if (stable(value) === stable(previous[key])) continue;
      if (key === "placement" && Array.isArray(updated.placement) && Array.isArray(value)) {
        // Only toggle sources represented in the helper. Preserve other host extensions.
        const kept = updated.placement.filter(
          (flag) => !placement.some(([, code]) => code === flag) || value.includes(flag),
        );
        updated.placement = [...kept, ...value.filter((flag) => !kept.includes(flag))];
      } else updated[key] = value;
    }
    return updated;
  });
  // Unrelated duplicates may remain untouched, and removing ALL copies of a duplicated
  // target-owned ID (used === 0) is unambiguous. Never infer partial removal of duplicates
  // or any removal/edit of missing-ID rows.
  for (const [id, indices] of prior) {
    const keptCount = used.get(id) ?? 0;
    if (!id && keptCount !== indices.length) throw Error(ambiguous);
    if (id && indices.length > 1 && keptCount > 0 && keptCount !== indices.length) throw Error(ambiguous);
  }
  return result;
}

function mirrorRegexIntoJsonString(rawJson: string, avatar: string, original: string, next: Row[]): string | null {
  try {
    const parsed = JSON.parse(rawJson) as { avatar?: string; data?: { extensions?: Record<string, unknown> } };
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (parsed.avatar && parsed.avatar !== avatar) return null;
    if (!parsed.data || typeof parsed.data !== "object" || Array.isArray(parsed.data)) return null;
    parsed.data.extensions ??= {};
    if (typeof parsed.data.extensions !== "object" || Array.isArray(parsed.data.extensions)) return null;
    if (stable(parsed.data.extensions.regex_scripts ?? []) !== original) return null;
    parsed.data.extensions.regex_scripts = cloneValue(next);
    return JSON.stringify(parsed);
  } catch {
    return null;
  }
}

async function syncRegexMirrors(io: RegexPersistence, ctx: Context, avatar: string, original: string, next: Row[]) {
  if (typeof ctx.getOneCharacter === "function") {
    try {
      await ctx.getOneCharacter(avatar);
    } catch {
      // Disk and live runtime already verified; fallback to mirroring json_data directly below.
    }
  }
  const { card, raw } = selected(io.context());
  if (card.avatar !== avatar || stable(raw) !== stable(next))
    throw Error("刷新时角色卡或正则已改变，请重新加载并核对保存结果");
  if (typeof card.json_data === "string" && card.json_data) {
    const updatedCardJson = mirrorRegexIntoJsonString(card.json_data, avatar, original, next);
    if (updatedCardJson) card.json_data = updatedCardJson;
  }
  const field = io.editor?.();
  if (field && typeof field.value === "string" && field.value) {
    const updatedEditorJson = mirrorRegexIntoJsonString(field.value, avatar, original, next);
    if (updatedEditorJson) field.value = updatedEditorJson;
  }
}

// The native API treats an empty avatar list as ALL characters. Construct only a
// one-element list from the verified card, never from the incoming project.
export async function runNativeRules(
  io: RegexPersistence,
  ctx: Context,
  read: () => Row[],
  update: (rows: Row[]) => Row[],
  mode: "preflight" | "write",
) {
  const { avatar, raw } = selected(ctx);
  const original = stable(raw);
  const saved = await readRules(io, ctx, avatar);
  const current = selected(io.context());
  if (current.avatar !== avatar || stable(current.raw) !== original || stable(saved) !== original)
    throw Error("角色卡或已保存的正则已改变，请重新加载并核对");
  const rows = read();
  const next = preserveRaw(saved, rows, update(cloneValue(rows)));
  // Never carry the prepared rows across an earlier worldbook or journal write.
  if (mode !== "write") return;
  const expected = stable(next);
  if (expected === original) return;
  try {
    await ctx.writeExtensionFieldBulk!([avatar], "regex_scripts", next);
  } catch {
    // Never replay a mutation after a lost response. Only a matching disk AND
    // runtime read can confirm success.
  }
  const actual = await readRules(io, ctx, avatar);
  const live = selected(io.context());
  if (live.avatar !== avatar || stable(actual) !== expected || stable(live.raw) !== expected)
    throw Error("正则保存结果与酒馆不一致，请重新加载角色卡后核对");
  await syncRegexMirrors(io, ctx, avatar, original, next);
}
