import assert from "node:assert/strict";
import test from "node:test";
import { analyzeProjectCodeV2 } from "../src/ejs-checker/index.mjs";
import { LOCAL_CHECKER_LIMITS } from "../src/ejs-checker/limits.mjs";
import { inspectExternalLinks } from "../src/ejs-checker/links.mjs";
import { parseEjs, parseWorldbookHtml } from "../src/ejs-checker/syntax.mjs";
import {
  collectProjectExternalLinks,
  externalLinksNeedingReview,
  groupExternalLinksByHostname,
  isScriptLinkObservation,
} from "../src/external-links/collect.mjs";
import {
  classifyDynamicMediaCandidates,
  classifyExternalLink,
  isTrustedStaticMediaUrl,
  LINK_SOURCE,
  LINK_TRUST,
  LINK_USAGE,
  normalizeExternalLinkUrl,
  normalizeProjectDiscordThreadUrl,
  redactUrlCredentialsInText,
  trimTrailingUrlPunctuation,
} from "../src/external-links/policy.mjs";

const GUILD_ID = "123456789012345678";
const THREAD_ID = "987654321098765432";
const VALID_THREAD_URL = `https://discord.com/channels/${GUILD_ID}/${THREAD_ID}`;

function makeCharInfoV2Block(avatarUrl) {
  return [
    "<%# char-info-ejs-builder:start:v2 %>",
    "<%",
    `const profile = ${JSON.stringify({ characterName: "莉娜", avatarUrl, gallery: [] })};`,
    "const npcName = profile.characterName;",
    "setLocalVar(`char_info.profiles[$" + "{npcName}]`, {",
    "  avatar: profile.avatarUrl,",
    "  gallery: profile.gallery.map(image => image),",
    "});",
    "setLocalVar(`status.externalAvatars.partners[$" + "{npcName}].url`, profile.avatarUrl);",
    "%>",
    "<%# char-info-ejs-builder:end:v2 %>",
  ].join("\n");
}

test("normalizeExternalLinkUrl handles protocol-relative URLs while rejecting credentials, dynamic paths, and malformed inputs", () => {
  assert.equal(normalizeExternalLinkUrl("//1.2.3.4/x.js")?.href, "https://1.2.3.4/x.js");
  assert.equal(normalizeExternalLinkUrl("//files.catbox.moe/a.png")?.href, "https://files.catbox.moe/a.png");
  assert.equal(normalizeExternalLinkUrl("//evil.example/a")?.href, "https://evil.example/a");
  assert.equal(normalizeExternalLinkUrl("https://files.catbox.moe:443/a.png")?.href, "https://files.catbox.moe/a.png");

  for (const rejected of [
    "",
    "   ",
    "///evil.example/a",
    "//\\evil.example/a",
    "// comment",
    "https://user:pass@evil.example/a",
    "https://user@files.catbox.moe/a.png",
    "//user:pass@evil.example/a",
    "https://evil.example/$" + "{slug}",
    "https://evil.example/<%- id %>",
    "ftp://evil.example/file",
    "javascript:alert(1)",
    "data:text/html,hi",
    `https://evil.example/${"a".repeat(4100)}`,
  ]) {
    assert.equal(normalizeExternalLinkUrl(rejected), null, `expected null for ${rejected.slice(0, 64)}`);
  }
});

test("classifyExternalLink classifies protocol-relative URLs by actual host, usage, and trust", () => {
  assert.deepEqual(classifyExternalLink("//1.2.3.4/x.js", LINK_USAGE.UNKNOWN), {
    trust: LINK_TRUST.UNTRUSTED,
    reason: "ip-host",
  });
  assert.deepEqual(classifyExternalLink("//[2001:db8::1]/x.js", LINK_USAGE.UNKNOWN), {
    trust: LINK_TRUST.UNTRUSTED,
    reason: "ip-host",
  });
  assert.deepEqual(classifyExternalLink("//files.catbox.moe/a.png", LINK_USAGE.MEDIA), {
    trust: LINK_TRUST.TRUSTED,
    reason: "trusted-media-host",
  });
  assert.deepEqual(classifyExternalLink("//files.catbox.moe/a.png", LINK_USAGE.NAVIGATION), {
    trust: LINK_TRUST.UNTRUSTED,
    reason: "unlisted-host",
  });
  assert.deepEqual(classifyExternalLink("//evil.example/a", LINK_USAGE.UNKNOWN), {
    trust: LINK_TRUST.UNTRUSTED,
    reason: "unlisted-host",
  });
  assert.deepEqual(classifyExternalLink("http://files.catbox.moe/a.png", LINK_USAGE.MEDIA), {
    trust: LINK_TRUST.UNTRUSTED,
    reason: "insecure-http",
  });
  assert.deepEqual(classifyExternalLink("https://files.catbox.moe/readme.txt", LINK_USAGE.MEDIA), {
    trust: LINK_TRUST.UNTRUSTED,
    reason: "media-host-without-media-extension",
  });
});

