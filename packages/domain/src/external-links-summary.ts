type ExternalLinksHighestRisk = "high" | "medium" | "none";

interface ExternalLinkSummaryItem {
  url: string;
  sources: string[];
  trusted: boolean;
}

interface ExternalLinkSummaryHostGroup {
  hostname: string;
  trustedOnly: boolean;
  hasScriptLinks: boolean;
  links: ExternalLinkSummaryItem[];
}

interface ExternalLinksSummaryData {
  schemaVersion: 1;
  totalLinks: number;
  hostCount: number;
  untrustedCount: number;
  hasScriptLinks: boolean;
  highestRisk: ExternalLinksHighestRisk;
  truncated?: boolean;
  hostGroups: ExternalLinkSummaryHostGroup[];
}

interface ExternalLinksOverviewData {
  totalLinks: number;
  hostCount: number;
  untrustedCount: number;
  hasScriptLinks: boolean;
  highestRisk: ExternalLinksHighestRisk;
}

interface ExternalLinkInputObservation {
  source: string;
  usage?: string;
  action?: string;
  trust: string;
  authoritative?: boolean;
}

export interface ExternalLinkInputRecord {
  url: string;
  hostname: string;
  sources: readonly string[];
  observations: readonly ExternalLinkInputObservation[];
}

const MAX_STORED_EXTERNAL_LINKS = 200;
const MAX_STORED_EXTERNAL_LINKS_BYTES = 240 * 1024;
const MAX_STORED_URL_LENGTH = 4096;
const MAX_STORED_HOSTNAME_LENGTH = 512;
const MAX_STORED_SOURCE_LENGTH = 40;
const MAX_STORED_SOURCES_PER_LINK = 20;

function clampUtf16(value: string, maxLength: number): { value: string; clamped: boolean } {
  if (value.length <= maxLength) return { value, clamped: false };
  let end = maxLength;
  const lastCode = value.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff && end > 1) {
    end -= 1;
  }
  return { value: value.slice(0, end), clamped: true };
}

function addBoundedSource(sources: string[], rawSource: string): void {
  const normalized = clampUtf16(rawSource.trim(), MAX_STORED_SOURCE_LENGTH).value;
  if (!normalized || sources.includes(normalized)) return;
  if (sources.length < MAX_STORED_SOURCES_PER_LINK) {
    sources.push(normalized);
  } else if (normalized === "ejs") {
    sources[MAX_STORED_SOURCES_PER_LINK - 1] = "ejs";
  }
}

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

function isScriptObservation(observation: ExternalLinkInputObservation): boolean {
  if (observation.source === "ejs") return true;
  if (observation.usage === "network") return true;
  return typeof observation.action === "string" && SCRIPT_LINK_ACTIONS.has(observation.action);
}

function isRecordTrusted(observations: readonly ExternalLinkInputObservation[]): boolean {
  if (observations.length === 0) return false;
  if (observations.some((obs) => obs.authoritative === true)) return true;
  return observations.every((obs) => obs.trust === "trusted");
}

interface NormalizedLinkItem {
  url: string;
  hostname: string;
  sources: string[];
  trusted: boolean;
  isScript: boolean;
  untrustedScript: boolean;
}

function linkRiskRank(item: NormalizedLinkItem): number {
  if (item.untrustedScript) return 0;
  if (!item.trusted) return 1;
  return 2;
}

function compareLinks(left: NormalizedLinkItem, right: NormalizedLinkItem): number {
  const rankDiff = linkRiskRank(left) - linkRiskRank(right);
  if (rankDiff !== 0) return rankDiff;
  return left.hostname.localeCompare(right.hostname) || left.url.localeCompare(right.url);
}

function buildHostGroups(items: readonly NormalizedLinkItem[]): ExternalLinkSummaryHostGroup[] {
  const byHost = new Map<string, NormalizedLinkItem[]>();
  for (const item of items) {
    let list = byHost.get(item.hostname);
    if (!list) {
      list = [];
      byHost.set(item.hostname, list);
    }
    list.push(item);
  }

  return [...byHost.entries()]
    .map(([hostname, groupItems]) => {
      const sortedItems = [...groupItems].sort(compareLinks);
      const trustedOnly = sortedItems.length > 0 && sortedItems.every((item) => item.trusted);
      const hasScriptLinks = sortedItems.some((item) => item.isScript);
      const hasUntrustedScript = sortedItems.some((item) => item.untrustedScript);
      return {
        hostname,
        trustedOnly,
        hasScriptLinks,
        hasUntrustedScript,
        links: sortedItems.map(({ url, sources, trusted }) => ({ url, sources, trusted })),
      };
    })
    .sort((left, right) => {
      if (left.hasUntrustedScript !== right.hasUntrustedScript) return left.hasUntrustedScript ? -1 : 1;
      if (left.trustedOnly !== right.trustedOnly) return left.trustedOnly ? 1 : -1;
      return left.hostname.localeCompare(right.hostname);
    })
    .map(({ hostname, trustedOnly, hasScriptLinks, links }) => ({
      hostname,
      trustedOnly,
      hasScriptLinks,
      links,
    }));
}

