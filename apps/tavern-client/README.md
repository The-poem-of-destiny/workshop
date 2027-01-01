# Tavern client

A browser script running inside SillyTavern. It opens the Workshop site in an iframe and connects installation operations to Tavern host APIs. The React site and backend remain in [`../worker/`](../worker/README.md); this is not a second Web application.

## Find the implementation

| Task | Entry points |
| --- | --- |
| Host integration, Workshop iframe, agreement/origin dialogs and message handling | [`src/index.ts`](src/index.ts), [`src/dialogs.ts`](src/dialogs.ts); counterpart in the site: [`install-bridge.ts`](../worker/web/src/lib/install-bridge.ts) |
| Scan installed content, preview changes, confirm installation/update/removal | [`src/install.ts`](src/install.ts) |
| Rule identity, ordering and native field persistence | [`src/regex-identity.ts`](src/regex-identity.ts), [`src/regex-persistence.ts`](src/regex-persistence.ts) |
| Host scanning and legacy normalization | [`src/install-discovery.ts`](src/install-discovery.ts) |
| Worldbook registry and entry EJS-comment YAML identity encoding/decoding | [`src/workshop-yaml.ts`](src/workshop-yaml.ts) |
| Local worldbook & regex inspection and lossless toggle operations | [`src/worldbook-manager.ts`](src/worldbook-manager.ts); shared contracts in [`worldbook-manager.ts`](../../packages/contracts/src/worldbook-manager.ts) |
| Permission/location checks and preview diff | [`src/install-preview.ts`](src/install-preview.ts); shared identities and diff types in [`src/install-model.ts`](src/install-model.ts) |
| Confirmed host writes and read-back verification | [`src/installation.ts`](src/installation.ts); optional card version hints in [`src/comparison-cache.ts`](src/comparison-cache.ts); legacy records in [`src/install-registry.ts`](src/install-registry.ts) and trusted origins in [`src/origin-settings.ts`](src/origin-settings.ts) |
| Translate content into host worldbook/regex/pack-slot representations | [`src/host-projection.ts`](src/host-projection.ts), [`src/regex-host.ts`](src/regex-host.ts), [`src/pack-host.ts`](src/pack-host.ts) |
| Bundle generation and channel publication | [`scripts/build.mjs`](scripts/build.mjs), [`scripts/publish.mjs`](scripts/publish.mjs) |

Shared installation types are defined in [`packages/contracts/src/install.ts`](../../packages/contracts/src/install.ts). Client artifact serving and backend client endpoints are in the Worker's [`client-api.ts`](../worker/src/http/routes/client-api.ts), separate from host-side mutations here.

The [host protocol reference](../../docs/reference/host-protocol.md) covers message and failure semantics; the [user guide](../../docs/guides/using-workshop.md) covers installation and author/reviewer workflows.

## Non-obvious coupling & verification boundaries

- Because `apps/worker/web/` cannot runtime-import `@workshop/contracts`, changes to [`packages/contracts/src/install.ts`](../../packages/contracts/src/install.ts) or `cw:*` message payloads require lockstep updates to the manual runtime validators in [`install-bridge.ts`](../worker/web/src/lib/install-bridge.ts) and [`hostConnectionStatus.ts`](../worker/web/src/features/installed/hostConnectionStatus.ts); otherwise `tsc` passes while runtime rejects host responses.
- Bind existing TavernHelper script events without modifying the button list. Missing actions are temporary entries in SillyTavern's extensions menu. Changing a character script's buttons at startup can silently rewrite that card. Store the server address in Tavern account settings scoped by script ID, channel and default origin. Read legacy script preferences only when unset. Without the account API or script ID, changes last for the current run.
- New rule IDs embed project, copy and release-issued rule keys. Never derive ownership from a title or an author ID. A mixed install links its book index, live entries and matching character rule copy. Older owned UUIDs transition to self-identifying IDs; preserve the switch and order for unambiguous matches and disclose preset impact.
- Installation reads the live host, verifies the selected targets again under the lock and checks the write result. No install, update, move or removal writes a copy of the project body. The disabled book index can carry comparison digests and separate author and AI token summaries. Optional card-only hints (`cw_card_hints_v1:<scriptId>`) contain the release and digests only. Missing hints mean unknown comparison status, not a missing installation. The receipt names the reviewed source; resolve subsequent actions from the returned scan.
- [Opening ownership](src/card-ownership.ts) is card-wide per project. A linked book needs matching index, entry and live slot. Before deleting an opening, check other books and preserve shared slots. A scoped list cannot authorize deletion on its own.
- Native regex updates use one verified avatar with `writeExtensionFieldBulk` and compare live and persisted data. Never pass an empty list. [Character filename validation](src/character-target.ts) protects both native writers. Verify persistence even for retries whose preview shows no changes. When only the whole-card writer is available, changed rules require both prompt fields to be known empty. Native writes preserve unknown placements. Reject detectable loss of retained rule options before legacy conversion. Older hosts may hide raw fields.
- [Opening saves](src/opening-host.ts) require a listed helper build and host support for a single-avatar sparse merge. The adapter verifies the full helper state and editor mirror before syncing via the public variable API. It relies on the helper skipping equal writes. Retest on version changes. Unsupported hosts can still read packs. Never retry via whole-card writes. Repair preflights the selected character edits before touching books and merges pack deletions into one save.
- Worldbook moves require independent server verification before removing the source. Lost receipts trigger read-back. A failed source removal may leave two copies. No cross-resource transaction or rollback is available.
- Installation, updates, removals and legacy conversion serialize same-origin host mutations using Web Locks where available. Old storage and script snapshots remain read-only compatibility inputs. Only explicit legacy repair saves scoped completion/removal flags, not a copy of the table. A failed repair save is an error. Without Web Locks, use a single writing tab. Concurrently open old clients, other devices/origins, and direct host edits do not participate in the lock.
- `test/*.test.mjs` runs against in-memory [`test/host-fixture.mjs`](test/host-fixture.mjs) and [the browser client journey](../../tools/e2e/browser-tavern-client.mjs) in `pnpm e2e:local` loads a fresh client bundle from an isolated directory. It uses a simulated Tavern API with the local Workshop site, so real SillyTavern persistence still needs separate verification. `pnpm check` builds `dist/index.js` for `check:compat` but does not exercise [`scripts/publish.mjs`](scripts/publish.mjs) channel-token registration.

## Source and output

[`scripts/build.mjs`](scripts/build.mjs) bundles `src/index.ts` into two generated targets: the primary bundle (`dist/index.js` + `dist/manifest.json`, which detects `staging` vs `stable` from the script URL and defaults to `stable`) and the compile-time pinned compatibility bundle (`dist/compatibility/index.js` + `dist/compatibility/manifest.json`, pinned to channel `compatibility` with its own build token). The package version and build-time origin are inputs to that script, not values maintained in this README.

Scripts are listed in [`package.json`](package.json); existing tests live in [`test/`](test/). Release workflow context remains in the [root deployment overview](../../README.md#部署).