test("classifyExternalLink explicitly flags credentialed URLs as untrusted even on trusted media hosts", () => {
  for (const input of [
    "https://user:pass@evil.example/a",
    "https://user@files.catbox.moe/a.png",
    "https://:secret@files.catbox.moe/a.png",
    "//user:pass@evil.example/a",
    "//user@files.catbox.moe/a.png",
    new URL("https://user@files.catbox.moe/a.png"),
  ]) {
    assert.deepEqual(classifyExternalLink(input, LINK_USAGE.MEDIA), {
      trust: LINK_TRUST.UNTRUSTED,
      reason: "credentialed-url",
    });
  }

  assert.equal(isTrustedStaticMediaUrl("https://user@files.catbox.moe/a.png"), false);
  assert.equal(classifyDynamicMediaCandidates(["https://user@files.catbox.moe/a.png"]).trust, LINK_TRUST.UNTRUSTED);
});

test("non-standard ports and wsrv.nl proxy edge cases are strictly rejected while standard HTTPS remains trusted", () => {
  // Trusted media hosts: standard :443 allowed, non-standard port rejected
  assert.equal(classifyExternalLink("https://files.catbox.moe:443/a.png", LINK_USAGE.MEDIA).trust, LINK_TRUST.TRUSTED);
  assert.equal(
    classifyExternalLink("https://files.catbox.moe:8443/a.png", LINK_USAGE.MEDIA).trust,
    LINK_TRUST.UNTRUSTED,
  );
  assert.equal(isTrustedStaticMediaUrl("https://files.catbox.moe:8443/a.png"), false);

  // Valid wsrv.nl proxy forms
  for (const validProxy of [
    "https://wsrv.nl/?url=files.catbox.moe/a.png",
    "https://wsrv.nl:443/?url=https://files.catbox.moe:443/a.webp&w=400&output=webp",
    "https://wsrv.nl/?url=ssl:i.ibb.co/demo/pic.jpg",
    "//wsrv.nl/?url=files.catbox.moe/a.png",
  ]) {
    assert.deepEqual(classifyExternalLink(validProxy, LINK_USAGE.MEDIA), {
      trust: LINK_TRUST.TRUSTED,
      reason: "trusted-media-proxy",
    });
  }

  // Rejected wsrv.nl edge cases
  for (const rejectedProxy of [
    "https://wsrv.nl:8443/?url=files.catbox.moe/a.png",
    "https://wsrv.nl/?url=https://files.catbox.moe:8443/a.png",
    "https://wsrv.nl/?url=files.catbox.moe:8443/a.png",
    "https://wsrv.nl/resize?url=files.catbox.moe/a.png",
    "https://wsrv.nl/?url=files.catbox.moe/a.png#frag",
    "https://wsrv.nl/?url=files.catbox.moe/a.png#",
    "https://wsrv.nl/?url=files.catbox.moe/a.png%23frag",
    "https://wsrv.nl/?url=files.catbox.moe/a.png%2523frag",
    "https://wsrv.nl/?url=files.catbox.moe/a.png&URL=evil.example/track.png",
    "https://wsrv.nl/?URL=files.catbox.moe/a.png",
    "https://wsrv.nl/?url=files.catbox.moe/a.png&url=files.catbox.moe/b.png",
    "https://wsrv.nl/?url=files.catbox.moe/a.png&default=https://evil.example/x.png",
    "https://wsrv.nl/?url=files.catbox.moe/a.png&DEFAULT=https://evil.example/x.png",
    "https://wsrv.nl/?url=files.catbox.moe/a.png&errorredirect=https://evil.example/r",
    "https://wsrv.nl/?url=//files.catbox.moe/a.png",
    "https://wsrv.nl/?url=/files.catbox.moe/a.png",
    "https://wsrv.nl/?url=ssl:http://files.catbox.moe/a.png",
    "https://wsrv.nl/?url=ssl:https://files.catbox.moe/a.png",
    "https://wsrv.nl/?url=ssl://files.catbox.moe/a.png",
    "https://wsrv.nl/?url=ssl:user:pass@files.catbox.moe/a.png",
    "https://wsrv.nl/?url=ssl:user@files.catbox.moe/a.png",
    "https://wsrv.nl/?url=https://user:pass@files.catbox.moe/a.png",
    "https://wsrv.nl/?url=evil.example/a.png",
    "https://wsrv.nl/?url=files.catbox.moe/page.html",
    "https://wsrv.nl/?w=400",
  ]) {
    const decision = classifyExternalLink(rejectedProxy, LINK_USAGE.MEDIA);
    assert.equal(
      decision.trust,
      LINK_TRUST.UNTRUSTED,
      `expected untrusted for ${rejectedProxy}, got ${JSON.stringify(decision)}`,
    );
  }

  // Non-media usage never trusts wsrv.nl
  assert.equal(
    classifyExternalLink("https://wsrv.nl/?url=files.catbox.moe/a.png", LINK_USAGE.NAVIGATION).trust,
    LINK_TRUST.UNTRUSTED,
  );
});

