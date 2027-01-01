import type {
  AuthorTokenEstimateContract,
  EntryAuthorTokenEstimateContract,
  Requirements,
  VariableUsageContract,
} from "@workshop/contracts";
import {
  changedTokenPeakIsTooLow,
  invalidTokenPeakField,
  MAX_AUTHOR_TOKEN_ESTIMATE,
  MAX_CHANGELOG_LENGTH,
  mergeWorldbookEntryTokenEstimates,
  type ProjectType,
  TOKEN_PEAK_BOUND_ERROR,
  type WorldbookEntryTokenSummary,
} from "@workshop/domain";
import type { AuthorProject, ProjectSummary } from "../../api";

export const MAX_SUMMARY_LENGTH = 50;
export { MAX_CHANGELOG_LENGTH };

export interface EntryTokenEstimateForm {
  constantMin: string;
  constantMax: string;
  peakMin: string;
  peakMax: string;
}

export const EMPTY_ENTRY_TOKEN_ESTIMATE_FORM: EntryTokenEstimateForm = {
  constantMin: "",
  constantMax: "",
  peakMin: "",
  peakMax: "",
};

export interface AuthorTokenEstimateForm {
  constantMin: string;
  constantMax: string;
  peakMin: string;
  peakMax: string;
  entries: Record<string, EntryTokenEstimateForm>;
}

export const EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM: AuthorTokenEstimateForm = {
  constantMin: "",
  constantMax: "",
  peakMin: "",
  peakMax: "",
  entries: {},
};

export interface ProjectForm {
  title: string;
  summary: string;
  changelog: string;
  description: string;
  requirements: Requirements;
  variableUsage: VariableUsageContract;
  authorTokenEstimate: AuthorTokenEstimateForm;
  versionLabel: string;
  projectType: ProjectType | "";
  includedTypes: ProjectType[];
  schemaVersion: string;
  discordThreadUrl: string;
  coverPositionX: string;
  coverPositionY: string;
  coverZoom: string;
  tags: string[];
}

export function countCodePoints(text: string): number {
  return Array.from(text.trim()).length;
}

function parseTokenInt(raw: string, label: string): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, error: null };
  if (!/^\d+$/.test(trimmed)) return { value: null, error: `${label}请填写非负整数` };
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(num) || num < 0 || num > MAX_AUTHOR_TOKEN_ESTIMATE) {
    return { value: null, error: `${label}不能超过 ${MAX_AUTHOR_TOKEN_ESTIMATE.toLocaleString("zh-CN")}` };
  }
  return { value: num, error: null };
}

export type TokenEstimateFieldKey = keyof EntryTokenEstimateForm;

export type TokenEstimateIssue =
  | { message: string; scope: "project"; field: TokenEstimateFieldKey }
  | { message: string; scope: "entry"; entryKey: string; field: TokenEstimateFieldKey };

export interface RequirementIssue {
  group: "dependencies" | "conflicts" | "recommended";
  index: number;
  targetKind: "project" | "original-entry" | "external";
}

function parseTokenRangeWithField(
  minRaw: string,
  maxRaw: string,
  label: string,
  minField: TokenEstimateFieldKey,
  maxField: TokenEstimateFieldKey,
): { value: { min: number; max: number } | undefined; error: string | null; field: TokenEstimateFieldKey | null } {
  const minParsed = parseTokenInt(minRaw, `${label}下限`);
  if (minParsed.error) return { value: undefined, error: minParsed.error, field: minField };
  const maxParsed = parseTokenInt(maxRaw, `${label}上限`);
  if (maxParsed.error) return { value: undefined, error: maxParsed.error, field: maxField };
  if (minParsed.value === null && maxParsed.value === null) return { value: undefined, error: null, field: null };
  const min = minParsed.value ?? maxParsed.value!;
  const max = maxParsed.value ?? minParsed.value!;
  if (min > max) return { value: undefined, error: `${label}下限不能大于上限`, field: minField };
  return { value: { min, max }, error: null, field: null };
}

function peakFocusField(form: Pick<EntryTokenEstimateForm, "peakMin" | "peakMax">): TokenEstimateFieldKey {
  return form.peakMax.trim() ? "peakMax" : "peakMin";
}

