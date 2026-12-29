import { cloneValue } from "@workshop/domain";
import { checkCharacterFilename, RegexWriteCancelled } from "./character-target.js";
import { type HostFieldDifference, HostFieldReviewUnavailable } from "./dialogs.js";
import { type Row, type ScopedRegexOptions, stable } from "./install-model.js";
import { planNativeRegexScope, strictNativeRegexPlan } from "./regex-scope-plan.js";

export { rawRule } from "./regex-native-rows.js";

type Context = ReturnType<NonNullable<typeof SillyTavern.getContext>>;
export type RegexPersistence = {
  context: () => Context | undefined;
  request: typeof fetch;
  confirm?: (subject: string, diffs: readonly HostFieldDifference[]) => Promise<boolean>;
};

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
  let card: NonNullable<Context["characters"]>[number];
  try {
    card = await response.json();
  } catch {
    throw Error("酒馆角色卡响应异常，请重新扫描");
  }
  if (card?.avatar !== avatar || !card.data || card.shallow) throw Error("无法核实角色卡文件，请重新扫描");
  const raw = card.data.extensions?.regex_scripts ?? [];
  if (!Array.isArray(raw)) throw Error("无法核实角色卡正则列表");
  return raw;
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
  const next = strictNativeRegexPlan(saved, rows, update(cloneValue(rows)));
  // Never carry the prepared rows across an earlier worldbook or journal write.
  if (mode !== "write") return;
  const expected = stable(next);
  if (expected === original) return;
  await writeVerifiedRules(io, ctx, avatar, next);
}

async function writeVerifiedRules(io: RegexPersistence, ctx: Context, avatar: string, next: Row[]) {
  const expected = stable(next);
  // SillyTavern 1.19.1 and 1.20.2 writeExtensionFieldBulk (public/scripts/extensions.js)
  // synchronize runtime, json_data and the active editor themselves. A full card reload
  // here is unrelated to our write and could disturb the player's active editor/chat.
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
}

// Fresh raw state supplies the write; the review token contains only the exact local
// difference evidence and is not carried across operations. No retry after a write.
export async function runScopedRules(
  io: RegexPersistence,
  ctx: Context,
  before: Row[],
  after: Row[],
  reviewed?: string,
  checkContext?: () => void,
  options?: ScopedRegexOptions,
): Promise<string> {
  let proposal: { avatar: string; current: Row[]; saved: Row[]; next: Row[]; token: string; needsWrite: boolean };
  try {
    checkContext?.();
    const { avatar } = selected(ctx);
    const saved = await readRules(io, ctx, avatar);
    const live = selected(io.context());
    if (live.avatar !== avatar) throw Error("当前角色卡已切换，请重新扫描");
    const current = cloneValue(live.raw);
    const { next, changes, needsWrite } = planNativeRegexScope(before, after, current, saved, options);
    const token = changes.length ? stable(changes) : "";
    if (token && token !== reviewed) {
      let approved = false;
      try {
        approved = Boolean(await io.confirm?.(`角色卡「${avatar}」正则：`, changes));
      } catch (error) {
        if (error instanceof HostFieldReviewUnavailable) throw error;
        throw Error("当前酒馆无法完整显示本次正则差异，尚未写入；请在酒馆核对并保存。");
      }
      if (!approved) throw Error("已取消正则操作，当前编辑和已保存内容均未被更改。");
    }
    checkContext?.();
    const checked = selected(io.context());
    if (checked.avatar !== avatar || stable(checked.raw) !== stable(current))
      throw Error("核对期间角色卡正则再次变化，请重新预览。");
    proposal = { avatar, current, saved, next, token, needsWrite };
    // Preflight is read-only. The write path re-plans against the latest state.
    if (reviewed === undefined) return token;
    if (token && stable(await readRules(io, ctx, avatar)) !== stable(saved))
      throw Error("核对期间已保存的正则再次变化，请重新预览。");
    checkContext?.();
    const final = selected(io.context());
    if (final.avatar !== avatar || stable(final.raw) !== stable(current))
      throw Error("核对期间当前角色卡正则再次变化，请重新预览。");
  } catch (error) {
    // The caller can distinguish a known pre-write cancellation/review problem
    // from an ambiguous host write. Do not include raw private values in errors.
    throw new RegexWriteCancelled(error instanceof Error ? error.message : "核对角色正则失败，请重新预览");
  }
  if (proposal.needsWrite) await writeVerifiedRules(io, ctx, proposal.avatar, proposal.next);
  return proposal.token;
}
