import { cloneValue, hasOwn } from "@workshop/domain";
import { PACK_SLOTS, type PackKind } from "@workshop/domain/start-pack";
import { CharacterWriteConflict, checkCharacterFilename } from "./character-target.js";
import { type HostFieldDifference, HostFieldReviewUnavailable } from "./dialogs.js";
import { stable } from "./install-model.js";
import { inspectExternalPackContainer, isPlainRecord } from "./pack-host.js";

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
  "4.13.2",
]);

export function supportsOpeningSync(version: unknown) {
  return typeof version === "string" && testedHelpers.has(version);
}

type Context = ReturnType<NonNullable<typeof SillyTavern.getContext>>;
type Settings = { scripts: unknown[]; variables: Record<string, unknown> };
type OpeningIO = {
  context: () => Context | undefined;
  editor: () => { value: string } | null;
  editorAvatar?: () => string | undefined;
  confirm?: (subject: string, differences: readonly HostFieldDifference[], action: string) => Promise<boolean>;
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
  return { ctx, avatar: card.avatar, card, data: card.data };
}

// ST fills #avatar_url_pole and #character_json_data together from its
// selected-card editor. The JSON need not carry its own avatar.
function requireEditorAvatar(io: OpeningIO, avatar: string) {
  if (io.editorAvatar?.() !== avatar)
    throw new CharacterWriteConflict("角色编辑器仍指向其他角色卡或位置未确认，请切回目标角色后重试。");
}

