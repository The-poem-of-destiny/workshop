// Single source of truth for external-link normalization, classification and
// trust decisions.
//
// This module is deliberately dependency-free (no config import, no I/O) so the
// same rules can run in three very different places:
//   - the Worker endpoints (TypeScript),
//   - the EJS/Regex checker modules (.mjs, which are also bundled into the
//     offline browser checker by esbuild),
//   - the plain Node tests.
//
// The allowed Discord guild ids are passed in by each caller so this module
// stays environment-independent and safe to bundle for the browser.

/** Hosts that may serve statically proven media without human review. */
const TRUSTED_MEDIA_HOSTS = Object.freeze(["files.catbox.moe", "i.ibb.co"]);

/** Media image proxy hosts trusted only when proxying a verified TRUSTED_MEDIA_HOSTS media URL. */
const TRUSTED_MEDIA_PROXY_HOSTS = Object.freeze(["wsrv.nl"]);

/** Discord hosts accepted for a project community thread. */
const DISCORD_HOSTS = Object.freeze(["discord.com", "www.discord.com"]);

/** Discord snowflakes are 17-20 digits. */
const DISCORD_SNOWFLAKE_PATTERN = /^\d{17,20}$/;

const MEDIA_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|avif|apng|bmp|ico|mp4|webm|mov|m4v|ogv)$/i;

/** How a URL is used. Drives which trust rules apply. */
export const LINK_USAGE = Object.freeze({
  MEDIA: "media",
  NAVIGATION: "navigation",
  NETWORK: "network",
  RESOURCE: "resource",
  UNKNOWN: "unknown",
});

/** Why a link is (or is not) trusted. Surfaced to the auditor. */
export const LINK_TRUST = Object.freeze({
  TRUSTED: "trusted",
  UNTRUSTED: "untrusted",
  UNKNOWN: "unknown",
});

/** Where a link was found. */
export const LINK_SOURCE = Object.freeze({
  DESCRIPTION: "description",
  REQUIREMENTS: "requirements",
  DISCORD_THREAD: "discordThreadUrl",
  WORLDBOOK: "worldbook",
  REGEX: "regex",
  START: "start",
  CHARINFO_MEDIA: "charInfoMedia",
  EJS: "ejs",
});

/** Actions emitted by link-ast / link-expressions / link-source that execute or trigger active script/network/navigation behavior. */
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
  "script.fallback",
]);

/** True when an external-link observation comes from EJS, network usage, or an active script/embed/navigation action. */
export function isScriptLinkObservation(observation) {
  if (!observation || typeof observation !== "object") return false;
  return (
    observation.source === LINK_SOURCE.EJS ||
    observation.usage === LINK_USAGE.NETWORK ||
    (typeof observation.action === "string" && SCRIPT_LINK_ACTIONS.has(observation.action))
  );
}

