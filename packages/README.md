# Shared packages

Shared API shapes, domain rules, and content analysis used by the [applications](../apps/README.md).

| Area | Responsibility and boundary | Entry points |
| --- | --- | --- |
| `contracts` | Zod schemas and TypeScript types for API requests, responses, and distribution records. Defines exchanged data, not HTTP handlers or persistence; depends on `domain` where shared rules are needed. | [Public exports](contracts/src/index.ts), [package exports](contracts/package.json) |
| `domain` | Runtime-independent rules and transformations: taxonomy, metadata, collections, policy quiz, content acceptance and entry identity, start-pack normalization, images, limits, and versions. No application storage or network orchestration. | [Public exports](domain/src/index.ts), [public page paths](domain/src/public-page.ts), [content acceptance and entry extraction](domain/src/project-content.ts), [start-pack schema and slot descriptor](domain/src/start-pack.ts) |
| `content` | EJS/worldbook/regex/start-pack analysis, check reports, and external-link collection. Owns checker implementation and distributable checker bundles, not the application's submission/review lifecycle. | [Public exports](content/src/index.mjs), [type declarations](content/src/index.d.ts), [package subpaths](content/package.json), [checker entry](content/src/ejs-checker/index.mjs) |

Dependency direction: `domain` and `content` do not depend on other workspaces; `contracts` may depend on `domain`; the Worker may depend on all three, and the Tavern client may depend on `contracts` and `domain`. The architecture check applies this policy to manifest dependency sections and production source imports, including relative paths and type-only imports. It is not a general external-dependency or runtime isolation mechanism.

For checker artifacts, the [build script](content/scripts/build.mjs) produces browser/worker bundles and updates the [source bundle manifest](content/src/bundle-manifest.json). The [publisher](content/scripts/publish-checker.mjs) writes content-addressed immutable bundles (`checker/v/<revision>/*`) to remote R2 via the S3 SigV4 endpoint and is invoked automatically during staging and production release workflows before Worker deployment. Worker tests import workspace source and `bundle-manifest.json`, so live R2 availability is verified by the release smoke check rather than unit tests.

Upload normalization mutates `worldbook` and `start` payloads (and re-hashes them) via [`domain/src/project-content.ts`](domain/src/project-content.ts), [`domain/src/workshop-entry-metadata.ts`](domain/src/workshop-entry-metadata.ts), and [`apps/worker/src/content-service.ts`](../apps/worker/src/content-service.ts), while `regex` is stored verbatim; changing entry-key derivation or start-pack schemas also affects Worker diff/index (`apps/worker/src/storage/diff.ts`, `content-index.ts`) and `apps/tavern-client/` discovery/preview.

Application integration lives under [Worker source](../apps/worker/src/) and the [Tavern client](../apps/tavern-client/). Repository setup and command entry points are in the [root README](../README.md) and [root package scripts](../package.json).
