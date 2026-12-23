// One project external-link collector.
//
// Project Detail, the Audit Center and the EJS/Regex checker all consume the
// records produced here, so they cannot drift into deciding independently which
// fields to look at or how to classify a link.

import { createParseBudget, LOCAL_CHECKER_LIMITS } from "../ejs-checker/limits.mjs";
import { collectEntryExternalLinkTargets } from "../ejs-checker/links.mjs";
import { inspectCharInfoManagedV2Block } from "../ejs-checker/policy-config.mjs";
import { parseEjs, parseRegex, parseWorldbookHtml } from "../ejs-checker/syntax.mjs";
import {
  classifyExternalLink,
  isScriptLinkObservation,
  LINK_SOURCE,
  LINK_TRUST,
  LINK_USAGE,
  normalizeExternalLinkUrl,
  normalizeProjectDiscordThreadUrl,
  trimTrailingUrlPunctuation,
} from "./policy.mjs";

export { isScriptLinkObservation };

const TEXT_URL_PATTERN =
  /(?:https?:\/\/[^\s<>"'`，。；：！？、（）【】《》“”‘’]+|(?<![a-z0-9+.:/-])\/\/(?:[^\s/@"'`<>\\，。；：！？、（）【】《》“”‘’]{1,256}@)?(?:\[[0-9a-f:]+\]|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]{2,}))(?:[/:?#][^\s<>"'`，。；：！？、（）【】《》“”‘’]*|(?=$|[\s<>"'`)\]},;，。；：！？、（）【】《》“”‘’])(?!\s*=)))/giu;

const EXECUTABLE_HTML_FALLBACK_PATTERN =
  /<(?:script|iframe|embed|object)\b|<[a-z][^>]*\bon[a-z]{2,}\s*=|\bjavascript\s*:/i;