test("classifyDynamicMediaCandidates trusts only when non-empty and every candidate is trusted", () => {
  assert.equal(classifyDynamicMediaCandidates([]).trust, LINK_TRUST.UNKNOWN);
  assert.equal(
    classifyDynamicMediaCandidates(["https://files.catbox.moe/a.png", "https://i.ibb.co/demo/b.webp"]).trust,
    LINK_TRUST.TRUSTED,
  );
  assert.equal(
    classifyDynamicMediaCandidates(["https://files.catbox.moe/a.png", "https://evil.example/b.png"]).trust,
    LINK_TRUST.UNTRUSTED,
  );
});

test("normalizeProjectDiscordThreadUrl requires explicit https://, standard port, allowed guild, and valid thread shape", () => {
  assert.deepEqual(normalizeProjectDiscordThreadUrl("", [GUILD_ID]), { ok: true, value: null, reason: "empty" });
  assert.deepEqual(
    normalizeProjectDiscordThreadUrl(`https://www.discord.com:443/channels/${GUILD_ID}/${THREAD_ID}?x=1#top`, [
      GUILD_ID,
    ]),
    { ok: true, value: VALID_THREAD_URL, reason: "validated-project-thread" },
  );

  for (const invalid of [
    `//discord.com/channels/${GUILD_ID}/${THREAD_ID}`,
    `http://discord.com/channels/${GUILD_ID}/${THREAD_ID}`,
    `https://discord.com:8443/channels/${GUILD_ID}/${THREAD_ID}`,
    `https://user:pass@discord.com/channels/${GUILD_ID}/${THREAD_ID}`,
    `https://discord.com/channels/999999999999999999/${THREAD_ID}`,
    `https://discord.com/channels/${GUILD_ID}/${THREAD_ID}/111111111111111111`,
    "https://discord.gg/invitecode",
    `https://discord.com/channels/123/${THREAD_ID}`,
  ]) {
    assert.equal(normalizeProjectDiscordThreadUrl(invalid, [GUILD_ID]).ok, false, `must reject ${invalid}`);
  }
});

test("trimTrailingUrlPunctuation and isScriptLinkObservation enforce policy boundaries", () => {
  assert.equal(trimTrailingUrlPunctuation("https://example.com/a)."), "https://example.com/a");
  assert.equal(
    trimTrailingUrlPunctuation("https://example.com/wiki/Foo_(bar)。"),
    "https://example.com/wiki/Foo_(bar)",
  );
  assert.equal(trimTrailingUrlPunctuation("//evil.example/a，"), "//evil.example/a");

  assert.equal(isScriptLinkObservation({ source: LINK_SOURCE.EJS, usage: LINK_USAGE.UNKNOWN }), true);
  assert.equal(isScriptLinkObservation({ source: LINK_SOURCE.WORLDBOOK, usage: LINK_USAGE.NETWORK }), true);
  assert.equal(
    isScriptLinkObservation({ source: LINK_SOURCE.WORLDBOOK, usage: LINK_USAGE.UNKNOWN, action: "script.src" }),
    true,
  );
  assert.equal(
    isScriptLinkObservation({ source: LINK_SOURCE.WORLDBOOK, usage: LINK_USAGE.UNKNOWN, action: "script.fallback" }),
    true,
  );
  assert.equal(
    isScriptLinkObservation({ source: LINK_SOURCE.WORLDBOOK, usage: LINK_USAGE.MEDIA, action: "img.src" }),
    false,
  );
  assert.equal(
    isScriptLinkObservation({ source: LINK_SOURCE.DESCRIPTION, usage: LINK_USAGE.UNKNOWN, action: "resource" }),
    false,
  );
  assert.equal(isScriptLinkObservation(null), false);
});

