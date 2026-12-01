# AGENTS.md — Creative Workshop

This repository is the standalone Creative Workshop for the card project: the SillyTavern client bundle and the Cloudflare Worker backend. Card content, worldbooks, artwork and the dialogue beautifier live in the card repository.

## Read first

- `docs/AGENTS.md` — document homes, authority and writing rules.
- `.agents/AGENTS.md` — project-local notes, skills and shared resources.
- Before exploring `apps/`, `packages/` or `tools/`, read that directory's `README.md`; read a child README when entering its subtree. Load only the branch relevant to the task, not all READMEs up front.

Read the relevant skill before starting work; do not rely on memory of it.

- Before adding, changing or deleting tests, diagnosing test failures, or choosing a verification strategy, read [test-maintenance](.agents/skills/test-maintenance/SKILL.md). It owns permanent-test admission and maintenance tradeoffs, including when to reuse static checks or use temporary runtime evidence instead.
- Before designing or changing high-expression visuals (intro, launch or event pages, promotional banners, illustrated empty states), read [editorial-glitch-style](.agents/skills/editorial-glitch-style/SKILL.md). It owns the Marathon-style editorial glitch palette, typography, motifs, motion grammar and rejected patterns.

## Canonical refs

- `origin/main` is the integration branch and the base for all work.
- `archive/release-*` branches are frozen historical refs. Do not build, merge or deploy from them.
- Use a short-lived branch per task: `fix/*`, `feature/*`, or `chore/*`.
- Tags are immutable release markers. Never move or re-push an existing tag.

Keep the primary checkout on `main` and update it by fast-forward only. Use it for integration and inspection, not task edits.

Create task checkouts from refreshed `origin/main`, under the primary checkout's `worktrees/<task>/` directory. From the primary checkout: `git fetch origin main && git worktree add --no-track -b <branch> worktrees/<task> origin/main`. Continue all edits and checks inside that task checkout. Do not create sibling checkouts or move existing checkouts without authorization. For machine-local rules, read `AGENTS.local.md` from the primary checkout (the first entry in `git worktree list`); do not copy credentials into task checkouts.

## PR rules

- Do not commit directly to `main`; integrate through a PR from the task branch.
- Batch related code, tests, config and docs into one PR.
- Do not open a PR for docs, comments or small config alone; fold them into the next change.
- Run `pnpm check` before opening a PR; run local `pnpm e2e:local` when changing core routes, state flows, or UI interactions (for small config/script/doc changes, targeted checks suffice and CI `e2e` covers the full suite). Report what actually ran.
- Merge only when `check`, `e2e`, and `secrets` pass; delete task branches afterwards.

## Repository boundaries

- `apps/worker/` is the only backend; `apps/tavern-client/` is the client bundle.
- `packages/contracts/` owns shared contracts, `packages/domain/` owns pure rules, and `packages/content/` owns checker and content auditing.
- `docs/` owns current knowledge and refactor records; `.agents/` owns notes and reusable agent procedures. Follow `docs/AGENTS.md` for document placement.
- `tools/` owns checks, migrations, local E2E and backup verification. Do not duplicate tool logic in ad-hoc scripts.
- `worktrees/workshop-legacy` is read-only reference. Never edit or build it from this repository.
- Generated output (`.wrangler/`, `apps/worker/build/`, `web/dist/`, `tavern-client/dist/`, `packages/content/dist/`, `data_backup/`) is excluded from Git and never maintained by hand.
- Do not reintroduce the deleted legacy entry points (`cloudflare/`, old `src/`, `util/`, old `config/`, `test-dist/` or the old webpack chain).

## Local Python tooling

- Never install Python dependencies into the system, user-site or ambient assistant Python environment; do not use bare `pip`, `%pip` or automatic package-install helpers.
- Use `uv` exclusively to create and manage a reusable local virtual environment at `.local/python/.venv`. Reuse it across tasks; create it only when absent, and install only dependencies needed for the current work.
- Run Python tooling with that environment's interpreter. Install dependencies through `uv pip install --python .local/python/.venv/bin/python`; never fall back to an ambient installation if `uv` is unavailable.
- Keep the entire tooling environment under the Git-ignored `.local/python/`, including installed packages, caches, dependency manifests (if needed), and lockfiles. None of these belong in Git. Set `UV_CACHE_DIR=.local/python/cache` for local `uv` operations.
- This exclusion applies to local Python tooling only; retain the repository's existing tracked JavaScript package manifests and `pnpm-lock.yaml`.

## Build and verification

Root (pnpm):