const DYNAMIC_URL_PATTERN = /\$\d+|\$<[^>]+>|\$\{|\$[&`']|<%/;

/** A value the checker could not reduce to one static URL. */
export function isDynamicUrlCandidate(value) {
  return DYNAMIC_URL_PATTERN.test(String(value ?? ""));
}

export function parseHttpLikeUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 4096) return null;

  const isProtocolRelative = raw.startsWith("//");
  if (isProtocolRelative && !/^\/\/[^/\\\s]/.test(raw)) return null;

  let url;
  try {
    url = new URL(isProtocolRelative ? `https:${raw}` : raw);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;

  return url;
}

/** Return an href with any URL username/password stripped so credentials never leak into records or reports. */
export function stripUrlCredentials(urlOrValue) {
  const url = urlOrValue instanceof URL ? urlOrValue : parseHttpLikeUrl(urlOrValue);
  if (!url) return String(urlOrValue ?? "");
  if (!url.username && !url.password) return url.href;
  const sanitized = new URL(url.href);
  sanitized.username = "";
  sanitized.password = "";
  return sanitized.href;
}

const SCHEME_BOUNDARY_PREV_CHAR = /[a-z0-9+.:/-]/i;
// Matches explicit http(s)://... or protocol-relative //... URLs (IPv6, IPv4,
// userinfo@host, or domain with explicit path/port/query/hash) without RegExp
// lookbehind so Safari 14-16.3 / iOS 14-16.3 WebViews parse cleanly.
const DIRECT_HTTP_URL_PATTERN =
  /(?:https?:\/\/[^\s<>"'`\\，。；：！？、（）【】《》“”‘’]+|\/\/(?:(?:[^\s/@"'`<>\\，。；：！？、（）【】《》“”‘’]{1,256}@)(?:\[[0-9a-f:]+\]|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]{2,}))(?:[/:?#][^\s<>"'`\\，。；：！？、（）【】《》“”‘’]*)?|(?:\[[0-9a-f:]+\]|(?:\d{1,3}\.){3}\d{1,3})(?:[/:?#][^\s<>"'`\\，。；：！？、（）【】《》“”‘’]*)?|(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]{2,})[/:?#][^\s<>"'`\\，。；：！？、（）【】《》“”‘’]*))/giu;

/** Extract direct plain-text http(s) and protocol-relative URLs without false-positiving on JS `//` comments or `ftp://`. */
export function findDirectHttpUrls(text) {
  const value = String(text ?? "");
  const items = [];
  DIRECT_HTTP_URL_PATTERN.lastIndex = 0;
  for (let match = DIRECT_HTTP_URL_PATTERN.exec(value); match; match = DIRECT_HTTP_URL_PATTERN.exec(value)) {
    const raw = match[0];
    if (raw.startsWith("//") && match.index > 0 && SCHEME_BOUNDARY_PREV_CHAR.test(value[match.index - 1])) {
      continue;
    }
    const url = trimTrailingUrlPunctuation(raw);
    if (!url) continue;
    items.push({ url, index: match.index, end: match.index + url.length });
  }
  return items;
}

const EMBEDDED_HTTP_SCHEME_PATTERN = /https?:\/\//gi;
const DYNAMIC_PROTOCOL_RELATIVE_CREDENTIAL_PATTERN =
  /\/\/[^\s/@"'`<>\\，。；：！？、（）【】《》“”‘’]{1,256}@(?=$|\$\{|<%(?!#))/gu;

function stripAuthorityUserinfoAt(text, prefixEnd) {
  let atIndex = -1;
  for (let i = prefixEnd; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "/" || ch === "?" || ch === "#" || ch === "\\") {
      break;
    }
    if (ch === "@") atIndex = i;
  }
  if (atIndex < prefixEnd) return text;
  return text.slice(0, prefixEnd) + text.slice(atIndex + 1);
}

function redactMatchedHttpUrl(rawUrl) {
  if (!rawUrl.includes("@")) return rawUrl;
  const prefixEnd = /^https?:\/\//i.test(rawUrl) ? rawUrl.indexOf("://") + 3 : rawUrl.startsWith("//") ? 2 : 0;
  if (prefixEnd === 0) return rawUrl;

  let current = stripAuthorityUserinfoAt(rawUrl, prefixEnd);

  // Strip credentials from nested http(s):// URLs inside query/path parameters
  // (e.g. proxy URLs like `https://wsrv.nl/?url=https://u:p@host/a.png`).
  if (current.includes("@") && current.indexOf("://", prefixEnd) !== -1) {
    let out = current.slice(0, prefixEnd);
    let cursor = prefixEnd;
    EMBEDDED_HTTP_SCHEME_PATTERN.lastIndex = prefixEnd;
    for (
      let match = EMBEDDED_HTTP_SCHEME_PATTERN.exec(current);
      match;
      match = EMBEDDED_HTTP_SCHEME_PATTERN.exec(current)
    ) {
      if (match.index < cursor) continue;
      const innerPrefixEnd = match.index + match[0].length;
      let atIndex = -1;
      for (let i = innerPrefixEnd; i < current.length; i += 1) {
        const ch = current[i];
        if (ch === "/" || ch === "?" || ch === "#" || ch === "\\" || ch === "&") {
          break;
        }
        if (ch === "@") atIndex = i;
      }
      if (atIndex >= innerPrefixEnd) {
        out += current.slice(cursor, innerPrefixEnd);
        cursor = atIndex + 1;
      }
    }
    if (cursor > prefixEnd) {
      current = out + current.slice(cursor);
    }
  }

  return current;
}

/**
 * Redact username/password credentials from any embedded HTTP(S) or
 * protocol-relative URL in arbitrary text while leaving credential-free URLs
 * and normal code/prose untouched.
 */
export function redactUrlCredentialsInText(text) {
  const value = String(text ?? "");
  if (!value.includes("@")) return value;

  let result = value;

  if (result.includes("//")) {
    const matches = findDirectHttpUrls(result);
    if (matches.length > 0) {
      let out = "";
      let cursor = 0;
      let changed = false;
      for (const item of matches) {
        const redacted = redactMatchedHttpUrl(item.url);
        if (redacted !== item.url) {
          out += result.slice(cursor, item.index) + redacted;
          cursor = item.end;
          changed = true;
        }
      }
      if (changed) {
        result = out + result.slice(cursor);
      }
    }

    if (result.includes("@")) {
      let out = "";
      let cursor = 0;
      let changed = false;
      DYNAMIC_PROTOCOL_RELATIVE_CREDENTIAL_PATTERN.lastIndex = 0;
      for (
        let match = DYNAMIC_PROTOCOL_RELATIVE_CREDENTIAL_PATTERN.exec(result);
        match;
        match = DYNAMIC_PROTOCOL_RELATIVE_CREDENTIAL_PATTERN.exec(result)
      ) {
        if (match.index > 0 && SCHEME_BOUNDARY_PREV_CHAR.test(result[match.index - 1])) {
          continue;
        }
        out += result.slice(cursor, match.index) + "//";
        cursor = match.index + match[0].length;
        changed = true;
      }
      if (changed) {
        result = out + result.slice(cursor);
      }
    }
  }

  // Fallback for single-URL WHATWG forms not matched by `findDirectHttpUrls`
  // (e.g. `https:/u:p@host`, `https:\\u:p@host`, `//u:p@localhost`, or tab/newline in userinfo).
  if (result.includes("@") && !/[ "'`<>]/.test(result)) {
    const parsed = parseHttpLikeUrl(result);
    if (parsed && (parsed.username || parsed.password)) {
      const stripped = stripUrlCredentials(parsed);
      const trimmed = result.trim();
      const base = trimmed.startsWith("//") ? stripped.slice("https:".length) : stripped;
      result = redactMatchedHttpUrl(base);
    }
  }

  return result;
}

/**
 * Parse a URL the way every consumer must agree on.
 *
 * Accepts plain credential-free http(s) URLs and protocol-relative `//host/...`
 * URLs (normalized as https). Returns null for anything else.
 */
export function normalizeExternalLinkUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 4096) return null;
  if (isDynamicUrlCandidate(raw)) return null;

  const url = parseHttpLikeUrl(raw);
  if (!url) return null;
  if (url.username || url.password) return null;

  return url;
}

