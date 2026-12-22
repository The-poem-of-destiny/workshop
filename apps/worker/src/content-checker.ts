import {
  type AnalyzeCodeOptions,
  analyzeProjectCodeV2,
  type CheckerFile,
  type CheckerReport,
  collectProjectExternalLinks,
  routeGate,
  SERVER_CHECKER_LIMITS,
} from "@workshop/content";
import bundleManifest from "@workshop/content/bundle-manifest";
import type { ExternalLinksSummary } from "@workshop/contracts";
import { extractProjectEntries, type ProjectEntryKind, summarizeExternalLinkRecords } from "@workshop/domain";

export const REVIEW_CHECKER_VERSION = bundleManifest.revision;

export { routeGate };

export function analyzeFiles(files: CheckerFile[], options?: AnalyzeCodeOptions): CheckerReport {
  return analyzeProjectCodeV2(files, {
    ...options,
    limits: options?.limits ?? SERVER_CHECKER_LIMITS,
  });
}

export function allowedDiscordThreadGuildIds(env: {
  DISCORD_AUTHOR_GUILD_ID?: string;
  DISCORD_ALLOWED_GUILD_IDS?: string;
}): string[] {
  const authorGuildId = (env.DISCORD_AUTHOR_GUILD_ID ?? "").trim();
  if (authorGuildId) return [authorGuildId];
  return (env.DISCORD_ALLOWED_GUILD_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function computeProjectExternalLinksSummary(input: {
  description?: string | null;
  requirements?: { notes?: string | null } | null;
  discordThreadUrl?: string | null;
  allowedGuildIds?: readonly string[];
  files: ReadonlyArray<{ kind: ProjectEntryKind; text: string | null }>;
}): ExternalLinksSummary {
  const worldbookEntries: Record<string, unknown>[] = [];
  const regexEntries: Record<string, unknown>[] = [];
  const startEntries: Record<string, unknown>[] = [];

  for (const file of input.files) {
    if (!file.text) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(file.text);
    } catch {
      continue;
    }
    const entries = extractProjectEntries(raw, file.kind).map((ref) => ref.entry);
    if (file.kind === "worldbook") worldbookEntries.push(...entries);
    else if (file.kind === "regex") regexEntries.push(...entries);
    else if (file.kind === "start") startEntries.push(...entries);
  }

  const records = collectProjectExternalLinks({
    description: input.description ?? "",
    requirements: input.requirements ? { notes: input.requirements.notes ?? "" } : null,
    discordThreadUrl: input.discordThreadUrl ?? null,
    allowedGuildIds: input.allowedGuildIds ?? [],
    worldbookEntries,
    regexEntries,
    startEntries,
    limits: SERVER_CHECKER_LIMITS,
  });

  return summarizeExternalLinkRecords(records);
}
