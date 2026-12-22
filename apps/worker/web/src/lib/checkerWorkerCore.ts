import {
  analyzeProjectCodeV2,
  type CheckerReport,
  collectProjectExternalLinks,
  type ExternalLinkRecord,
  groupExternalLinksByHostname,
  isScriptLinkObservation,
  LOCAL_CHECKER_LIMITS,
} from "@workshop/content";
import type {
  AnalyzeProjectCodePayload,
  ExternalLinkHighestRisk,
  ProjectExternalLinkHostGroup,
  ProjectExternalLinkSummaryItem,
  ProjectExternalLinksInput,
  ProjectExternalLinksSummary,
} from "./checkerWorkerProtocol";

const DISCORD_THREAD_HOSTS = new Set(["discord.com", "www.discord.com"]);
const DISCORD_SNOWFLAKE_PATTERN = /^\d{17,20}$/;

function extractValidatedDiscordGuildIds(discordThreadUrl: string | null | undefined): string[] {
  const raw = String(discordThreadUrl ?? "").trim();
  if (!raw || raw.length > 4096) return [];
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return [];
  }
  if (url.protocol !== "https:" || url.username || url.password) return [];
  if (!DISCORD_THREAD_HOSTS.has(url.hostname.toLowerCase())) return [];
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[0] !== "channels") return [];
  const [, guildId, threadId] = parts;
  if (!guildId || !threadId || !DISCORD_SNOWFLAKE_PATTERN.test(guildId) || !DISCORD_SNOWFLAKE_PATTERN.test(threadId)) {
    return [];
  }
  return [guildId];
}

function recordHasScriptLinks(record: ExternalLinkRecord): boolean {
  return record.observations.some(isScriptLinkObservation);
}

function isRecordTrusted(record: ExternalLinkRecord): boolean {
  if (record.observations.length === 0) return false;
  if (record.observations.some((obs) => obs.authoritative)) return true;
  return record.observations.every((obs) => obs.trust === "trusted");
}

function linkRiskRank(link: ProjectExternalLinkSummaryItem): number {
  if (link.hasScriptLinks) return 0;
  if (!link.trusted) return 1;
  return 2;
}

function groupRiskRank(group: ProjectExternalLinkHostGroup): number {
  if (group.hasScriptLinks) return 0;
  if (!group.trustedOnly) return 1;
  return 2;
}

function summarizeExternalLinkRecords(records: ExternalLinkRecord[]): ProjectExternalLinksSummary {
  const recordByUrl = new Map<string, ExternalLinkRecord>(records.map((record) => [record.url, record]));
  const grouped = groupExternalLinksByHostname(records);
  const hostGroups: ProjectExternalLinkHostGroup[] = grouped
    .map((group) => {
      const links: ProjectExternalLinkSummaryItem[] = group.links
        .map((link) => {
          const record = recordByUrl.get(link.url);
          const hasScriptLinks = record ? recordHasScriptLinks(record) : false;
          const trusted = !hasScriptLinks && (record ? isRecordTrusted(record) : false);
          return {
            url: link.url,
            hostname: link.hostname,
            sources: link.sources,
            trusted,
            hasScriptLinks,
          };
        })
        .sort((left, right) => linkRiskRank(left) - linkRiskRank(right) || left.url.localeCompare(right.url));
      const hasScriptLinks = links.some((link) => link.hasScriptLinks);
      const untrustedCount = links.filter((link) => !link.trusted).length;
      return {
        hostname: group.hostname,
        trustedOnly: links.length > 0 && untrustedCount === 0,
        hasScriptLinks,
        untrustedCount,
        links,
      };
    })
    .sort((left, right) => groupRiskRank(left) - groupRiskRank(right) || left.hostname.localeCompare(right.hostname));

  const untrustedCount = hostGroups.reduce((sum, group) => sum + group.untrustedCount, 0);
  const hasScriptLinks = hostGroups.some((group) => group.hasScriptLinks);
  const highestRisk: ExternalLinkHighestRisk = hasScriptLinks ? "high" : untrustedCount > 0 ? "medium" : "none";

  return {
    totalLinks: records.length,
    hostCount: hostGroups.length,
    untrustedCount,
    hasScriptLinks,
    highestRisk,
    hostGroups,
  };
}

export function runAnalyzeProjectCodeInWorker(payload: AnalyzeProjectCodePayload): CheckerReport {
  return analyzeProjectCodeV2(payload.files, {
    ...payload.options,
    limits: payload.options?.limits ?? LOCAL_CHECKER_LIMITS,
  });
}

export function runBuildExternalLinksSummaryInWorker(input: ProjectExternalLinksInput): ProjectExternalLinksSummary {
  const allowedGuildIds = extractValidatedDiscordGuildIds(input.discordThreadUrl);
  const records = collectProjectExternalLinks({
    description: input.description ?? "",
    requirements: input.requirements ? { notes: input.requirements.notes ?? "" } : null,
    discordThreadUrl: input.discordThreadUrl ?? null,
    allowedGuildIds,
    worldbookEntries: (input.worldbookEntries ?? []).map((entry) => ({ content: entry.content })),
    regexEntries: (input.regexEntries ?? []).map((entry) => ({ replaceString: entry.content })),
    startEntries: (input.startEntries ?? []).map((entry) => ({ opening: { content: entry.content } })),
    limits: LOCAL_CHECKER_LIMITS,
  });
  return summarizeExternalLinkRecords(records);
}
