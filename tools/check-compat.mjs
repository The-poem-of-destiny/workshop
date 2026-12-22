#!/usr/bin/env node
/**
 * Compatibility guardrail for Chromium 83+ (legacy Android WebView / TT) and Safari 14+.
 * Verifies built JS bundles parse strictly as ES2020 with no banned post-Chrome-83 APIs,
 * and verifies built CSS contains no unsupported modern CSS constructs without fallbacks.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const requireFromContent = createRequire(new URL("../packages/content/package.json", import.meta.url));
const acorn = requireFromContent("acorn");

const BANNED_JS_APIS = [
  { name: "Element.replaceChildren (Chrome 86+)", pattern: /\.replaceChildren\s*\(/ },
  { name: "AbortSignal.timeout (Chrome 103+)", pattern: /\bAbortSignal\.timeout\s*\(/ },
  { name: "Object.hasOwn (Chrome 93+)", pattern: /\bObject\.hasOwn\s*\(/ },
  { name: 'ScrollBehavior "instant" (Chrome 105+)', pattern: /\bbehavior\s*:\s*["'`]instant["'`]/ },
  { name: "HTML Popover API (Chrome 114+)", pattern: /\b(?:popoverTarget|hidePopover|showPopover|togglePopover)\b/ },
  { name: "CSS :popover-open selector in JS (Chrome 114+)", pattern: /:popover-open\b/ },
  { name: "Array.prototype.findLast (Chrome 97+)", pattern: /\.findLast(?:Index)?\s*\(/ },
  { name: "Change-array-by-copy (Chrome 110+)", pattern: /\.(?:toSorted|toReversed|toSpliced)\s*\(/ },
];

// Unguarded `structuredClone(...)` (not preceded by `globalThis.` or `typeof` feature check).
const UNGUARDED_STRUCTURED_CLONE_RE = /(?<![.\w$])structuredClone\s*\(/g;

function snippetAt(text, index) {
  const start = Math.max(0, index - 35);
  const end = Math.min(text.length, index + 45);
  return text.slice(start, end).replace(/\s+/g, " ");
}

export function checkJsBundle(code, { file, sourceType = "module", checkEmbeddedCss = false }) {
  const failures = [];
  try {
    acorn.parse(code, { ecmaVersion: 2020, sourceType });
  } catch (error) {
    const pos = typeof error?.pos === "number" ? error.pos : 0;
    failures.push(`${file}: ES2020 syntax violation (${error.message}) near "${snippetAt(code, pos)}"`);
  }

  for (const rule of BANNED_JS_APIS) {
    const match = rule.pattern.exec(code);
    if (match) {
      failures.push(`${file}: banned API ${rule.name} near "${snippetAt(code, match.index)}"`);
    }
  }

  UNGUARDED_STRUCTURED_CLONE_RE.lastIndex = 0;
  for (const match of code.matchAll(UNGUARDED_STRUCTURED_CLONE_RE)) {
    const before = code.slice(Math.max(0, match.index - 40), match.index);
    if (/(?:typeof\s+(?:globalThis\.)?structuredClone|globalThis\.structuredClone)/.test(before)) continue;
    failures.push(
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

const BANNED_CSS_RULES = [
  { name: "@layer cascade layers (Chrome 99+)", pattern: /@layer\b/i },
  { name: "@media range syntax (Chrome 104+)", pattern: /@media[^{]*(?:width|height)\s*[<>]=?/i },
  {
    name: "bare logical inset property (Chrome 87+)",
    pattern: /(?:^|[;{]\s*)inset(?:-(?:inline|block)(?:-(?:start|end))?)?\s*:/i,
  },
  {
    name: "logical padding/margin property (Chrome 87+)",
    pattern: /(?:^|[;{]\s*)(?:padding|margin)-(?:inline|block)(?:-(?:start|end))?\s*:/i,
  },
  {
    name: "logical border property (Chrome 87+)",
    pattern: /(?:^|[;{]\s*)border-(?:inline|block)(?:-(?:start|end|width|style|color))?\s*:/i,
  },
  { name: ":where() selector (Chrome 88+)", pattern: /:where\(/i },
  { name: ":is() selector (Chrome 88+)", pattern: /:is\(/i },
  { name: "Safari/Firefox-only --tw-* fallback guard (breaks Chrome 83-84)", pattern: /-webkit-hyphens\s*:\s*none/i },
];

function findBareDvhViolations(css) {
  const issues = [];
  // Inspect each rule declaration block `{ ... }` (leaf blocks without nested `{`).
  const leafBlockRe = /\{([^{}]+)\}/g;
  for (const match of css.matchAll(leafBlockRe)) {
    const decls = match[1]
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
    for (let i = 0; i < decls.length; i += 1) {
      const decl = decls[i];
      if (!/\b\d+(?:\.\d+)?[dsl]vh\b/.test(decl)) continue;
      const colon = decl.indexOf(":");
      if (colon <= 0) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const prev = i > 0 ? decls[i - 1] : "";
      const prevColon = prev.indexOf(":");
      const prevProp = prevColon > 0 ? prev.slice(0, prevColon).trim().toLowerCase() : "";
      const prevVal = prevColon > 0 ? prev.slice(prevColon + 1) : "";
      if (prevProp !== prop || !/\b\d+(?:\.\d+)?vh\b/.test(prevVal)) {
        issues.push(`viewport unit without preceding vh fallback: "${decl}"`);
        if (issues.length >= 3) return issues;
      }
    }
  }
  return issues;
}

export function checkCssBundle(css, { file }) {
  const failures = [];
  for (const rule of BANNED_CSS_RULES) {
    const match = rule.pattern.exec(css);
    if (match) {
      failures.push(`${file}: banned CSS ${rule.name} near "${snippetAt(css, match.index)}"`);
    }
  }

  // Reject bare oklab()/oklch() outside `@supports (color:color-mix(...))` blocks.
  const withoutColorMixSupports = css.replace(
    /@supports\s*\(color:\s*color-mix\([^)]*\)\)\s*\{(?:[^{}]|\{[^{}]*\})*\}/gi,
    "",
  );
  const okColorMatch = /\bokl(?:ab|ch)\(/i.exec(withoutColorMixSupports);
  if (okColorMatch) {
    failures.push(
      `${file}: bare oklab()/oklch() color (Chrome 111+) near "${snippetAt(withoutColorMixSupports, okColorMatch.index)}"`,
    );
  }

  for (const issue of findBareDvhViolations(css)) {
    failures.push(`${file}: ${issue}`);
  }

  if (/(?:^|[;{]\s*)translate\s*:/i.test(css) && !/@supports\s+not\s*\(\s*translate\s*:\s*0\s*\)/i.test(css)) {
    failures.push(`${file}: standalone translate: property lacks @supports not (translate:0) transform fallback`);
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

function runCompatChecks(baseDir = rootDir) {
  const failures = [];
  const webAssetsDir = resolve(baseDir, "apps/worker/web/dist/assets");
  const webJsFiles = collectFilesByExt(webAssetsDir, ".js");
  const webCssFiles = collectFilesByExt(webAssetsDir, ".css");

  if (webJsFiles.length === 0) {
    failures.push("Missing built Web JS assets under apps/worker/web/dist/assets/ (run `pnpm build` first)");
  }
  if (webCssFiles.length === 0) {
    failures.push("Missing built Web CSS assets under apps/worker/web/dist/assets/ (run `pnpm build` first)");
  }

  for (const fullPath of webJsFiles) {
    const rel = relative(baseDir, fullPath);
    failures.push(...checkJsBundle(readFileSync(fullPath, "utf8"), { file: rel, sourceType: "module" }));
  }
  for (const fullPath of webCssFiles) {
    const rel = relative(baseDir, fullPath);
    failures.push(...checkCssBundle(readFileSync(fullPath, "utf8"), { file: rel }));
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
    checkedCount: webJsFiles.length + webCssFiles.length + scriptBundles.length,
  };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const { failures, checkedCount } = runCompatChecks();
  if (failures.length > 0) {
    console.error(`Compatibility check failed (${failures.length} issue(s)):\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    console.log(`compat check ok (${checkedCount} built JS/CSS artifacts verified for Chromium 83+ / Safari 14+)`);
  }
}