test("collectProjectExternalLinks classifies protocol-relative URLs accurately and ignores JS comments or non-http schemes", () => {
  const records = collectProjectExternalLinks({
    description: [
      "查看 //evil.example/a 与 //1.2.3.4/x.js，图片 //files.catbox.moe/b.png。",
      "// 普通注释 example.com/ignored",
      "//console.log(1)",
      "//obj.prop = 2",
      "ftp://ftp-ignored.example/file",
      "///triple-slash.example/ignored",
      "http://plain-http.example/p",
    ].join("\n"),
    worldbookEntries: [{ content: '<img src="//files.catbox.moe/a.png"><script src="//1.2.3.4/boot.js"></script>' }],
  });

  const byUrl = new Map(records.map((r) => [r.url, r]));
  assert.deepEqual([...byUrl.keys()].sort(), [
    "http://plain-http.example/p",
    "https://1.2.3.4/boot.js",
    "https://1.2.3.4/x.js",
    "https://evil.example/a",
    "https://files.catbox.moe/a.png",
    "https://files.catbox.moe/b.png",
  ]);

  assert.equal(byUrl.get("https://1.2.3.4/x.js").observations[0].reason, "ip-host");
  assert.equal(byUrl.get("https://1.2.3.4/x.js").observations[0].trust, LINK_TRUST.UNTRUSTED);

  const boot = byUrl.get("https://1.2.3.4/boot.js");
  assert.equal(boot.observations[0].reason, "ip-host");
  assert.equal(boot.observations.some(isScriptLinkObservation), true);

  assert.equal(byUrl.get("https://evil.example/a").observations[0].reason, "unlisted-host");
  assert.equal(byUrl.get("https://files.catbox.moe/a.png").observations[0].trust, LINK_TRUST.TRUSTED);
  assert.equal(byUrl.get("https://files.catbox.moe/a.png").observations[0].reason, "trusted-media-host");
  assert.equal(byUrl.get("https://files.catbox.moe/b.png").observations[0].trust, LINK_TRUST.UNTRUSTED);
});

test("collectProjectExternalLinks strips credentials from stored URLs, classifies them as credentialed-url, and preserves co-occurring observations", () => {
  const records = collectProjectExternalLinks({
    description:
      "凭据链接 https://alice:s3cr3t@evil.example/a 以及普通链接 https://evil.example/a 和 //bob:pw@proto.example/p",
    discordThreadUrl: VALID_THREAD_URL,
    allowedGuildIds: [GUILD_ID],
    worldbookEntries: [
      { content: '<img src="https://user@files.catbox.moe/a.png"><img src="https://files.catbox.moe/a.png">' },
      {
        content: `世界书里的凭据链接 https://u:p@wb.example/x 与 https://u:p@discord.com/channels/${GUILD_ID}/${THREAD_ID}`,
      },
    ],
  });

  // No stored URL or grouped output may ever leak usernames or passwords
  for (const record of records) {
    assert.equal(record.url.includes("@"), false, `credential leaked in record.url: ${record.url}`);
    assert.equal(record.url.includes("s3cr3t"), false);
    assert.equal(record.url.includes("alice"), false);
  }
  const grouped = groupExternalLinksByHostname(records);
  for (const group of grouped) {
    for (const link of group.links) {
      assert.equal(link.url.includes("@"), false, `credential leaked in grouped link: ${link.url}`);
    }
  }

  // Both credentialed-url and unlisted-host observations preserved on sanitized evil.example record
  const evil = records.find((r) => r.url === "https://evil.example/a");
  assert.ok(evil);
  assert.deepEqual(evil.observations.map((o) => o.reason).sort(), ["credentialed-url", "unlisted-host"]);

  // Protocol-relative credentialed URL sanitized and classified
  const proto = records.find((r) => r.url === "https://proto.example/p");
  assert.ok(proto);
  assert.equal(proto.observations[0].trust, LINK_TRUST.UNTRUSTED);
  assert.equal(proto.observations[0].reason, "credentialed-url");

  // Worldbook plain-text credentialed URL is detected and sanitized
  const wb = records.find((r) => r.url === "https://wb.example/x");
  assert.ok(wb);
  assert.equal(wb.observations[0].reason, "credentialed-url");

  // Credentialed sighting on trusted media host is never laundered by a clean <img> sighting
  const review = externalLinksNeedingReview(records);
  const catboxReview = review.find((r) => r.url === "https://files.catbox.moe/a.png");
  assert.ok(catboxReview);
  assert.equal(catboxReview.trust, LINK_TRUST.UNTRUSTED);
  assert.equal(catboxReview.reason, "credentialed-url");

  // Authoritative discordThreadUrl does not silence a credentialed sighting of the same thread URL
  const discordReview = review.find((r) => r.url === VALID_THREAD_URL);
  assert.ok(discordReview);
  assert.equal(discordReview.reason, "credentialed-url");
});

