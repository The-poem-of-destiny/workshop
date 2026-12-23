# Chromium 83 / Legacy WebView & Safari 14+ Compatibility

- **Status**: `implemented`
- **Partially superseded (PR #417, `cf34cdce`)**: the Web app floor rose to Chromium 111 / Safari 16.4 with native Tailwind v4 CSS; `compatCss.ts` and the Web Chromium 83 downleveling below were removed. The Tavern client keeps the Chromium 83 / ES2020 target and shows upgrade guidance (`CW-LAYOUT`) on engines that fail the layout probe. Current authority: [host protocol — 启动和本地诊断](../../../docs/reference/host-protocol.md#启动和本地诊断).
- **Owners / Affected Surfaces**:
  - Tavern host client: [`apps/tavern-client/`](../../../apps/tavern-client/README.md)
  - Web frontend & Vite/Tailwind CSS build pipeline: [`apps/worker/web/`](../../../apps/worker/web/AGENTS.md)
  - Shared domain helpers & content checker bundles: [`packages/domain/src/compat.ts`](../../../packages/domain/src/compat.ts), [`packages/README.md`](../../../packages/README.md)
  - Automated CI guardrail: [`tools/check-compat.mjs`](../../../tools/check-compat.mjs)

## Context & Problem

Players running SillyTavern inside legacy Android WebViews (notably TT / older Chromium 83 WebViews) and Safari 14+ reported that clicking the Workshop button showed the first-run agreement dialog, and after clicking "同意并继续", nothing opened — and subsequent clicks silently did nothing.

Root cause trace on Chromium 83:

1. **P0 Crash #1 (`apps/tavern-client/src/index.ts`)**: `openWithAgreement()` persisted `cw_agreement_accepted = "true"` to `localStorage` *before* calling `showOverlay()`, then `showOverlay()` called `buildStamp.replaceChildren(...)` (Chrome 86+). On Chromium 83–85 this threw `TypeError: buildStamp.replaceChildren is not a function`, which `bindScriptActions()` swallowed into `console.error`. Subsequent clicks skipped the agreement and immediately threw again in silence.
2. **P0 Blocker #2 (`apps/tavern-client/src/index.ts` & `dialogs.ts`)**: The Shadow DOM host used `:host { inset: 0 !important; }` (Chrome 87+), collapsing the fixed overlay to `0x0`, while `dialogs.ts` used `100dvh` (Chrome 108+) and flex `gap` (Chrome 84+).
3. **P0 Runtime APIs (`tavern-client`, `domain`, `content`, `web`)**: `AbortSignal.timeout()` (Chrome 103+, causing `checkInstallCompatibility()` to always return `unverified`), `structuredClone` (Chrome 98+), `Object.hasOwn` (Chrome 93+), `String.prototype.replaceAll` (Chrome 85+), `Array.prototype.at` (Chrome 92+), `Array.prototype.findLast` (Chrome 97+), `AggregateError` (Chrome 85+), `ScrollBehavior: "instant"` (Chrome 105+), and HTML Popover API (`popover="auto"`, `popoverTarget`, `:popover-open`, Chrome 114+) in `WorkshopHeader.tsx`.
4. **P0 Build Targets (JS)**: Vite 8 / Rolldown's Oxc minifier defaulted to `target: "esnext"` and synthesized ES2021 logical assignment operators (`||=`, `&&=`, `??=`) into React and lazy chunks, while `packages/content` targeted `es2022` and emitted class public fields (unsupported on Safari 14.0 / ES2020).
5. **P0 Tailwind CSS v4 Output**: Tailwind v4 emitted `@layer` cascade layers (Chrome 99+ — earlier Chromium drops the entire `@layer utilities` stylesheet), `@media (width >= ...)` range queries (Chrome 104+), `oklab()`/`oklch()` colors (Chrome 111+), logical properties (`inset`, `padding-inline`, `margin-inline`, Chrome 87+), `:where()`/`:is()` (Chrome 88+), standalone `translate:` (Chrome 104+), `dvh` units (Chrome 108+), Safari/Firefox-only `@supports (-webkit-hyphens:none)` guards for `--tw-*` defaults (leaving Chrome 83–84 uninitialized), and opaque `var(--accent)` fallbacks before `@supports (color:color-mix(...))`.

## Decision

Raise the verified compatibility floor for all browser-executed artifacts (Tavern client, Web frontend, browser checker) to **Chromium 83+ / Safari 14+** without adding new npm dependencies or exceeding the existing gzip bundle budget:

1. **Shared ES2020 primitives (`packages/domain/src/compat.ts`)**: Provide `hasOwn` and `cloneValue` (feature-detecting `globalThis.structuredClone` with a recursive fallback) reused across `domain`, `tavern-client`, and `web`.
2. **Tavern client hardening (`apps/tavern-client/`)**:
   - Replace `replaceChildren` with `textContent = ""` + `append(...)`; persist `AGREEMENT_KEY` only after `showOverlay()` succeeds; surface host open/settings failures via `toastr.error` / `alert` instead of silent `console.error`.
   - Replace `:host { inset: 0 }` and modal `100dvh` with physical `top/right/bottom/left: 0` and `calc(100vh - 40px)`; use `marginLeft` on secondary modal buttons; add `<dialog>.showModal` fallback; replace `AbortSignal.timeout()` with `AbortController` + `setTimeout` + `finally` cleanup; guard `AggregateError` with `isAggregateErrorLike` / `createAggregateError`.
   - Build target: `["chrome83", "es2020"]`.
3. **Web JS & `@workshop/content`**:
   - Replace `WorkshopHeader` HTML Popover API with controlled React dropdown disclosure state (`pointerdown` outside click, `Escape` focus return, `onBlur`, `aria-expanded` / `aria-controls`).
   - Replace `behavior: "instant"` with `behavior: "auto"`, remove `main.tsx` top-level `await`, replace `.at(-1)` / `.findLast` / `.replaceAll` / `??=` / `Object.hasOwn` / `structuredClone`.
   - Configure `apps/worker/web/vite.config.ts` with `target: ["chrome83", "safari14"]`, `cssTarget: ["chrome83", "safari14"]`, Oxc `compress.target: ["es2020", "chrome83", "safari14"]`, and Terser `ecma: 2020`. Lower `packages/content` build target to `es2020`.
4. **Web CSS downleveling (`apps/worker/web/compatCss.ts`)**:
   - Combine Vite's built-in LightningCSS (`cssTarget: ["chrome83", "safari14"]` for `@media` ranges, `oklab`/`oklch`, `inset:`) with a dedicated `generateBundle` post-processor that unwraps `@layer` in exact cascade order, unwraps the `--tw-*` `@supports (-webkit-hyphens:none)` guard for Chrome 83–84, computes exact sRGB `rgba()` fallbacks for Tailwind's `@supports (color:color-mix(...))` rules and standalone `color-mix()`, expands remaining logical properties (`padding-inline`, `margin-inline`, `border-block`, etc.), prepends `vh` fallbacks before `dvh`/`svh`/`lvh`, emits `@supports not (translate:0)` `transform: translate(...)` fallbacks (avoiding double translation on Chrome 104+), and expands `:where()` / `:is()` selectors while isolating modern pseudo-classes (`:popover-open`, `:open`).
   - Replace static `color-mix()` / `inset:` / grouped `:hover, :focus-visible` in `base.css` and `intro.css`.
5. **Automated CI guardrail (`tools/check-compat.mjs`)**:
   - Wired into `pnpm check` (`tools/run-check.mjs`), parses every built Web JS chunk, Tavern client bundle, and `browser-checker.js` with `acorn` (`ecmaVersion: 2020`), rejects banned post-Chrome-83 APIs, and enforces the CSS compatibility invariants on emitted stylesheets.

## Alternatives Considered

- **`@vitejs/plugin-legacy` + `core-js` + PostCSS plugin stack**: Rejected — adds heavy third-party dependencies, doubles JS payload (violating `tools/check-bundle-size.mjs`), and still misses Tailwind v4's `@layer` / `--tw-*` / opaque `color-mix` fallback quirks.
- **Dropping Tailwind v4 back to Tailwind v3**: Rejected — high churn across the entire frontend and loses Tailwind v4's CSS-first token workflow.
- **Unconditional `transform: translate(...)` alongside `translate:`**: Rejected — modern browsers (Chrome 104+) compose `translate` and `transform` cumulatively, which would double-offset centered Radix dialogs. Scoping the fallback inside `@supports not (translate:0)` keeps modern browsers pixel-identical.

## Consequences & Risks

- **Bundle size**: CSS downleveling adds ~2.6 KiB gzip to initial CSS; keeping Oxc `compress.target` aligned with `es2020` preserves existing JS compression and keeps all three budgets (`Initial Total`, `Lazy Total`, `Largest Lazy Chunk`) green.
- **Specificity of unwrapped `:where()`**: Unwrapping `:where()` increases specificity of `space-y-*` / `divide-*` selectors from `(0,0,0)` to `(0,2,0)`; verified visually on desktop and mobile views with zero regressions.
- **Dynamic `color-mix()` variables**: Rules referencing dynamic per-element variables (`--tag-hue`, `--chip-hue`, `--type-accent`) degrade gracefully to legible static/base borders and colors on Chrome 83–110 while rendering exact `color-mix()` on Chrome 111+.

## Required Verification

- `pnpm --filter @workshop/content build && pnpm --filter @workshop/content test`
- `pnpm --filter @workshop/tavern-client build && pnpm --filter @workshop/tavern-client test`
- `pnpm --filter @workshop/domain test`
- `pnpm worker:test` (includes `web-compat-css.spec.ts` and `web-header-account-menu.spec.ts`)
- `pnpm build && pnpm check:bundle && pnpm check:compat`
- `pnpm check` (full PR gate, including `tools/check-compat.test.mjs`, `check:content-manifest`, `check:unused`, `check:cycles`, `biome`)
- Desktop (`1280x800`) and mobile (`390x844`) before/after visual verification of the controlled account menu and centered project detail dialog.
