import {
  collectProjectExternalLinks,
  type ExternalLinkObservation,
  type ExternalLinkRecord,
  groupExternalLinksByHostname,
  LOCAL_CHECKER_LIMITS,
} from "@workshop/content";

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

export interface BuildExternalLinksAsyncOptions {
  signal?: AbortSignal;
  timeSliceMs?: number;
  batchSize?: number;
}

interface ProjectExternalLinkSummaryItem {
  url: string;
  hostname: string;
  sources: string[];
  trusted: boolean;
  hasScriptLinks: boolean;
}

interface ProjectExternalLinkHostGroup {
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

const DEFAULT_TIME_SLICE_MS = 12;
const DEFAULT_BATCH_SIZE = 8;

const DISCORD_THREAD_HOSTS = new Set(["discord.com", "www.discord.com"]);
const DISCORD_SNOWFLAKE_PATTERN = /^\d{17,20}$/;

const SCRIPT_LINK_ACTIONS = new Set([
  "fetch",
  "WebSocket",
  "EventSource",
  "import",
  "script.src",
  "iframe.src",
  "embed.src",
  "object.data",
  "open",
  "window.open",
  "location.assign",
  "location.replace",
  "navigation.href",
  "navigation.setAttribute",
]);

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

function isScriptLinkObservation(obs: ExternalLinkObservation): boolean {
  return (
    obs.source === "ejs" || obs.usage === "network" || (obs.action !== undefined && SCRIPT_LINK_ACTIONS.has(obs.action))
  );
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

function mergeExternalLinkRecords(
  targetByUrl: Map<string, ExternalLinkRecord>,
  incoming: readonly ExternalLinkRecord[],
): void {
  for (const record of incoming) {
    const existing = targetByUrl.get(record.url);
    if (!existing) {
      targetByUrl.set(record.url, {
        ...record,
        sources: [...record.sources],
        observations: [...record.observations],
      });
      continue;
    }
    for (const source of record.sources) {
      if (!existing.sources.includes(source)) existing.sources.push(source);
    }
    for (const obs of record.observations) {
      const duplicate = existing.observations.some(
        (item) =>
          item.source === obs.source &&
          item.usage === obs.usage &&
          item.index === obs.index &&
          item.action === obs.action &&
          item.trust === obs.trust &&
          item.authoritative === obs.authoritative,
      );
      if (!duplicate) existing.observations.push(obs);
    }
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function createAbortError(): Error {
  const error = new Error("外部链接扫描已取消");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

function yieldToEventLoop(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) {
        reject(createAbortError());
      } else {
        resolve();
      }
    }, 0);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function buildProjectExternalLinksSummary(input: ProjectExternalLinksInput): ProjectExternalLinksSummary {
  const worldbookEntries = (input.worldbookEntries ?? []).map((entry) => ({ content: entry.content }));
  const regexEntries = (input.regexEntries ?? []).map((entry) => ({ replaceString: entry.content }));
  const startEntries = (input.startEntries ?? []).map((entry) => ({ opening: { content: entry.content } }));

  const records = collectProjectExternalLinks({
    description: input.description ?? "",
    requirements: input.requirements ? { notes: input.requirements.notes ?? "" } : null,
    discordThreadUrl: input.discordThreadUrl ?? null,
    allowedGuildIds: extractValidatedDiscordGuildIds(input.discordThreadUrl),
    worldbookEntries,
    regexEntries,
    startEntries,
    limits: LOCAL_CHECKER_LIMITS,
  });

  return summarizeExternalLinkRecords(records);
}

export async function buildProjectExternalLinksSummaryAsync(
  input: ProjectExternalLinksInput,
  options?: BuildExternalLinksAsyncOptions,
): Promise<ProjectExternalLinksSummary> {
  const signal = options?.signal;
  const timeSliceMs = Math.max(0, options?.timeSliceMs ?? DEFAULT_TIME_SLICE_MS);
  const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_BATCH_SIZE));

  throwIfAborted(signal);
  const byUrl = new Map<string, ExternalLinkRecord>();
  const allowedGuildIds = extractValidatedDiscordGuildIds(input.discordThreadUrl);

  let sliceStart = nowMs();

  mergeExternalLinkRecords(
    byUrl,
    collectProjectExternalLinks({
      description: input.description ?? "",
      requirements: input.requirements ? { notes: input.requirements.notes ?? "" } : null,
      discordThreadUrl: input.discordThreadUrl ?? null,
      allowedGuildIds,
      limits: LOCAL_CHECKER_LIMITS,
    }),
  );
  throwIfAborted(signal);

  const entryGroups: ReadonlyArray<{
    kind: "worldbook" | "regex" | "start";
    entries: readonly PreviewLinkEntry[];
  }> = [
    { kind: "worldbook", entries: input.worldbookEntries ?? [] },
    { kind: "regex", entries: input.regexEntries ?? [] },
    { kind: "start", entries: input.startEntries ?? [] },
  ];

  for (const { kind, entries } of entryGroups) {
    for (let offset = 0; offset < entries.length; offset += batchSize) {
      if (nowMs() - sliceStart >= timeSliceMs) {
        await yieldToEventLoop(signal);
        sliceStart = nowMs();
      }
      throwIfAborted(signal);
      const chunk = entries.slice(offset, offset + batchSize);
      const chunkRecords = collectProjectExternalLinks(
        kind === "worldbook"
          ? {
              worldbookEntries: chunk.map((entry) => ({ content: entry.content })),
              limits: LOCAL_CHECKER_LIMITS,
            }
          : kind === "regex"
            ? {
                regexEntries: chunk.map((entry) => ({ replaceString: entry.content })),
                limits: LOCAL_CHECKER_LIMITS,
              }
            : {
                startEntries: chunk.map((entry) => ({ opening: { content: entry.content } })),
                limits: LOCAL_CHECKER_LIMITS,
              },
      );
      mergeExternalLinkRecords(byUrl, chunkRecords);
      throwIfAborted(signal);
    }
  }

  return summarizeExternalLinkRecords(Array.from(byUrl.values()));
}
