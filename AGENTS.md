# AGENTS.md — Creative Workshop

Standalone Creative Workshop for the card project: the SillyTavern client bundle (`apps/tavern-client/`) and Cloudflare Worker + Web backend (`apps/worker/`). Card content, worldbooks, artwork and the dialogue beautifier live in the card repository.

## Read first

- [docs/AGENTS.md](docs/AGENTS.md) — document homes, authority, directory README rules and writing rules.
- [.agents/AGENTS.md](.agents/AGENTS.md) — project-local notes, skills and shared resources.
- [apps/worker/web/AGENTS.md](apps/worker/web/AGENTS.md) — Web frontend styling (Tailwind v4, no new global CSS) and component maintenance rules; read before editing `apps/worker/web/`.
- Before exploring `apps/`, `packages/` or `tools/`, read that directory's `README.md`; read a child README when entering its subtree. Load only the branch relevant to the task, not all READMEs up front.
- Read the relevant skill in `.agents/skills/` before starting matching work; do not rely on memory of it.
- Use [ai-native-architecture](.agents/skills/ai-native-architecture/SKILL.md) when choosing where feature logic belongs, changing state or cross-runtime boundaries, or reviewing architecture.
- Use [test-maintenance](.agents/skills/test-maintenance/SKILL.md) before adding, editing, or deleting tests, handling test failures, or designing verification (including in plans and subagent briefs).

## Canonical refs & worktrees

- `origin/main` is the integration branch and base for all work.
- `archive/*` branches are frozen historical refs. Do not build, merge or deploy from them.
- Use a short-lived task branch (`fix/*`, `feature/*`, `chore/*`); never commit directly to `main`.
- Tags are immutable release markers; never move or re-push an existing tag.
- Keep the primary checkout on `main` (fast-forward only) for integration and inspection, not task edits.
- Create task checkouts from refreshed `origin/main` under `<primary>/worktrees/<task>/`:
  `git fetch origin main && git worktree add --no-track -b <branch> worktrees/<task> origin/main`
- Do all edits and checks inside the task checkout. Do not create sibling checkouts or move existing ones without authorization. Read `AGENTS.local.md` from the primary checkout (first entry in `git worktree list`); never copy credentials into task checkouts.

## PR rules

