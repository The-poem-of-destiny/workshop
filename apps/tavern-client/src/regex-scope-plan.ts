import { hasOwn } from "@workshop/domain";
import type { HostFieldDifference } from "./dialogs.js";
import { type Row, type ScopedRegexOptions, stable } from "./install-model.js";
import { changedRawRuleFields, patchRawRule, rawRule } from "./regex-native-rows.js";

const same = (a: unknown, b: unknown) => (a === undefined) === (b === undefined) && stable(a) === stable(b);
const keyOf = (row: Row) => (typeof row.id === "string" && row.id ? row.id : "");
const ambiguity = () => Error("正则编号缺失、重复或所选规则归属已改变，请重新预览并核对。");

function groups(rows: Row[]) {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const id = keyOf(row);
    const group = result.get(id) ?? [];
    group.push(row);
    result.set(id, group);
  }
  return result;
}

const rawFields: Record<string, string> = {
  disabled: "规则状态",
  scriptName: "规则名",
  findRegex: "查找表达式",
  replaceString: "替换文本",
  placement: "作用位置",
  substituteRegex: "宏替换",
  trimStrings: "去除文本",
  runOnEdit: "编辑时运行",
  minDepth: "最小深度",
  maxDepth: "最大深度",
};

// ST getTavernRegexes displays !disabled, and both native regex engines
// interpret Number(substituteRegex) with raw-mode fallback. Preserve equivalent
// native representations instead of forcing default columns into old rules.
function sameNativeField(field: string, a: unknown, b: unknown) {
  if (field === "disabled") return Boolean(a) === Boolean(b);
  if (field === "substituteRegex") {
    const mode = (value: unknown) =>
      value == null
        ? 0
        : (typeof value === "number" || (typeof value === "string" && ["0", "1", "2"].includes(value.trim()))) &&
            [0, 1, 2].includes(Number(value))
          ? Number(value)
          : value;
    return same(mode(a), mode(b));
  }
  return same(a, b);
}

function matchesReviewed(raw: Row, baseline: Row, field: string) {
  const actual = raw[field],
    expected = baseline[field];
  if (field === "placement" && Array.isArray(actual) && Array.isArray(expected))
    return same(actual.filter((v) => [1, 2, 3, 5, 6].includes(v)).sort(), [...expected].sort());
  if (["minDepth", "maxDepth"].includes(field)) return same(actual ?? null, expected ?? null);
  if (["runOnEdit", "disabled", "markdownOnly", "promptOnly"].includes(field))
    return Boolean(actual) === Boolean(expected);
  if (field === "trimStrings") return same(actual ?? [], expected ?? []);
  return sameNativeField(field, actual, expected);
}

function displayRuleState(value: unknown) {
  if (value === true) return "已停用";
  if (value === false || value === undefined) return "已启用";
  return `原始停用标志：${JSON.stringify(value)}`;
}

function compareVariants(
  changes: HostFieldDifference[],
  live: Row[],
  disk: Row[],
  final: Row[],
  reviewed?: Row,
  fields: string[] = [],
) {
  const item =
    String(live[0]?.scriptName ?? disk[0]?.scriptName ?? final[0]?.scriptName ?? "未命名正则") +
    "（" +
    keyOf(live[0] ?? disk[0] ?? final[0] ?? {}) +
    "）";
  if (live.length !== 1 || disk.length !== 1 || final.length !== 1) {
    const shifted =
      reviewed && [...live, ...disk].some((row) => fields.some((field) => !matchesReviewed(row, reviewed, field)));
    if (!same(live, disk) || shifted)
      changes.push({ item, field: "规则组", current: live, saved: disk, result: final });
    return;
  }
  const [current] = live,
    [saved] = disk,
    [result] = final;
  for (const k of new Set([...Object.keys(current!), ...Object.keys(saved!), ...fields])) {
    const divergent = !sameNativeField(k, current![k], saved![k]);
    const sinceReview =
      reviewed &&
      k !== "placement" &&
      fields.includes(k) &&
      !matchesReviewed(current!, reviewed, k) &&
      !sameNativeField(k, current![k], result![k]);
    if (
      (divergent || sinceReview) &&
      (!sameNativeField(k, result![k], current![k]) || !sameNativeField(k, result![k], saved![k]))
    )
      changes.push({
        item,
        field: rawFields[k] ?? k,
        current: current![k],
        saved: saved![k],
        result: result![k],
        ...(k === "disabled"
          ? {
              display: {
                current: displayRuleState(current![k]),
                saved: displayRuleState(saved![k]),
                result: displayRuleState(result![k]),
              },
            }
          : {}),
      });
  }
}