/** True when the host is a bare IP address rather than a domain name. */
function isIpHost(hostname) {
  const host = String(hostname ?? "").toLowerCase();
  if (!host) return false;
  return host.includes(":") || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
}

/** Trim the trailing punctuation a prose sentence leaves on a bare URL. */
export function trimTrailingUrlPunctuation(value) {
  let candidate = String(value);
  const pairs = [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ];

  const countOf = (text, character) => {
    let count = 0;
    for (const current of text) if (current === character) count += 1;
    return count;
  };

  let previous;
  do {
    previous = candidate;
    candidate = candidate.replace(/[.,;:!?，。；：！？、]+$/u, "");
    for (const [open, close] of pairs) {
      while (candidate.endsWith(close) && countOf(candidate, close) > countOf(candidate, open)) {
        candidate = candidate.slice(0, -1);
      }
    }
  } while (candidate !== previous);

  return candidate;
}

const DISALLOWED_PROXY_PARAMS = new Set(["default", "errorredirect"]);

function classifyTrustedMediaProxyUrl(url) {
  if (url.port !== "") {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-non-standard-port" };
  }
  if (url.pathname !== "/") {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-unexpected-path" };
  }
  if (url.hash || url.href.includes("#")) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-fragment" };
  }
  const urlParams = [];
  for (const [key, value] of url.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (DISALLOWED_PROXY_PARAMS.has(lower)) {
      return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-fallback-param" };
    }
    if (lower === "url") {
      urlParams.push({ key, value });
    }
  }
  if (urlParams.length === 0) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-missing-url" };
  }
  if (urlParams.length > 1 || urlParams[0].key !== "url") {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-duplicate-or-noncanonical-url-param" };
  }
  let rawTarget = urlParams[0].value.trim();
  if (
    !rawTarget ||
    rawTarget.length > 4096 ||
    /[\s#\\\u0000-\u001f\u007f]/.test(rawTarget) ||
    /%23/i.test(rawTarget) ||
    isDynamicUrlCandidate(rawTarget)
  ) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-invalid-target" };
  }
  if (/^ssl:/i.test(rawTarget)) {
    rawTarget = rawTarget.slice(4);
    if (!rawTarget || rawTarget.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(rawTarget)) {
      return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-invalid-target" };
    }
    rawTarget = `https://${rawTarget}`;
  } else if (/^https:\/\//i.test(rawTarget)) {
    if (/^https:\/\/\//i.test(rawTarget)) {
      return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-invalid-target" };
    }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(rawTarget) || rawTarget.startsWith("/")) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-non-https-target" };
  } else {
    rawTarget = `https://${rawTarget}`;
  }
  const inner = normalizeExternalLinkUrl(rawTarget);
  if (!inner || inner.protocol !== "https:" || inner.hash || inner.href.includes("#")) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-invalid-target" };
  }
  if (inner.port !== "") {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-target-non-standard-port" };
  }
  const innerHost = inner.hostname.toLowerCase();
  if (!TRUSTED_MEDIA_HOSTS.includes(innerHost)) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-unlisted-target-host" };
  }
  if (!MEDIA_EXTENSIONS.test(inner.pathname)) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "media-proxy-target-without-media-extension" };
  }
  return { trust: LINK_TRUST.TRUSTED, reason: "trusted-media-proxy" };
}