function buildSummaryPayload(
  base: Omit<ExternalLinksSummaryData, "hostGroups" | "truncated">,
  keptItems: readonly NormalizedLinkItem[],
  truncated: boolean,
): ExternalLinksSummaryData {
  return {
    ...base,
    ...(truncated ? { truncated: true } : {}),
    hostGroups: buildHostGroups(keptItems),
  };
}

/**
 * Single source of truth for external links aggregation, risk classification,
 * and bounded D1 payload construction.
 *
 * Risk classification:
 * - "high": any untrusted link originating from script/network execution ("ejs")
 * - "medium": at least one untrusted link (none from script/network execution)
 * - "none": zero untrusted links (empty or trusted-only)
 */
export function summarizeExternalLinkRecords(
  records: readonly ExternalLinkInputRecord[],
  maxStoredLinks = MAX_STORED_EXTERNAL_LINKS,
): ExternalLinksSummaryData {
  const byUrl = new Map<string, NormalizedLinkItem>();
  const allHostnames = new Set<string>();
  let fieldClamped = false;

  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record.url !== "string" || typeof record.hostname !== "string") continue;
    const rawUrl = record.url.trim();
    const rawHostname = record.hostname.trim().toLowerCase();
    if (!rawUrl || !rawHostname) continue;

    const clampedUrl = clampUtf16(rawUrl, MAX_STORED_URL_LENGTH);
    const clampedHostname = clampUtf16(rawHostname, MAX_STORED_HOSTNAME_LENGTH);
    if (clampedUrl.clamped || clampedHostname.clamped) fieldClamped = true;

    const url = clampedUrl.value;
    const hostname = clampedHostname.value;
    allHostnames.add(hostname);
    const observations = Array.isArray(record.observations) ? record.observations : [];
    const trusted = isRecordTrusted(observations);
    const hasScriptObs = observations.some(isScriptObservation) || record.sources.includes("ejs");
    const sources: string[] = [];
    for (const source of record.sources) {
      if (typeof source === "string") addBoundedSource(sources, source);
    }
    if (hasScriptObs) addBoundedSource(sources, "ejs");

    const existing = byUrl.get(url);
    if (existing) {
      for (const source of sources) {
        addBoundedSource(existing.sources, source);
      }
      existing.trusted = existing.trusted && trusted;
      existing.isScript = existing.isScript || hasScriptObs;
      existing.untrustedScript = !existing.trusted && existing.isScript;
    } else {
      byUrl.set(url, {
        url,
        hostname,
        sources,
        trusted,
        isScript: hasScriptObs,
        untrustedScript: !trusted && hasScriptObs,
      });
    }
  }

  const allItems = [...byUrl.values()].sort(compareLinks);
  const totalLinks = allItems.length;
  const hostCount = allHostnames.size;
  const untrustedCount = allItems.filter((item) => !item.trusted).length;
  const hasScriptLinks = allItems.some((item) => item.isScript);
  const hasUntrustedScript = allItems.some((item) => item.untrustedScript);
  const highestRisk: ExternalLinksHighestRisk = hasUntrustedScript ? "high" : untrustedCount > 0 ? "medium" : "none";

  const base = {
    schemaVersion: 1 as const,
    totalLinks,
    hostCount,
    untrustedCount,
    hasScriptLinks,
    highestRisk,
  };

  const cap = Math.max(1, Math.floor(maxStoredLinks));
  let kept = allItems.length > cap ? allItems.slice(0, cap) : allItems;
  let truncated = fieldClamped || allItems.length > kept.length;
  let payload = buildSummaryPayload(base, kept, truncated);

  const encoder = new TextEncoder();
  while (kept.length > 0 && encoder.encode(JSON.stringify(payload)).byteLength > MAX_STORED_EXTERNAL_LINKS_BYTES) {
    const nextLength = Math.floor(kept.length / 2);
    kept = kept.slice(0, nextLength);
    truncated = true;
    payload = buildSummaryPayload(base, kept, truncated);
  }

  return payload;
}

export function toExternalLinksOverview(
  summary: ExternalLinksSummaryData | null | undefined,
): ExternalLinksOverviewData | null {
  if (!summary) return null;
  return {
    totalLinks: summary.totalLinks,
    hostCount: summary.hostCount,
    untrustedCount: summary.untrustedCount,
    hasScriptLinks: summary.hasScriptLinks,
    highestRisk: summary.highestRisk,
  };
}
