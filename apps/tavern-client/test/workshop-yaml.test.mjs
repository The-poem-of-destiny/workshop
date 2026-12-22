import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { parse as parseYaml } from "yaml";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-yaml-"));
const outfile = path.join(dir, "workshop-yaml.mjs");
await build({
  entryPoints: [path.resolve("src/workshop-yaml.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  outfile,
  logLevel: "silent",
});
const { entryIdentity, writeEntry, readIndex, updateIndex, indexProject } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));

const INDEX_NAME = "[工坊]创意工坊项目注册表";
const id = { projectId: "project", key: "entry", version: "v1" };
const block = (body) => `<%#\n${body}\n%>`;

test("nested or literal workshop names are not root namespaces and remain intact", () => {
  const original = block("other:\n  workshop_entry: unrelated\n  text: |\n    workshop_entry: literal");
  assert.equal(entryIdentity(original), null);
  const row = writeEntry({ content: original }, id);
  assert.ok(row.content.startsWith(original));
  assert.deepEqual(entryIdentity(row.content), id);
  const bodies = [...row.content.matchAll(/<%#([\s\S]*?)%>/g)].map((match) => parseYaml(match[1]));
  assert.deepEqual(bodies[0], { other: { workshop_entry: "unrelated", text: "workshop_entry: literal\n" } });
});

test("quoted and flow-style root namespaces are recognized", () => {
  const content = block('{"workshop_entry": {version: 1, project_id: project, entry_key: entry, version_id: v1}}');
  assert.deepEqual(entryIdentity(content), id);
  const index = block('{"workshop_index": {version: 1, projects: []}}');
  assert.equal(updateIndex([], null, indexProject("p", "1"))[0].name, INDEX_NAME);
  assert.deepEqual(readIndex([{ name: INDEX_NAME, content: index }]), []);
  assert.deepEqual(readIndex([{ name: "[WS]创意工坊项目注册表", content: index }]), []);
});

test("damaged or duplicate root namespaces are rejected", () => {
  const valid = block("workshop_entry: {version: 1, project_id: project, entry_key: entry, version_id: v1}");
  assert.throws(() => entryIdentity(block("workshop_entry: [broken")), /损坏或重复/);
  assert.throws(() => entryIdentity(block("[broken\nworkshop_entry: {version: 1}")), /损坏或重复/);
  assert.throws(() => entryIdentity(`<%# unclosed\n${valid}`), /损坏或重复/);
  assert.throws(() => entryIdentity(block("workshop_entry: {}\nworkshop_entry: {}")), /损坏或重复/);
  assert.throws(() => entryIdentity(`${valid}\n${valid}`), /损坏或重复/);
  assert.throws(
    () =>
      readIndex([
        { name: INDEX_NAME, content: `<%# unclosed\n${block("workshop_index: {version: 1, projects: []}")}` },
      ]),
    /损坏或重复/,
  );
});

test("unclosed EJS comments cannot swallow appended workshop metadata", () => {
  for (const content of ["prose <%# unclosed", "<%#\nother:\n  text: |", "before <%# comment"]) {
    assert.throws(() => writeEntry({ content }, id), /未闭合的 EJS 注释/);
  }
});

test("multiline metadata with colon-newline round-trips in new and existing flow-style blocks", () => {
  const description = "角色列表:\n- 角色A\n- 角色B\n包含内容:\n4个角色与4条事件";
  const incoming = indexProject("proj-1", "v1", {
    title: "测试扩展",
    description,
    author: { id: "u1", name: "测试作者" },
    versionLabel: "1.0.0",
  });

  // 1. Fresh registry entry
  const created = updateIndex([], null, incoming);
  assert.deepEqual(readIndex(created), [incoming]);

  // 2. Existing flow-style registry entry (as written by earlier client versions)
  const legacyFlow = [
    {
      uid: 1,
      name: INDEX_NAME,
      enabled: false,
      content: block("{ custom_meta: { keep: true }, workshop_index: { version: 1, projects: [] } }"),
    },
  ];
  const updated = updateIndex(legacyFlow, null, incoming);
  assert.deepEqual(readIndex(updated), [incoming]);
  const parsed = parseYaml([...updated[0].content.matchAll(/<%#([\s\S]*?)%>/g)][0][1]);
  assert.deepEqual(parsed.custom_meta, { keep: true });
});

test("error details surface single-line YAML errors, duplicate blocks, missing fields, and duplicate project_id", () => {
  assert.throws(
    () => entryIdentity(block("workshop_entry: [broken")),
    (error) => {
      assert.match(error.message, /workshop_entry YAML 损坏或重复（.+）/);
      assert.ok(!error.message.includes("\n"), `expected single-line error, got: ${error.message}`);
      return true;
    },
  );
  const valid = block("workshop_entry: {version: 1, project_id: project, entry_key: entry, version_id: v1}");
  assert.throws(() => entryIdentity(`${valid}\n${valid}`), /存在多个 workshop_entry 块/);
  assert.throws(
    () => entryIdentity(block("workshop_entry: {version: 2, project_id: p}")),
    /version、entry_key、version_id/,
  );
  assert.throws(
    () =>
      readIndex([
        {
          name: INDEX_NAME,
          content: block(
            "workshop_index:\n  version: 1\n  projects:\n    - {project_id: dup-p, version_id: v1}\n    - {project_id: dup-p, version_id: v2}",
          ),
        },
      ]),
    /重复的 project_id：dup-p/,
  );
  assert.throws(
    () =>
      readIndex([
        {
          name: INDEX_NAME,
          content: block("workshop_index:\n  version: 1\n  projects:\n    - {project_id: p-only}"),
        },
      ]),
    /缺少有效的 project_id 或 version_id/,
  );
});