type TokenRangeIssue = { message: string; field: TokenEstimateFieldKey };

function readTokenRanges(
  form: EntryTokenEstimateForm,
): { value: EntryAuthorTokenEstimateContract; issue?: never } | { issue: TokenRangeIssue; value?: never } {
  const constant = parseTokenRangeWithField(
    form.constantMin,
    form.constantMax,
    "常态占用",
    "constantMin",
    "constantMax",
  );
  if (constant.error && constant.field) return { issue: { message: constant.error, field: constant.field } };
  const peak = parseTokenRangeWithField(form.peakMin, form.peakMax, "最高占用", "peakMin", "peakMax");
  if (peak.error && peak.field) return { issue: { message: peak.error, field: peak.field } };
  if (constant.value && peak.value && peak.value.max < constant.value.min) {
    return { issue: { message: "最高占用不能小于常态占用下限", field: peakFocusField(form) } };
  }
  return {
    value: {
      ...(constant.value ? { constant: constant.value } : {}),
      ...(peak.value ? { peak: peak.value } : {}),
    },
  };
}

export function findTokenEstimateIssue(
  form: AuthorTokenEstimateForm,
  previous?: AuthorTokenEstimateContract | null,
  worldbookEntries?: readonly WorldbookEntryTokenSummary[],
): TokenEstimateIssue | null {
  const entriesMap = form.entries ?? {};
  const orderedKeys =
    worldbookEntries && worldbookEntries.length > 0
      ? [
          ...worldbookEntries.map((item) => item.entryKey).filter((key) => key in entriesMap),
          ...Object.keys(entriesMap).filter((key) => !worldbookEntries.some((item) => item.entryKey === key)),
        ]
      : Object.keys(entriesMap);

  const parsedEntries: Record<string, EntryAuthorTokenEstimateContract> = {};
  for (const entryKey of orderedKeys) {
    const entryForm = entriesMap[entryKey];
    if (!entryForm) continue;
    const { value, issue } = readTokenRanges(entryForm);
    if (issue) return { scope: "entry", entryKey, ...issue };
    if (changedTokenPeakIsTooLow(value, previous?.entries?.[entryKey])) {
      return { message: TOKEN_PEAK_BOUND_ERROR, scope: "entry", entryKey, field: peakFocusField(entryForm) };
    }
    if (value.constant || value.peak) parsedEntries[entryKey] = value;
  }

  if (worldbookEntries && worldbookEntries.length > 0 && tokenEstimateError(form, previous) !== null) {
    const merged = mergeWorldbookEntryTokenEstimates(worldbookEntries, parsedEntries);
    if (merged.peak.max < merged.constant.max) {
      const offending = worldbookEntries.find((item) => {
        const override = parsedEntries[item.entryKey];
        return item.enabled && !override?.constant && override?.peak && override.peak.max < item.staticTokens;
      });
      if (offending) {
        const entryForm = entriesMap[offending.entryKey] ?? EMPTY_ENTRY_TOKEN_ESTIMATE_FORM;
        return {
          message: TOKEN_PEAK_BOUND_ERROR,
          scope: "entry",
          entryKey: offending.entryKey,
          field: peakFocusField(entryForm),
        };
      }
      const firstAnnotated = worldbookEntries.find((item) => Boolean(parsedEntries[item.entryKey]));
      if (firstAnnotated) {
        const entryForm = entriesMap[firstAnnotated.entryKey] ?? EMPTY_ENTRY_TOKEN_ESTIMATE_FORM;
        return {
          message: TOKEN_PEAK_BOUND_ERROR,
          scope: "entry",
          entryKey: firstAnnotated.entryKey,
          field: peakFocusField(entryForm),
        };
      }
    }
  }

  const { value: ranges, issue } = readTokenRanges(form);
  if (issue) return { scope: "project", ...issue };
  const hasEntries = Object.keys(parsedEntries).length > 0;
  if (!ranges.constant && !ranges.peak && !hasEntries) return null;
  const value: AuthorTokenEstimateContract = {
    schemaVersion: 1,
    ...ranges,
    ...(hasEntries ? { entries: parsedEntries } : {}),
  };
  if (invalidTokenPeakField(value, previous)) {
    return {
      message: TOKEN_PEAK_BOUND_ERROR,
      scope: "project",
      field: peakFocusField(form),
    };
  }
  return null;
}

