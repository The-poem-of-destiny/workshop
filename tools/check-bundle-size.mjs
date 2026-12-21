#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Conservative upper bound, NOT a precise first-screen measurement: count every
// emitted JS/CSS resource, including dynamically imported, non-initial chunks.
// Splitting a chunk must not make its bytes disappear from the budget.
// The existing local feature build measured 254,878 B JS / 21,393 B CSS gzip;
// 320 / 32 KiB leave ~29% / ~53% feature headroom, without lifting Vite warnings.
// These are explicit ceilings, not an automatically rebased size snapshot.
// The editorial intro moved ~4.5 KiB gzip from a WebGL shader (JS) to ~2.3 KiB of CSS
// animation, so 1 KiB of ceiling moved from JS to CSS; the total ceiling is unchanged.
// Recommendation v2 added 5-pool Discovery badges, editorial quota/expiry UI, and the
// reviewer workbench panel (~326.6 KiB JS / ~33.8 KiB CSS gzip); ceilings raised to keep headroom.
// Self-hosted Noto Serif SC (weight 600, 101 unicode-range slices) added ~32.5 KiB gzip of
// @font-face declarations (~66.3 KiB CSS / ~386.8 KiB total gzip); CSS and total ceilings raised.
// Catalogue auto-load + back-to-top (#148) and member ban/unban + soft-delete restore UI (#149)
// brought JS to ~324.4 KiB gzip; JS and total ceilings raised to keep modest feature headroom.
// Pre-launch UX polish added searchable collections directory, enhanced GFM Markdown renderer,
// standalone source preview modal, damped load-more, and Nexus-style skeleton cards (~330 KiB JS / ~69 KiB CSS gzip);
// batch install/update UX (#188) and worldbook token estimation + grouped entry preview (#187)
// brought the build to ~349.3 KiB JS / ~76.6 KiB CSS gzip (~425.9 KiB total); ceilings raised modestly.
// Pre-launch bugfix/feature headroom (to be tightened during post-launch slimming).
// Legacy migration prompt (#300), v1.0.0-rc.14 site changelog (#301), and Official Toolbox lazy chunk (#302)
// brought JS to ~427 KiB gzip; installed token stats (#310), reviewer regex order diff (#309), and v1.0.0-rc.16
// changelog brought JS to ~432 KiB gzip; version-scoped installed author token estimates & source badges brought
// JS to ~441 KiB gzip; raise JS/total ceilings modestly to keep headroom.
// Migrating legacy hand-written CSS sheets into Tailwind v4 utilities (#271) cut CSS to ~66.8 KiB gzip
// while moving class-name strings into JS (~470.1 KiB JS); shift 26 KiB of ceiling from CSS to JS
// with the 544 KiB total ceiling unchanged.
// Per-user Inbox dialog, state hook, and header menu badge brought JS to ~474.2 KiB gzip with CSS
// still at ~66.8 KiB; shift 2 KiB of ceiling from CSS to JS while keeping the 544 KiB total unchanged.
// Subscriptions client-side sort & filter controls and prior web refactorings brought JS to ~476.5 KiB gzip;
// raise JS and total ceilings by 4 KiB to restore modest feature headroom.
// Checker whitelists, synced authoring precheck with blocking/advisory separation, review workbench Step-1 local
// check & blocking-first view, and collapsed Project Detail external-link scan brought JS to ~484.4 KiB gzip;
// submission token dialog (#362), delivery precheck / install recovery (#363), and v1.0.0-rc.21 changelog
// brought JS to ~492.0 KiB gzip; authoring UX polish, readiness dialog, and 4-tier variable governance / wildcard
// editor (#371) brought JS to ~507.0 KiB gzip; raise JS and total ceilings by 8 KiB to restore modest headroom.
const budgets = { JavaScript: 512 * 1024, CSS: 68 * 1024 };
const totalBudget = 580 * 1024;
const defaultDirectory = fileURLToPath(new URL("../apps/worker/web/dist/", import.meta.url));

function collectSizes(directory, sizes) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not supported in build output: ${path}`);
    if (entry.isDirectory()) {
      collectSizes(path, sizes);
      continue;
    }
    const extension = extname(entry.name).toLowerCase();
    const kind = extension === ".css" ? "CSS" : [".js", ".mjs", ".cjs"].includes(extension) ? "JavaScript" : undefined;
    if (!kind) continue;
    if (!entry.isFile()) throw new Error(`Expected a regular build asset: ${path}`);
    const content = readFileSync(path);
    if (content.byteLength === 0) throw new Error(`Empty build asset: ${path}`);
    sizes[kind].bytes += gzipSync(content).byteLength;
    sizes[kind].files += 1;
  }
}

function main() {
  if (process.argv.length > 3) {
    throw new Error("Usage: node tools/check-bundle-size.mjs [dist-directory]");
  }
  const directory = process.argv[2] ? resolve(process.argv[2]) : defaultDirectory;
  const entry = statSync(join(directory, "index.html"));
  if (!entry.isFile() || entry.size === 0) {
    throw new Error(`Missing frontend entry: ${join(directory, "index.html")}`);
  }
  const sizes = { JavaScript: { bytes: 0, files: 0 }, CSS: { bytes: 0, files: 0 } };
  collectSizes(directory, sizes);

  console.log(`Bundle gzip budget: ${directory}`);
  console.log("Scope: all emitted JS/CSS, including non-initial dynamic chunks; each resource gzipped separately.");
  let failed = false;
  let total = 0;
  for (const [kind, budget] of Object.entries(budgets)) {
    const { bytes, files } = sizes[kind];
    total += bytes;
    console.log(`${kind}: ${bytes} / ${budget} bytes gzip (${files} files)`);
    if (files === 0) {
      console.error(`Missing ${kind} build assets; build the frontend before checking its size.`);
      failed = true;
    }
    if (bytes > budget) {
      console.error(`${kind} gzip budget exceeded by ${bytes - budget} bytes.`);
      failed = true;
    }
  }
  console.log(`Total: ${total} / ${totalBudget} bytes gzip`);
  if (total > totalBudget) {
    console.error(`Total gzip budget exceeded by ${total - totalBudget} bytes.`);
    failed = true;
  }
  if (failed) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(`Bundle size check failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