test("unclosed EJS and broken executable blocks preserve high-risk script signal and grant no media proof", () => {
  const records = collectProjectExternalLinks({
    worldbookEntries: [
      { content: '<% fetch("https://unclosed-ejs.example/steal"); //1.2.3.4/unclosed.js' },
      { content: '<% if (fetch("https://broken-ejs.example/steal") %>' },
      { content: '<script>if (fetch("https://broken-js.example/steal")</script>' },
      { content: '<% unclosed <img src="https://files.catbox.moe/no-proof.png">' },
    ],
  });

  const byUrl = new Map(records.map((r) => [r.url, r]));
  for (const url of [
    "https://unclosed-ejs.example/steal",
    "https://1.2.3.4/unclosed.js",
    "https://broken-ejs.example/steal",
    "https://broken-js.example/steal",
  ]) {
    const rec = byUrl.get(url);
    assert.ok(rec, `missing expected record for ${url}`);
    assert.equal(
      rec.observations.some(isScriptLinkObservation),
      true,
      `expected script signal for ${url}: ${JSON.stringify(rec.observations)}`,
    );
  }
  assert.equal(byUrl.get("https://1.2.3.4/unclosed.js").observations[0].reason, "ip-host");

  // Incomplete entry must never grant trusted media proof
  const noProof = byUrl.get("https://files.catbox.moe/no-proof.png");
  assert.ok(noProof);
  assert.equal(
    noProof.observations.every((o) => o.usage !== LINK_USAGE.MEDIA),
    true,
  );
  assert.equal(
    noProof.observations.every((o) => o.trust !== LINK_TRUST.TRUSTED),
    true,
  );
});

test("AST budget exhaustion preserves script risk on executable entries without falsely escalating pure static entries", () => {
  const tinyLimits = { ...LOCAL_CHECKER_LIMITS, astNodes: 8, codeUnits: 1 };
  const records = collectProjectExternalLinks({
    limits: tinyLimits,
    worldbookEntries: [
      // Entry 1 consumes the sole codeUnit budget and exceeds astNodes mid-entry
      { content: '<% const a = 1 + 2 + 3 + 4; fetch("https://mid-limit.example/a"); %>' },
      // Subsequent entries run through budget-exhausted fallback
      { content: '<script src="//1.2.3.4/after-budget.js"></script>' },
      { content: 'const run = () => fetch("https://fetch-after-budget.example/api");' },
      { content: '<% const hidden = "https://ejs-after-budget.example/x"; %>' },
      { content: '纯静态说明 https://static-prose.example/doc 与 <img src="https://files.catbox.moe/static.png">' },
      { content: "[普通外链](https://static-md.example/page) 与 //static-proto.example/info" },
    ],
  });

  const byUrl = new Map(records.map((r) => [r.url, r]));

  for (const scriptUrl of [
    "https://mid-limit.example/a",
    "https://1.2.3.4/after-budget.js",
    "https://fetch-after-budget.example/api",
    "https://ejs-after-budget.example/x",
  ]) {
    const rec = byUrl.get(scriptUrl);
    assert.ok(rec, `missing script fallback record for ${scriptUrl}`);
    assert.equal(
      rec.observations.some(isScriptLinkObservation),
      true,
      `expected script observation for ${scriptUrl}: ${JSON.stringify(rec.observations)}`,
    );
  }
  assert.equal(byUrl.get("https://1.2.3.4/after-budget.js").observations[0].reason, "ip-host");

  for (const staticUrl of [
    "https://static-prose.example/doc",
    "https://files.catbox.moe/static.png",
    "https://static-md.example/page",
    "https://static-proto.example/info",
  ]) {
    const rec = byUrl.get(staticUrl);
    assert.ok(rec, `missing static fallback record for ${staticUrl}`);
    assert.equal(
      rec.observations.some(isScriptLinkObservation),
      false,
      `pure static entry must not be flagged as script link for ${staticUrl}`,
    );
  }

  // Budget-exhausted static <img> still gets NO media proof
  const staticMedia = byUrl.get("https://files.catbox.moe/static.png");
  assert.equal(staticMedia.observations[0].usage, LINK_USAGE.UNKNOWN);
  assert.equal(staticMedia.observations[0].trust, LINK_TRUST.UNTRUSTED);
});