export function parseEntryTokenEstimateForm(form: EntryTokenEstimateForm): {
  value: EntryAuthorTokenEstimateContract | null;
  error: string | null;
} {
  const { value, issue } = readTokenRanges(form);
  return { value: value && (value.constant || value.peak) ? value : null, error: issue?.message ?? null };
}

export function parseAuthorTokenEstimateForm(form: AuthorTokenEstimateForm): {
  value: AuthorTokenEstimateContract | null;
  error: string | null;
} {
  const parsedEntries: Record<string, EntryAuthorTokenEstimateContract> = {};
  for (const [entryKey, entryForm] of Object.entries(form.entries ?? {})) {
    const parsedEntry = parseEntryTokenEstimateForm(entryForm);
    if (parsedEntry.error) return { value: null, error: parsedEntry.error };
    if (parsedEntry.value) parsedEntries[entryKey] = parsedEntry.value;
  }
  const hasEntries = Object.keys(parsedEntries).length > 0;
  const { value: ranges, issue } = readTokenRanges(form);
  if (issue) return { value: null, error: issue.message };
  if (!ranges.constant && !ranges.peak && !hasEntries) return { value: null, error: null };
  return {
    value: { schemaVersion: 1, ...ranges, ...(hasEntries ? { entries: parsedEntries } : {}) },
    error: null,
  };
}

export function tokenEstimateError(form: AuthorTokenEstimateForm, previous?: AuthorTokenEstimateContract | null) {
  const { value, error } = parseAuthorTokenEstimateForm(form);
  return error ?? (invalidTokenPeakField(value, previous) ? TOKEN_PEAK_BOUND_ERROR : null);
}

export function rangesToForm(value: EntryAuthorTokenEstimateContract): EntryTokenEstimateForm {
  return {
    constantMin: value.constant ? String(value.constant.min) : "",
    constantMax: value.constant && value.constant.max !== value.constant.min ? String(value.constant.max) : "",
    peakMin: value.peak ? String(value.peak.min) : "",
    peakMax: value.peak && value.peak.max !== value.peak.min ? String(value.peak.max) : "",
  };
}

export function authorTokenEstimateToForm(value?: AuthorTokenEstimateContract | null): AuthorTokenEstimateForm {
  if (!value) return { ...EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM, entries: {} };
  const entries: Record<string, EntryTokenEstimateForm> = {};
  for (const [key, entry] of Object.entries(value.entries ?? {})) entries[key] = rangesToForm(entry);
  return { ...rangesToForm(value), entries };
}

type Target = Requirements["dependencies"][number];

export function missingTargetHint(target: Target): string | null {
  if (target.kind === "project") return target.projectId.trim() ? null : "请选择站内作品";
  if (target.kind === "original-entry") return target.key.trim() ? null : "请填写原卡条目标题";
  return target.text.trim() ? null : "请填写对象说明";
}

export function findIncompleteRequirementIssue(requirements?: Requirements): RequirementIssue | null {
  if (!requirements) return null;
  for (let index = 0; index < requirements.dependencies.length; index += 1) {
    const target = requirements.dependencies[index];
    if (target && missingTargetHint(target)) {
      return { group: "dependencies", index, targetKind: target.kind };
    }
  }
  for (let index = 0; index < requirements.conflicts.length; index += 1) {
    const target = requirements.conflicts[index]?.target;
    if (target && missingTargetHint(target)) {
      return { group: "conflicts", index, targetKind: target.kind };
    }
  }
  const recommended = requirements.recommended ?? [];
  for (let index = 0; index < recommended.length; index += 1) {
    const target = recommended[index]?.target;
    if (target && missingTargetHint(target)) {
      return { group: "recommended", index, targetKind: target.kind };
    }
  }
  return null;
}

export type MetadataIssue =
  | { tab: "profile"; fieldId: string; message: string }
  | { tab: "release"; fieldId: string; message: string }
  | { tab: "advanced"; kind: "tokenEstimate"; tokenIssue: TokenEstimateIssue; message: string }
  | { tab: "advanced"; kind: "requirements"; requirementIssue: RequirementIssue; message: string };

