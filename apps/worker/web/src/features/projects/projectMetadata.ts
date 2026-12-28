import type {
  AuthorTokenEstimateContract,
  EntryAuthorTokenEstimateContract,
  Requirements,
  VariableUsageContract,
} from "@workshop/contracts";
import {
  changedTokenPeakIsTooLow,
  inspectProjectMetadata,
  MAX_AUTHOR_TOKEN_ESTIMATE,
  MAX_CHANGELOG_LENGTH,
  mergeWorldbookEntryTokenEstimates,
  type ProjectType,
  TOKEN_PEAK_BOUND_ERROR,
  type WorldbookEntryTokenSummary,
} from "@workshop/domain";
import type { AuthorProject } from "../../api";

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

function readEntryEstimates(entries: AuthorTokenEstimateForm["entries"]) {
  const overrides: Record<string, EntryAuthorTokenEstimateContract> = {};
  const entryIssues = new Map<string, TokenRangeIssue>();
  for (const [key, form] of Object.entries(entries)) {
    const { value, issue } = readTokenRanges(form);
    if (issue) entryIssues.set(key, issue);
    else if (value.constant || value.peak) overrides[key] = value;
  }
  const hasEntryValues = entryIssues.size > 0 || Object.keys(overrides).length > 0;
  return { overrides, entryIssues, hasEntryValues };
}

export function updateEntryEstimates(
  entries: AuthorTokenEstimateForm["entries"],
  book: readonly WorldbookEntryTokenSummary[],
): AuthorTokenEstimateForm {
  const { overrides, hasEntryValues } = readEntryEstimates(entries);
  // Keep invalid input editable, but only valid overrides contribute to the new totals.
  if (!hasEntryValues) return { ...EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM, entries: {} };
  return { ...rangesToForm(mergeWorldbookEntryTokenEstimates(book, overrides)), entries };
}

export function parseAuthorTokenEstimateForm(form: AuthorTokenEstimateForm) {
  const { overrides, entryIssues, hasEntryValues } = readEntryEstimates(form.entries);
  const { value: ranges, issue: projectIssue } = readTokenRanges(form);
  const parseError = entryIssues.values().next().value?.message ?? projectIssue?.message ?? null;
  const value: AuthorTokenEstimateContract | null =
    !parseError && (ranges?.constant || ranges?.peak || hasEntryValues)
      ? { schemaVersion: 1, ...ranges, ...(hasEntryValues ? { entries: overrides } : {}) }
      : null;
  return { value, parseError, projectIssue, overrides, entryIssues, hasEntryValues };
}

export function inspectTokenEstimate(
  form: AuthorTokenEstimateForm,
  previous?: AuthorTokenEstimateContract | null,
  book: readonly WorldbookEntryTokenSummary[] = [],
) {
  const { value, parseError, projectIssue, overrides, entryIssues, hasEntryValues } =
    parseAuthorTokenEstimateForm(form);
  const merged = book.length && !entryIssues.size ? mergeWorldbookEntryTokenEstimates(book, overrides) : null;
  for (const [key, override] of Object.entries(overrides)) {
    if (changedTokenPeakIsTooLow(override, previous?.entries?.[key]))
      entryIssues.set(key, { message: TOKEN_PEAK_BOUND_ERROR, field: peakFocusField(form.entries[key]!) });
  }
  const invalidPeak = entryIssues.size > 0 || (value && changedTokenPeakIsTooLow(value, previous));
  const error = parseError ?? (invalidPeak ? TOKEN_PEAK_BOUND_ERROR : null);
  const rejectedTotals = error && hasEntryValues && merged && merged.peak.max < merged.constant.max ? merged : null;
  const belowStatic = new Map<string, number>();
  if (rejectedTotals) {
    for (const item of book) {
      const override = overrides[item.entryKey];
      if (item.enabled && !override?.constant && override?.peak && override.peak.max < item.staticTokens)
        belowStatic.set(item.entryKey, override.peak.max);
    }
  }

  // The message follows input order. Focus follows the book before any unlisted entries.
  let issue: TokenEstimateIssue | null = null;
  if (entryIssues.size) {
    const entryKey =
      book.find((item) => entryIssues.has(item.entryKey))?.entryKey ??
      Object.keys(form.entries).find((key) => entryIssues.has(key))!;
    issue = { scope: "entry", entryKey, ...entryIssues.get(entryKey)! };
  } else if (error) {
    const entryKey =
      rejectedTotals && (belowStatic.keys().next().value ?? book.find((item) => overrides[item.entryKey])?.entryKey);
    issue = entryKey
      ? { scope: "entry", entryKey, message: TOKEN_PEAK_BOUND_ERROR, field: peakFocusField(form.entries[entryKey]!) }
      : { scope: "project", message: error, field: projectIssue?.field ?? peakFocusField(form) };
  }
  return {
    value,
    parseError,
    error,
    issue,
    merged,
    rejectedTotals,
    belowStatic,
    overrides,
    entryIssues,
    hasEntryValues,
  };
}