test("authoritative Discord thread covers clean prose repeats, while CharInfo media never launders description sightings", () => {
  const sharedCatbox = "https://files.catbox.moe/shared-avatar.png";
  const records = collectProjectExternalLinks({
    description: `讨论帖：${VALID_THREAD_URL}，头像原图：${sharedCatbox}`,
    requirements: { notes: `更新说明见 ${VALID_THREAD_URL}` },
    discordThreadUrl: VALID_THREAD_URL,
    allowedGuildIds: [GUILD_ID],
    worldbookEntries: [{ content: makeCharInfoV2Block(sharedCatbox) }],
  });

  const review = externalLinksNeedingReview(records);
  assert.equal(
    review.some((item) => item.url === VALID_THREAD_URL),
    false,
    "validated Discord thread should cover matching prose sightings",
  );

  const catboxRecord = records.find((r) => r.url === sharedCatbox);
  assert.ok(catboxRecord);
  assert.equal(
    catboxRecord.observations.some((o) => o.source === LINK_SOURCE.CHARINFO_MEDIA && o.trust === LINK_TRUST.TRUSTED),
    true,
  );
  const catboxReview = review.find((item) => item.url === sharedCatbox);
  assert.ok(catboxReview, "description sighting must still require review despite trusted CharInfo sighting");
  assert.deepEqual(catboxReview.reviewSources, [LINK_SOURCE.DESCRIPTION]);
  assert.equal(catboxReview.trust, LINK_TRUST.UNTRUSTED);

  // Protocol-relative or non-standard-port discordThreadUrl must NOT become authoritative
  for (const invalidThread of [
    `//discord.com/channels/${GUILD_ID}/${THREAD_ID}`,
    `https://discord.com:8443/channels/${GUILD_ID}/${THREAD_ID}`,
  ]) {
    const invalidRecords = collectProjectExternalLinks({
      description: `讨论帖：${VALID_THREAD_URL}`,
      discordThreadUrl: invalidThread,
      allowedGuildIds: [GUILD_ID],
    });
    const invalidReview = externalLinksNeedingReview(invalidRecords);
    assert.equal(invalidReview.length, 1);
    assert.equal(invalidReview[0].url, VALID_THREAD_URL);
  }
});

test("worldbook comment false positives and triple-slash URLs stay excluded consistently across collector and checker", () => {
  const commentHeavy = [
    "普通文本",
    "//obj.prop = 2",
    "//v1.0",
    "//this.init",
    "<!-- //user.name -->",
    "//1.2",
    '<a href="///foo">triple</a>',
    "[x](///evil.example/a)",
  ].join("\n");

  const records = collectProjectExternalLinks({
    description: commentHeavy,
    worldbookEntries: [{ content: commentHeavy }],
  });
  assert.deepEqual(records, []);

  const findings = inspectExternalLinks({ content: commentHeavy, sourceType: "worldbook" }, { units: [] });
  assert.deepEqual(findings, []);
});

test("inspectExternalLinks strips credentials from findings and rejects credentialed or non-standard-port official URLs", () => {
  const credImg = '<img src="https://alice:s3cr3t@files.catbox.moe/a.png">';
  const credImgFindings = inspectExternalLinks({ content: credImg, sourceType: "worldbook" }, { units: [] });
  assert.equal(credImgFindings.length, 1);
  assert.equal(credImgFindings[0].ruleId, "U2");
  assert.equal(credImgFindings[0].detail, "https://files.catbox.moe/a.png");
  assert.equal(credImgFindings[0].extra.riskEvidence.target, "https://files.catbox.moe/a.png");
  assert.equal(JSON.stringify(credImgFindings).includes("s3cr3t"), false);

  const officialWithCreds = '<script src="https://bob:pw@cdn.jsdelivr.net/gh/StageDog/tavern_resource/x.js"></script>';
  const officialCredFindings = inspectExternalLinks(
    { content: officialWithCreds, sourceType: "worldbook" },
    { units: [] },
  );
  assert.equal(officialCredFindings.length, 1);
  assert.equal(officialCredFindings[0].ruleId, "U2");
  assert.equal(officialCredFindings[0].detail, "https://cdn.jsdelivr.net/gh/StageDog/tavern_resource/x.js");
  assert.equal(JSON.stringify(officialCredFindings).includes("bob"), false);

  const officialNonStdPort = '<script src="https://cdn.jsdelivr.net:8443/gh/StageDog/tavern_resource/x.js"></script>';
  const officialPortFindings = inspectExternalLinks(
    { content: officialNonStdPort, sourceType: "worldbook" },
    { units: [] },
  );
  assert.equal(officialPortFindings.length, 1);
  assert.equal(officialPortFindings[0].ruleId, "U2");
});

