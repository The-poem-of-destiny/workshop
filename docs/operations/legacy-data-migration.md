# Legacy data migration

Two local source paths share the `tools/migrate/offline.py` CLI. The original **legacy backup** path prepares a full available snapshot with explicit omissions; it does not upgrade an existing stage or fabricate missing submission/review/check history, old privileges or login credentials. The **current-snapshot taxonomy** path copies an existing stage's business rows into the final schema, retaining additions made since the legacy import. Never replace the latter with a fresh transformation of the older legacy backup. The immutable source remains the authority. This runbook does not authorize remote reads/writes, object uploads, binding changes or production cutover.

## Review classifications locally

Use a frozen local SQL dump or standalone SQLite backup, not a live database with WAL/SHM/journal sidecars. Keep the original bytes unchanged. A later snapshot requires a new review and candidate; a review cannot authorize changes made after its snapshot. Generated artifacts contain private titles, descriptions, tags, removed fields and account/history data. Keep them in the original project's ignored `.local/` directory with directories `0700` and files `0600`. Review/output files and candidate directories must not already exist.

Run the commands below from the root of the source checkout whose tools/schema you intend to use, including when that checkout is a worktree. Set `ROOT` to the absolute original-project root that owns the approved Python environment and private artifacts, not to the worktree. Use that interpreter explicitly; do not assume a worktree has its own `.local/python/`. Ordinary CLI paths are relative to the command's working directory, not the script or review file. These examples use absolute data/output paths to avoid ambiguity:

```sh
ROOT=/absolute/path/to/original-project-root
PYTHON="$ROOT/.local/python/.venv/bin/python"
```

`taxonomy prepare-review` creates a source-fingerprint-pinned JSON decision file for every source version (or every legacy source project). Choose `--source-kind current`, `legacy` or `preview` to match the source, not the desired output. **Every generated record starts with `reviewed: false` and `tagsAcknowledged: false`**, including direct mappings, already-canonical current records and records whose `required` list is empty. Suggestions are not approval; all records remain unresolved until both flags are explicitly approved. Edit only these per-record fields; retain record order, row hashes, source/context/tag evidence and top-level accounting unchanged:

- `projectType`: exactly one of 系统核心, 角色, 世界与事件, 玩法机制, 美化与优化, 开局设定. Old 角色/系统/系统核心/事件/玩法 have prefilled suggestions (系统 becomes 系统核心, 事件 becomes 世界与事件, 玩法 becomes 玩法机制), not automatic approval, and reviewed overrides are allowed. Old 扩展, unknown values, obsolete subtype values and old `project_types` require an explicit reviewed choice. Titles/descriptions are context, not a classification heuristic; previous trial labels are not authority.
- `includedTypes`: optional unique secondary categories from the same list, excluding 系统核心 and the chosen primary. Preserve intended secondary categories through reviewed mapping; do not infer personal facets/tags as categories.
- `reviewed` and `tagsAcknowledged`: explicitly set **both** to `true` for each record, only after resolving its required decisions and reviewing the source tag accounting. Leaving either flag false is rejected even when no classification or tag change is needed.
- `targetTags` and `tagChangeReason`: preserve valid source tags by default. If the target list changes, supply an explicit nonblank reason. Target tags must be unique, nonempty strings of **1–100 Unicode code points** each, with at most 20 values. API input uses JavaScript `trim()` normalization; persisted and reviewed tags must already be canonical, and the migration does not silently trim them. Boundary tabs or BOMs are noncanonical; U+0085 and U+0000 are retained and count toward the length limit. Acknowledgment alone cannot accept blank, duplicate, overlong or oversized tags. Original values remain in the private pinned review; the tool never silently truncates them. Invalid/unreadable tag data fails closed rather than becoming an empty list.

A duplicate within one original legacy array (`tags`, `custom_tags` or an individual facet-group array) requires an explicit valid `targetTags` replacement **and** a nonblank `tagChangeReason`, even when the replacement equals the merged unique list. The generated replacement is unresolved until supplied; acknowledgment alone is insufficient. The same tag appearing in separate source fields/groups is legitimate overlap and is merged in order without requiring a repair reason solely for that overlap.

Unresolved, missing, duplicated, reordered, stale or altered evidence is rejected. Keep the edited review with the candidate and original source; do not put private decision files or snapshots in Git. Only the agreed historical `author_note` field may be removed alongside obsolete taxonomy fields; descriptions and installation requirements are preserved. Exact removed values are accounted for privately in `removedFields`.

