import { collectProjectExternalLinks, LOCAL_CHECKER_LIMITS } from "@workshop/content";
import type { ExternalLinksSummary } from "@workshop/contracts";
import { summarizeExternalLinkRecords } from "@workshop/domain";

interface PreviewLinkEntry {
  content: string;
}

export function buildProjectExternalLinksSummary(input: {
  description?: string | null;
  requirements?: { notes?: string | null } | null;
  discordThreadUrl?: string | null;
  worldbookEntries?: readonly PreviewLinkEntry[];
  regexEntries?: readonly PreviewLinkEntry[];
  startEntries?: readonly PreviewLinkEntry[];
}): ExternalLinksSummary {
  const worldbookEntries = (input.worldbookEntries ?? []).map((entry) => ({ content: entry.content }));
  const regexEntries = (input.regexEntries ?? []).map((entry) => ({ replaceString: entry.content }));
  const startEntries = (input.startEntries ?? []).map((entry) => ({ opening: { content: entry.content } }));

  const records = collectProjectExternalLinks({
    description: input.description ?? "",
    requirements: input.requirements ? { notes: input.requirements.notes ?? "" } : null,
    discordThreadUrl: input.discordThreadUrl ?? null,
    worldbookEntries,
    regexEntries,
    startEntries,
    limits: LOCAL_CHECKER_LIMITS,
  });

  return summarizeExternalLinkRecords(records);
}