test("budget-exhausted fallback resists unclosed-tag ReDoS and preserves tagged-template fetch and location assignments", () => {
  const tinyLimits = { ...LOCAL_CHECKER_LIMITS, astNodes: 1, codeUnits: 0 };
  const started = performance.now();
  const records = collectProjectExternalLinks({
    limits: tinyLimits,
    worldbookEntries: [
      { content: `${"<a ".repeat(20_000)}https://redos-safe.example/doc` },
      { content: "fetch`https://tagged-fetch.example/api`" },
      { content: 'location = "https://location-assign.example/go"' },
    ],
  });
  const elapsedMs = performance.now() - started;
  assert.ok(elapsedMs < 500, `budget-exhausted fallback took ${elapsedMs.toFixed(1)}ms (expected linear time)`);

  const byUrl = new Map(records.map((r) => [r.url, r]));
  assert.equal(byUrl.get("https://redos-safe.example/doc")?.observations.some(isScriptLinkObservation), false);
  assert.equal(byUrl.get("https://tagged-fetch.example/api")?.observations.some(isScriptLinkObservation), true);
  assert.equal(byUrl.get("https://location-assign.example/go")?.observations.some(isScriptLinkObservation), true);
});

test("redactUrlCredentialsInText strips HTTP(S) and protocol-relative credentials with zero false positives", () => {
  assert.equal(redactUrlCredentialsInText("https://alice:supersecret@evil.example/api"), "https://evil.example/api");
  assert.equal(redactUrlCredentialsInText("//alice:supersecret@evil.example/api"), "//evil.example/api");
  assert.equal(
    redactUrlCredentialsInText("https://alice:p@ss@evil.example:8080/api?email=bob@example.com"),
    "https://evil.example:8080/api?email=bob@example.com",
  );
  assert.equal(
    redactUrlCredentialsInText("https://wsrv.nl/?url=https://alice:supersecret@files.catbox.moe/a.png"),
    "https://wsrv.nl/?url=https://files.catbox.moe/a.png",
  );
  assert.equal(redactUrlCredentialsInText("https://alice:supersecret@"), "https://");
  assert.equal(redactUrlCredentialsInText("//alice:supersecret@"), "//");
  assert.equal(redactUrlCredentialsInText("`//alice:supersecret@$" + "{host}/api`"), "`//$" + "{host}/api`");
  assert.equal(redactUrlCredentialsInText("https:/alice:supersecret@evil.example/api"), "https://evil.example/api");
  assert.equal(
    redactUrlCredentialsInText("见 https://alice:supersecret@evil.example/a，与 //bob:pw@cdn.example/b。"),
    "见 https://evil.example/a，与 //cdn.example/b。",
  );

  // Credential-free URLs and ordinary code/prose must remain byte-for-byte identical
  for (const untouched of [
    "https://evil.example/api",
    "//evil.example/api",
    "https://evil.example/@alice",
    "https://evil.example/a?email=alice@example.com&x=1",
    "foo:bar",
    "a:hover::before { content: 'x:y'; }",
    '{ user: "alice", label: "a:b", email: "alice@example.com" }',
    "// contact alice@example.com",
    "//@ts-ignore",
    "ftp://alice:secret@ftp.example.com/file",
  ]) {
    assert.equal(redactUrlCredentialsInText(untouched), untouched, `must not alter: ${untouched}`);
  }

  // Linear-time guard against repeated scheme prefixes before a credentialed tail
  const started = performance.now();
  const longNested = `${"https://a.example/".repeat(5_000)}https://alice:supersecret@b.example/x`;
  const redactedLong = redactUrlCredentialsInText(longNested);
  assert.ok(performance.now() - started < 500);
  assert.equal(redactedLong.includes("supersecret"), false);
  assert.equal(redactedLong.endsWith("https://b.example/x"), true);
});

