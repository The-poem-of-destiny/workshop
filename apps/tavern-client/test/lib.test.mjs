import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-client-lib-"));
const outfile = path.join(dir, "lib.mjs");
await build({
  entryPoints: [path.resolve("src/lib.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const lib = await import(pathToFileURL(outfile).href);

test("entry keys prefer explicit project keys, then uid, then index", () => {
  assert.equal(lib.entryKey({ uid: 4, extensions: { cw_entry_key: "uid:4" } }, 0), "uid:4");
  assert.equal(lib.entryKey({ uid: "x" }, 0), "uid:x");
  assert.equal(lib.entryKey({ extensions: { cw_entry_id: 9 } }, 0), "uid:9");
  assert.equal(lib.entryKey({ comment: "no id" }, 7), "index:7");
});

test("worldbook and regex containers normalize to entry arrays", () => {
  assert.equal(lib.worldbookEntries({ entries: [{ uid: 1 }] }).length, 1);
  assert.equal(lib.worldbookEntries({ entries: { a: { uid: 1 }, b: { uid: 2 } } }).length, 2);
  assert.equal(lib.worldbookEntries([]).length, 0);
  assert.equal(lib.regexEntries({ regex_scripts: [{ scriptName: "x" }] }).length, 1);
  assert.equal(lib.regexEntries({ scriptName: "single" }).length, 1);
});

test("workshop origins normalize to scheme and host and reject invalid schemes", () => {
  assert.equal(
    lib.normalizeWorkshopOrigin("https://workshop.example/path?x=1", "https://fallback.example"),
    "https://workshop.example",
  );
  assert.equal(
    lib.normalizeWorkshopOrigin("http://127.0.0.1:8787/", "https://fallback.example"),
    "http://127.0.0.1:8787",
  );
  assert.equal(
    lib.normalizeWorkshopOrigin("javascript:alert(1)", "https://fallback.example"),
    "https://fallback.example",
  );
  assert.equal(lib.normalizeWorkshopOrigin("", "https://fallback.example"), "https://fallback.example");
});

test("script runtime derives staging origin and channel while preserving production fallback", () => {
  const prod = "https://workshop.poem-of-destiny.3378469.xyz";
  const stagingUrl = lib.detectCurrentScriptUrl(
    null,
    "Error\n    at https://workshop-staging.poem-of-destiny.3378469.xyz/client/staging/index.js:1:12",
  );
  assert.deepEqual(lib.resolveScriptRuntime(stagingUrl, prod), {
    channel: "staging",
    defaultOrigin: "https://workshop-staging.poem-of-destiny.3378469.xyz",
  });
  assert.deepEqual(
    lib.resolveScriptRuntime("https://assets-staging.poem-of-destiny.3378469.xyz/client/staging/index.js", prod),
    {
      channel: "staging",
      defaultOrigin: "https://workshop-staging.poem-of-destiny.3378469.xyz",
    },
  );
  assert.deepEqual(
    lib.resolveScriptRuntime("https://workshop.poem-of-destiny.3378469.xyz/client/stable/index.js", prod),
    { channel: "stable", defaultOrigin: prod },
  );
  assert.deepEqual(
    lib.resolveScriptRuntime("https://assets.poem-of-destiny.3378469.xyz/client/stable/index.js", prod),
    {
      channel: "stable",
      defaultOrigin: prod,
    },
  );
  const compatUrl = lib.detectCurrentScriptUrl(
    null,
    "Error\n    at https://assets.poem-of-destiny.3378469.xyz/client/compatibility/index.js:1:12",
  );
  assert.deepEqual(lib.resolveScriptRuntime(compatUrl, prod), {
    channel: "compatibility",
    defaultOrigin: prod,
  });
  assert.deepEqual(
    lib.resolveScriptRuntime("https://workshop.poem-of-destiny.3378469.xyz/client/compatibility/index.js", prod),
    {
      channel: "compatibility",
      defaultOrigin: prod,
    },
  );
  assert.deepEqual(lib.resolveScriptRuntime("https://cdn.example/assets/1.0.0/workshop.js", prod), {
    channel: "stable",
    defaultOrigin: prod,
  });
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("close decisions protect pending edits, keep a cancelled overlay and ignore late replies", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked = [];
  const choices = [];
  const close = t.mock.fn();
  const resume = t.mock.fn();
  const guard = lib.createCloseGuard({
    nextId: () => String(asked.length + 1),
    ask: (requestId) => asked.push(requestId),
    confirm: (unknown, choose) => choices.push({ unknown, choose }),
    close,
    resume,
  });
  const reply = (requestId, dirty) => guard.receive({ type: "cw:close-state", requestId, dirty });
  guard.request();
  guard.request();
  assert.equal(asked.length, 1);
  reply(asked[0], true);
  assert.equal(choices[0].unknown, false);
  choices[0].choose(false);
  assert.equal(resume.mock.callCount(), 1);

  guard.request();
  reply(asked[0], false);
  t.mock.timers.tick(1500);
  reply(asked[1], false);
  assert.equal(choices[1].unknown, true);
  assert.equal(close.mock.callCount(), 0);
  choices[1].choose(true);
  assert.equal(close.mock.callCount(), 1);
  guard.dispose();
});

test("clean close needs one request and a disposed overlay cannot close its replacement", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const close = t.mock.fn();
  const confirm = t.mock.fn();
  const options = { nextId: () => "close", ask: () => {}, confirm, resume: () => {}, close };
  const clean = lib.createCloseGuard(options);
  clean.request();
  const reply = { type: "cw:close-state", requestId: "close", dirty: false };
  clean.receive(reply);
  assert.equal(close.mock.callCount(), 1);
  clean.dispose();

  const old = lib.createCloseGuard(options);
  old.request();
  old.dispose();
  old.receive(reply);
  t.mock.timers.tick(2000);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(confirm.mock.callCount(), 0);
});
