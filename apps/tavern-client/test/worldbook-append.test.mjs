import assert from "node:assert/strict";
import test from "node:test";
import { loadClient } from "./load-client.mjs";

const {
  scopedWorldbookWrites,
  HostAppendCancelled,
  projectWorldbook,
  updateIndex,
  indexProject,
  writeEntry,
  readIndex,
} = await loadClient("worldbook-host", "host-projection", "workshop-yaml");

const id = "8aa0cc63-47c7-4818-a0da-3378880b5d20";
const project = indexProject(id, "v1");
const incoming = projectWorldbook(
  writeEntry({ uid: 7, name: "New project", content: "added" }, { projectId: id, version: "v1", key: "object:7" }),
);
const rawRow = (uid, comment, content, fields = {}) => ({ uid, comment, content, displayIndex: uid, ...fields });
const book = (...rows) => ({
  originalData: { description: "imported metadata" },
  entries: Object.fromEntries(rows.map((row) => [row.uid, row])),
});

function fixture(current, saved, approve = true) {
  let live = structuredClone(current),
    disk = structuredClone(saved),
    writes = 0,
    reloads = 0;
  const prompts = [];
  const context = {
    loadWorldInfo: async () => live,
    saveWorldInfo: async (_name, data) => {
      writes++;
      live = structuredClone(data);
      disk = JSON.parse(JSON.stringify(data));
    },
    getRequestHeaders: () => ({}),
    reloadWorldInfoEditor: () => {
      reloads++;
    },
  };
  const host = scopedWorldbookWrites({
    context: () => context,
    request: async (url) => Response.json(url === "/api/worldinfo/list" ? [{ file_id: "Book" }] : disk),
    confirm: async (_name, changes) => {
      prompts.push(changes);
      return typeof approve === "function" ? approve() : approve;
    },
  });
  const before = Object.values(current.entries).map(projectWorldbook);
  const after = updateIndex([...before, incoming], null, project);
  return {
    ...host,
    before,
    after,
    prompts,
    current: () => live,
    saved: () => disk,
    writes: () => writes,
    reloads: () => reloads,
  };
}

test("fresh installation preserves unrelated native entries and updates an index that is not last", async () => {
  const prior = indexProject("existing-project", "old-version");
  const [index] = updateIndex([], null, prior);
  const indexRaw = rawRow(1, index.name, index.content, { disable: true, extensionData: { index: "keep" } });
  const malformed = rawRow(2, "Unrelated", "<%# workshop_entry: { broken", {
    useProbability: false,
    customPlugin: { keep: 42 },
  });
  const saved = book(indexRaw, malformed);
  const host = fixture(saved, saved);
  const token = await host.preflightScopedBook("Book", host.before, host.after);
  assert.equal(await host.applyScopedBook("Book", host.before, host.after, token), true);
  assert.deepEqual(host.saved().entries[2], malformed);
  assert.deepEqual(host.saved().entries[1].extensionData, indexRaw.extensionData);
  assert.deepEqual(
    readIndex(Object.values(host.saved().entries)).map((row) => row.project_id),
    [prior.project_id, id],
  );
  assert.deepEqual(host.saved().originalData, saved.originalData);
  assert.equal(host.prompts.length, 0);
  assert.equal(host.writes(), 1);
  assert.equal(host.reloads(), 1);
});

test("a harmless materialized optional default does not block an ordinary append", async () => {
  const raw = rawRow(1, "Other", "keep");
  const current = book({ ...raw, caseSensitive: null });
  const saved = book(raw);
  const host = fixture(current, saved, false);
  const token = await host.preflightScopedBook("Book", host.before, host.after);
  await host.applyScopedBook("Book", host.before, host.after, token);
  assert.deepEqual(host.saved().entries[1], raw);
  assert.equal(host.prompts.length, 0);
});