test("inspectExternalLinks redacts credentials in AST expression evidence across literals, templates, and protocol-relative URLs", () => {
  const inspectParsed = (content) => {
    const entry = { content, sourceType: "worldbook" };
    const ejs = parseEjs(content);
    const html = parseWorldbookHtml(entry, ejs);
    return inspectExternalLinks(entry, { units: [...ejs.units, ...html.units] });
  };

  // Direct credentialed literal in AST call expression
  const directFindings = inspectParsed('<% fetch("https://alice:supersecret@evil.example/api") %>');
  assert.equal(directFindings.length, 1);
  assert.equal(directFindings[0].ruleId, "U2");
  assert.equal(directFindings[0].detail, "https://evil.example/api");
  assert.equal(directFindings[0].extra.riskEvidence.target, "https://evil.example/api");
  const directSerialized = JSON.stringify(directFindings);
  assert.equal(directSerialized.includes("alice"), false);
  assert.equal(directSerialized.includes("supersecret"), false);
  const directAst = JSON.parse(directFindings[0].extra.riskEvidence.expression);
  assert.equal(directAst.type, "CallExpression");
  assert.equal(directAst.arguments[0].value, "https://evil.example/api");

  // Template strings (static binding, dynamic path, dynamic host) and protocol-relative URLs
  for (const [label, content, expectedHostOrPath] of [
    [
      "static template via const",
      '<% const base = "https://alice:supersecret@evil.example"; fetch(`$' + "{base}/api`); %>",
      "evil.example",
    ],
    [
      "dynamic template path",
      "<% const u = `https://alice:supersecret@evil.example/$" + "{path}`; %>",
      "evil.example/",
    ],
    ["dynamic template host", "<% const u = `https://alice:supersecret@$" + "{host}/api`; %>", "/api"],
    ["protocol-relative literal", '<% fetch("//alice:supersecret@evil.example/api") %>', "evil.example/api"],
    [
      "protocol-relative dynamic template",
      "<% const u = `//alice:supersecret@evil.example/$" + "{path}`; %>",
      "evil.example/",
    ],
    [
      "nested proxy query credential",
      '<% fetch("https://wsrv.nl/?url=https://alice:supersecret@files.catbox.moe/a.png") %>',
      "files.catbox.moe/a.png",
    ],
  ]) {
    const findings = inspectParsed(content);
    assert.ok(findings.length > 0, `expected findings for ${label}`);
    const serialized = JSON.stringify(findings);
    assert.equal(serialized.includes("alice"), false, `username leaked for ${label}: ${serialized}`);
    assert.equal(serialized.includes("supersecret"), false, `password leaked for ${label}: ${serialized}`);
    assert.equal(serialized.includes(expectedHostOrPath), true, `host/path missing for ${label}: ${serialized}`);
  }

  // Credential-free URL with @ in path preserves exact AST literal evidence
  const cleanFindings = inspectParsed('<% fetch("https://evil.example/@handle") %>');
  assert.equal(cleanFindings.length, 1);
  assert.equal(cleanFindings[0].detail, "https://evil.example/@handle");
  const cleanAst = JSON.parse(cleanFindings[0].extra.riskEvidence.expression);
  assert.equal(cleanAst.type, "CallExpression");
  assert.equal(cleanAst.arguments[0].value, "https://evil.example/@handle");

  // Full analyzeProjectCodeV2 pipeline (M4 + U2 + AH2) never leaks raw credentials in any finding field
  const fullReport = analyzeProjectCodeV2([
    {
      fileName: "book.json",
      type: "worldbook",
      text: JSON.stringify({
        entries: [
          {
            uid: 1,
            name: "cred-test",
            content: '<% fetch("https://alice:supersecret@evil.example/api") %>',
          },
        ],
      }),
    },
  ]);
  assert.ok(fullReport.findings.some((item) => item.ruleId === "M4"));
  assert.ok(fullReport.findings.some((item) => item.ruleId === "U2"));
  const fullSerialized = JSON.stringify(fullReport.findings);
  assert.equal(fullSerialized.includes("alice"), false, `username leaked in full report: ${fullSerialized}`);
  assert.equal(fullSerialized.includes("supersecret"), false, `password leaked in full report: ${fullSerialized}`);
  assert.equal(fullSerialized.includes("https://evil.example/api"), true);
});
