import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-legacy-install-"));
const outfile = path.join(dir, "install.mjs");
await build({
  entryPoints: [path.resolve("src/install.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  outfile,
  logLevel: "silent",
});
const { createInstallManager } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));
test("reliable old encoded regex identities remain a distinct character instance and delete wholly", async () => {
  let regex = [
    { id: "creative_workshop:p:v1:key%3A1:2", find_regex: "edited", script_name: "old" },
    { id: "user", find_regex: "user" },
  ];
  let records = {};
  let writes = 0;
  const manager = createInstallManager({
    character: () => "avatar.png",
    names: () => [],
    bindings: () => ({ primary: null, additional: [] }),
    book: async () => [],
    regex: () => structuredClone(regex),
    records: () => records,
    uuid: () => "preview",
    updateBook: async () => {
      throw new Error("unexpected book write");
    },
    updateRegex: async (update) => {
      regex = update(regex);
      writes++;
    },
    createBook: async () => {
      throw new Error("unexpected create");
    },
    bind: async () => {
      throw new Error("unexpected bind");
    },
    saveRecords: async (update) => {
      records = update(structuredClone(records));
      writes++;
    },
  });
  const scan = await manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].version, "2");
  assert.equal(scan.instances[0].location.worldbook, null);
  const p = await manager.preview({ action: "uninstall", instanceId: scan.instances[0].instanceId });
  assert.ok(p.playerChanges.length);
  assert.equal(writes, 0);
  await manager.confirm(p.previewId);
  assert.deepEqual(regex, [{ id: "user", find_regex: "user" }]);
});

test("uninstalling legacy character regex cleans its project from the disabled manifest entry and removes the entry when empty", async () => {
  const MANIFEST = "poem-workshop-character-regex-meta:v1\n";
  const otherCharManifest = {
    uid: 99,
    name: "[工坊记录] 角色正则（禁用）",
    enabled: false,
    content: `${MANIFEST}${JSON.stringify({
      schemaVersion: 1,
      characterAvatar: "other-avatar.png",
      pending: [],
      projects: [
        {
          schemaVersion: 1,
          projectId: "proj-a",
          installedVersion: "1.0.0",
          entries: [{ regexId: "other-r1", entryKey: "k1" }],
        },
      ],
    })}`,
  };
  const unrelatedEntry = { uid: 1, name: "玩家自建设定", enabled: true, content: "keep me" };
  const books = new Map([
    [
      "主世界书",
      [
        unrelatedEntry,
        {
          uid: 10,
          name: "[工坊记录] 角色正则（禁用）",
          enabled: false,
          content: `${MANIFEST}${JSON.stringify({
            schemaVersion: 1,
            characterAvatar: "avatar.png",
            pending: [],
            projects: [
              {
                schemaVersion: 1,
                projectId: "proj-a",
                installedVersion: "1.0.0",
                entries: [{ regexId: "r-a", entryKey: "k-a" }],
              },
              {
                schemaVersion: 1,
                projectId: "proj-b",
                installedVersion: "2.0.0",
                entries: [{ regexId: "r-b", entryKey: "k-b" }],
              },
            ],
          })}`,
        },
        otherCharManifest,
      ],
    ],
  ]);
  let regex = [
    { id: "r-a", find_regex: "a", script_name: "A" },
    { id: "r-b", find_regex: "b", script_name: "B" },
    { id: "user-r", find_regex: "u", script_name: "User" },
  ];
  let records = {};
  let seq = 0;
  const manager = createInstallManager({
    character: () => "avatar.png",
    names: () => [...books.keys()],
    bindings: () => ({ primary: "主世界书", additional: [] }),
    book: async (name) => structuredClone(books.get(name) ?? []),
    regex: () => structuredClone(regex),
    records: () => structuredClone(records),
    uuid: () => `preview-${++seq}`,
    updateBook: async (name, update) => {
      books.set(name, update(structuredClone(books.get(name) ?? [])));
    },
    updateRegex: async (update) => {
      regex = update(structuredClone(regex));
    },
    createBook: async () => {
      throw new Error("unexpected create");
    },
    bind: async () => {
      throw new Error("unexpected bind");
    },
    saveRecords: async (update) => {
      records = update(structuredClone(records));
    },
  });

  const scan1 = await manager.scan();
  assert.equal(scan1.instances.length, 2);
  const instA = scan1.instances.find((i) => i.projectId === "proj-a");
  const instB = scan1.instances.find((i) => i.projectId === "proj-b");
  assert.ok(instA && instB);

  // Uninstall proj-a: proj-b remains in the manifest entry.
  const previewA = await manager.preview({ action: "uninstall", instanceId: instA.instanceId });
  await manager.confirm(previewA.previewId);

  assert.deepEqual(
    regex.map((r) => r.id),
    ["r-b", "user-r"],
  );
  const rowsAfterA = books.get("主世界书");
  assert.equal(rowsAfterA.length, 3);
  assert.deepEqual(rowsAfterA[0], unrelatedEntry);
  assert.deepEqual(rowsAfterA[2], otherCharManifest);
  const updatedManifest = JSON.parse(rowsAfterA[1].content.slice(MANIFEST.length));
  assert.deepEqual(
    updatedManifest.projects.map((p) => p.projectId),
    ["proj-b"],
  );

  // Uninstall proj-b: disabled manifest entry for avatar.png is removed completely.
  const scan2 = await manager.scan();
  assert.equal(scan2.instances.length, 1);
  assert.equal(scan2.instances[0].projectId, "proj-b");
  const previewB = await manager.preview({ action: "uninstall", instanceId: scan2.instances[0].instanceId });
  await manager.confirm(previewB.previewId);

  assert.deepEqual(
    regex.map((r) => r.id),
    ["user-r"],
  );
  assert.deepEqual(books.get("主世界书"), [unrelatedEntry, otherCharManifest]);
});

