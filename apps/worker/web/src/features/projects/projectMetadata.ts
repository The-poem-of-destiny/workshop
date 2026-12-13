import type { AuthorTokenEstimateContract, Requirements, VariableUsageContract } from "@workshop/contracts";
import { MAX_AUTHOR_TOKEN_ESTIMATE, type ProjectType } from "@workshop/domain";
import type { AuthorProject, ProjectSummary } from "../../api";

export const MAX_SUMMARY_LENGTH = 50;
export const MAX_CHANGELOG_LENGTH = 5000;

export interface AuthorTokenEstimateForm {
  constantMin: string;
  constantMax: string;
  peakMin: string;
  peakMax: string;
}

export const EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM: AuthorTokenEstimateForm = {
  constantMin: "",
  constantMax: "",
  peakMin: "",
  peakMax: "",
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

export function parseAuthorTokenEstimateForm(form: AuthorTokenEstimateForm): {
  value: AuthorTokenEstimateContract | null;
  error: string | null;
} {
  const constant = parseTokenRange(form.constantMin, form.constantMax, "常驻占用");
  if (constant.error) return { value: null, error: constant.error };
  const peak = parseTokenRange(form.peakMin, form.peakMax, "最高占用");
  if (peak.error) return { value: null, error: peak.error };
  if (!constant.value && !peak.value) return { value: null, error: null };
  if (constant.value && peak.value && peak.value.max < constant.value.min) {
    return { value: null, error: "最高占用不能小于常驻占用下限" };
  }
  return {
    value: {
      schemaVersion: 1,
      ...(constant.value ? { constant: constant.value } : {}),
      ...(peak.value ? { peak: peak.value } : {}),
    },
    error: null,
  };
}

export function authorTokenEstimateToForm(value?: AuthorTokenEstimateContract | null): AuthorTokenEstimateForm {
  if (!value) return { ...EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM };
  return {
    constantMin: value.constant ? String(value.constant.min) : "",
    constantMax: value.constant && value.constant.max !== value.constant.min ? String(value.constant.max) : "",
    peakMin: value.peak ? String(value.peak.min) : "",
    peakMax: value.peak && value.peak.max !== value.peak.min ? String(value.peak.max) : "",
  };
}

export function hasMetadataLengthError(
  form: Pick<ProjectForm, "summary" | "changelog"> & Partial<Pick<ProjectForm, "authorTokenEstimate">>,
): boolean {
  if (countCodePoints(form.summary) > MAX_SUMMARY_LENGTH || countCodePoints(form.changelog) > MAX_CHANGELOG_LENGTH) {
    return true;
  }
  if (form.authorTokenEstimate && parseAuthorTokenEstimateForm(form.authorTokenEstimate).error !== null) {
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