export type TokenEstimateInspection = ReturnType<typeof inspectTokenEstimate>;

function rangesToForm(value: EntryAuthorTokenEstimateContract): EntryTokenEstimateForm {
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

export type MetadataIssue =
  | { tab: "profile"; fieldId: string; message: string }
  | { tab: "release"; fieldId: string; message: string }
  | { tab: "advanced"; kind: "tokenEstimate"; tokenIssue: TokenEstimateIssue; message: string }
  | { tab: "advanced"; kind: "requirements"; requirementIssue: RequirementIssue; message: string };

export function findEditorMetadataIssue(
  form: ProjectForm,
  relations: ReturnType<typeof requirementStatus>,
  tokenIssue: TokenEstimateIssue | null,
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
  if (relations.issue) {
    return {
      tab: "advanced",
      kind: "requirements",
      requirementIssue: relations.issue,
      message: relations.issue.message,
    };
  }
  if (tokenIssue) {
    return { tab: "advanced", kind: "tokenEstimate", tokenIssue, message: tokenIssue.message };
  }
  return null;
}

export function requirementStatus(requirements: Requirements) {
  let completed = 0;
  const labels = { dependencies: "前置依赖", conflicts: "冲突与覆盖", recommended: "推荐搭配" };
  let issue: (RequirementIssue & { message: string }) | null = null;
  for (const group of ["dependencies", "conflicts", "recommended"] as const) {
    for (const [index, item] of (requirements[group] ?? []).entries()) {
      const target = "target" in item ? item.target : item;
      const hint = missingTargetHint(target);
      if (hint && !issue)
        issue = {
          group,
          index,
          targetKind: target.kind,
          message: labels[group] + "第 " + (index + 1) + " 条：" + hint + "，或移除此条。",
        };
      else completed++;
    }
  }
  return { completed, issue, firstError: issue?.message ?? null };
}

export function projectForm(entry?: AuthorProject): ProjectForm {
  const project = entry?.project;
  return {
    title: project?.title ?? "",
    summary: project?.summary ?? "",
    changelog: project?.changelog ?? "",
    description: project?.description ?? "",
    requirements: entry?.requirements ?? { schemaVersion: 1, dependencies: [], conflicts: [], notes: "" },
    variableUsage: entry?.variableUsage ?? { schemaVersion: 1, entries: [] },
    authorTokenEstimate: authorTokenEstimateToForm(entry?.authorTokenEstimate),
    versionLabel: project?.versionLabel ?? "",
    projectType: project?.projectType ?? "",
    includedTypes: [...(project?.includedTypes ?? [])],
    schemaVersion: project?.schemaVersion ?? "",
    discordThreadUrl: project?.discordThreadUrl ?? "",
    coverPositionX: String(project?.coverPositionX ?? 50),
    coverPositionY: String(project?.coverPositionY ?? 50),
    coverZoom: String(project?.coverZoom ?? 1),
    tags: [...(project?.tags ?? [])],
  };
}

function metadataFields(form: ProjectForm) {
  return {
    title: form.title,
    summary: form.summary.trim() || null,
    changelog: form.changelog.trim() || null,
    description: form.description || null,
    requirements: form.requirements,
    variableUsage: form.variableUsage,
    versionLabel: form.versionLabel || null,
    coverPositionX: Number(form.coverPositionX),
    coverPositionY: Number(form.coverPositionY),
    coverZoom: Number(form.coverZoom),
    tags: form.tags,
  };
}

export function inspectFormMetadata(form: ProjectForm) {
  return inspectProjectMetadata(metadataFields(form));
}

export function metadataPayload(form: ProjectForm): Record<string, unknown> {
  const tokenEstimate = parseAuthorTokenEstimateForm(form.authorTokenEstimate);
  return {
    ...metadataFields(form),
    authorTokenEstimate: tokenEstimate.value,
    projectType: form.projectType,
    includedTypes: form.includedTypes,
    schemaVersion: form.schemaVersion || null,
    discordThreadUrl: form.discordThreadUrl || null,
  };
}