- `pnpm build` — build the Worker Static Assets.
- `pnpm check` — workspace, contracts/domain/worker types, tests, schema, migration and backup tests, and Wrangler dry-run.
- `pnpm e2e:local` — real workerd with local D1/R2 HTTP E2E.

Worker (`apps/worker`, pnpm workspace):

- `pnpm --filter @workshop/worker dev` — local Worker.
- `pnpm --filter @workshop/worker web:build` — build Static Assets.
- `pnpm --filter @workshop/worker test` — Worker tests.

Report the commands actually run, their result, and the acceptance item they cover. A passing typecheck is not a runtime test; a passing build is not a deployment; a local test is not proof of the live Cloudflare environment.

## Documentation and decisions

- `docs/` describes current behavior, contracts, architecture, tutorials and lookup information.
- `.agents/notes/` holds durable proposals, decisions, rationale, alternatives, consequences and verification requirements.
- `.agents/skills/` holds reusable agent procedures. Keep each skill in its own directory with a `SKILL.md`.
- Task-local progress, execution journals, handoffs, temporary analyses and task evidence belong to the Git-ignored `.local/tasks/<task-name>/`, not to `docs/` or `.agents/notes/`. Create a task directory only when it has content.
- Shared acceptance gates and user-action requirements remain in the designated `docs/plans/`; keep only necessary current facts there, not process logs or private evidence.
- Keep raw database/object backups and private migration datasets in the Git-ignored `data_backup/`; link to them from the task record instead of duplicating them in documentation. Do not copy credentials into task records.
- Restrict private task/backup directories to mode 0700 and files to 0600. Git ignore prevents accidental inclusion, not disclosure or data loss; local evidence is not an independent backup. Preserve the distinction between historical verification and current live state.

Give every durable fact one authoritative home and link to it elsewhere. Do not copy the same rule, schema or contract into multiple layers.

### Directory READMEs

- `apps/README.md`, `packages/README.md` and `tools/README.md` are descriptive navigation for capable AI agents. Add an immediate-child README only when it resolves a distinct responsibility, entry point or boundary that the parent cannot explain concisely; no per-file documentation requirement.
- State stable responsibilities, ownership boundaries, task-to-subtree routing and authoritative entry points. Use precise, compact statements; omit tutorials, generic advice and exhaustive file inventories.
- Minimize maintenance cost: link to authoritative source/configuration or detailed docs instead of copying commands, signatures, defaults, limits or contracts. Exclude task status, temporary workarounds and change history. Stability is not permission to retain inaccurate content.
- READMEs describe; `AGENTS.md` instructs. Keep standing rules here or in the relevant scoped Agent file, not in navigation text. Source/configuration remains authoritative for implementation details.
- When ownership, directory layout or an advertised entry point changes, update affected parent/child navigation in the same change. Implementation-only edits need no README update unless they invalidate a statement.


When a process or organization rule changes, update the owning artifact (`AGENTS.md`, `docs/AGENTS.md`, a skill, or an Agent Note) in the same change. If a discussion establishes a reusable process change, name the affected skill or document explicitly instead of leaving it only in conversation.

## Single sources of truth

- Worker endpoints and bindings: `apps/worker/wrangler.jsonc`.
- Client version and distribution paths: `apps/tavern-client/`.
- Before production launch, target empty-database structure lives in `apps/worker/migrations/0001_initial.sql`; never apply this reset schema to an existing database. Existing deployments require an independently reconciled candidate database and explicit binding cutover. At launch freeze that baseline and realign staging; afterward add ordered incremental migrations without rewriting applied files. See `docs/operations/deployment-safety.md`.
- Project taxonomy, content policy and runtime limits: `packages/domain/src/`; standalone recommendation selection: `packages/domain/src/recommendation.ts`; editable traffic distribution: `apps/worker/src/recommendation-traffic-config.ts`.
- Product and creator-facing wording: plain everyday Chinese, with no internal field or implementation names in the UI.

## Deployment

Git history and Cloudflare runtime are separate states.

- Record the exact commit SHA before deploying and verify the resulting Worker version afterwards.
- Never treat a push as a deployment, and never treat the newest local deploy log as proof of the live version.
- Secrets go through `wrangler secret put`. Never commit credentials, tokens or D1/R2 dumps.
- Do not hand-edit production D1. Schema changes need a migration, verified locally first.
- Deployment workflows live in `.github/workflows/`; environment configs live in `apps/worker/wrangler.jsonc`.
- Staging deploys only from `main`; the staging environment rejects other branches.
- Production deploys only from a `v*` tag, with one required reviewer. Production cutover requires explicit authorization and a verified rollback target.

## Session closeout

Report the branch, created commit SHAs, what was pushed where, whether `origin/main` contains the change, and any intentional leftovers.