const EXECUTABLE_JS_FALLBACK_PATTERN =
  /\b(?:fetch|import)\s*\(|\b(?:WebSocket|EventSource|XMLHttpRequest)\b|\b(?:window\s*\.\s*open|navigator\s*\.\s*sendBeacon|location\s*\.\s*(?:assign|replace))\s*\(|\blocation\s*\.\s*href\s*=/;

function hasExecutableFallbackContext(text, sourceType) {
  if (
    (sourceType === "worldbook" || sourceType === "start") &&
    (/<%(?![#%])/.test(text) || (text.includes("<%") && !text.includes("%>")))
  ) {
    return true;
  }
  return EXECUTABLE_HTML_FALLBACK_PATTERN.test(text) || EXECUTABLE_JS_FALLBACK_PATTERN.test(text);
}

function collectAllStrings(value, out) {
  if (typeof value === "string") {
    if (value.trim()) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const child of value) collectAllStrings(child, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key.includes("//") || key.includes("<")) out.push(key);
      collectAllStrings(child, out);
    }
  }
}

function extractLinkEntryContent(item, sourceType) {
  if (sourceType === "regex") return String(item?.replaceString ?? item?.replace_string ?? "");
  if (sourceType !== "start") return String(item?.content ?? item?.text ?? "");
  const parts = [];
  if (typeof item?.packName === "string" && item.packName.trim()) parts.push(item.packName);
  if (typeof item?.officialContentVersion === "string" && item.officialContentVersion.trim()) {
    parts.push(item.officialContentVersion);
  }
  collectAllStrings(item?.opening ?? item?.libraryItem ?? item, parts);
  return parts.join("\n");
}

/**
 * Collect every external link a project exposes, with the sources it came from.
 *
 * One normalized URL is one identity, but it may be observed from several
 * places with different usage. Trust is decided per observation because the
 * policy is usage-sensitive: a `files.catbox.moe` URL proven to be CharInfo
 * MEDIA is trusted there, while the same URL sitting in the description is an
 * unknown-usage observation that still needs a human.
 *
 * `discordThreadUrl` is the one deliberate exception. Its dedicated validator
 * proves the exact normalized URL *is* the project's community target, so
 * observations of that same URL in description/requirements notes are covered by that
 * proof rather than re-litigated.
 */
export function collectProjectExternalLinks({
  description = "",
  requirements = null,
  discordThreadUrl = null,
  allowedGuildIds = [],
  worldbookEntries = [],
  regexEntries = [],
  startEntries = [],
  limits = LOCAL_CHECKER_LIMITS,
} = {}) {
  const records = [];
  const recordByUrl = new Map();

  const addRecord = (rawValue, { source, usage, index, action, skipIfScriptObserved = false }) => {
    const value = trimTrailingUrlPunctuation(String(rawValue ?? "").trim());
    let url = normalizeExternalLinkUrl(value);
    // Rejected credentials/dynamic paths still need a visible observation,
    // with credentials stripped before storing the URL.
    if (!url && /^(?:https?:\/\/|\/\/(?![/\\\s]))/i.test(value) && value.length <= 4096) {
      try {
        url = new URL(value.startsWith("//") ? `https:${value}` : value);
      } catch {
        return;
      }
    }
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return;

    const decision = classifyExternalLink(value, usage);
    if (url.username || url.password) {
      url = new URL(url.href);
      url.username = "";
      url.password = "";
    }

    const href = url.href;
    const observation = {
      source,
      usage,
      index,
      action,
      ...decision,
    };

    const existing = recordByUrl.get(href);
    if (existing) {
      if (
        skipIfScriptObserved &&
        existing.observations.some(
          (item) =>
            item.source === source &&
            item.trust === observation.trust &&
            item.reason === observation.reason &&
            isScriptLinkObservation(item),
        )
      ) {
        return;
      }
      if (
        !existing.observations.some(
          (item) =>
            item.source === source &&
            item.usage === usage &&
            item.index === index &&
            item.action === action &&
            item.trust === observation.trust &&
            item.reason === observation.reason,
        )
      ) {
        existing.observations.push(observation);
      }
      if (!existing.sources.includes(source)) existing.sources.push(source);
      return;
    }

    const record = {
      url: href,
      hostname: url.hostname.toLowerCase(),
      kind: url.protocol === "https:" ? "https" : "http",
      // Best-effort headline for simple consumers; review decisions use
      // `observations`, never this.
      source,
      sources: [source],
      usage,
      observations: [observation],
    };
    recordByUrl.set(href, record);
    records.push(record);
  };

  const addTextLinks = (text, source, usage, action = undefined, { skipIfScriptObserved = false } = {}) => {
    const value = String(text ?? "");
    TEXT_URL_PATTERN.lastIndex = 0;
    for (const match of value.matchAll(TEXT_URL_PATTERN)) {
      const candidate = trimTrailingUrlPunctuation(match[0]);
      addRecord(candidate, { source, usage, action, skipIfScriptObserved });
    }
  };

  addTextLinks(description, LINK_SOURCE.DESCRIPTION, LINK_USAGE.UNKNOWN);
  addTextLinks(requirements?.notes ?? "", LINK_SOURCE.REQUIREMENTS, LINK_USAGE.UNKNOWN);

  // The one authoritative identity. When the dedicated project field validator
  // accepts this exact normalized URL, that URL *is* the project's community
  // target, so every other observation of the very same URL is covered by that
  // proof instead of being re-litigated. It does not extend to any other URL,
  // nor to a field the validator rejected.
  const thread = normalizeProjectDiscordThreadUrl(discordThreadUrl, allowedGuildIds);
  if (thread.ok && thread.value) {
    const href = normalizeExternalLinkUrl(thread.value)?.href;
    const record = href ? recordByUrl.get(href) : null;
    if (record) {
      record.observations.push({
        source: LINK_SOURCE.DISCORD_THREAD,
        usage: LINK_USAGE.NAVIGATION,
        trust: LINK_TRUST.TRUSTED,
        reason: "validated-project-thread",
        authoritative: true,
      });
      if (!record.sources.includes(LINK_SOURCE.DISCORD_THREAD)) {
        record.sources.push(LINK_SOURCE.DISCORD_THREAD);
      }
    } else if (href) {
      const record = {
        url: href,
        hostname: new URL(href).hostname.toLowerCase(),
        kind: "https",
        source: LINK_SOURCE.DISCORD_THREAD,
        sources: [LINK_SOURCE.DISCORD_THREAD],
        usage: LINK_USAGE.NAVIGATION,
        observations: [
          {
            source: LINK_SOURCE.DISCORD_THREAD,
            usage: LINK_USAGE.NAVIGATION,
            trust: LINK_TRUST.TRUSTED,
            reason: "validated-project-thread",
            authoritative: true,
          },
        ],
      };
      recordByUrl.set(href, record);
      records.push(record);
    }
  }

  const budget = createParseBudget(limits);
  const addEntry = (item, sourceType) => {
    const content = extractLinkEntryContent(item, sourceType);
    const source =
      sourceType === "regex" ? LINK_SOURCE.REGEX : sourceType === "start" ? LINK_SOURCE.START : LINK_SOURCE.WORLDBOOK;
    // Browser-only analysis: large HTML/CSS should get normal media evidence.
    // Exhausting an executable parse budget still grants no media proof, and
    // preserves high-risk script/network signal when executable context appears.
    if (budget.nodes >= limits.astNodes || budget.units >= limits.codeUnits) {
      const fallbackAction = hasExecutableFallbackContext(content, sourceType) ? "script.fallback" : undefined;
      addTextLinks(content, source, LINK_USAGE.UNKNOWN, fallbackAction);
      return;
    }
    const entry = { content, sourceType };
    const ejs =
      (sourceType === "worldbook" || sourceType === "start") && content.includes("<%")
        ? parseEjs(content, { budget })
        : { units: [], errors: [], internalErrors: [] };
    const html = ejs.units.length ? parseWorldbookHtml(entry, ejs, budget) : parseRegex(content, budget);
    const parsed = { units: [...ejs.units, ...html.units] };
    const ejsIncomplete = ejs.errors.length > 0 || ejs.internalErrors.length > 0;
    const htmlIncomplete = html.errors.length > 0 || html.internalErrors.length > 0;
    const hasUnparsedUnit = parsed.units.some((unit) => !unit.ast);
    const complete = !ejsIncomplete && !htmlIncomplete && !hasUnparsedUnit;
    const { targets } = collectEntryExternalLinkTargets(entry, parsed);
    for (const target of targets) {
      const block = complete ? inspectCharInfoManagedV2Block(content, target.index) : null;
      const effectiveAction =
        complete || isScriptLinkObservation({ source, usage: target.usage, action: target.action })
          ? target.action
          : "script.fallback";
      addRecord(target.value, {
        source: block && target.usage === LINK_USAGE.MEDIA ? LINK_SOURCE.CHARINFO_MEDIA : source,
        usage: complete ? target.usage : LINK_USAGE.UNKNOWN,
        index: target.index,
        action: effectiveAction,
      });
    }
    if (!complete) {
      addTextLinks(content, source, LINK_USAGE.UNKNOWN, "script.fallback", { skipIfScriptObserved: true });
    }
  };
  for (const entry of Array.isArray(worldbookEntries) ? worldbookEntries : []) addEntry(entry, "worldbook");
  for (const entry of Array.isArray(regexEntries) ? regexEntries : []) addEntry(entry, "regex");
  for (const entry of Array.isArray(startEntries) ? startEntries : []) addEntry(entry, "start");
  return records;
}

/** Every source a record was seen in, so a merged record stays explainable. */
function recordSources(record) {
  return record.sources;
}

function recordObservations(record) {
  return record.observations;
}

/**
 * The observations of one URL that still need a human decision.
 *
 * A URL needs review when *any* observation is unresolved. A trusted CharInfo
 * MEDIA sighting therefore does not launder an unknown-usage sighting of the
 * same URL in the description. The single exception is an authoritative
 * observation, which proves the URL's identity rather than one of its usages.
 */
function unresolvedObservations(record) {
  const observations = recordObservations(record);
  // A validated project identity proves which target this URL is, so it covers
  // every non-credentialed observation of the very same URL rather than only itself.
  if (observations.some((observation) => observation?.authoritative)) {
    return observations.filter((observation) => observation?.reason === "credentialed-url");
  }
  return observations.filter((observation) => observation?.trust !== LINK_TRUST.TRUSTED);
}

/** Records that still need a human decision, in stable order. */
export function externalLinksNeedingReview(records) {
  return (Array.isArray(records) ? records : [])
    .filter((record) => unresolvedObservations(record).length > 0)
    .map((record) => {
      const pending = unresolvedObservations(record);
      const first = pending[0];
      return {
        ...record,
        source: first.source ?? record.source,
        usage: first.usage ?? record.usage,
        trust: first.trust,
        reason: first.reason,
        reviewSources: [...new Set(pending.map((item) => item.source).filter(Boolean))],
      };
    })
    .sort(
      (a, b) =>
        String(a.source).localeCompare(String(b.source)) ||
        a.hostname.localeCompare(b.hostname) ||
        a.url.localeCompare(b.url),
    );
}

/**
 * Group records by hostname for the existing Project Detail panel.
 *
 * Kept as a pure view over the collected records so the panel keeps its current
 * markup while consuming the shared model.
 */
export function groupExternalLinksByHostname(records) {
  const byHostname = new Map();

  for (const record of Array.isArray(records) ? records : []) {
    let group = byHostname.get(record.hostname);
    if (!group) {
      group = { hostname: record.hostname, links: [] };
      byHostname.set(record.hostname, group);
    }
    if (!group.links.some((link) => link.url === record.url)) {
      group.links.push({ url: record.url, hostname: record.hostname, sources: [] });
    }
    const link = group.links.find((item) => item.url === record.url);
    for (const source of recordSources(record)) {
      if (!link.sources.includes(source)) link.sources.push(source);
    }
  }

  return Array.from(byHostname.values())
    .map((group) => ({
      ...group,
      links: group.links.sort((a, b) => a.url.localeCompare(b.url)),
    }))
    .sort((a, b) => a.hostname.localeCompare(b.hostname));
}