function intendedGroup(id: string, b: Row[], a: Row[], l: Row[], d: Row[], forced: string[], strict: boolean) {
  if (!id || a.length > 1 || (b.length > 1 && a.length)) throw ambiguity();
  if (!b.length) {
    if (l.length || d.length) throw ambiguity();
    return { rows: [rawRule(a[0]!)], fields: [] };
  }
  const baseline = rawRule(b[0]!);
  // A row with the same numeric/legacy/generated id but a different name may
  // have been replaced while the dialog was open. A manager toggle does not
  // authorize a newly named target; an explicitly reviewed rename does.
  if (
    b.length === 1 &&
    [...l, ...d].some(
      (row) => row.scriptName !== baseline.scriptName && (!a.length || row.scriptName !== rawRule(a[0]!).scriptName),
    )
  )
    throw ambiguity();
  if (!a.length) {
    const fields = Object.keys(baseline).filter((k) => k !== "substituteRegex");
    if (
      b.length > 1 &&
      (l.length !== b.length ||
        d.length !== b.length ||
        !same(l, d) ||
        !b.every((row, i) => fields.every((k) => matchesReviewed(l[i]!, rawRule(row), k))))
    )
      throw ambiguity();
    if (l.length > b.length || d.length > b.length) throw ambiguity();
    return { rows: [], fields };
  }
  if (l.length !== 1 || d.length !== 1) throw ambiguity();
  const fields = [...new Set([...changedRawRuleFields(b[0]!, a[0]!), ...forced])];
  const result = patchRawRule(d[0]!, b[0]!, a[0]!, strict);
  const target = rawRule(a[0]!) as Row;
  for (const field of forced) result[field] = target[field];
  for (const key of ["disabled", "substituteRegex"]) {
    if (fields.includes(key) && sameNativeField(key, result[key], d[0]![key])) {
      if (hasOwn(d[0]!, key)) result[key] = d[0]![key];
      else delete result[key];
    }
  }
  if (
    !fields.includes("disabled") &&
    (sameNativeField("disabled", d[0]!.disabled, baseline.disabled) ||
      sameNativeField("disabled", l[0]!.disabled, baseline.disabled)) &&
    typeof l[0]!.disabled === "boolean" &&
    !sameNativeField("disabled", l[0]!.disabled, d[0]!.disabled)
  )
    result.disabled = l[0]!.disabled;
  return { rows: [result], fields };
}

/**
 * A list save uses a fresh disk base. Only reviewed unique rule IDs/fields may
 * be replaced. A retained live-only enable edit can be saved after explicit
 * consent when either value still equals the reviewed baseline. Otherwise
 * stick to the saved values and show any differences.
 */
