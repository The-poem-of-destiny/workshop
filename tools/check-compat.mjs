#!/usr/bin/env node
// Historical regression probes, not a browser support matrix.
// Keep syntax, entry points and layout strict. Isolated checker failures and
// decoration have local fallbacks, so flag those API/effect risks for review.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const requireFromContent = createRequire(new URL("../packages/content/package.json", import.meta.url));
const acorn = requireFromContent("acorn");

const BANNED_JS_APIS = [
  { name: "Element.replaceChildren (Chrome 86+)", pattern: /\.replaceChildren\s*\(/ },
  { name: "String.prototype.replaceAll (Chrome 85+)", pattern: /\.replaceAll\s*\(/ },
  { name: "AbortSignal.timeout (Chrome 103+)", pattern: /\bAbortSignal\.timeout\s*\(/ },
  { name: "AbortSignal.any (Chrome 116+)", pattern: /\bAbortSignal\.any\s*\(/ },
  { name: "Object.hasOwn (Chrome 93+)", pattern: /\bObject\.hasOwn\s*\(/ },
  { name: "Object.groupBy (Chrome 117+)", pattern: /\bObject\.groupBy\s*\(/ },
  { name: "Map.groupBy (Chrome 117+)", pattern: /\bMap\.groupBy\s*\(/ },
  { name: "Promise.any (Chrome 85+)", pattern: /\bPromise\.any\s*\(/ },
  { name: "Promise.withResolvers (Chrome 119+)", pattern: /\bPromise\.withResolvers\s*\(/ },
  { name: "URL.canParse (Chrome 120+)", pattern: /\bURL\.canParse\s*\(/ },
  { name: 'ScrollBehavior "instant" (Chrome 105+)', pattern: /\bbehavior\s*:\s*["'`]instant["'`]/ },
  { name: "HTML Popover API (Chrome 114+)", pattern: /\b(?:popoverTarget|hidePopover|showPopover|togglePopover)\b/ },
  { name: "CSS :popover-open selector in JS (Chrome 114+)", pattern: /:popover-open\b/ },
  { name: "Array.prototype.findLast (Chrome 97+)", pattern: /\.findLast(?:Index)?\s*\(/ },
  { name: "Change-array-by-copy (Chrome 110+)", pattern: /\.(?:toSorted|toReversed|toSpliced)\s*\(/ },
];

// Unguarded `structuredClone(...)` (not preceded by `globalThis.` or `typeof` feature check).
const UNGUARDED_STRUCTURED_CLONE_RE = /(?<![.\w$])structuredClone\s*\(/g;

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

const STATIC_ROOT_COLOR_VARS = new Set([
  "--accent",
  "--accent-strong",
  "--accent-soft",
  "--accent-border",
  "--danger",
  "--danger-soft",
  "--danger-soft-hover",
  "--danger-border",
  "--warning",
  "--bg",
  "--surface",
  "--surface-raised",
  "--surface-muted",
  "--text",
  "--muted",
  "--dim",
  "--border",
  "--border-strong",
  "--kind-worldbook",
  "--kind-regex",
  "--kind-start",
]);

function snippetAt(text, index) {
  const start = Math.max(0, index - 35);
  const end = Math.min(text.length, index + 45);
  return text.slice(start, end).replace(/\s+/g, " ");
}

function findMatchingBrace(text, openIdx) {
  let depth = 1;
  let i = openIdx + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    i += 1;
  }
  return i - 1;
}

function splitTopLevelCommas(text) {
  const out = [];
  let parens = 0;
  let brackets = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "(") parens += 1;
    else if (ch === ")" && parens > 0) parens -= 1;
    else if (ch === "[") brackets += 1;
    else if (ch === "]" && brackets > 0) brackets -= 1;
    else if (ch === "," && parens === 0 && brackets === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

export function checkJsBundle(code, { file, sourceType = "module", checkEmbeddedCss = false, apiWarnings }) {
  const failures = [];
  try {
    acorn.parse(code, { ecmaVersion: 2020, sourceType });
  } catch (error) {
    const pos = typeof error?.pos === "number" ? error.pos : 0;
    failures.push(`${file}: ES2020 syntax violation (${error.message}) near "${snippetAt(code, pos)}"`);
  }

  const apiIssues = apiWarnings ?? failures;
  for (const rule of BANNED_JS_APIS) {
    const match = rule.pattern.exec(code);
    if (match) {
      apiIssues.push(`${file}: legacy API risk ${rule.name} near "${snippetAt(code, match.index)}"`);
    }
  }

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

function findBareDvhViolations(css) {
  const issues = [];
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

function findUnpatchedColorMixFallbacks(css) {
  const issues = [];
  let pos = 0;
  while (pos < css.length) {
    const idx = css.indexOf("@supports (color:color-mix", pos);
    if (idx === -1) break;
    const open = css.indexOf("{", idx);
    if (open === -1) break;
    const close = findMatchingBrace(css, open);
    const innerCss = css.slice(open + 1, close);

    // Inspect the immediately preceding style rule before this `@supports` block.
    const prevClose = css.lastIndexOf("}", idx - 1);
    const prevOpen = prevClose >= 0 ? css.lastIndexOf("{", prevClose) : -1;
    if (prevOpen >= 0) {
      const prevStart = Math.max(css.lastIndexOf("}", prevOpen), css.lastIndexOf("{", prevOpen - 1)) + 1;
      const prevSelectors = new Set(splitTopLevelCommas(css.slice(prevStart, prevOpen)));
      const prevBody = css.slice(prevOpen + 1, prevClose);

      for (const match of innerCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        const innerSelectors = splitTopLevelCommas(match[1]);
        if (!innerSelectors.some((sel) => prevSelectors.has(sel))) continue;
        const innerBody = match[2];
        const mixMatch = /color-mix\(\s*in\s+[\w-]+\s*,\s*var\((--[a-z0-9_-]+)\)\s+(\d+(?:\.\d+)?)%/i.exec(innerBody);
        if (!mixMatch) continue;
        const varName = mixMatch[1];
        const pct = Number.parseFloat(mixMatch[2]);
        const hasOpaqueVarFallback = new RegExp(`var\\(${varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`).test(
          prevBody,
        );
        if (!hasOpaqueVarFallback) continue;
        if (STATIC_ROOT_COLOR_VARS.has(varName) || pct <= 50) {
          issues.push(
            `unpatched opaque var(${varName}) fallback (${pct}% mix) before @supports color-mix for "${innerSelectors[0]}"`,
          );
          if (issues.length >= 5) return issues;
        }
      }
    }
    pos = close + 1;
  }
  return issues;
}

export function checkCssBundle(css, { file, warnings = [] }) {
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

  for (const issue of findUnpatchedColorMixFallbacks(css)) {
    failures.push(`${file}: ${issue}`);
  }

  const transformChecks = [
    { prop: "translate", guard: /@supports\s+not\s*\([^)]*translate\s*:\s*0/i, label: "@supports not (translate:0)" },
    { prop: "scale", guard: /@supports\s+not\s*\([^)]*scale\s*:\s*1/i, label: "@supports not (scale:1)" },
    { prop: "rotate", guard: /@supports\s+not\s*\([^)]*rotate\s*:\s*0deg/i, label: "@supports not (rotate:0deg)" },
  ];
  for (const item of transformChecks) {
    const propRe = new RegExp(`(?:^|[;{]\\s*)${item.prop}\\s*:(?!\\s*none\\b)`, "i");
    if (propRe.test(css) && !item.guard.test(css)) {
      // Translation centers dialogs. Scale and rotation enhance cover backgrounds,
      // disclosure arrows and artwork whose base styles remain usable.
      const issues = item.prop === "translate" ? failures : warnings;
      issues.push(`${file}: standalone ${item.prop}: property lacks ${item.label} transform fallback`);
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

  // Only the separately executed checker is allowed to degrade. Its caller
  // rejects failed checks locally. Keep even similarly named main-thread chunks strict.
  const manifest = resolve(webAssetsDir, "../.vite/manifest.json");
  const checker = existsSync(manifest)
    ? Object.values(JSON.parse(readFileSync(manifest, "utf8"))).find(
        (entry) => entry.isWorkerEntry === true && entry.src === "src/lib/checker.worker.ts",
      )
    : undefined;
  for (const fullPath of webJsFiles) {
    const rel = relative(baseDir, fullPath);
    const isChecker = checker && resolve(webAssetsDir, "..", checker.file) === fullPath;
    failures.push(
      ...checkJsBundle(readFileSync(fullPath, "utf8"), {
        file: rel,
        sourceType: isChecker ? "script" : "module",
        apiWarnings: isChecker ? warnings : undefined,
      }),
    );
  }
  for (const fullPath of webCssFiles) {
    const rel = relative(baseDir, fullPath);
    failures.push(...checkCssBundle(readFileSync(fullPath, "utf8"), { file: rel, warnings }));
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
    checkedCount: webJsFiles.length + webCssFiles.length + scriptBundles.length,
  };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const { failures, warnings, checkedCount } = runCompatChecks();
  if (warnings.length)
    console.warn(`Optional compatibility risks (review local fallbacks):\n- ${warnings.join("\n- ")}`);
  if (failures.length > 0) {
    console.error(`Compatibility check failed (${failures.length} issue(s)):\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    console.log(`compat check ok (${checkedCount} built JS/CSS artifacts checked)`);
  }
}
