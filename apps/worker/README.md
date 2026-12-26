# Worker and Web

This application contains the backend and its React site. The Web build is served by the Worker's Static Assets configuration, not deployed as a separate application. The SillyTavern host runtime lives in [`../tavern-client/`](../tavern-client/README.md).

## Backend navigation

| Task | Entry points |
| --- | --- |
| Request dispatch, public-cache routing, scheduled work | [`src/index.ts`](src/index.ts), [`src/cache/public-cache.ts`](src/cache/public-cache.ts), [`src/cache/cache-policy.ts`](src/cache/cache-policy.ts), [`src/scheduler.ts`](src/scheduler.ts) |
| Maintenance admission, drain and storage guards | [`src/write-barrier.ts`](src/write-barrier.ts), [`src/data/storage-guard.ts`](src/data/storage-guard.ts); operator procedure in the [deployment safety runbook](../../docs/operations/deployment-safety.md#maintenance-barrier) |
| API composition, data orchestration and persistence | [`src/app.ts`](src/app.ts) mounts [`src/http/routes/`](src/http/routes/); handlers use [`src/data-client.ts`](src/data-client.ts) to reach [`src/data/`](src/data/) (`DataService` and `CachedReads`), which alone owns access to [`src/storage/`](src/storage/) |
| Content validation and submission processing | [`src/content-service.ts`](src/content-service.ts), [`src/content-checker.ts`](src/content-checker.ts), [`src/storage/content-reviews.ts`](src/storage/content-reviews.ts); checker implementation belongs to [`packages/content`](../../packages/content/) |
| Database structure and runtime bindings | Numbered SQL in [`migrations/`](migrations/); bindings and asset routing in [`wrangler.jsonc`](wrangler.jsonc), binding types in [`src/env.ts`](src/env.ts) |
| Client bundle distribution rather than host installation logic | [`src/http/routes/client-api.ts`](src/http/routes/client-api.ts) |
| Author submission token scope and self-updating AI Skill assets | [`src/http/submission-token.ts`](src/http/submission-token.ts), [`src/http/routes/agent-submission.ts`](src/http/routes/agent-submission.ts), [`agent-submission/`](agent-submission/) (`SKILL.md`, `submit.mjs`, `pack.mjs`, `refs/*.md`, `schemas/*.schema.json`) |

Shared request/response schemas belong to [`packages/contracts`](../../packages/contracts/), and reusable domain rules to [`packages/domain`](../../packages/domain/). Current HTTP behavior is documented in the [Worker API reference](../../docs/reference/worker-api.md); bindings, authentication configuration and caching are covered by the [runtime reference](../../docs/reference/runtime-configuration.md).

Backend layering is strictly one-way (`gateway/http` → `data-client` → `data` → `storage`, with shared request canonicalization and TTL policy in `src/cache/`). `check:data-boundary` restricts D1/R2 binding access to `src/data/` and `src/storage/`, and `check:architecture` forbids `data` from importing `http` or `data-client` and restricts `storage` from importing outer Worker modules (except type-only `data/contracts.ts`). See the [cache design](../../docs/reference/cache-design.md) for authorization and cache isolation.

## Non-obvious coupling & verification boundaries

- Public `GET` query/path handling spans [`src/cache/public-cache.ts`](src/cache/public-cache.ts) (`canonicalPublicRequest`), [`src/app.ts`](src/app.ts) (400 fallback routes), and [`src/data/public-projections.ts`](src/data/public-projections.ts); non-public read-only `GET` routes bypass `WriteBarrier` only when listed in [`src/http/helpers.ts`](src/http/helpers.ts).
- [`src/data/storage-guard.ts`](src/data/storage-guard.ts) classifies only single-statement `SELECT` queries as read-only; CTEs (`WITH ... SELECT`) acquire a write ticket and fail `503` while the maintenance barrier is closed.
- Worker tests (`vitest.config.ts`) bind `test/fixtures/web` rather than `web/dist/`, and [`src/data/cached-reads.ts`](src/data/cached-reads.ts) skips `caches.default` when `VERSION_METADATA.id` is empty; static boundary checks do not verify runtime barrier drain, cache keys, or CSP header rewrites against built assets.
- **Agent submission manifest maintenance** ([`src/http/routes/agent-submission.ts`](src/http/routes/agent-submission.ts) & [`agent-submission/`](agent-submission/)):
  - **Auto-computed (do not maintain by hand)**: every file/reference/schema `sha256` & `bytes`, `meta.json` taxonomy/limits/tokenPolicy/checker fields, and `checker` revision/hash from `@workshop/content/bundle-manifest` are computed directly at request time from the imported sources.
  - **Manually maintained (update together when changing behavior or baseline)**: bump `AGENT_SUBMISSION_SKILL_VERSION` (`YYYY-MM-DD.N`), `AGENT_SUBMISSION_UPDATED_AT`, and the matching version header/update-check text in [`agent-submission/SKILL.md`](agent-submission/SKILL.md) whenever `SKILL.md`, `submit.mjs`, `pack.mjs`, `refs/*.md`, or `schemas/*.schema.json` change meaningfully (keep `AGENT_SUBMISSION_SKILL_VERSION` and `SKILL.md` in lockstep; enforced by `test/author-submission-token.test.ts`). Update `CARD_COMPATIBILITY` (`version` and `hostBaseline`) and each affected reference's `updatedAt` when targeting a new base card or host baseline release.

## Web navigation

- Bootstrap, application shell and backend client: [`web/src/main.tsx`](web/src/main.tsx), [`web/src/App.tsx`](web/src/App.tsx), [`web/src/shell/`](web/src/shell/), [`web/src/api.ts`](web/src/api.ts), [`web/src/lib/api-client.ts`](web/src/lib/api-client.ts).
- Catalogue filtering and browsing: [`web/src/features/catalogue/`](web/src/features/catalogue/); project cards, detail, discovery, collections and authoring: [`web/src/features/projects/`](web/src/features/projects/).
- [Hide project](web/src/features/catalogue/useHideProject.ts) owns confirmation and cancels stale lookups on account changes. [Version lookup](web/src/features/catalogue/hideProject.ts) checks author results before moderator search. [Discovery presentation](web/src/features/projects/discoveryPresentation.ts) preserves the initial draw on refresh. [Tab navigation](web/src/components/ui/tabNavigation.ts) resolves keyboard movement without changing focus itself.
- Pure Web decisions: [catalogue filters](web/src/features/catalogue/taxonomyFilters.ts), [collection editing](web/src/features/projects/collectionEditor.ts), [project status and filtering](web/src/features/projects/projectList.ts), [project refresh](web/src/features/projects/projectRefresh.ts) and [regex file selection](web/src/features/projects/authoring/regexSelection.ts).
- [Project list lifecycle](web/src/features/projects/useProjectList.ts) owns editor selection, refresh and polling. [Draft asset selection](web/src/features/projects/authoring/useDraftAssetSelection.ts) owns file reads and cancellation guards.
- [Collection editing](web/src/features/projects/useCollectionManager.ts) coordinates writes and conflict recovery. [Membership rules](web/src/features/projects/collectionMembership.ts) reconcile pending changes with the latest list and capacity limits. [Source preview](web/src/features/projects/useProjectPreview.ts) scopes requests to session, publication and content kind. [ProjectMedia](web/src/features/projects/ProjectMedia.tsx) owns gallery selection and full-size preview via [ImageLightbox](web/src/components/ui/image-lightbox.tsx).
- [Project image formats and dimensions](../../packages/domain/src/image.ts) and [upload limits](../../packages/domain/src/limits.ts) are shared by Web and Worker. [Image preparation](web/src/features/projects/authoring/imageCompression.ts) owns the browser input limit, picker guidance and compression. The Worker independently verifies bytes, image headers and dimensions.
- [GallerySection](web/src/features/projects/authoring/GallerySection.tsx) tracks gallery reads by project and request. A failed read leaves the slots unknown and blocks edits until a fresh list arrives.
- [Editor state](web/src/features/projects/authoring/editorState.ts) determines available actions. [Editor navigation](web/src/features/projects/authoring/useEditorNavigation.ts) handles focus and scrolling.
- [Project installation state](web/src/features/installed/projectInstallState.ts) indexes host instances once per scan. Cards and detail views use the same lookup against the current publication. For matching copies, an update takes precedence over local changes, followed by incomplete scans. [Version matching](web/src/features/installed/version-match.ts) handles legacy labels.
- [Scan scope](web/src/features/installed/scanScope.ts) and [subscription selection](web/src/features/projects/subscriptionBatch.ts) define batch targets. [BatchResults](web/src/features/installed/BatchResults.tsx) signals cancellation and [batchTask](web/src/features/installed/batchTask.ts) keeps progress visible until the queue responds.
- Policy gate, FAQ and Discord link prompts: [`web/src/features/policy/`](web/src/features/policy/); account submission token dialog: [`web/src/features/account/`](web/src/features/account/).
- [Admin tools](web/src/features/admin/AdminTools.tsx) keep each tool mounted through its state hook. [Initial reads](web/src/features/admin/useAdminLoad.ts) run independently. Retry only the affected tool so other drafts, filters and cursors survive. Audit owns its filtered reads and pagination. [Project index](web/src/features/admin/useAdminProjects.ts) invalidates pending searches after confirmed writes. Delete recovery reuses the last successful filter and never repeats the deletion.
- Submission review workbench: [`web/src/features/review/`](web/src/features/review/); site, member, project, recommendation and audit administration: [`web/src/features/admin/`](web/src/features/admin/).
- Host connection and installation UI: [`web/src/features/installed/`](web/src/features/installed/). Its [message bridge](web/src/lib/install-bridge.ts) and [worldbook manager bridge](web/src/lib/worldbook-bridge.ts) share [`web/src/lib/host-transport.ts`](web/src/lib/host-transport.ts) to request operations from the [Tavern host runtime](../tavern-client/src/index.ts); host mutations do not run in the site itself.
- Local worldbook & regex viewer/toggle tabs (mounted lazily inside the `已安装` workspace alongside `工坊模组`): [`web/src/features/worldbook-manager/`](web/src/features/worldbook-manager/) (pure tree/filter/conflict state in [`worldbookManagerModel.ts`](web/src/features/worldbook-manager/worldbookManagerModel.ts), install preview conflict helper in [`web/src/features/installed/installConflictHelper.ts`](web/src/features/installed/installConflictHelper.ts)).
- Shared widgets and styling: [`web/src/components/`](web/src/components/), [`web/src/styles.css`](web/src/styles.css), [`web/src/styles/`](web/src/styles/).

## Source and output

[`web/vite.config.ts`](web/vite.config.ts) builds `web/src/` and [`web/public/`](web/public/) into generated `web/dist/`, which [`wrangler.jsonc`](wrangler.jsonc) binds as Static Assets. `.wrangler/` is local tooling state, not application source.

Application scripts are in [`package.json`](package.json). Deployment and backup procedures live in the [root overview](../../README.md#部署) and [deployment safety document](../../docs/operations/deployment-safety.md).

## Verification

Run these commands from the repository root.

- `pnpm test:fast` and `pnpm test:web` run [Node Vitest](vitest.web.config.ts) on `apps/worker/test/web-*.spec.ts`. Use this layer for Web rules such as [session handling](test/web-session.spec.ts), selection and batch updates that can run without a browser or Worker bindings. To run one file, use `pnpm test:fast test/web-batch-update.spec.ts`.
- `pnpm worker:test` runs the Node suite and then [Cloudflare Vitest](vitest.config.ts) on `apps/worker/test/**/*.test.ts`. Keep tests that need D1, bindings or Worker runtime behavior here. Run one file with `pnpm --filter @workshop/worker exec vitest run --config vitest.config.ts test/auth-oauth.test.ts`. CI runs both suites through `pnpm check`.
- For UI and HTTP integration, run `pnpm build` then `pnpm e2e:local`. The [collection](../../tools/e2e/browser-authoring.mjs) and [gallery](../../tools/e2e/browser-author-cover.mjs) checks verify that retrying a failed list refresh after a successful write never repeats the write.