test("failed regex deletion during legacy uninstall preserves the disabled manifest entry in the worldbook", async () => {
  const MANIFEST = "poem-workshop-character-regex-meta:v1\n";
  const manifestRow = {
    uid: 10,
    name: "[工坊记录] 角色正则（禁用）",
    enabled: false,
    content: `${MANIFEST}${JSON.stringify({
      schemaVersion: 1,
      characterAvatar: "avatar.png",
      pending: [],
      projects: [
        {
          schemaVersion: 1,
          projectId: "proj-a",
          installedVersion: "1.0.0",
          entries: [{ regexId: "r-a", entryKey: "k-a" }],
        },
      ],
    })}`,
  };
  const books = new Map([["主世界书", [manifestRow]]]);
  const regex = [{ id: "r-a", find_regex: "a", script_name: "A" }];
  let bookWrites = 0;
  const manager = createInstallManager({
    character: () => "avatar.png",
    names: () => [...books.keys()],
    bindings: () => ({ primary: "主世界书", additional: [] }),
    book: async (name) => structuredClone(books.get(name) ?? []),
    regex: () => structuredClone(regex),
    records: () => ({}),
    uuid: () => "preview-fail",
    updateBook: async (name, update) => {
      bookWrites++;
      books.set(name, update(structuredClone(books.get(name) ?? [])));
    },
    updateRegex: async () => {
      throw new Error("regex write failed");
    },
    createBook: async () => {
      throw new Error("unexpected create");
    },
    bind: async () => {
      throw new Error("unexpected bind");
    },
    saveRecords: async () => {},
  });

  const scan = await manager.scan();
  assert.equal(scan.instances.length, 1);
  const preview = await manager.preview({ action: "uninstall", instanceId: scan.instances[0].instanceId });
  await assert.rejects(() => manager.confirm(preview.previewId), /regex write failed/);
  assert.equal(bookWrites, 0);
  assert.deepEqual(books.get("主世界书"), [manifestRow]);
});

test("a rejected legacy manifest cannot assign even the rules decoded before its error", async () => {
  const project = (projectId, entries) => ({ schemaVersion: 1, projectId, installedVersion: "1", entries });
  const manifest = {
    schemaVersion: 1,
    characterAvatar: "avatar",
    pending: [],
    projects: [
      project("one", [{ regexId: "a", entryKey: "1" }]),
      project("two", [
        { regexId: "b", entryKey: "2" },
        { regexId: "c", entryKey: "2" },
      ]),
    ],
  };
  const manager = createInstallManager({
    character: () => "avatar",
    names: () => ["Book"],
    uuid: () => "preview",
    bindings: () => ({ primary: null, additional: [] }),
    book: async () => [
      { uid: 1, enabled: false, content: "poem-workshop-character-regex-meta:v1\n" + JSON.stringify(manifest) },
    ],
    regex: () => ["a", "b", "c"].map((id) => ({ id, script_name: id, find_regex: "a", replace_string: "b" })),
    records: () => ({}),
  });
  const scan = await manager.scan();
  assert.equal(scan.ambiguous.length, 1);
  assert.deepEqual(scan.instances, []);
});