/**
 * Trust decision for a single URL (string or already-normalized URL).
 *
 * `usage` matters: a trusted media host is only trusted when the link is
 * actually used as media, never when the user is navigated to it.
 */
export function classifyExternalLink(normalized, usage = LINK_USAGE.UNKNOWN) {
  let url = null;
  if (normalized instanceof URL) {
    if ((normalized.protocol === "http:" || normalized.protocol === "https:") && normalized.hostname) {
      if (normalized.username || normalized.password) {
        return { trust: LINK_TRUST.UNTRUSTED, reason: "credentialed-url" };
      }
      if (!isDynamicUrlCandidate(normalized.href)) {
        url = normalized;
      }
    }
  } else {
    const parsed = parseHttpLikeUrl(normalized);
    if (parsed && (parsed.username || parsed.password)) {
      return { trust: LINK_TRUST.UNTRUSTED, reason: "credentialed-url" };
    }
    url = normalizeExternalLinkUrl(normalized);
  }

  if (!url) {
    return {
      trust: LINK_TRUST.UNKNOWN,
      reason: "not-a-plain-http-url",
    };
  }

  const hostname = url.hostname.toLowerCase();

  if (isIpHost(hostname)) {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "ip-host" };
  }

  if (url.protocol === "http:") {
    return { trust: LINK_TRUST.UNTRUSTED, reason: "insecure-http" };
  }

  if (usage === LINK_USAGE.MEDIA && TRUSTED_MEDIA_HOSTS.includes(hostname)) {
    if (url.port !== "") {
      return { trust: LINK_TRUST.UNTRUSTED, reason: "non-standard-port" };
    }
    if (!MEDIA_EXTENSIONS.test(url.pathname)) {
      return { trust: LINK_TRUST.UNTRUSTED, reason: "media-host-without-media-extension" };
    }
    return { trust: LINK_TRUST.TRUSTED, reason: "trusted-media-host" };
  }

  if (usage === LINK_USAGE.MEDIA && TRUSTED_MEDIA_PROXY_HOSTS.includes(hostname)) {
    return classifyTrustedMediaProxyUrl(url);
  }

  return { trust: LINK_TRUST.UNTRUSTED, reason: "unlisted-host" };
}