export function planNativeRegexScope(
  before: Row[],
  after: Row[],
  current: Row[],
  saved: Row[],
  options: ScopedRegexOptions = {},
  strict = false,
) {
  // Treat an ownership ID migration as an edit in place. A delete + insert
  // would silently discard native settings outside the Helper projection.
  const renames = new Map(options.renames);
  if (renames.size) {
    const remap = (rows: Row[]) =>
      rows.map((row) => (renames.has(keyOf(row)) ? { ...row, id: renames.get(keyOf(row)) } : row));
    for (const [oldId, newId] of renames) {
      if (
        !oldId ||
        !newId ||
        after.some((row) => row.id === oldId) ||
        after.filter((row) => row.id === newId).length !== 1 ||
        [before, current, saved].some(
          (rows) => rows.some((row) => row.id === newId) || rows.filter((row) => row.id === oldId).length !== 1,
        )
      )
        throw ambiguity();
    }
    before = remap(before);
    current = remap(current);
    saved = remap(saved);
  }
  const prior = groups(before),
    desired = groups(after),
    live = groups(current),
    disk = groups(saved);
  const modified = new Map<string, Row[]>();
  const changes: HostFieldDifference[] = [];
  const fieldsById = new Map<string, string[]>();
  const originalOrder = [...prior.keys()].filter((id) => desired.has(id));
  const wantedOrder = [...desired.keys()].filter((id) => prior.has(id));
  if (!strict && !same(originalOrder, wantedOrder)) throw ambiguity(); // no reviewed reorder operation in either caller
  for (const id of new Set([...prior.keys(), ...desired.keys()])) {
    const b = prior.get(id) ?? [],
      a = desired.get(id) ?? [];
    const forced = [
      ...(options.enabledIds?.includes(id) ? ["disabled"] : []),
      ...(options.substituteIds?.includes(id) ? ["substituteRegex"] : []),
    ];
    if (same(b, a) && !forced.length) continue;
    const proposed = intendedGroup(id, b, a, live.get(id) ?? [], disk.get(id) ?? [], forced, strict);
    modified.set(id, proposed.rows);
    fieldsById.set(id, proposed.fields);
  }
  if (strict) {
    // Old repair/optional callers already proved exact raw cache=disk and the
    // full Helper list matches the native id sequence. Honor their reviewed
    // full ordering, but use the same per-group/raw field delta constructor.
    const offsets = new Map<string, number>();
    const next = after.map((row) => {
      const id = keyOf(row),
        index = offsets.get(id) ?? 0;
      offsets.set(id, index + 1);
      const value = (modified.get(id) ?? disk.get(id))?.[index];
      if (!value) throw ambiguity();
      return value;
    });
    return { next, changes, needsWrite: !same(next, saved) };
  }
  if (!modified.size && !renames.size) return { next: saved, changes, needsWrite: false };
  const next = saved.flatMap((row) => {
    const replacement = modified.get(keyOf(row));
    return replacement ?? [row];
  });
  // Existing rules retain their fresh saved positions; new rules take the next
  // surviving reviewed anchor, otherwise append. Do not use a stale array index.
  for (let i = 0; i < after.length; i++) {
    const id = keyOf(after[i]!);
    if (prior.has(id) || !modified.has(id)) continue;
    const anchor = after
      .slice(i + 1)
      .map(keyOf)
      .find((key) => next.some((r) => keyOf(r) === key));
    const position = anchor === undefined ? next.length : next.findIndex((row) => keyOf(row) === anchor);
    next.splice(position, 0, ...modified.get(id)!);
  }
  // Already fulfilled selected values are a read-only verified receipt. An
  // unrelated dirty row is not a reason to rewrite the array merely to re-sync it.
  const needsWrite =
    renames.size > 0 ||
    !same(next, saved) ||
    [...modified].some(([id, rows]) => {
      const existing = live.get(id) ?? [];
      return (
        existing.length !== rows.length ||
        rows.some((row, i) =>
          (fieldsById.get(id) ?? []).some((field) => !sameNativeField(field, existing[i]?.[field], row[field])),
        )
      );
    });
  if (!needsWrite) return { next, changes, needsWrite };
  const final = groups(next);
  for (const id of new Set([...live.keys(), ...disk.keys(), ...final.keys()])) {
    const b = prior.get(id);
    compareVariants(
      changes,
      live.get(id) ?? [],
      disk.get(id) ?? [],
      final.get(id) ?? [],
      modified.has(id) && b?.length === 1 ? rawRule(b[0]!) : undefined,
      fieldsById.get(id),
    );
  }
  const order = (rows: Row[]) => rows.map((r) => `${String(r.scriptName ?? "未命名正则")}（${keyOf(r)}）`);
  const liveOrder = current.map(keyOf),
    savedOrder = saved.map(keyOf);
  if (!same(liveOrder, savedOrder)) {
    changes.push({
      item: "角色正则",
      field: "执行顺序",
      current: order(current),
      saved: order(saved),
      result: order(next),
    });
  }
  return { next, changes, needsWrite };
}

/** Legacy native writers retain their strict complete array proof; only the
 * raw intent execution is shared with the scoped writer. */
export function strictNativeRegexPlan(raw: Row[], before: Row[], after: Row[]) {
  if (raw.length !== before.length || before.some((row, i) => row.id !== raw[i]?.id))
    throw Error("角色正则与已保存内容或顺序不一致，请重新加载");
  return planNativeRegexScope(before, after, raw, raw, {}, true).next;
}
