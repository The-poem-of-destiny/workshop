# Documentation Rules

`docs/` contains the current project's human-facing knowledge: what the project is, how it works, and how to use or operate it. Agent guidance remains under `.agents/`; reusable workflows remain under `.agents/skills/`.

## Document homes

Give every durable fact one authoritative home and link to it elsewhere.

- `AGENTS.md`: standing instructions for the directory.
- Source-directory `README.md`: concise, stable AI navigation colocated with the source; scope and maintenance rules live in [Directory READMEs](#directory-readmes). These are navigation references, not a second home for detailed architecture, contracts or standing instructions.
- Overview and architecture: purpose, boundaries, composition and major flows.
- `docs/guides/` (tutorials): ordered steps to reach an outcome, including prerequisites and verification.
- `docs/operations/` (operational runbooks): deployment, migration, backup, recovery and release procedures with explicit authorization and safety gates.
- `docs/reference/` (references): current behavior, contracts, definitions, configuration and lookup information.
- `docs/plans/`: active plans, checklists, state snapshots and user actions. These are working governance records, not current behavior or API authority.
- `docs/audits/`: audit evidence, findings and reports. They describe a point in time and do not replace a reference.
- `docs/research/`: durable external research with provenance, scope, date/version, verification status and local assessment. Create it only when there is owned content.
- `.agents/notes/`: decision rationale, alternatives, consequences, verification requirements and lifecycle state.
- `.agents/skills/`: reusable agent procedures.
- Runtime records: progress, task status, sessions, logs, caches and generated output. These belong to the relevant task record or runtime storage, not to `docs/`.

Do not create empty category directories in advance. Create a document or subtree when it has owned content.

## Archived documentation

`docs/archived/` contains human-facing documents that no longer describe the current project but remain useful as historical record. Archived documents are not current authority and must not be updated to reflect current behavior; write the current version at its active path. This is separate from `.agents/notes/archived/`, which stores frozen historical notes.

- Default to Git history for completed phase plans, superseded drafts and point-in-time screenshots. Keep an archive in the current public tree only for a named ongoing use, such as decision rationale, migration evidence or an acceptance baseline. Identify the date, applicable revision and purpose.
- Keep current instructions at their authoritative path. Before removing an archive, repair incoming links and use a fixed Git revision where readers still need the historical evidence.
- Check screenshots, logs and exports for credentials, account identifiers and private user data before publishing. Deleting a file from the current tree does not remove it from Git history; handle exposure separately.

## Content boundaries

- Put detailed current behavior, contracts, architecture and lookup information in `docs/`; source-directory README navigation is the colocated exception defined above.
- Put proposals, design decisions, rejected alternatives and implementation rationale in `.agents/notes/`.
- Put standing instructions in the nearest `AGENTS.md`.
- Put reusable agent procedures in `.agents/skills/`.
- Put current progress, task status, sessions, logs, caches and generated output in task evidence/handoff or existing runtime storage. Place durable reports in their governed document home.
- Do not copy the same fact across tiers; link to its authoritative home.
- External sources and provenance belong under a reference area; durable analysis belongs in `docs/research/` with an index when the directory has multiple reports. Research reports must distinguish external facts, local assessment and project decisions.
- Ongoing discussion records belong under `.agents/notes/discussions/`; `docs/` contains only organized, confirmed project documentation. Do not maintain live discussion-state copies under `docs/`.

A practice observation is not automatically a rule. Keep a one-off observation in the work record; write an incident lesson as a postmortem; record a changed design as an Agent Note; encode a changed agent procedure in a skill.

## Writing rules

- Classify each document as a tutorial or reference before writing it.
- Tutorials establish prerequisites before dependent concepts, follow execution order and end with verification.
- References describe current behavior without pretending to teach a sequence.
- Keep each document within the detail owned by its tree position; link to descendant documents for lower-level detail.
- Document current behavior, not change history. Put rationale and historical narrative in Agent Notes or postmortems.
- Use stable, descriptive, lowercase kebab-case filenames and relative Markdown links.
- Write each document in Chinese or English, using the language chosen when the document was first written; do not maintain parallel language copies.
- Keep one source of truth for every rule, schema and contract.
- For a structural or process change, update the affected project artifact and governing skill in the same change. Record the change in the nearest `AGENTS.md` when it changes standing instructions.

## Directory READMEs

- `apps/README.md`, `packages/README.md` and `tools/README.md` are descriptive navigation for capable AI agents. Add an immediate-child README only when it resolves a distinct responsibility, entry point or boundary that the parent cannot explain concisely; no per-file documentation requirement.
- State stable responsibilities, ownership boundaries, task-to-subtree routing and authoritative entry points. Use precise, compact statements; omit tutorials, generic advice and exhaustive file inventories.
- Link to authoritative source/configuration or detailed docs instead of copying commands, signatures, defaults, limits or contracts. Exclude task status, temporary workarounds and change history; remove or fix inaccurate content promptly.
- READMEs describe; `AGENTS.md` instructs. Keep standing rules in the nearest `AGENTS.md`, not in navigation text.
- When ownership, directory layout or an advertised entry point changes, update affected parent/child navigation in the same change. Implementation-only edits need no README update unless they invalidate a statement.
