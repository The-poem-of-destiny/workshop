# Tavern client

A browser script running inside SillyTavern. It opens the Workshop site in an iframe and connects installation operations to Tavern host APIs. The React site and backend remain in [`../worker/`](../worker/README.md); this is not a second Web application.

## Find the implementation

| Task | Entry points |
| --- | --- |
| Host integration, Workshop iframe, agreement/origin dialogs and message handling | [`src/index.ts`](src/index.ts), [`src/dialogs.ts`](src/dialogs.ts); counterpart in the site: [`install-bridge.ts`](../worker/web/src/lib/install-bridge.ts) |
| Scan installed content, preview changes, confirm installation/update/removal | [`src/install.ts`](src/install.ts) |
| Host scanning and legacy normalization | [`src/install-discovery.ts`](src/install-discovery.ts) |
| Worldbook registry and entry EJS-comment YAML identity encoding/decoding | [`src/workshop-yaml.ts`](src/workshop-yaml.ts) |
| Permission/location checks and preview diff | [`src/install-preview.ts`](src/install-preview.ts); shared identities and diff types in [`src/install-model.ts`](src/install-model.ts) |
| Confirmed host writes and read-back verification | [`src/installation.ts`](src/installation.ts); script variables and trusted origins in [`src/install-registry.ts`](src/install-registry.ts) |
| Translate content into host worldbook/regex/pack-slot representations | [`src/host-projection.ts`](src/host-projection.ts), [`src/regex-host.ts`](src/regex-host.ts), [`src/pack-host.ts`](src/pack-host.ts) |
| Bundle generation and channel publication | [`scripts/build.mjs`](scripts/build.mjs), [`scripts/publish.mjs`](scripts/publish.mjs) |

Shared installation types are defined in [`packages/contracts/src/install.ts`](../../packages/contracts/src/install.ts). Client artifact serving and backend client endpoints are in the Worker's [`client-api.ts`](../worker/src/http/routes/client-api.ts), separate from host-side mutations here.

The [host protocol reference](../../docs/reference/host-protocol.md) covers message and failure semantics; the [user guide](../../docs/guides/using-workshop.md) covers installation and author/reviewer workflows.

## Non-obvious coupling & verification boundaries

- Because `apps/worker/web/` cannot runtime-import `@workshop/contracts`, changes to [`packages/contracts/src/install.ts`](../../packages/contracts/src/install.ts) or `cw:*` message payloads require lockstep updates to the manual runtime validators in [`install-bridge.ts`](../worker/web/src/lib/install-bridge.ts) and [`hostConnectionStatus.ts`](../worker/web/src/features/installed/hostConnectionStatus.ts); otherwise `tsc` passes while runtime rejects host responses.
- [`src/host-projection.ts`](src/host-projection.ts) strips non-whitelisted regex fields dropped by TavernHelper (`extensions`/`scope`), so regex ownership relies on UUIDs persisted to `cw_install_instances` before host writes; [`src/installation.ts`](src/installation.ts) verifies via read-back rather than atomic rollback.
- A recognized versionless legacy regex (`creative_workshop:<projectId>:...`) remains unmanaged and only blocks regex operations for that same project; unidentifiable `cw-*` rows and title-only `[工坊]`/`[WS]` regexes do not block unrelated installs. When TavernHelper is older than `4.13.1` or raw regex rows carry non-default fields such as `substituteRegex !== 0`, regex previews and cleanup items surface a non-blocking reminder instead of locking out installation or repair. The full-array regex write is not atomic with external edits after the updater runs.
- Installation, updates, removals and legacy conversion serialize same-origin host mutations using Web Locks where available. Legacy conversion only changes host worldbooks; it does not write this registry. The registry merges changes for affected instances into the newest durable snapshot and preserves pending ownership after interrupted host writes. When Web Locks are available, mutations stop if shared storage cannot be written; restore storage access and rescan rather than clearing existing install records. Without Web Locks, use a single writing tab. Concurrently open old clients, other devices/origins, and direct host edits do not participate in the lock.
- `test/*.test.mjs` runs against in-memory [`test/host-fixture.mjs`](test/host-fixture.mjs) and `pnpm e2e:local` has no SillyTavern host; `pnpm check` also does not build `dist/index.js` or exercise [`scripts/publish.mjs`](scripts/publish.mjs) channel-token registration.

## Source and output

[`scripts/build.mjs`](scripts/build.mjs) bundles `src/index.ts` into generated `dist/index.js` and writes `dist/manifest.json`. The package version and build-time origin are inputs to that script, not values maintained in this README.

Scripts are listed in [`package.json`](package.json); existing tests live in [`test/`](test/). Release workflow context remains in the [root deployment overview](../../README.md#部署).