- Integrate through a PR from the task branch; batch related code, tests, config and docs into one PR.
- Do not open a PR for docs, comments or small config alone; fold them into the next change.
- Any PR that changes frontend UI (`apps/worker/web/`) must attach screenshots covering affected desktop and mobile states in the PR description. For each existing view, state and viewport, combine matching screenshots into one labeled image (before on the left, after on the right) and embed that image directly. For a new view, attach the resulting screenshot alone. In CLI/automated workflows (where web drag-and-drop upload is unavailable), store screenshots under `pr-<number>/` on the single orphan `evidence` branch—never create per-PR `evidence/*` branches.
- Run `pnpm check` before opening a PR (and `pnpm check:migrate` when touching `tools/migrate/`, `apps/worker/migrations/`, or `packages/domain/`; CI also runs `pnpm check:migrate` automatically when those paths change). Running `pnpm e2e:local` locally before opening a PR is optional (use `--only <suite>` for fast targeted debugging or `--concurrency <N>` for sharded runs); CI `e2e` always runs the full suite as a required PR check.
- Enqueue every reviewed PR head through the [protected main queue](docs/operations/deployment-safety.md#main-merge-queue) (including Dependabot); never bypass the queue or fall back to direct merge. Stack independent PRs in the queue without waiting or rebasing onto `main`, and you may use GitHub `Merge when ready` (`expectedHeadOid`) on reviewed, head-frozen, independent single-owner PRs (disable before pushing again; keep it off for Dependabot, shared, or order-dependent PRs). Delete task branches after merge.

## Repository boundaries

- `apps/worker/` is the only backend (including its Static Assets Web build); `apps/tavern-client/` is the SillyTavern client bundle.
- `packages/contracts/` owns shared schemas/types; `packages/domain/` owns pure rules; `packages/content/` owns checker and content auditing.
- `tools/` owns checks, migrations, local E2E and backup verification; do not duplicate tool logic in ad-hoc scripts.
- `<primary>/worktrees/workshop-legacy` is read-only reference; never edit or build it from this repository.
- Generated output (`.wrangler/`, `apps/worker/build/`, `apps/worker/web/dist/`, `apps/tavern-client/dist/`, `packages/content/dist/`, `data_backup/`) is excluded from Git and never edited by hand.
- Do not reintroduce deleted legacy entry points (`cloudflare/`, old `src/`, `util/`, old `config/`, `test-dist/` or the old webpack chain).

## Local Python tooling

- Never install Python packages into system, user-site or ambient Python; never use bare `pip`, `%pip` or auto-installers.
- Manage local Python dependencies exclusively via `uv` in `.local/python/.venv` with `UV_CACHE_DIR=.local/python/cache` (`uv pip install --python .local/python/.venv/bin/python`). Never fall back to ambient Python if `uv` is unavailable.
- Keep all local Python environments, caches and manifests under Git-ignored `.local/python/`.

## Build and verification

- `pnpm build` — build Worker Static Assets (`apps/worker/web/dist/`).
- `pnpm test:fast` — Node-only Web logic, session and batch checks. See [test selection](apps/worker/README.md#verification) for Worker and browser coverage.
- `pnpm check:static` — fast local static gate (workspace, architecture, data-boundary, knip unused/cycles, Biome CI). Use during iteration; do not stack redundant full runs.
- `pnpm check` — full PR gate (`check:static`, workspace typechecks & tests, D1 schema, backup/tool tests, Wrangler dry-run, bundle budget, compat check).
- `pnpm check:migrate` — Python legacy-migration test suite (`tools/migrate/test-*.py`); run locally when modifying `tools/migrate/`, `apps/worker/migrations/`, or `packages/domain/` (CI runs it automatically when those paths change).
- `pnpm e2e:local` — real workerd with local D1/R2 HTTP + browser E2E (supports `--list`, `--only <suite[,suite...]>`, and `--concurrency <N>` for isolated parallel shards).

Report exact commands run, results, and untested layers. Typecheck != runtime, build != deployment, local test != live Cloudflare or SillyTavern host.

## Documentation, task state & privacy

- Follow [docs/AGENTS.md](docs/AGENTS.md) and [.agents/AGENTS.md](.agents/AGENTS.md) for document homes; give every durable fact one authoritative home and link elsewhere.
- Task-local progress, journals, handoffs and temporary evidence belong in Git-ignored `.local/tasks/<task-name>/` (create only when non-empty). Raw DB/object backups and private migration datasets belong in Git-ignored `data_backup/`.
- Restrict private task/backup directories to `0700` and files to `0600`. Never copy credentials into task records or docs.
- When a process or organization rule changes, update its owning artifact (`AGENTS.md`, `docs/AGENTS.md`, a skill, or an Agent Note) in the same change.

## Single sources of truth

- Worker endpoints and bindings: `apps/worker/wrangler.jsonc`.
- Client version and distribution paths: `apps/tavern-client/`.
- Empty-DB schema baseline: `apps/worker/migrations/0001_initial.sql` (frozen). Add ordered incremental migrations (`0002_*.sql` onward) without rewriting files already merged to `main` or applied to production. Keep all schema changes for a single PR in one migration file, and wait until PR checks (`check` + `e2e`) are green before applying it to staging/production D1 so a PR does not split into follow-up migration files; with explicit authorization apply pending migrations to staging and `workshop-prod` D1 (never replay `0001_initial.sql`) and verify parity with `verify-release-schema.py`; see [docs/operations/deployment-safety.md](docs/operations/deployment-safety.md).
- Taxonomy, content policy and runtime limits: `packages/domain/src/`; recommendation selection: `packages/domain/src/recommendation.ts`; editable traffic distribution: `apps/worker/src/recommendation-traffic-config.ts`.
- Product and creator-facing wording: plain everyday Chinese, with no internal field or implementation names in the UI.
- Site changelog (player & creator-facing release notes): `apps/worker/web/src/features/policy/siteChangelog.ts`.

## Deployment

Git history and Cloudflare runtime are separate states. Full runbook: [docs/operations/deployment-safety.md](docs/operations/deployment-safety.md).

- Never commit credentials, tokens or D1/R2 dumps; secrets go through `wrangler secret put`.
- Never hand-edit production D1; schema changes require a locally verified ordered incremental migration (`0002_*.sql` onward, never rewriting applied files or replaying `0001_initial.sql`), applied with explicit authorization to staging and `workshop-prod` D1 and confirmed with `verify-release-schema.py`.
- Record the exact commit SHA before deploying and verify the resulting Worker version afterwards; never treat a push or local deploy log as proof of live state.
- Staging deploys only from `main`; production deploys only from a `v*` tag with one required reviewer, explicit authorization and a verified rollback target.
- Before cutting a production `v*` tag for any release with user-visible changes, update `apps/worker/web/src/features/policy/siteChangelog.ts` with the corresponding version entry and land it to `main` (and through staging) first; never tag production without the user-facing release notes when user-visible changes are included.

## Session closeout

Report the branch, created commit SHAs, what was pushed where, whether `origin/main` contains the change, and any intentional leftovers.