test("real differences are explicitly reviewed; decline preserves both versions, approve uses saved basis plus new project", async () => {
  const current = book(
    rawRow(1, "Other", "unsaved edit", { plugin: { current: 1 } }),
    rawRow(7, "Local draft", "unsaved"),
  );
  const saved = book(
    rawRow(1, "Other", "saved content", { plugin: { durable: 2 } }),
    rawRow(6, "Another saved entry", "keep"),
  );
  const refused = fixture(current, saved, false);
  await assert.rejects(refused.preflightScopedBook("Book", refused.before, refused.after), HostAppendCancelled);
  assert.deepEqual(refused.current(), current);
  assert.deepEqual(refused.saved(), saved);
  assert.equal(refused.writes(), 0);
  assert.deepEqual(
    refused.prompts[0].find((d) => d.field === "正文"),
    {
      item: "世界书「Book」 / Other",
      field: "正文",
      current: "unsaved edit",
      saved: "saved content",
      result: "saved content",
    },
  );
  assert.ok(refused.prompts[0].some((d) => d.item.includes("Local draft") && d.field === "条目是否存在"));
  const accepted = fixture(current, saved);
  const token = await accepted.preflightScopedBook("Book", accepted.before, accepted.after);
  await accepted.applyScopedBook("Book", accepted.before, accepted.after, token);
  assert.equal(accepted.prompts.length, 1);
  assert.deepEqual(accepted.saved().entries[1], saved.entries[1]);
  assert.deepEqual(accepted.saved().entries[6], saved.entries[6]);
  assert.equal(accepted.writes(), 1);
});

test("new disk-only same-name entries are not silently duplicated", async () => {
  const current = book(rawRow(1, "Existing", "keep"));
  for (const candidate of [
    rawRow(2, incoming.name, "competing"),
    rawRow(2, `  ${incoming.name}\t`, "competing"),
    rawRow(2, "  ", "competing", { name: ` ${incoming.name} ` }),
  ]) {
    const saved = book(rawRow(1, "Existing", "keep"), candidate);
    const host = fixture(current, saved);
    await assert.rejects(host.preflightScopedBook("Book", host.before, host.after), /同名/);
    assert.equal(host.writes(), 0);
    assert.deepEqual(host.saved(), saved);
  }
  const host = fixture(current, current);
  const token = await host.preflightScopedBook("Book", host.before, host.after);
  const competing = rawRow(2, incoming.name, "competing");
  host.current().entries[2] = competing;
  host.saved().entries[2] = structuredClone(competing);
  await assert.rejects(host.applyScopedBook("Book", host.before, host.after, token), /同名/);
  assert.equal(host.writes(), 0);
  assert.deepEqual(host.saved().entries[2], competing);
});

test("closing or switching the operation during a local re-confirmation prevents native write", async () => {
  const current = book(rawRow(1, "Other", "unsaved edit"));
  const saved = book(rawRow(1, "Other", "saved"));
  let cancelled = false;
  const host = fixture(current, saved, () => {
    cancelled = true;
    return true;
  });
  await assert.rejects(
    host.applyScopedBook("Book", host.before, host.after, "", () => {
      if (cancelled) throw new Error("operation canceled");
    }),
    HostAppendCancelled,
  );
  assert.equal(host.prompts.length, 1);
  assert.equal(host.writes(), 0);
  assert.deepEqual(host.current(), current);
  assert.deepEqual(host.saved(), saved);
});

test("a host without the scrollable review popup cannot blindly approve a conflicting append", async () => {
  const { confirmSavedBookAppend } = await loadClient("dialogs");
  const previous = globalThis.window;
  const win = { confirm: () => assert.fail("A browser confirm may truncate the reviewed content") };
  win.parent = win;
  globalThis.window = win;
  try {
    await assert.rejects(
      confirmSavedBookAppend("Book", [
        {
          item: "Other",
          field: "正文",
          current: "current",
          saved: "saved",
          result: "saved",
        },
      ]),
      /无法完整显示.*作品未写入/,
    );
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
