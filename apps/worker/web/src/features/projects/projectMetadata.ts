import type {
  AuthorTokenEstimateContract,
  EntryAuthorTokenEstimateContract,
  Requirements,
  VariableUsageContract,
} from "@workshop/contracts";
import {
  invalidTokenPeakField,
  MAX_AUTHOR_TOKEN_ESTIMATE,
  MAX_CHANGELOG_LENGTH,
  type ProjectType,
  TOKEN_PEAK_BOUND_ERROR,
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

function parseTokenRange(
  minRaw: string,
  maxRaw: string,
  label: string,
): { value: { min: number; max: number } | undefined; error: string | null } {
  const minParsed = parseTokenInt(minRaw, `${label}下限`);
  if (minParsed.error) return { value: undefined, error: minParsed.error };
  const maxParsed = parseTokenInt(maxRaw, `${label}上限`);
  if (maxParsed.error) return { value: undefined, error: maxParsed.error };
  if (minParsed.value === null && maxParsed.value === null) return { value: undefined, error: null };
  const min = minParsed.value ?? maxParsed.value!;
  const max = maxParsed.value ?? minParsed.value!;
  if (min > max) return { value: undefined, error: `${label}下限不能大于上限` };
  return { value: { min, max }, error: null };
}

export function parseEntryTokenEstimateForm(form: EntryTokenEstimateForm): {
  value: EntryAuthorTokenEstimateContract | null;
  error: string | null;
} {
  const constant = parseTokenRange(form.constantMin, form.constantMax, "常态占用");
  if (constant.error) return { value: null, error: constant.error };
  const peak = parseTokenRange(form.peakMin, form.peakMax, "最高占用");
  if (peak.error) return { value: null, error: peak.error };
  if (!constant.value && !peak.value) return { value: null, error: null };
  if (constant.value && peak.value && peak.value.max < constant.value.min) {
    return { value: null, error: "最高占用不能小于常态占用下限" };
  }
  return {
    value: {
      ...(constant.value ? { constant: constant.value } : {}),
      ...(peak.value ? { peak: peak.value } : {}),
    },
    error: null,
  };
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
  const constant = parseTokenRange(form.constantMin, form.constantMax, "常态占用");
  if (constant.error) return { value: null, error: constant.error };
  const peak = parseTokenRange(form.peakMin, form.peakMax, "最高占用");
  if (peak.error) return { value: null, error: peak.error };
  if (!constant.value && !peak.value && !hasEntries) return { value: null, error: null };
  if (constant.value && peak.value && peak.value.max < constant.value.min) {
    return { value: null, error: "最高占用不能小于常态占用下限" };
  }
  return {
    value: {
      schemaVersion: 1,
      ...(constant.value ? { constant: constant.value } : {}),
      ...(peak.value ? { peak: peak.value } : {}),
      ...(hasEntries ? { entries: parsedEntries } : {}),
    },
    error: null,
  };
}

export function tokenEstimateError(form: AuthorTokenEstimateForm, previous?: AuthorTokenEstimateContract | null) {
  const { value, error } = parseAuthorTokenEstimateForm(form);
  return error ?? (invalidTokenPeakField(value, previous) ? TOKEN_PEAK_BOUND_ERROR : null);
}

export function authorTokenEstimateToForm(value?: AuthorTokenEstimateContract | null): AuthorTokenEstimateForm {
  if (!value) return { ...EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM, entries: {} };
  const entries: Record<string, EntryTokenEstimateForm> = {};
  if (value.entries) {
    for (const [key, item] of Object.entries(value.entries)) {
      entries[key] = {
        constantMin: item.constant ? String(item.constant.min) : "",
        constantMax: item.constant && item.constant.max !== item.constant.min ? String(item.constant.max) : "",
        peakMin: item.peak ? String(item.peak.min) : "",
        peakMax: item.peak && item.peak.max !== item.peak.min ? String(item.peak.max) : "",
      };
    }
  }
  return {
    constantMin: value.constant ? String(value.constant.min) : "",
    constantMax: value.constant && value.constant.max !== value.constant.min ? String(value.constant.max) : "",
    peakMin: value.peak ? String(value.peak.min) : "",
    peakMax: value.peak && value.peak.max !== value.peak.min ? String(value.peak.max) : "",
    entries,
  };
}

function hasIncompleteRequirementTarget(requirements?: Requirements): boolean {
  if (!requirements) return false;
  const targets = [
    ...requirements.dependencies,
    ...requirements.conflicts.map((item) => item.target),
    ...(requirements.recommended ?? []).map((item) => item.target),
  ];
  return targets.some((target) => {
    if (target.kind === "project") return !target.projectId.trim();
    if (target.kind === "original-entry") return !target.key.trim();
    return !target.text.trim();
  });
}

export function hasMetadataLengthError(
  form: Pick<ProjectForm, "summary" | "changelog"> & Partial<Pick<ProjectForm, "authorTokenEstimate" | "requirements">>,
  previousEstimate?: AuthorTokenEstimateContract | null,
): boolean {
  if (countCodePoints(form.summary) > MAX_SUMMARY_LENGTH || countCodePoints(form.changelog) > MAX_CHANGELOG_LENGTH) {
    return true;
  }
  if (form.authorTokenEstimate && tokenEstimateError(form.authorTokenEstimate, previousEstimate) !== null) {
    return true;
  }
  if (hasIncompleteRequirementTarget(form.requirements)) {
    return true;
  }
  return false;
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
