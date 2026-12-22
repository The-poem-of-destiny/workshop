import { cloneValue, hasOwn } from "@workshop/domain";
import { PACK_SLOTS, type PackKind } from "@workshop/domain/start-pack";
import { CharacterWriteConflict, checkCharacterFilename } from "./character-target.js";
import { stable } from "./install-model.js";
import { isPlainRecord } from "./pack-host.js";

// Audited release builds only. An unknown build may autosave the whole
// card when replaceVariables sees the already persisted helper state.
const testedHelpers = new Set([
  "4.8.14",
  "4.8.15",
  "4.8.16",
  "4.8.17",
  "4.8.18",
  "4.8.19",
  "4.9.0",
  "4.9.1",
  "4.9.2",
  "4.9.3",
  // 4.9.4 fails before character scripts start (upstream Zod regression fixed in 4.9.5).
  "4.9.5",
  "4.10.0",
  "4.11.0",
  "4.11.1",
  "4.11.2",
  "4.11.3",
  "4.12.0",
  "4.12.1",
  "4.12.2",
  "4.12.3",
  "4.13.0",
  "4.13.1",
]);

export function supportsOpeningSync(version: unknown) {
  return typeof version === "string" && testedHelpers.has(version);
}

type Context = ReturnType<NonNullable<typeof SillyTavern.getContext>>;
type Settings = { scripts: unknown[]; variables: Record<string, unknown> };
type OpeningIO = {
  context: () => Context | undefined;
  editor: () => { value: string } | null;
  request: typeof fetch;
  read: () => Settings;
  replace: (variables: Settings["variables"]) => void;
};
const changed = "角色卡、脚本或开局设定与已保存内容不同。请先保存未完成的编辑，再重新载入角色卡并扫描。";
const unconfirmed = "无法确认角色卡保存结果，请重新加载角色卡后核对";
const unset = "__@@UNSET@@__";
const container = PACK_SLOTS.start.containerKey;
const externalField = PACK_SLOTS.start.externalField;
function equal(a: unknown, b: unknown) {
  return a === b || (a !== undefined && b !== undefined && stable(a) === stable(b));
}

// ST's merge-attributes replaces arrays but recursively merges objects.
// Never send untouched scripts, variables, player packs or other extensions.
function delta(before: unknown, after: unknown, allowReset = false, path: readonly string[] = []): unknown {
  if (after === undefined) return unset;
  if (after === unset) throw new CharacterWriteConflict("开局设定含酒馆保留的删除标记");
  if (!isPlainRecord(after)) return after;
  const replaceCorrupted =
    allowReset &&
    path[0] === "variables" &&
    path[1] === container &&
    (path.length === 2 || (path.length === 3 && path[2] === externalField));
  if (before !== undefined && !isPlainRecord(before) && !replaceCorrupted)
    throw new CharacterWriteConflict("当前开局设定字段类型无法安全合并，请核对角色卡");
  const old = isPlainRecord(before) ? before : {};
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(after), ...Object.keys(old)])) {
    const from = hasOwn(old, key) ? old[key] : undefined;
    const to = hasOwn(after, key) ? after[key] : undefined;
    if (equal(from, to)) continue;
    if (key in Object.prototype || (to === undefined && /[.[\]]/.test(key)))
      throw new CharacterWriteConflict("开局设定含无法安全合并的字段名称");
    patch[key] = delta(from, to, allowReset, [...path, key]);
  }
  return patch;
}

function selected(io: OpeningIO) {
  const ctx = io.context();
  const id = ctx?.characterId;
  const card = id != null && String(id).trim() ? ctx?.characters?.[Number(id)] : undefined;
  if (
    !ctx?.getRequestHeaders ||
    !ctx.getOneCharacter ||
    !card?.avatar?.trim() ||
    card.shallow ||
    !card.data ||
    ctx.characters?.filter((c) => c?.avatar === card.avatar).length !== 1
  )
    throw new CharacterWriteConflict(changed);
  checkCharacterFilename(card.avatar);
  return { ctx, avatar: card.avatar, data: card.data };
}

