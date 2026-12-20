import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-worldbook-host-"));
const outfile = path.join(dir, "worldbook-host.mjs");
await build({
  entryPoints: [path.resolve("src/worldbook-host.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  outfile,
  logLevel: "silent",
});
const { createWorldbookUpdater, verifyWorldbookSave } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));

test("flushes each worldbook immediately so consecutive cross-worldbook writes are not dropped by SillyTavern's global debounce", async () => {
  // Model SillyTavern's worldInfoCache + single global debounced save timer.
  const disk = new Map([
    ["book-a", { entries: { 1: { uid: 1, content: "old-a" } } }],
    ["book-b", { entries: { 1: { uid: 1, content: "old-b" } } }],
  ]);
  const cache = new Map([...disk.entries()].map(([name, data]) => [name, structuredClone(data)]));
  let pendingDebounced = null;

  const saveWorldInfo = async (name, data, immediately = false) => {
    cache.set(name, structuredClone(data));
    if (immediately) {
      pendingDebounced = null;
      disk.set(name, structuredClone(data));
      return;
    }
    // Single global debounce slot: writing another book overwrites/cancels the previous pending save.
    pendingDebounced = { name, data: structuredClone(data) };
  };

  const loadWorldInfo = async (name) => cache.get(name) ?? null;

  // TavernHelper's updateWorldbookWith calls saveWorldInfo(name, data) without immediately=true.
  const updateWorldbookWith = async (name, updater) => {
    const current = Object.values((await loadWorldInfo(name))?.entries ?? {});
    const next = updater(structuredClone(current));
    const entries = Object.fromEntries(next.map((row, index) => [row.uid ?? index, row]));
    await saveWorldInfo(name, { entries }, false);
    return next;
  };

  const updateBook = createWorldbookUpdater(updateWorldbookWith, () => ({
    loadWorldInfo,
    saveWorldInfo,
  }));

  await updateBook("book-a", () => [{ uid: 1, content: "new-a" }]);
  await updateBook("book-b", () => [{ uid: 1, content: "new-b" }]);

  // Simulate immediate page reload before any debounce timer could fire.
  assert.equal(pendingDebounced, null);
  assert.deepEqual(disk.get("book-a"), { entries: { 1: { uid: 1, content: "new-a" } } });
  assert.deepEqual(disk.get("book-b"), { entries: { 1: { uid: 1, content: "new-b" } } });
});

test("skips immediate flush cleanly when host context does not expose worldInfo persistence helpers", async () => {
  let called = 0;
  const updateBook = createWorldbookUpdater(
    async (_name, updater) => {
      called++;
      return updater([{ uid: 1 }]);
    },
    () => undefined,
  );
  const result = await updateBook("book-a", (rows) => [...rows, { uid: 2 }]);
  assert.equal(called, 1);
  assert.deepEqual(result, [{ uid: 1 }, { uid: 2 }]);
});

test("skips saveWorldInfo when loadWorldInfo returns null and propagates saveWorldInfo errors", async () => {
  let saveCalls = 0;
  const updateWhenMissing = createWorldbookUpdater(
    async (_name, updater) => updater([]),
    () => ({
      loadWorldInfo: async () => null,
      saveWorldInfo: async () => {
        saveCalls++;
      },
    }),
  );
  await updateWhenMissing("book-missing", (rows) => rows);
  assert.equal(saveCalls, 0);

  const updateWhenSaveFails = createWorldbookUpdater(
    async (_name, updater) => updater([]),
    () => ({
      loadWorldInfo: async () => ({ entries: {} }),
      saveWorldInfo: async () => {
        throw new Error("network failure");
      },
    }),
  );
  await assert.rejects(() => updateWhenSaveFails("book-err", (rows) => rows), /network failure/);
});

test("worldbook persistence requires a matching independent server read even if the cache looks saved", async () => {
  const cached = { entries: { 4: { uid: 4, content: "saved", extra: undefined } } };
  const context = {
    loadWorldInfo: async () => cached,
    saveWorldInfo: async () => {},
    getRequestHeaders: () => ({ "Content-Type": "application/json" }),
  };
  const read = async (url, init) => {
    assert.equal(url, "/api/worldinfo/get");
    assert.deepEqual(JSON.parse(init.body), { name: "Book" });
    return Response.json(cached);
  };
  assert.equal(await verifyWorldbookSave("Book", context, read), true);
  assert.equal(await verifyWorldbookSave("Book", undefined, read), false);
  for (const response of [
    Response.json({ entries: {} }),
    Response.json({ entries: { 4: { uid: 4, content: "old" } } }),
    Response.json({ error: "failed" }),
    Response.json(cached, { status: 500 }),
  ]) {
    await assert.rejects(verifyWorldbookSave("Book", context, async () => response));
  }
});

test("a missing book cannot pass as an empty persisted book", async () => {
  const context = {
    loadWorldInfo: async () => ({ entries: {} }),
    saveWorldInfo: async () => {},
    getRequestHeaders: () => ({}),
  };
  const read = (list) => async (url) => Response.json(url.endsWith("/list") ? list : { entries: {} });
  await assert.rejects(verifyWorldbookSave("Book", context, read([{ file_id: "book" }])));
  assert.equal(await verifyWorldbookSave("Book", context, read([{ file_id: "Book" }])), true);
});
