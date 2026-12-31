import { hasOwn } from "@workshop/domain";
import { coerceSubstituteRegex } from "./host-projection.js";
import { type Row, type Snapshot, stable } from "./install-model.js";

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

export function changedRawRuleFields(before: Row, after: Row) {
  const previous: Row = rawRule(before);
  const incoming: Row = rawRule(after);
  const explicit = hasOwn(after, "substitute_regex") || hasOwn(after, "substituteRegex");
  return Object.keys(incoming).filter((key) =>
    key === "substituteRegex"
      ? explicit &&
        (!(hasOwn(before, "substitute_regex") || hasOwn(before, "substituteRegex")) ||
          stable(incoming[key]) !== stable(previous[key]))
      : stable(incoming[key]) !== stable(previous[key]),
  );
}

// Use the latest native row as the base; only change fields the plan selected.
export function patchRawRule(raw: Row, before: Row, after: Row, overrideExplicit = false): Row {
  const incoming: Row = rawRule(after);
  const result = { ...raw };
  const fields = changedRawRuleFields(before, after);
  if (
    overrideExplicit &&
    (hasOwn(after, "substitute_regex") || hasOwn(after, "substituteRegex")) &&
    !fields.includes("substituteRegex") &&
    stable(incoming.substituteRegex) !== stable(raw.substituteRegex)
  )
    fields.push("substituteRegex");
  for (const key of fields) {
    const value = incoming[key];
    if (key === "placement" && Array.isArray(result.placement) && Array.isArray(value)) {
      const previous: number[] = rawRule(before).placement;
      const changed = (code: number) => previous.includes(code) !== value.includes(code);
      const kept = result.placement.filter((flag) => !changed(flag) || value.includes(flag));
      result.placement = [...kept, ...value.filter((flag) => changed(flag) && !kept.includes(flag))];
    } else result[key] = value;
  }
  return result;
}

// The preview already knows the native macro replacement mode, although the
// Helper row omits it. Keep that review evidence in the scoped writer's inputs.
export function scopedRegexInputs(
  snapshot: Pick<Snapshot, "regex" | "regexSubstitutions">,
  desired: Row[],
  incoming: Row[],
  priorRuleIds?: ReadonlyMap<string, string>,
) {
  const attachMode = (row: Row) => {
    const mode = row.id ? snapshot.regexSubstitutions?.[row.id] : undefined;
    return typeof mode === "number" && row.substitute_regex === undefined && row.substituteRegex === undefined
      ? { ...row, substitute_regex: mode }
      : row;
  };
  // Keep explicit author mode independent of modes attached only for comparing
  // the reviewed values: the latter must not become new save requirements.
  const renames: [string, string][] = [];
  for (const [next, prior] of priorRuleIds ?? []) {
    if (!desired.some((row) => row.id === prior)) renames.push([prior, next]);
  }
  const options = {
    renames,
    substituteIds: incoming.flatMap((row) =>
      row.id && (typeof row.substitute_regex === "number" || typeof row.substituteRegex === "number") ? [row.id] : [],
    ),
  };
  return { before: snapshot.regex.map(attachMode), after: desired.map(attachMode), options };
}
