#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Separate initial first-screen assets (referenced from dist/index.html) from
// lazy-loaded dynamic chunks so first-screen regressions are caught directly
// while keeping total lazy payload and single-chunk size bounded.
// Preview async external-links scanning + risk badges (#405), web async/lazy
// rendering optimizations (#409), and upcoming async confirm/toolbox polish
// grow total lazy chunks while keeping initial (~257.6 KiB) and largest lazy
// chunk (~115.3 KiB) ceilings unchanged; raise lazy ceiling to 400 KiB gzip.
const initialTotalBudget = 300 * 1024;
const lazyTotalBudget = 400 * 1024;
const maxLazyChunkBudget = 120 * 1024;
const defaultDirectory = fileURLToPath(new URL("../apps/worker/web/dist/", import.meta.url));

function getAssetKind(filePath) {
  const extension = extname(filePath).toLowerCase();
  if (extension === ".css") return "CSS";
  if ([".js", ".mjs", ".cjs"].includes(extension)) return "JavaScript";
  return undefined;
}

function readAttr(tagAttrs, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tagAttrs);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

function parseInitialAssetPaths(indexHtml, directory) {
  const html = indexHtml.replace(/<!--[\s\S]*?-->/g, "");
  const refs = new Set();

  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const src = readAttr(match[1], "src");
    if (src) refs.add(src);
  }

  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const rel = readAttr(match[1], "rel");
    const href = readAttr(match[1], "href");
    if (!rel || !href) continue;
    const relTokens = rel.toLowerCase().split(/\s+/);
    if (relTokens.includes("stylesheet") || relTokens.includes("modulepreload")) {
      refs.add(href);
    }
  }

  const initialPaths = new Set();
  for (const rawRef of refs) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(rawRef)) continue;
    const cleanRef = rawRef.split(/[?#]/, 1)[0];
    if (!cleanRef) continue;
    const fullPath = resolve(directory, cleanRef.replace(/^\/+/, ""));
    const relPath = relative(directory, fullPath);
    if (relPath.startsWith("..") || relPath === "") {
      throw new Error(`Initial asset escapes build directory: ${rawRef}`);
    }
    let stats;
    try {
      stats = statSync(fullPath);
    } catch {
      throw new Error(`Missing initial asset referenced in index.html: ${rawRef}`);
    }
    if (!stats.isFile() || stats.size === 0) {
      throw new Error(`Empty or invalid initial asset referenced in index.html: ${rawRef}`);
    }
    if (getAssetKind(fullPath)) {
      initialPaths.add(fullPath);
    }
  }

  return initialPaths;
}

function collectAssets(directory, assets) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not supported in build output: ${fullPath}`);
    if (entry.isDirectory()) {
      collectAssets(fullPath, assets);
      continue;
    }
    const kind = getAssetKind(fullPath);
    if (!kind) continue;
    if (!entry.isFile()) throw new Error(`Expected a regular build asset: ${fullPath}`);
    const content = readFileSync(fullPath);
    if (content.byteLength === 0) throw new Error(`Empty build asset: ${fullPath}`);
    assets.push({
      path: fullPath,
      kind,
      gzipBytes: gzipSync(content).byteLength,
    });
  }
}

function main() {
  if (process.argv.length > 3) {
    throw new Error("Usage: node tools/check-bundle-size.mjs [dist-directory]");
  }
  const directory = process.argv[2] ? resolve(process.argv[2]) : defaultDirectory;
  const indexPath = join(directory, "index.html");
  const entry = statSync(indexPath);
  if (!entry.isFile() || entry.size === 0) {
    throw new Error(`Missing frontend entry: ${indexPath}`);
  }

  const indexHtml = readFileSync(indexPath, "utf8");
  const initialPaths = parseInitialAssetPaths(indexHtml, directory);

  const assets = [];
  collectAssets(directory, assets);

  const initialJs = { bytes: 0, files: 0 };
  const initialCss = { bytes: 0, files: 0 };
  const lazyTotal = { bytes: 0, files: 0 };
  let largestLazy = { file: null, bytes: 0 };

  for (const asset of assets) {
    if (initialPaths.has(asset.path)) {
      const bucket = asset.kind === "CSS" ? initialCss : initialJs;
      bucket.bytes += asset.gzipBytes;
      bucket.files += 1;
    } else {
      lazyTotal.bytes += asset.gzipBytes;
      lazyTotal.files += 1;
      if (asset.gzipBytes > largestLazy.bytes) {
        largestLazy = { file: relative(directory, asset.path), bytes: asset.gzipBytes };
      }
    }
  }

  const initialTotal = initialJs.bytes + initialCss.bytes;

  console.log(`Bundle gzip budget: ${directory}`);
  console.log("Scope: initial assets from index.html vs lazy dynamic chunks; each resource gzipped separately.");
  console.log(`Initial JS: ${initialJs.bytes} bytes gzip (${initialJs.files} files)`);
  console.log(`Initial CSS: ${initialCss.bytes} bytes gzip (${initialCss.files} files)`);
  console.log(`Initial Total: ${initialTotal} / ${initialTotalBudget} bytes gzip`);
  console.log(`Lazy Total: ${lazyTotal.bytes} / ${lazyTotalBudget} bytes gzip (${lazyTotal.files} files)`);
  console.log(
    `Largest Lazy Chunk: ${largestLazy.bytes} / ${maxLazyChunkBudget} bytes gzip (${largestLazy.file ?? "none"})`,
  );

  let failed = false;
  if (initialJs.files === 0) {
    console.error("Missing initial JavaScript assets in index.html; build the frontend before checking its size.");
    failed = true;
  }
  if (initialCss.files === 0) {
    console.error("Missing initial CSS assets in index.html; build the frontend before checking its size.");
    failed = true;
  }
  if (initialTotal > initialTotalBudget) {
    console.error(`Initial Total gzip budget exceeded by ${initialTotal - initialTotalBudget} bytes.`);
    failed = true;
  }
  if (lazyTotal.bytes > lazyTotalBudget) {
    console.error(`Lazy Total gzip budget exceeded by ${lazyTotal.bytes - lazyTotalBudget} bytes.`);
    failed = true;
  }
  if (largestLazy.bytes > maxLazyChunkBudget) {
    console.error(
      `Largest Lazy Chunk gzip budget exceeded by ${largestLazy.bytes - maxLazyChunkBudget} bytes (${largestLazy.file}).`,
    );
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