export function findEditorMetadataIssue(
  form: ProjectForm,
  previousEstimate?: AuthorTokenEstimateContract | null,
  worldbookEntries?: readonly WorldbookEntryTokenSummary[],
): MetadataIssue | null {
  if (!form.title.trim()) {
    return { tab: "profile", fieldId: "title-field", message: "请先填写作品标题" };
  }
  if (!form.projectType) {
    return { tab: "profile", fieldId: "project-project-type", message: "请先选择主要分类" };
  }
  if (countCodePoints(form.summary) > MAX_SUMMARY_LENGTH) {
    return {
      tab: "profile",
      fieldId: "summary-field",
      message: `卡片简介超出 ${MAX_SUMMARY_LENGTH} 字，请精简后再继续`,
    };
  }
  if (countCodePoints(form.changelog) > MAX_CHANGELOG_LENGTH) {
    return {
      tab: "release",
      fieldId: "changelog-field",
      message: `更新日志超出 ${MAX_CHANGELOG_LENGTH} 字，请精简后再继续`,
    };
  }
  const requirementIssue = findIncompleteRequirementIssue(form.requirements);
  if (requirementIssue) {
    const detail = requirementStatus(form.requirements).firstError;
    return {
      tab: "advanced",
      kind: "requirements",
      requirementIssue,
      message: detail ?? "请补全前置依赖、冲突或推荐搭配中的空白项",
    };
  }
  const tokenIssue = findTokenEstimateIssue(form.authorTokenEstimate, previousEstimate, worldbookEntries);
  if (tokenIssue) {
    return { tab: "advanced", kind: "tokenEstimate", tokenIssue, message: tokenIssue.message };
  }
  return null;
}

export function requirementStatus(requirements: Requirements) {
  let completed = 0;
  let firstError: string | null = null;
  function check(label: string, target: Target, index: number) {
    const hint = missingTargetHint(target);
    if (hint && firstError === null) firstError = `${label}第 ${index + 1} 条：${hint}，或移除此条。`;
    else completed++;
  }
  requirements.dependencies.forEach((target, i) => {
    check("前置依赖", target, i);
  });
  requirements.conflicts.forEach(({ target }, i) => {
    check("冲突与覆盖", target, i);
  });
  requirements.recommended?.forEach(({ target }, i) => {
    check("推荐搭配", target, i);
  });
  return { completed, firstError };
}

export function projectForm(project: ProjectSummary, entry?: AuthorProject): ProjectForm {
  return {
    title: project.title,
    summary: project.summary ?? "",
    changelog: project.changelog ?? "",
    description: project.description ?? "",
    requirements: entry?.requirements ?? { schemaVersion: 1, dependencies: [], conflicts: [], notes: "" },
    variableUsage: entry?.variableUsage ?? { schemaVersion: 1, entries: [] },
    authorTokenEstimate: authorTokenEstimateToForm(entry?.authorTokenEstimate),
    versionLabel: project.versionLabel ?? "",
    projectType: project.projectType,
    includedTypes: [...project.includedTypes],
    schemaVersion: project.schemaVersion ?? "",
    discordThreadUrl: project.discordThreadUrl ?? "",
    coverPositionX: String(project.coverPositionX ?? 50),
    coverPositionY: String(project.coverPositionY ?? 50),
    coverZoom: String(project.coverZoom ?? 1),
    tags: [...project.tags],
  };
}

export function metadataPayload(form: ProjectForm): Record<string, unknown> {
  const tokenEstimate = parseAuthorTokenEstimateForm(form.authorTokenEstimate);
  return {
    title: form.title,
    summary: form.summary.trim() || null,
    changelog: form.changelog.trim() || null,
    description: form.description || null,
    requirements: form.requirements,
    variableUsage: form.variableUsage,
    authorTokenEstimate: tokenEstimate.value,
    versionLabel: form.versionLabel || null,
    projectType: form.projectType,
    includedTypes: form.includedTypes,
    coverPositionX: Number(form.coverPositionX),
    coverPositionY: Number(form.coverPositionY),
    coverZoom: Number(form.coverZoom),
    schemaVersion: form.schemaVersion || null,
    discordThreadUrl: form.discordThreadUrl || null,
    tags: form.tags,
  };
}
