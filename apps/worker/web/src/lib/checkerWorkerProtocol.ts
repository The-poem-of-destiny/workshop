import type { AnalyzeCodeOptions, CheckerFile, CheckerReport } from "@workshop/content";

export type ExternalLinkHighestRisk = "high" | "medium" | "none";

interface PreviewLinkEntry {
  content: string;
}

export interface ProjectExternalLinksInput {
  description?: string | null;
  requirements?: { notes?: string | null } | null;
  discordThreadUrl?: string | null;
  worldbookEntries?: readonly PreviewLinkEntry[];
  regexEntries?: readonly PreviewLinkEntry[];
  startEntries?: readonly PreviewLinkEntry[];
}

export interface ProjectExternalLinkSummaryItem {
  url: string;
  hostname: string;
  sources: string[];
  trusted: boolean;
  hasScriptLinks: boolean;
}

export interface ProjectExternalLinkHostGroup {
  hostname: string;
  trustedOnly: boolean;
  hasScriptLinks: boolean;
  untrustedCount: number;
  links: ProjectExternalLinkSummaryItem[];
}

export interface ProjectExternalLinksSummary {
  totalLinks: number;
  hostCount: number;
  untrustedCount: number;
  hasScriptLinks: boolean;
  highestRisk: ExternalLinkHighestRisk;
  hostGroups: ProjectExternalLinkHostGroup[];
}

export interface AnalyzeProjectCodePayload {
  files: CheckerFile[];
  options?: AnalyzeCodeOptions;
}

export type CheckerWorkerRequest =
  | { id: number; op: "analyzeProjectCode"; payload: AnalyzeProjectCodePayload }
  | { id: number; op: "buildExternalLinksSummary"; payload: ProjectExternalLinksInput };

export type CheckerWorkerResponse =
  | { id: number; ok: true; op: "analyzeProjectCode"; result: CheckerReport }
  | { id: number; ok: true; op: "buildExternalLinksSummary"; result: ProjectExternalLinksSummary }
  | { id: number; ok: false; error: string };
