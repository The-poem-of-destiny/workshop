# AI-Native Architecture & Verification Convergence

- **Status**: `implemented`
- **Owner**: Creative Workshop maintainers
- **Date**: 2026-12-06
- **Affected**: `package.json`, `tools/run-check.mjs`, `tools/check-workspace.mjs`, `biome.json`, `apps/worker/tools/check-architecture.mjs`, `apps/worker/tools/check-data-boundary.mjs`, `tools/e2e-local.mjs`, `.agents/skills/autonomous-refactor/SKILL.md`, `.agents/skills/test-maintenance/SKILL.md`

## Context & Audited Baseline

An end-to-end audit and adversarial review of the repository against AI-Native software engineering principles (Context Locality / hop count, Static Traceability, Verification Loop Latency `Δt_verify`, and Deep Modules over micro-files) identified four concrete friction points:

1. **Serial verification bottlenecks**: `pnpm check` took ~2m42s because `package.json` executed every independent static check, typecheck, test suite, 7 Python migration suites (~55s total), and Wrangler dry-run strictly sequentially, including running `knip` twice serially (`check:unused` + `check:cycles`, ~10s).
2. **E2E slowness & UI-churn drag**: `tools/e2e-local.mjs` (~2,165 LOC, ~3m20s CI) waited up to ~60s twice for default `CACHE_TTL_PUBLIC_SECONDS=60` expiry, and duplicated ~320 lines of pure domain/taxonomy permutations (12-tag cap, 20-tag draft overflow, DLC naming formatting) in Playwright even though `packages/domain/test/` (95ms) and `apps/worker/test/taxonomy.test.ts` (21ms) already verify them. Across 18 recent PRs (`#118–#163`), `e2e-local.mjs` required 10 adaptation patches during normal UI polish.
3. **Old-world Biome friction**:
   - CSS `noDescendingSpecificity` combined with `--error-on-warnings` produced **32** false-positive `biome-ignore` suppressions across 8 CSS files on disjoint DOM subtrees.
   - Strict `.ts` `noExcessiveLinesPerFunction: 120` and `noExcessiveLinesPerFile: 600` (`.tsx`: `700`) silently incentivized AI agents to fragment cohesive logic into 20–60 LOC pass-through micro-files (`apps/worker/src/` reached 62.2% files `< 150` LOC).
4. **Bare architecture lint diagnostics**: `apps/worker/tools/check-architecture.mjs` and `apps/worker/tools/check-data-boundary.mjs` enforce high-value hexagonal/effect boundaries, but emitted bare path errors without actionable `REMEDIATION:` instructions for coding agents.

## Decision

Adopt a pragmatic, high-ROI AI-Native convergence without pre-launch big-bang refactors:

1. **Parallelize verification (`pnpm check:static` & `pnpm check`)**:
   - Introduce `tools/run-check.mjs` to run independent check groups concurrently (`check:static` runs workspace, architecture, data-boundary, `knip` unused, `knip` cycles, and `biome ci` in parallel; `pnpm check` runs static, workspace typecheck/test, schema, parallel Python migration tests, tool tests, and `check:wrangler` → `check:bundle` concurrently while preserving the `wrangler` → `bundle` ordering).
   - Keep `tools/check-workspace.mjs` verifying that every `tools/**/test*.{py,mjs}` file remains wired into the runner.
2. **Speed up & de-duplicate `tools/e2e-local.mjs`**:
   - Pass `--var CACHE_TTL_PUBLIC_SECONDS:3` when launching `wrangler dev` in `tools/e2e-local.mjs` (already supported by `apps/worker/src/cache/cache-policy.ts`) and tighten the two cache-expiry polling windows from 75s to 15s, saving ~110s per run while preserving real cache-hit + TTL-expiry verification.
   - Remove redundant browser-only domain-rule permutations (13th-tag rejection cap, 20-tag draft overflow, and exhaustive DLC entry-name string formatting already covered by fast unit/worker suites), while keeping all core cross-boundary user journeys and semantic `getByRole` locators.
3. **Calibrate `biome.json` for Deep Modules & zero CSS false-positive noise**:
   - Disable CSS `noDescendingSpecificity` and remove all 32 stale `biome-ignore lint/style/noDescendingSpecificity` comments.
   - Relax `noExcessiveLinesPerFunction` (`120 → 240` for TS/JS, `300 → 350` for TSX) and `noExcessiveLinesPerFile` (`600/700 → 1000`) to stop forcing micro-file fragmentation while retaining a mechanical guardrail against unbounded God functions/files.
   - Retain `noRestrictedImports` in `biome.json` for zero-cost in-editor LSP feedback.
4. **Upgrade architecture guardrails to Remediation-Injecting Linters**:
   - Append concrete `REMEDIATION:` instructions to every error emitted by `check-architecture.mjs` and `check-data-boundary.mjs` so agents self-heal boundary violations in one turn.
