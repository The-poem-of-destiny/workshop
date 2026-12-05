import type { Requirements, VariableUsageContract } from "@workshop/contracts";
import type { ProjectType } from "@workshop/domain";
import type { AuthorProject, ProjectSummary } from "../../api";

export const MAX_SUMMARY_LENGTH = 50;
export const MAX_CHANGELOG_LENGTH = 5000;

export interface ProjectForm {
  title: string;
  summary: string;
  changelog: string;
  description: string;
  requirements: Requirements;
  variableUsage: VariableUsageContract;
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

export function hasMetadataLengthError(form: Pick<ProjectForm, "summary" | "changelog">): boolean {
  return countCodePoints(form.summary) > MAX_SUMMARY_LENGTH || countCodePoints(form.changelog) > MAX_CHANGELOG_LENGTH;
}

export function projectForm(project: ProjectSummary, entry?: AuthorProject): ProjectForm {
  return {
    title: project.title,
    summary: project.summary ?? "",
    changelog: project.changelog ?? "",
    description: project.description ?? "",
    requirements: entry?.requirements ?? { schemaVersion: 1, dependencies: [], conflicts: [], notes: "" },
    variableUsage: entry?.variableUsage ?? { schemaVersion: 1, entries: [] },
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
  return {
    title: form.title,
    summary: form.summary.trim() || null,
    changelog: form.changelog.trim() || null,
    description: form.description || null,
    requirements: form.requirements,
    variableUsage: form.variableUsage,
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