/** Convenience wrapper: normalize then classify in one step. */
function inspectExternalLink(value, usage = LINK_USAGE.UNKNOWN) {
  const url = normalizeExternalLinkUrl(value);
  const decision = classifyExternalLink(url ?? value, usage);
  return {
    url: url ? url.href : null,
    hostname: url ? url.hostname.toLowerCase() : null,
    ...decision,
  };
}

/** True when a static media URL may be used without human review. */
export function isTrustedStaticMediaUrl(value) {
  return inspectExternalLink(value, LINK_USAGE.MEDIA).trust === LINK_TRUST.TRUSTED;
}

/**
 * Trust decision for a set of dynamic media candidates.
 *
 * The warning is only suppressed when every statically discoverable candidate
 * is trusted. An empty set, or any single untrusted/unknown member, keeps the
 * warning, because a trusted URL appearing somewhere does not prove it is the
 * value that will actually be loaded.
 */
export function classifyDynamicMediaCandidates(candidates) {
  const values = Array.isArray(candidates) ? candidates : [];
  if (values.length === 0) {
    return { trust: LINK_TRUST.UNKNOWN, reason: "no-candidates" };
  }

  for (const candidate of values) {
    const decision = inspectExternalLink(candidate, LINK_USAGE.MEDIA);
    if (decision.trust !== LINK_TRUST.TRUSTED) {
      return { trust: decision.trust, reason: `candidate-not-trusted:${candidate}` };
    }
  }

  return { trust: LINK_TRUST.TRUSTED, reason: "all-candidates-trusted" };
}

/**
 * Validate a project community Discord thread URL.
 *
 * Shared with the project field validator so the generic external-link checker
 * does not re-report an already-accepted thread as an unknown link. Invites,
 * message links, other guilds, non-HTTPS and credentials are all rejected.
 */
export function normalizeProjectDiscordThreadUrl(value, allowedGuildIds = []) {
  const raw = String(value ?? "").trim();
  if (!raw) return { ok: true, value: null, reason: "empty" };
  if (raw.startsWith("//")) {
    return { ok: false, value: null, reason: "invalid-url" };
  }

  const url = normalizeExternalLinkUrl(raw);
  if (!url) {
    return { ok: false, value: null, reason: "invalid-url" };
  }

  if (url.protocol !== "https:" || !DISCORD_HOSTS.includes(url.hostname.toLowerCase())) {
    return { ok: false, value: null, reason: "not-https-discord-host" };
  }

  if (url.port !== "") {
    return { ok: false, value: null, reason: "non-standard-port" };
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[0] !== "channels") {
    return { ok: false, value: null, reason: "not-a-thread-url" };
  }

  const [, guildId, threadId] = parts;
  if (!DISCORD_SNOWFLAKE_PATTERN.test(guildId) || !DISCORD_SNOWFLAKE_PATTERN.test(threadId)) {
    return { ok: false, value: null, reason: "invalid-snowflake" };
  }

  if (!allowedGuildIds.includes(guildId)) {
    return { ok: false, value: null, reason: "guild-not-allowed" };
  }

  return {
    ok: true,
    value: `https://discord.com/channels/${guildId}/${threadId}`,
    reason: "validated-project-thread",
  };
}