## Upgrade a current-stage snapshot locally

Use this path for an already-imported stage, including new projects, revisions, interactions and history. Set `SOURCE` to the fresh frozen local backup; `.sql` and standalone SQLite inputs are supported. Keep the reviewed candidate beside its source evidence under the original-root task directory. If the snapshot retains published imported revisions with independently accepted content omissions, use the [qualified legacy-provenance commands below](#preserve-verified-legacy-content-exceptions) instead of the plain build/verify commands:

```sh
umask 077
TASK="$ROOT/.local/tasks/taxonomy-migration"
SOURCE=/absolute/path/to/frozen-current.sqlite
mkdir -p "$TASK"
"$PYTHON" tools/migrate/offline.py taxonomy prepare-review \
  --source "$SOURCE" --source-kind current \
  --output "$TASK/review.json"
# Edit review.json using the decision rules above before continuing.
"$PYTHON" tools/migrate/offline.py taxonomy build \
  --source "$SOURCE" --review "$TASK/review.json" \
  --migrations apps/worker/migrations --output "$TASK/candidate"
"$PYTHON" tools/migrate/offline.py taxonomy verify \
  --source "$SOURCE" --review "$TASK/review.json" \
  --migrations apps/worker/migrations --candidate "$TASK/candidate" \
  --report "$TASK/verification.json"
```

Build creates `expected.sqlite`, a `candidate.json` seal with format `workshop-taxonomy-candidate-v2`, and an exact private `review.json` copy. It always reports `verified: false`; building is not acceptance. It writes only a new candidate, never the source. Every logical source business row/field is preserved except explicitly reviewed taxonomy/tags and accounted obsolete fields; unknown source tables or columns fail rather than disappearing. Version/publication/working pointers, descriptions, requirements, assets and object references, accounts/sessions, interactions, reviews, audit and recommendation history remain intact. Copying suspends application triggers to avoid fabricating counter/history changes, then restores the canonical schema and rebuilds only derived search/internal bookkeeping.

Run the independent `verify` command against the original source and edited review after building; acceptance requires its `ok: true` result. It compares non-taxonomy field values and row multiplicities, reviewed taxonomy/tags, canonical schema/search, foreign keys, application integrity and stored-row bounds, and verifies pinned source/review/migration/helper inputs. A changed username or history value is a failure even when counts still match. The report contains counts and hashes rather than private source values. Changes to sealed utilities or inputs require a fresh candidate-v2 build, not edited seals or reuse of an older-format candidate. Source and candidate SQLite files are read immutably; search checks use an in-memory copy.

These taxonomy commands are local only and produce no remotely executable import plan or binding cutover. Without legacy provenance they preserve object references without accessing object bytes; with provenance they additionally validate the supplied original local backup bytes as described below. Neither path proves remote R2 availability or byte completeness. Do not pass this candidate directory to `staging advance`. Object availability, actual application behavior and a separately authorized deployment/cutover procedure remain independent gates. Keep admission/writers and the final snapshot/cutover boundary under operator control so later stage additions cannot be overwritten.

`apps/worker/migrations/0001_initial.sql` is the current pre-launch **empty-database baseline**, not an in-place upgrade for an existing database. The tools replay it only into a new local candidate. Never apply it directly to an existing staging/production database; a verified candidate does not authorize deployment or bypass the [deployment safety gates](deployment-safety.md).

### Map legacy personal notes to published versions

The canonical schema stores personal experience notes in `project_experience_notes`, keyed by `(user_id, project_version_id)`. Both offline paths map legacy `project_ratings` rows directly into `project_experience_notes` using the project's `published_version_id` (preserving rating, comment and creation/update timestamps); ratings on projects without a `published_version_id` are accounted as omitted in legacy transforms and skipped in current-snapshot transforms. Existing `project_experience_notes` rows in a newer snapshot are copied directly. No old score becomes a recommendation.

Mixed `project_ratings` and `project_experience_notes` source tables are ambiguous and rejected, even if one is empty. Unknown source fields still fail closed. The legacy path also blocks notes whose project/user cannot be retained or whose root-project mapping would collapse multiple records to the same person/project; it does not silently discard one to resolve the conflict. Resolve such evidence explicitly before another candidate attempt. Independent reconciliation verifies the mapped payload and `project_version_id` against the source; this adapter behavior is not authorization to inspect or migrate a real database.

### Preserve verified legacy content exceptions

Some current snapshots retain an imported published revision whose content index was legitimately unavailable: original duplicate entry keys, or invalid content omitted from a private project. Such a revision is not automatically accepted because it has a legacy-looking ID or an omission in a JSON file. Supply independently verifiable provenance for each contributing original import with **`--legacy-provenance PREPARATION SOURCE_SQL MANIFEST`** on both `taxonomy build` and `taxonomy verify`. Each occurrence takes exactly three paths: its preparation file containing explicitly approved legacy decisions, its original legacy **SQL dump** (not the current SQLite snapshot), and its backup manifest. Keep the manifest's original local `r2/<bucket>/<key>` mirror available, including rejected/omitted content bytes.

Repeat the complete option for multiple imports; do not combine a preparation, SQL dump and manifest from different backups. For example, after preparing the current-source review above, the following uses two original imports. For a single import omit the second complete option from both commands:

```sh
PREPARATION_A=/absolute/path/to/first-import/preparation.json
BACKUP_A=/absolute/path/to/first-backup
PREPARATION_B=/absolute/path/to/second-import/preparation.json
BACKUP_B=/absolute/path/to/second-backup
"$PYTHON" tools/migrate/offline.py taxonomy build \
  --source "$SOURCE" --review "$TASK/review.json" \
  --migrations apps/worker/migrations --output "$TASK/candidate-with-provenance" \
  --legacy-provenance "$PREPARATION_A" "$BACKUP_A/d1/creative_workshop.sql" "$BACKUP_A/manifest.json" \
  --legacy-provenance "$PREPARATION_B" "$BACKUP_B/d1/creative_workshop.sql" "$BACKUP_B/manifest.json"
"$PYTHON" tools/migrate/offline.py taxonomy verify \
  --source "$SOURCE" --review "$TASK/review.json" \
  --migrations apps/worker/migrations --candidate "$TASK/candidate-with-provenance" \
  --legacy-provenance "$PREPARATION_A" "$BACKUP_A/d1/creative_workshop.sql" "$BACKUP_A/manifest.json" \
  --legacy-provenance "$PREPARATION_B" "$BACKUP_B/d1/creative_workshop.sql" "$BACKUP_B/manifest.json" \
  --report "$TASK/verification-with-provenance.json"
```

Build and separate verification each run the existing independent legacy source reconciliation and canonical application validation. They check the original SQL, approved source decisions, manifest and actual local content bytes; an asserted omission flag or mutually consistent preparation/current rows are not evidence of original metadata. Candidate-v2 pins these inputs, local backup files (including omitted objects), migrations and interpretation utilities. Pins bind bytes, not their source claims: a fresh preparation hash does not replace independent reconstruction from the original evidence. Pass the same complete set to verification; reordering complete triples is allowed, but duplicate original sources and conflicting provenance are rejected. Changed inputs or utilities require a fresh candidate, never an edited seal. Provenance inputs must be closed snapshots without WAL/SHM/journal sidecars; missing or corrupt local backup bytes fail closed.

Source reconciliation reconstructs **every canonical revision and asset column** independently of the preparation: deterministic IDs and associations, root-first numbering of the selected working/published revisions, original creators/timestamps and revision metadata, asset keys/hashes/sizes, content indexes/counts/manifest hashes, and the canonical null `schema_version`. Asset MIME comes from the original manifest's `http_metadata.contentType`, falling back to `application/json` for World Book/Regex or `application/octet-stream` for covers. Expected and prepared rows are materialized through the actual canonical schema and compared by stored values, SQLite types and multiplicities. This preserves real affinities, omitted defaults and nullable values; explicit NULL is not an omitted default and cannot bypass `NOT NULL`. A canonical revision or asset column without an independent source mapping fails closed **before** exception qualification.

An exception qualifies only for the exact original **currently published revision**: all canonical non-taxonomy revision values must match, as must the project identity, author, creation time, publication pointer/timestamps and the complete set of that revision's asset rows, including their types and metadata. Reviewed primary/included categories and tags may change; this is not permission to change revision prose or asset identity. Invalid-content omissions additionally require the original and current project both to remain private. Only the independently derived, qualified omission is supplied to application integrity. The inherited revision retains its null index/manifest and zero content counts; no index, content or readiness evidence is fabricated. An unrelated incomplete published revision still fails.

Provenance reconciliation can accept a storage-equivalent preparation only when the canonical schema produces the same values and types. This does not relax the legacy multiday planner's stricter reconciliation against the supplied raw preparation values. Keep the actual transformer-produced preparation unchanged for the original-backup `prepare`/planning workflow; do not substitute a normalized or storage-equivalent variant as planner input.

Provenance qualifies an inherited exception; it is **not** an old snapshot to restore over current data. Later working versions, current-only rows, counters, row versions, interactions and history remain copied from the current source and independently compared. Missing, wrong, stale, forged or conflicting evidence rejects the build before its output directory is created, or rejects verification of an existing candidate. Taxonomy input/integrity failures exit `1` with `{"ok":false,"error":"unresolved_stale_or_invalid_taxonomy_inputs"}`; an incomplete three-path CLI option is an argument-usage error (exit `2`). The verification report lists `acceptedImportedExceptions`, `legacySources` and `legacyProvenanceSha256`; those fields do not constitute remote R2 completeness or online-cutover evidence.

## Prepare an original legacy backup locally

Keep the backup manifest beside the original `r2/<bucket>/<key>` mirror. Set `BACKUP` to that backup's absolute directory and place generated artifacts under the original project's `.local/tasks/multiday-staging-migration/`. Select the actual SQL dump and manifest, not a sample export. First create and edit a `legacy` review; the existing `prepare` command requires `--review`. Neither the preparation file nor output plan directory may exist yet.

For a new remote D1 snapshot, use [Cloudflare's native D1 export](https://developers.cloudflare.com/d1/best-practices/import-export-data/#export-an-existing-d1-database). Export business data only; rebuild FTS and other derived structures in the target. Native export can block requests while it runs, and Cloudflare documents a limitation on databases with virtual tables. Do not assume `--table` bypasses that limitation. If necessary, use an isolated copy where derived structures can be removed; if no supported path is available, stop. Never remove live source indexes or substitute paginated `SELECT` dumps. For preload and offline preparation, reuse an already verified local snapshot.

```sh
umask 077
BACKUP=/absolute/path/to/legacy-backup
LEGACY_TASK="$ROOT/.local/tasks/multiday-staging-migration"
mkdir -p "$LEGACY_TASK"
"$PYTHON" tools/migrate/offline.py taxonomy prepare-review \
  --source "$BACKUP/d1/creative_workshop.sql" --source-kind legacy \
  --output "$LEGACY_TASK/taxonomy-review.json"
# Edit taxonomy-review.json using the decision rules above before continuing.
"$PYTHON" tools/migrate/offline.py prepare \
  --source "$BACKUP/d1/creative_workshop.sql" --manifest "$BACKUP/manifest.json" \
  --review "$LEGACY_TASK/taxonomy-review.json" --migrations apps/worker/migrations \
  --preparation "$LEGACY_TASK/preparation.json" --output "$LEGACY_TASK/plan"
```

The command transforms available legacy records with the reviewed classifications/tags, verifies referenced source object bytes and hashes, independently reconciles raw source against candidate rows and exclusions, validates schema and application integrity, and creates sealed bounded SQL batches, an expected SQLite snapshot and source-check evidence. It embeds the pinned review in preparation and fails closed on unresolved/stale decisions, diagnostics, mismatches or changed inputs. Review `source-check.json`, preparation omissions, inventory and plan before any import. A published revision with invalid omitted content is accepted only for a private project under the narrowly verified incomplete-content exception; duplicate-key content has its own independently verified exception. Source site settings are imported, not silently replaced by staging settings. This legacy reconstruction retains its documented omissions; it must not be used to discard current-stage additions.

## Disposable local catalogue preview

[`tools/dev/load-legacy-fixture.mts`](../../tools/dev/load-legacy-fixture.mts) loads selected published catalogue fixtures, not a full migration candidate. Its source has `projects` and `project_revisions`, so create a separate `preview` review for the exact `legacyDbPath` SQLite file:

```sh
umask 077
PREVIEW_TASK="$ROOT/.local/legacy-preview"
LEGACY_DB=/absolute/path/to/legacy.sqlite
mkdir -p "$PREVIEW_TASK"
"$PYTHON" tools/migrate/offline.py taxonomy prepare-review \
  --source "$LEGACY_DB" --source-kind preview \
  --output "$PREVIEW_TASK/taxonomy-review.json"
# Edit the review; create the ignored local configuration using the example.
# Initialize the disposable preview first, then stop it before importing.
node --experimental-strip-types tools/dev/load-legacy-fixture.mts
```

Use [`load-legacy-fixture.config.example.json`](../../tools/dev/load-legacy-fixture.config.example.json) for `tools/dev/load-legacy-fixture.local.json` (or pass a private config path as the loader's argument). The loader resolves a relative config argument and **every configured path against the source checkout root containing the loader**, not the shell's working directory or the config file's directory. This includes `pythonPath`, `taxonomyReviewPath` and all source/preview D1/R2 paths. The example's `.local/` paths therefore refer to that checkout; when using a worktree, replace them with absolute original-root paths. Set `pythonPath` to the absolute value of `$PYTHON`, `taxonomyReviewPath` to `$PREVIEW_TASK/taxonomy-review.json`, and `legacyDbPath` to the exact `$LEGACY_DB` reviewed above, substituting the values in JSON (the loader does not expand shell variables). Keep the remaining paths and numeric limits explicit.

Initialize the disposable preview, then stop it before importing. The documented raw-Node invocation uses the Python resolver as its single taxonomy/tag validation authority and needs no contracts-package build or alternate TypeScript runtime. Every preview review record requires explicit `reviewed: true` and `tagsAcknowledged: true`; the loader resolves those decisions before opening its target. Unresolved or stale input fails without a taxonomy fallback, and unknown classes are not guessed as 世界与事件. It replaces matching local projects and copies selected published content/covers directly into local preview storage. This is neither complete current-row/history preservation nor acceptance of a complete migration candidate or remote R2 object bytes.

## Offline verification scope

Complete current-snapshot verification accounts for **23 business tables + 2 public replica tables + 3 derived search tables** in the canonical baseline, including versioned personal notes, collections and OAuth/session tables. It independently compares typed row values and multiplicities, non-taxonomy fields, working/publication pointers, current-stage additions, accounts/history and object references, alongside canonical schema, foreign keys, integrity and search projections. SQLite and SQL-dump sources have the same explicit-both-flags review/build/separate-verify requirements. Unreviewed or stale decisions, unknown schema/fields and candidate corruption fail closed; invalid or duplicate legacy tags require the explicit repairs above. Imported content exceptions additionally require the qualified source-pinned provenance above; they do not waive general publication readiness.

Synthetic local verification establishes those offline behaviors, not correctness of an unexamined real snapshot. Keep private source/review/candidate evidence outside Git. Neither this verification nor a successful selected-fixture preview import proves remote R2 object availability/bytes, a live-stage migration, deployment or authorized cutover.

## Public images from the paired snapshot

Supply either `--candidate-verification <verification.json>` (produced by `taxonomy verify` against the downloaded D1 export) or `--sealed-plan <plan.json>` (from an original-backup `offline.py prepare` plan; mutually exclusive with `--candidate-verification`). The public-image planner matches the pinned source export's digest to exactly one D1 entry in the R2 mirror manifest. It selects the current public covers and gallery slots, never private originals or client downloads.

```bash
common=(--candidate "$TASK/candidate/expected.sqlite"
        --candidate-verification "$TASK/verification.json"
        --backup "$BACKUP" --migrations apps/worker/migrations
        --plan "$TASK/public-image-plan.json")
"$PYTHON" tools/migrate/offline.py public-images prepare "${common[@]}" \
  --source-private-bucket "$PRIVATE_BUCKET" \
  --target-public-bucket "$PUBLIC_BUCKET" --target-account-id "$TARGET_ACCOUNT"
"$PYTHON" tools/migrate/offline.py public-images upload "${common[@]}" --confirm-public-target
"$PYTHON" tools/migrate/offline.py public-images finalize "${common[@]}" \
  --confirm-public-target --output "$TASK/ready.sqlite" \
  --replicas-sql "$TASK/replicas.sql"
```

Only `prepare` is offline. `--replicas-sql <path>` on `finalize` is optional and writes a private SQL file containing the verified `ready` replica rows for `offline.py preload replicas`. In a two-stage cutover, pass `--prior-plan <phase1-plan-or-ready-sqlite>` to `public-images prepare` so unchanged `(kind, logical_id, sourceKey, bytes, sha256, contentType)` entries reuse their existing `targetKey` rather than minting new keys, then withdraw replaced or revoked public R2 objects after applying the D1 delta via `"$PYTHON" tools/migrate/offline.py public-images withdraw --withdrawals "$TASK/delta/delta-withdrawals.json" --plan "$TASK/public-image-plan.json" --confirm-public-target` (supplying either `--plan <plan.json>` or explicit `--target-public-bucket <name> --target-account-id <id>`, or directly `node tools/migrate/full-r2.mjs public-withdraw [withdrawals-file] [--public-bucket <name>] [--account <id>]`, which reads stdin when `withdrawals-file` is omitted). For authorized uploads, withdrawals and read-back, use curl 7.84+; `R2_TRANSFER_CONCURRENCY` bounds parallel R2 workers (1–16, default 1, and enables bounded transient curl retries when set). Preserve the plan: interrupted uploads can leave unreferenced objects, and rerunning against the same plan verifies existing objects and copies only missing ones. The final SQLite file contains the verified replica references; private R2 restore, D1 import and traffic cutover remain separate.

## Credential lookup and authorized staging candidate

Separate explicit authorization is required before any remote operation. None of the migration tools auto-read `.env`; credentials must be explicitly passed in the process environment:

- `offline.py staging` (`multiday-staging.py` / `full-d1-import.py`) requires `CLOUDFLARE_ACCOUNT_ID` and dedicated staging-scoped `STAGING_IMPORT_TOKEN` (no `CLOUDFLARE_API_TOKEN` fallback).
- `offline.py preload` (`bound_preload.py`) requires `CLOUDFLARE_ACCOUNT_ID` and checks `STAGING_IMPORT_TOKEN`, then `PRODUCTION_IMPORT_TOKEN`, then `CLOUDFLARE_API_TOKEN` in the environment.
- `full-r2.mjs` (`offline.py objects` and `offline.py public-images`) checks dedicated bucket-scoped S3 credentials first (`PUBLIC_IMAGE_IMPORT_R2_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` for public image buckets, `PRODUCTION_IMPORT_R2_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` for `workshop-client-prod`, `STAGING_IMPORT_R2_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` for `workshop-client-staging`), and falls back to deriving S3 credentials from `CLOUDFLARE_API_TOKEN` in the environment when the dedicated pair is unset.

`offline.py objects` defaults `--bucket` to `workshop-client-staging` and accepts `--bucket <workshop-client-staging|workshop-client-prod>` (`R2_TRANSFER_CONCURRENCY` 1–16, default 1). Verify the account and target bucket before invoking commands. Object upload uses conditional creation, verifies size and SHA-256 before and after transfer, and fails on conflicting existing objects; rerunning is safe for matching objects. `check` is local only.

```sh
"$PYTHON" tools/migrate/offline.py objects check --backup "$BACKUP" --preparation "$LEGACY_TASK/plan/preparation.json"
"$PYTHON" tools/migrate/offline.py objects upload --backup "$BACKUP" --preparation "$LEGACY_TASK/plan/preparation.json" --bucket workshop-client-staging
"$PYTHON" tools/migrate/offline.py objects verify --backup "$BACKUP" --preparation "$LEGACY_TASK/plan/preparation.json" --bucket workshop-client-staging
"$PYTHON" tools/migrate/offline.py staging advance --plan "$LEGACY_TASK/plan/plan.json" --state-dir "$LEGACY_TASK/state" --confirm-staging
"$PYTHON" tools/migrate/offline.py staging status --plan "$LEGACY_TASK/plan/plan.json" --state-dir "$LEGACY_TASK/state"
```

Advance operates on a new plan-named candidate database, never the active staging database. The private state directory stores account identity, candidate identity, budget reservations, import receipts and bookmarks. Preserve it and the sealed plan unchanged across restarts. Each invocation advances at most ten batches by default (`--max-batches` accepts 1–100). Exit 75 means more work or an account-budget wait; resume with the same command and state. `watch` waits and resumes automatically. An ambiguous ingestion is never blindly resubmitted: only a saved bookmark can be polled; preserve evidence and investigate unresolved or failed states rather than deleting receipts or restarting. Do not share account budget with uncontrolled writers during an import.

For a new plan on the same account, carry every known prior migration ledger before its first write, including abandoned candidates and unresolved reservations. Supply each independent prior state exactly once when creating the new state; omit `--prior-state` on all later invocations:

```sh
"$PYTHON" tools/migrate/offline.py staging advance --plan "$LEGACY_TASK/plan/plan.json" --state-dir "$LEGACY_TASK/state" --prior-state /absolute/path/to/prior/staging-state --confirm-staging
```

Repeat `--prior-state` for independent histories. If a prior state already carries another, supply only the descendant; overlapping provenance is rejected. The initialized receipt records source paths, plan identities and receipt hashes; the source account and ledger must be verifiable. Do not run prior and new candidates concurrently or modify prior journals after carrying them: this is a snapshot, not an account-wide lock. Missing, unknown or external writers cannot be inferred from delayed analytics. Unknown reservations remain charged. If an actual import receipt exceeds its reservation, the full actual charge is recorded and execution fails before further writes; investigate rather than replaying.

### Actual-use daily budget

The admission target is the account's D1 Free allowance: 100,000 written rows and 5,000,000 read rows per UTC day, not an additional 50,000-row migration allowance or 70,000-row account cap. These are the [published D1 pricing limits](https://developers.cloudflare.com/d1/platform/pricing/); they do not prove this account's subscription tier. No paid overage is authorized. Complete atomic batches may leave unused capacity; do not manufacture writes to consume it.

For ordinary inserts, estimate the row plus affected indexes rather than multiplying by a speculative B-tree factor. Successful authoritative import receipts calibrate reservations by phase and data-row count, with 25% headroom and a minimum reservation. Unobserved FTS, schema and chunk operations retain a conservative fallback until suitable observations exist. Estimates are admission forecasts, not guaranteed billing bounds. Keep the actual write count and reservation in the durable journal; missing accounting or an overrun stops further writes.

Account accounting combines a persisted day's observed baseline with the larger of subsequent observed account growth and locally charged migration writes, avoiding wholesale double-counting of receipts already visible in analytics. Legacy ledgers without a baseline are adopted conservatively. Delayed analytics cannot reveal concurrent external writes immediately: stop uncontrolled writers and preserve unknown reservations. Refresh account analytics before each admission. A reset does not refund an operation whose execution day is uncertain.

### Continuing a sealed plan after a policy correction

Do not regenerate SQL, recreate the candidate or replay completed batches to change admission algorithms. With no pending operation or failed state, explicitly adopt the corrected executor:

```sh
"$PYTHON" tools/migrate/offline.py staging adopt --plan "$LEGACY_TASK/plan/plan.json" --state-dir "$LEGACY_TASK/state" --confirm-staging
```

Adoption preserves the original plan bytes and candidate. It verifies the original utility files still match their seals, allows changes only to the planner/executor/budget policy utilities, and pins the replacement utilities, immutable SQL/data inputs, checkpoint receipt and completed receipt hashes. Resume from the corrected checkout with the same plan and state; retain the original checkout needed to validate the old seals. Changed SQL, missing completion evidence, a changed authorized utility or an unresolved operation fails closed. Receipt-derived phase costs are persisted and checked again on each continuation. Adoption is a local authorization record, not a database mutation or an assertion that partially imported data has passed final reconciliation.

After all batches, the executor snapshots the actual candidate, independently reconciles source and target rows, compares schema and search indexes and writes verification evidence. Repeat explicitly if necessary:

```sh
"$PYTHON" tools/migrate/offline.py staging verify --plan "$LEGACY_TASK/plan/plan.json" --state-dir "$LEGACY_TASK/state" --confirm-staging
```

A verified candidate is not automatically activated. Independently verify R2, application behavior, access controls and the operational cutover and rollback plan before any separately authorized binding change. The old public-sample importer and legacy SQL-to-JSON sample exporter are retired and are not acceptance paths.

Once staging serves that snapshot, run `"$PYTHON" tools/migrate/offline.py control smoke --preparation "$LEGACY_TASK/plan/preparation.json"` for anonymous read, rejection and asset checks. This uses no operator token and does not stop or detect concurrent writes. Investigate snapshot differences before acceptance. [Online image backfill](deployment-safety.md#staging-public-image-backfill) is a separate authenticated operation.

## Production preparation and acceptance gates

`offline.py staging` remains staging-only; never rename a staging token, bypass target checks or substitute a production database ID to reuse it. Separately authorized preload into an empty target database uses `offline.py preload {advance,status,verify,replicas}` with explicit `--plan`, `--state-dir`, `--database-id` and `--database-name` (`--max-batches` 1–300, default 150; `--daily-write-cap` 1000–100000, default 95000; `--confirm-target` is required for `advance`, `verify` and `replicas`, and omitted for `status`). On initialization (`next_batch == 0`), `verify_empty_bound_schema` expects the empty target D1 database to already be initialized with `0001_initial.sql` (matching the sealed plan schema with zero rows across business, replica and `project_search_tags` tables), captures a D1 Time Travel recovery bookmark, and advances from batch 1 with durable receipt/budget journals (including `replicas_unknown` resume via saved bookmarks) and post-import reconciliation before loading verified public replica rows (`preload replicas --replicas-sql <replicas.sql>`). For a two-stage cutover where legacy stayed writable after an initial preload, build a fresh validated candidate from the final frozen snapshot (reusing unchanged public image keys with `public-images prepare --prior-plan`), finalize the Phase-2 ready SQLite snapshot, and use `offline.py delta --from-sqlite <preloaded-ready.sqlite> --to-sqlite <final-ready.sqlite> --output <delta-dir>` to generate and self-verify bounded `<= 1 MB` SQL batches (`batches/*.sql` with `<= 64,000`-byte chunked statements, `delta.sql`, `delta.json` and `delta-withdrawals.json`) instead of wiping or re-importing the target database; after applying the D1 delta, delete withdrawn Phase-1 public R2 objects with `offline.py public-images withdraw` and verify `GET -> 404`.

Prepare authenticated acceptance access before the cutover. `SESSION_HASH_SECRET` HMAC-signs session verifiers; a plain-SHA fixture that works locally will not authenticate remotely. Use an authorized application login/session, not Cloudflare credentials or the maintenance password. Never rotate, remove or weaken the signing secret to make smoke checks pass. Public smoke alone is not authenticated acceptance.

When explicitly authorized, isolated synthetic identities can exercise application authorization without reading the signing secret or deploying an authentication bypass. Create fresh device-mode flows through the normal endpoint, retain their browser-binding cookies and device codes only in memory, and record exact fixture user/flow IDs privately before mutations. Authorize only those pending device flows for the allowlisted fixture identities through scoped management writes; redeem through the unchanged application endpoint so its existing secret signs normal sessions. Verify missing-binding and incorrect-device-code rejection, role boundaries, persisted writes and authenticated download bytes. Revoke sessions, remove only fixture-owned rows, verify database cleanup and confirm the old tokens return 401. Never rely on session expiry or change existing users' roles. Report this as synthetic authenticated workflow acceptance: it does not verify Discord OAuth, guild membership or Discord role checks, and it is not automatically authorized for production.

Before authorizing production writes:

1. Inventory Worker bindings and all writers. If the snapshot or cutover needs stable data, establish and verify [independent write isolation](deployment-safety.md#schema-evolution-and-production-cutover) before proceeding. The migration tools cannot enforce this.
2. Capture a current production source recovery point and retain the original R2 objects. Review planned exclusions. Do not reuse a staging checkpoint, candidate, maintenance password or stale snapshot for production. Pin the utility revision for a sealed import; this does not freeze `main` or routine releases.
3. Confirm the account's actual plan and current UTC-day usage. Ordinary index billing and FTS internal writes differ; use receipt-backed phase calibration, not a global bytes-to-writes multiplier. Account analytics lag, and the migration journal is not a lock on unrelated account writers. Preserve their usage in the budget and preserve unresolved charges.
4. Use a new, positively identified candidate and a private durable journal. Retrying transport must never mean replaying an unknown D1 ingest. Exit 75 alone does not identify quota exhaustion: inspect the phase, checkpoint and budget reason; a command batch bound can be continued immediately when admission still permits it.
5. Transfer objects with conditional creation and byte/SHA-256 verification. On interruption, resume matching objects instead of clearing the bucket again. Verify the entire final key set for both missing and unexpected objects; per-object success alone cannot detect extra objects. Bound transfer concurrency and diagnose direct versus proxy transport separately from application failures.
6. Compare the candidate schema, integrity, key counts, sampled records and referenced objects with the current source. Stop for unexplained mismatches. Verify actual permissions and public/private reads and download bytes on the real candidate. A full independent reconciliation or restore rehearsal is not required for the initial cutover.
7. Verify target bindings before switching. Follow the [cutover sequence](deployment-safety.md#schema-evolution-and-production-cutover) for revision and read acceptance, reopening writes, representative write verification and then restarting external writers. Keep the source and an explicit binding rollback path; do not reuse the destructive staging reset procedure.

Keep raw migration receipts, private snapshots, transport evidence and recovery records in the task's private runtime directory. Record portable invariants in tools and regression tests; never put credentials, private source data or machine-specific recovery state in this runbook.
