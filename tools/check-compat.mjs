#!/usr/bin/env node
// The Tavern launcher must still explain failures when the Web app cannot run.
// Vite targets Chrome 111 / iOS Safari 16.4 for Web JS and CSS. API checks
// complement transpilation because syntax transforms do not polyfill the DOM.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const requireFromContent = createRequire(new URL("../packages/content/package.json", import.meta.url));
const acorn = requireFromContent("acorn");

const WEB_API_RISKS = [
  { name: "Change-array-by-copy (Chrome 110+)", pattern: /\.(?:toSorted|toReversed|toSpliced)\s*\(/ },
  { name: "AbortSignal.any (Chrome 116+)", pattern: /\bAbortSignal\.any\s*\(/ },
  { name: "Object.groupBy (Chrome 117+)", pattern: /\bObject\.groupBy\s*\(/ },
  { name: "Map.groupBy (Chrome 117+)", pattern: /\bMap\.groupBy\s*\(/ },
  { name: "Promise.withResolvers (Chrome 119+)", pattern: /\bPromise\.withResolvers\s*\(/ },
  { name: "URL.canParse (Chrome 120+)", pattern: /\bURL\.canParse\s*\(/ },
  {
    name: "HTML Popover API (Chrome 114+)",
    pattern: /\b(?:popoverTarget(?:Element|Action)?|hidePopover|showPopover|togglePopover)\b/,
  },
  { name: "CSS :popover-open selector in JS (Chrome 114+)", pattern: /:popover-open\b/ },
];

const LEGACY_API_RISKS = [
  ...WEB_API_RISKS,
  { name: "Element.replaceChildren (Chrome 86+)", pattern: /\.replaceChildren\s*\(/ },
  { name: "String.prototype.replaceAll (Chrome 85+)", pattern: /\.replaceAll\s*\(/ },
  { name: "AbortSignal.timeout (Chrome 103+)", pattern: /\bAbortSignal\.timeout\s*\(/ },
  { name: "Object.hasOwn (Chrome 93+)", pattern: /\bObject\.hasOwn\s*\(/ },
  { name: "Promise.any (Chrome 85+)", pattern: /\bPromise\.any\s*\(/ },
  { name: 'ScrollBehavior "instant" (Chrome 105+)', pattern: /\bbehavior\s*:\s*["'`]instant["'`]/ },
  { name: "Array.prototype.findLast (Chrome 97+)", pattern: /\.findLast(?:Index)?\s*\(/ },
];

// Unguarded `structuredClone(...)` (not preceded by `globalThis.` or `typeof` feature check).
const UNGUARDED_STRUCTURED_CLONE_RE = /(?<![.\w$])structuredClone\s*\(/g;

function snippetAt(text, index) {
  const start = Math.max(0, index - 35);
  const end = Math.min(text.length, index + 45);
  return text.slice(start, end).replace(/\s+/g, " ");
}

export function checkJsBundle(
  code,
  { file, sourceType = "module", web = false, checkEmbeddedCss = false, apiWarnings },
) {
  const failures = [];
  const ecmaVersion = web ? 2022 : 2020;
  try {
    acorn.parse(code, { ecmaVersion, sourceType });
  } catch (error) {
    const pos = typeof error?.pos === "number" ? error.pos : 0;
    failures.push(`${file}: ES${ecmaVersion} syntax violation (${error.message}) near "${snippetAt(code, pos)}"`);
  }

  const apiIssues = apiWarnings ?? failures;
  for (const rule of web ? WEB_API_RISKS : LEGACY_API_RISKS) {
    const match = rule.pattern.exec(code);
    if (match) {
      apiIssues.push(`${file}: unsupported API ${rule.name} near "${snippetAt(code, match.index)}"`);
    }
  }

  if (web) return failures;

  UNGUARDED_STRUCTURED_CLONE_RE.lastIndex = 0;
  for (const match of code.matchAll(UNGUARDED_STRUCTURED_CLONE_RE)) {
    const before = code.slice(Math.max(0, match.index - 40), match.index);
    if (/(?:typeof\s+(?:globalThis\.)?structuredClone|globalThis\.structuredClone)/.test(before)) continue;
    apiIssues.push(
      `${file}: unguarded structuredClone() (Chrome 98+) near "${snippetAt(code, match.index)}"; use cloneValue() from @workshop/domain`,
    );
    break;
  }

  if (checkEmbeddedCss) {
    if (/(?:^|[;{\s])inset\s*:\s*0\b/.test(code)) {
      failures.push(`${file}: embedded CSS uses inset: 0 (Chrome 87+); use top/right/bottom/left`);
    }
    if (/\b100dvh\b/.test(code)) {
      failures.push(`${file}: embedded CSS uses 100dvh (Chrome 108+); use vh or top/bottom: 0`);
    }
  }

  return failures;
}

function collectFilesByExt(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(ext))
    .sort()
    .map((name) => join(dir, name));
}

// These views have their own DeferredView error boundary in WorkshopWorkspaces.
// New dynamic entries stay strict until their recovery path has been verified.
const DEFERRED_VIEWS = new Set([
  "src/features/projects/CreateProject.tsx",
  "src/features/projects/MyProjects.tsx",
  "src/features/admin/AdminTools.tsx",
  "src/features/review/ReviewWorkbench.tsx",
  "src/features/toolbox/OfficialToolbox.tsx",
]);

function webCompatibilityScope(dist) {
  const manifest = JSON.parse(readFileSync(join(dist, ".vite/manifest.json"), "utf8"));
  if (!manifest["index.html"]?.isEntry) throw new Error("Missing Web entry in Vite manifest");
  const strict = new Set();
  const optional = new Set();
  const workers = new Set();
  function visit(key, files) {
    const chunk = manifest[key];
    if (!chunk?.file) throw new Error(`Missing Web chunk in Vite manifest: ${key}`);
    const path = resolve(dist, chunk.file);
    if (files.has(path)) return;
    if (!existsSync(path)) throw new Error(`Missing built Web chunk: ${chunk.file}`);
    files.add(path);
    for (const dependency of chunk.imports ?? []) visit(dependency, files);
  }
  for (const [key, chunk] of Object.entries(manifest)) {
    for (const dependency of chunk.dynamicImports ?? []) {
      if (!manifest[dependency]?.isDynamicEntry) visit(dependency, strict);
    }
    if (chunk.isWorkerEntry) workers.add(resolve(dist, chunk.file));
    if (chunk.isEntry) visit(key, strict);
    else if (chunk.isWorkerEntry) visit(key, chunk.src === "src/lib/checker.worker.ts" ? optional : strict);
    else if (chunk.isDynamicEntry) visit(key, DEFERRED_VIEWS.has(chunk.src) ? optional : strict);
  }
  // A shared dependency inherits the strictest consumer, including login, detail and install.
  for (const path of strict) optional.delete(path);
  return { optional, workers };
}

export function runCompatChecks(baseDir = rootDir) {
  const failures = [];
  const warnings = [];
  const webAssetsDir = resolve(baseDir, "apps/worker/web/dist/assets");
  const webJsFiles = collectFilesByExt(webAssetsDir, ".js");
  const webCssFiles = collectFilesByExt(webAssetsDir, ".css");

  if (webJsFiles.length === 0) {
    failures.push("Missing built Web JS assets under apps/worker/web/dist/assets/ (run `pnpm build` first)");
  }
  if (webCssFiles.length === 0) {
    failures.push("Missing built Web CSS assets under apps/worker/web/dist/assets/ (run `pnpm build` first)");
  }

  const { optional, workers } = webCompatibilityScope(resolve(webAssetsDir, ".."));
  for (const fullPath of webJsFiles) {
    const rel = relative(baseDir, fullPath);
    failures.push(
      ...checkJsBundle(readFileSync(fullPath, "utf8"), {
        file: rel,
        web: true,
        sourceType: workers.has(fullPath) ? "script" : "module",
        apiWarnings: optional.has(fullPath) ? warnings : undefined,
      }),
    );
  }
  for (const fullPath of webCssFiles) {
    if (!readFileSync(fullPath, "utf8").trim())
      failures.push(`Empty built Web stylesheet: ${relative(baseDir, fullPath)}`);
  }

  const scriptBundles = [
    { rel: "apps/tavern-client/dist/index.js", checkEmbeddedCss: true },
    { rel: "apps/tavern-client/dist/compatibility/index.js", checkEmbeddedCss: true },
    { rel: "packages/content/dist/browser-checker.js", checkEmbeddedCss: false },
  ];
  for (const bundle of scriptBundles) {
    const fullPath = resolve(baseDir, bundle.rel);
    if (!existsSync(fullPath)) {
      failures.push(`Missing built bundle: ${bundle.rel}`);
      continue;
    }
    failures.push(
      ...checkJsBundle(readFileSync(fullPath, "utf8"), {
        file: bundle.rel,
        sourceType: "script",
        checkEmbeddedCss: bundle.checkEmbeddedCss,
      }),
    );
  }

  return {
    failures,
    warnings,
    advisoryCount: webJsFiles.filter((file) => optional.has(file)).length,
    checkedCount: webJsFiles.length + webCssFiles.length + scriptBundles.length,
  };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const { failures, warnings, checkedCount, advisoryCount } = runCompatChecks();
  if (warnings.length)
    console.warn(`Optional compatibility risks (review local fallbacks):\n- ${warnings.join("\n- ")}`);
  if (failures.length > 0) {
    console.error(`Compatibility check failed (${failures.length} issue(s)):\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    console.log(
      `compat check ok (${checkedCount} built JS/CSS artifacts, ${advisoryCount} Web scripts with advisory API checks)`,
    );
  }
}