5. **Encode durable AI-Native engineering taste in existing skills**:
   - Update `.agents/skills/autonomous-refactor/SKILL.md` with Deep Module / Context Locality / Explicit Wiring / Parse-at-Boundaries taste rules and opportunistic consolidation discipline.
   - Update `.agents/skills/test-maintenance/SKILL.md` to explicitly prohibit duplicating pure domain permutations inside browser E2E and to preserve semantic role locators over `data-testid` pollution.

## Alternatives Considered & Rejected

- **Deleting `apps/worker/test/taxonomy.test.ts`, `turnstile.test.ts`, `review-metadata.test.ts`, or moving `app.test.ts` out of Miniflare**: Rejected after adversarial verification. `packages/contracts/` has zero standalone tests, making `taxonomy.test.ts` (21ms) the sole direct contract and cache-key canonicalization test; `turnstile.test.ts` (20ms) guards 5 real security invariants; `app.test.ts` exercises live `SELF.fetch` Miniflare bindings.
- **Replacing E2E semantic locators with `data-testid`**: Rejected. Violates `test-maintenance` §4 and would have missed real accessibility regressions (e.g. PR #152 catching dropped `<nav aria-label>`).
- **Disabling Biome function/file length limits completely (`off` / `1500`)**: Rejected. Zero-ceiling configs invite Coding Agents to append endlessly into God functions; `240` / `1000` eliminates micro-file pressure without abandoning guardrails.
- **Flattening `WorkerEntrypoint` RPC (`H = 6 → 3`)**: Rejected. `DataService` loopback RPC + `check-data-boundary.mjs` is an intentional D1/R2 isolation boundary that must stay intact; only redundant micro-files on each side of the boundary are consolidated.
- **Removing `tools/migrate/test-*.py` before production launch**: Deferred until formal launch and `0001_initial.sql` baseline freeze (now running in parallel inside `tools/run-check.mjs`, so they no longer sit on the critical path).

## Phased Topology Convergence (Independent Vertical PRs)

Per `.agents/skills/autonomous-refactor/SKILL.md` (one verifiable vertical slice per PR):

1. **Slice A (Tooling, Lint, E2E & Skills)**: Parallel `pnpm check` / `check:static`, `REMEDIATION:` architecture linters, Biome Deep-Module limits + CSS `noDescendingSpecificity` cleanup, E2E `CACHE_TTL_PUBLIC_SECONDS=3` + domain-permutation deduplication, and skill updates.
2. **Slice B (Backend & Contracts Micro-File Consolidation)**:
   - Consolidate `packages/contracts/src/` (20 micro-files → cohesive domain-grouped modules while preserving identical `index.ts` exports).
   - Consolidate trivial 1–50 LOC micro-files in `apps/worker/src/http/` (`if-match.ts`, `observability.ts`, `session.ts`, `read-only-request.ts`, `errors.ts`), trivial pass-through routes (`routes/client.ts`, `routes/downloads.ts`), and tiny `data/` glue (`data/env.ts`, `data/object-cache.ts`, `data/scheduled.ts`, `data/collection-operations.ts`) without weakening `check-data-boundary.mjs`.
3. **Slice C (Frontend Oversized CSS Convergence)**:
   - Split the 3 oversized `> 2,000` LOC stylesheets (`detail.css`, `workspaces.css`, `review.css`) into `< 1,000` LOC domain-cohesive stylesheets preserving exact cascade order, verified via real Chrome screenshot parity (`1440×900` & `390×844`) plus full `pnpm check` and `ci/e2e`.
4. **Post-Launch Follow-Up**: Once production formally launches and `0001_initial.sql` freezes, decouple historical one-off legacy migration tests from daily `pnpm check`.

## Consequences & Risks

- **Faster feedback loop**: Local `pnpm check:static` and `pnpm check`, plus `ci/e2e`, run significantly faster with zero loss of security, concurrency, or contract coverage.
- **Parallel output interleaving**: `tools/run-check.mjs` buffers per-task output and prints cleanly on failure so agent diagnostics stay high-signal.
- **CSS cascade discipline**: Without `noDescendingSpecificity`, visual changes still rely on real Chrome screenshot checks before PRs.

## Required Verification

- `CI=true pnpm check` passes cleanly (including `check:static`, `check:workspace`, `check:architecture`, `check:data-boundary`, all workspace typechecks/tests, Python migration tests, `check:wrangler`, and `check:bundle`).
- `ci/e2e` passes cleanly on PR with `CACHE_TTL_PUBLIC_SECONDS=3` and slimmed E2E assertions.
- `apps/worker/tools/check-architecture.test.mjs` passes with updated remediation diagnostics.