// Only touch the JSON mirror of the verified extension. Re-selecting a card
// would reset the visible editor fields and could change the active chat.
function editorSnapshot(io: OpeningIO, expected: unknown) {
  const field = io.editor();
  if (!field?.value) return null;
  let json: { data?: { extensions?: Record<string, unknown> } };
  try {
    json = JSON.parse(field.value);
  } catch {
    throw new CharacterWriteConflict(changed);
  }
  if (!isPlainRecord(json?.data?.extensions) || !equal(json.data.extensions.tavern_helper, expected))
    throw new CharacterWriteConflict(changed);
  return { field, json, extensions: json.data.extensions };
}

function post(io: OpeningIO, path: string, body: unknown) {
  const { ctx } = selected(io);
  return io.request("/api/characters/" + path, {
    method: "POST",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: ctx.getRequestHeaders!(),
    body: JSON.stringify(body),
  });
}

async function readDisk(io: OpeningIO, avatar: string) {
  const response = await post(io, "get", { avatar_url: avatar });
  if (!response.ok) throw Error(unconfirmed);
  const card = await response.json();
  if (card?.avatar !== avatar || !card.data || card.shallow) throw Error(unconfirmed);
  return card.data;
}

function checkSource(io: OpeningIO, avatar: string, data: unknown, settings: Settings) {
  const active = selected(io);
  if (active.avatar !== avatar || !equal(active.data, data) || !equal(io.read(), settings))
    throw new CharacterWriteConflict(changed);
  return active.ctx;
}

async function persist(io: OpeningIO, update: (current: unknown) => unknown, dryRun: boolean, allowReset = false) {
  const active = selected(io);
  const { avatar } = active;
  const initial = cloneValue(active.data);
  const original = initial.extensions?.tavern_helper;
  const before = io.read();
  const defaults = { scripts: [], variables: {} };
  if (original !== undefined && !isPlainRecord(original)) throw new CharacterWriteConflict(changed);
  if (!equal({ ...defaults, ...original }, before)) throw new CharacterWriteConflict(changed);
  const saved = await readDisk(io, avatar);
  if (!equal(saved, initial)) throw new CharacterWriteConflict(changed);
  checkSource(io, avatar, initial, before);
  editorSnapshot(io, original);
  const raw = before.variables[container];
  const change = update(cloneValue(raw ?? null));
  if (equal(raw, change)) return;
  const next = { scripts: before.scripts, variables: { ...before.variables, [container]: change } };
  const patch = delta(original, next, allowReset);
  if (dryRun) return;
  // Same bulk protocol as writeExtensionFieldBulk. A sparse patch cannot be
  // passed to that wrapper: it replaces the entire in-memory field with it.
  try {
    await post(io, "merge-attributes", { avatars: [avatar], data: { data: { extensions: { tavern_helper: patch } } } });
  } catch {
    // A lost acknowledgement is not permission to repeat the request.
  }
  const expected = { ...initial, extensions: { ...initial.extensions, tavern_helper: next } };
  if (!equal(await readDisk(io, avatar), expected)) throw Error(unconfirmed);
  const ctx = checkSource(io, avatar, initial, before);
  await ctx.getOneCharacter!(avatar);
  checkSource(io, avatar, expected, before);
  const editor = editorSnapshot(io, original);
  if (editor) {
    editor.extensions.tavern_helper = next;
    editor.field.value = JSON.stringify(editor.json);
  }
  // Tested helpers skip the whole-card edit only when the complete settings
  // already equal the live extension. Do not sync a partially matching tree.
  io.replace(cloneValue(next.variables));
  if (!equal(await readDisk(io, avatar), expected)) throw Error(unconfirmed);
  checkSource(io, avatar, expected, next);
}

export function nativeOpening(io: OpeningIO) {
  return {
    preflightStart: (before: unknown, after: unknown, options?: { allowReset?: boolean }) =>
      persist(
        io,
        (current) => {
          if (!equal(before ?? null, current)) throw new CharacterWriteConflict(changed);
          return after;
        },
        true,
        Boolean(options?.allowReset),
      ),
    updatePack: (kind: PackKind, update: (current: unknown) => unknown, options?: { allowReset?: boolean }) => {
      if (kind !== "start") throw Error("未知开局设定槽位");
      return persist(io, update, false, Boolean(options?.allowReset));
    },
  };
}
