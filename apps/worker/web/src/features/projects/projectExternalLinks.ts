import {
  collectProjectExternalLinks,
  type ExternalLinkRecord,
  groupExternalLinksByHostname,
  LOCAL_CHECKER_LIMITS,
} from "@workshop/content";

export interface PreviewLinkEntry {
  content: string;
}

interface ProjectExternalLinkSummaryItem {
  url: string;
  hostname: string;
  sources: string[];
  trusted: boolean;
}

interface ProjectExternalLinkHostGroup {
  hostname: string;
  trustedOnly: boolean;
  links: ProjectExternalLinkSummaryItem[];
}

export interface ProjectExternalLinksSummary {
  totalLinks: number;
  hostGroups: ProjectExternalLinkHostGroup[];
}

function isRecordTrusted(record: ExternalLinkRecord): boolean {
  if (record.observations.length === 0) return false;
  if (record.observations.some((obs) => obs.authoritative)) return true;
  return record.observations.every((obs) => obs.trust === "trusted");
}

export function buildProjectExternalLinksSummary(input: {
  description?: string | null;
  requirements?: { notes?: string | null } | null;
  discordThreadUrl?: string | null;
  worldbookEntries?: readonly PreviewLinkEntry[];
  regexEntries?: readonly PreviewLinkEntry[];
  startEntries?: readonly PreviewLinkEntry[];
}): ProjectExternalLinksSummary {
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

  const trustedByUrl = new Map<string, boolean>(records.map((record) => [record.url, isRecordTrusted(record)]));
  const grouped = groupExternalLinksByHostname(records);
  const hostGroups: ProjectExternalLinkHostGroup[] = grouped.map((group) => {
    const links: ProjectExternalLinkSummaryItem[] = group.links.map((link) => ({
      url: link.url,
      hostname: link.hostname,
      sources: link.sources,
      trusted: trustedByUrl.get(link.url) ?? false,
    }));
    return {
      hostname: group.hostname,
      trustedOnly: links.length > 0 && links.every((link) => link.trusted),
      links,
    };
  });

  return {
    totalLinks: records.length,
    hostGroups,
  };
}