// Only touch the JSON mirror of the verified extension. Re-selecting a card
// would reset the visible editor fields and could change the active chat.
function editorSnapshot(io: OpeningIO, expected: unknown) {
  const field = io.editor();
  if (!field?.value) return null;
  requireEditorAvatar(io, selected(io).avatar);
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

async function persistStrict(
  io: OpeningIO,
  update: (current: unknown) => unknown,
  dryRun: boolean,
  allowReset = false,
) {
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

export class OpeningWriteCancelled extends CharacterWriteConflict {}

type OpeningOptions = { allowReset?: boolean; reviewed?: string; checkOperation?: () => void };

function externalSlots(raw: unknown) {
  const inspected = inspectExternalPackContainer("start", raw);
  if (!inspected.ok) throw new CharacterWriteConflict(inspected.reason);
  return inspected.external;
}

function slotsFromHelper(helper: unknown) {
  if (helper === undefined) return undefined;
  if (!isPlainRecord(helper) || (helper.variables !== undefined && !isPlainRecord(helper.variables)))
    throw new CharacterWriteConflict("酒馆助手变量结构异常，请先在酒馆核对。");
  return isPlainRecord(helper.variables) ? helper.variables[container] : undefined;
}

function changeSlots(before: unknown, after: unknown) {
  const old = externalSlots(before),
    wanted = externalSlots(after);
  const keys = [...new Set([...Object.keys(old), ...Object.keys(wanted)])].filter(
    (key) => !equal(old[key], wanted[key]),
  );
  return { old, wanted, keys };
}

function applySlots(
  raw: unknown,
  change: ReturnType<typeof changeSlots>,
  item: string,
  differences: HostFieldDifference[],
) {
  const existing = externalSlots(raw);
  const next = { ...existing };
  for (const key of change.keys) {
    if (key in Object.prototype) throw new CharacterWriteConflict("开局设定名称不可安全写入");
    const current = change.old[key],
      wanted = change.wanted[key],
      saved = existing[key];
    if (!equal(saved, current) && !equal(saved, wanted)) {
      const note = (field: string, current: unknown, saved: unknown, result: unknown) => {
        if (equal(saved, current) || equal(saved, result)) return;
        if (isPlainRecord(current) && isPlainRecord(saved) && isPlainRecord(result)) {
          for (const k of new Set([...Object.keys(current), ...Object.keys(saved), ...Object.keys(result)]))
            note(field + " · " + k, current[k], saved[k], result[k]);
        } else
          differences.push({
            item,
            field,
            current,
            saved,
            result,
            ...(item === "已保存的开局" ? {} : { currentLabel: "预览时", savedLabel: item }),
          });
      };
      note(key, current, saved, wanted);
    }
    if (wanted === undefined) delete next[key];
    else next[key] = wanted;
  }
  const root = isPlainRecord(raw) ? raw : {};
  return { user: null, ...root, [externalField]: next };
}

function readHelper(data: { extensions?: Record<string, unknown> } | undefined) {
  return data?.extensions?.tavern_helper;
}

function runtimeSettings(io: OpeningIO, avatar: string) {
  const active = selected(io);
  if (active.avatar !== avatar) throw new CharacterWriteConflict("角色卡已切换，请重新核对。");
  const settings = io.read();
  const helper = readHelper(active.data);
  // The audited TH watcher skips /characters/edit only when the entire live
  // extension matches its store. A pending helper write is not ours to finish.
  if ((helper !== undefined && !isPlainRecord(helper)) || !equal({ scripts: [], variables: {}, ...helper }, settings))
    throw new CharacterWriteConflict(
      "酒馆助手有尚未同步的脚本或变量；请先在酒馆保存编辑，避免整张角色卡被旧数据覆盖。",
    );
  return { ...active, settings };
}

function localMirrors(
  io: OpeningIO,
  avatar: string,
  change: ReturnType<typeof changeSlots>,
  differences: HostFieldDifference[],
) {
  const { card } = selected(io);
  const field = io.editor();
  if (field?.value) requireEditorAvatar(io, avatar);
  const mirror = (raw: unknown, label: string, save: (json: string) => void) => {
    if (raw == null || raw === "") return [];
    let json: unknown;
    try {
      json = JSON.parse(String(raw));
    } catch {
      throw new CharacterWriteConflict(changed);
    }
    if (!isPlainRecord(json) || !isPlainRecord(json.data) || (json.avatar && json.avatar !== avatar))
      throw new CharacterWriteConflict(changed);
    const data = json.data;
    if (data.extensions !== undefined && !isPlainRecord(data.extensions)) throw new CharacterWriteConflict(changed);
    const extensions = isPlainRecord(data.extensions) ? data.extensions : {};
    const helper = extensions.tavern_helper;
    const before = slotsFromHelper(helper);
    const next = applySlots(before, change, label, differences);
    if (equal(before, next)) return [];
    const current = isPlainRecord(helper) ? helper : {};
    extensions.tavern_helper = {
      ...current,
      variables: { ...(isPlainRecord(current.variables) ? current.variables : {}), [container]: next },
    };
    data.extensions = extensions;
    return [() => save(JSON.stringify(json))];
  };
  return [
    ...mirror(card.json_data, "角色卡 JSON 镜像", (value) => {
      card.json_data = value;
    }),
    ...(field
      ? mirror(field.value, "角色编辑器草稿", (value) => {
          field.value = value;
        })
      : []),
  ];
}

// Keep the existing ST sparse merge protocol, but never reload the entire card
// for an ordinary slot mutation. The editor and live extension retain their own
// unrelated edits, and the authenticated local helper sees its own updated slots.
async function persistSlots(
  io: OpeningIO,
  update: (current: unknown) => unknown,
  dryRun: boolean,
  options?: OpeningOptions,
) {
  let writing = false;
  try {
    const { avatar, settings } = runtimeSettings(io, selected(io).avatar);
    const before = settings.variables[container];
    const wanted = update(cloneValue(before ?? null));
    if (equal(before, wanted)) return;
    const change = changeSlots(before, wanted);
    if (!change.keys.length) {
      writing = !dryRun;
      await persistStrict(io, update, dryRun);
      return;
    }
    const readSaved = async () => slotsFromHelper(readHelper(await readDisk(io, avatar)));
    const plan = (saved: unknown) => {
      const differences: HostFieldDifference[] = [];
      const target = applySlots(saved, change, "已保存的开局", differences);
      const active = runtimeSettings(io, avatar);
      const next = applySlots(active.settings.variables[container], change, "现在显示的开局", differences);
      const mirrors = localMirrors(io, avatar, change, differences);
      const patch = delta(saved, target, false, ["variables", container]);
      return { active, next, mirrors, differences, target, patch };
    };
    let saved = await readSaved();
    let planned = plan(saved);
    const signature = () => (planned.differences.length ? stable(planned.differences) : undefined);
    const evidence = signature();
    if (evidence && evidence !== options?.reviewed) {
      if (!(await io.confirm?.("角色卡 " + avatar, planned.differences, "更新开局")))
        throw new CharacterWriteConflict("已取消，本次未修改本作品的开局。");
    }
    if (dryRun) return evidence;
    saved = await readSaved();
    planned = plan(saved);
    if (signature() !== evidence) throw new CharacterWriteConflict("确认期间开局再次改变，请重新预览。");
    options?.checkOperation?.();
    writing = true;
    if (!equal(saved, planned.target)) {
      try {
        await post(io, "merge-attributes", {
          avatars: [avatar],
          data: { data: { extensions: { tavern_helper: { variables: { [container]: planned.patch } } } } },
        });
      } catch {
        // A lost acknowledgement is not permission to repeat a write.
      }
    }
    const verify = async () => {
      const actual = externalSlots(await readSaved());
      if (change.keys.some((key) => !equal(actual[key], change.wanted[key]))) throw Error(unconfirmed);
    };
    await verify();
    // Recheck the live store and editor evidence immediately before local sync,
    // since the sparse server write and popup may have taken time.
    const final = plan(saved);
    if (stable(final.differences) !== stable(planned.differences)) throw Error(unconfirmed);
    const { active, next, mirrors } = final;
    const variables = { ...active.settings.variables, [container]: next };
    active.data.extensions ??= {};
    active.data.extensions.tavern_helper = { ...active.settings, variables };
    for (const mirror of mirrors) mirror();
    // Only now does the audited watcher observe the same settings as the live card.
    io.replace(cloneValue(variables));
    if (!equal(io.read(), { ...active.settings, variables })) throw Error(unconfirmed);
    await verify();
    const live = externalSlots(runtimeSettings(io, avatar).settings.variables[container]);
    if (change.keys.some((key) => !equal(live[key], change.wanted[key]))) throw Error(unconfirmed);
  } catch (error) {
    if (writing) throw error;
    if (error instanceof CharacterWriteConflict || error instanceof HostFieldReviewUnavailable)
      throw new OpeningWriteCancelled(error.message, { cause: error });
    throw new OpeningWriteCancelled("无法核实本次开局操作，本次未修改本作品的开局。", { cause: error });
  }
}

export function nativeOpening(io: OpeningIO) {
  return {
    async verifyStoredOpening(projectId: string, expected: unknown) {
      const { avatar } = selected(io);
      const key = PACK_SLOTS.start.idPrefix + projectId;
      const saved = slotsFromHelper(readHelper(await readDisk(io, avatar)));
      if (
        selected(io).avatar !== avatar ||
        !equal(externalSlots(saved)[key], externalSlots(expected)[key]) ||
        !equal(externalSlots(io.read().variables[container])[key], externalSlots(expected)[key])
      )
        throw new CharacterWriteConflict("所选开局与已保存内容不同，请先核对。");
    },
    preflightStart: async (before: unknown, after: unknown, options?: OpeningOptions) => {
      const update = (current: unknown) => {
        if (!equal(before ?? null, current)) throw new CharacterWriteConflict(changed);
        return after;
      };
      // Explicit corrupted-container reset still uses the existing strict path.
      if (options?.allowReset || equal(before, after)) {
        await persistStrict(io, update, true, options?.allowReset);
        return;
      }
      const scope = changeSlots(before, after);
      return persistSlots(
        io,
        (current) => {
          const slots = externalSlots(current);
          if (scope.keys.some((key) => !equal(slots[key], scope.old[key]))) throw new CharacterWriteConflict(changed);
          return applySlots(current, scope, "当前开局", []);
        },
        true,
        options,
      );
    },
    updatePack: (kind: PackKind, update: (current: unknown) => unknown, options?: OpeningOptions) => {
      if (kind !== "start") throw Error("未知开局设定槽位");
      return options?.allowReset ? persistStrict(io, update, false, true) : persistSlots(io, update, false, options);
    },
  };
}
