import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import {
  artifactFormat,
  changeChannelRelease,
  channelBuildPaths,
  checkChannelAliases,
  digest,
  isBuildForChannel,
  releaseMarker,
} from "../scripts/client-release.mjs";

const old = Buffer.from("old release");
const next = Buffer.from("next release");
const legacy = { revision: digest(old), version: "1.0.0", buildTokenHash: digest("old-token") };
const build = { revision: digest(next), version: "1.0.1", buildTokenHash: digest("next-token") };

function deployment({ fail } = {}) {
  let selected = legacy;
  const artifacts = new Map();
  const served = () => (selected.artifactFormat === artifactFormat ? artifacts.get(selected.revision) : old);
  const run = (rollback = false) =>
    changeChannelRelease({
      build,
      bytes: next,
      rollback,
      expectedRevision: build.revision,
      readCurrent: () => JSON.stringify(selected),
      checkAliases: () => {
        if (fail === "routing") throw new Error("bypasses Worker");
        return served();
      },
      ensureArtifact: async (revision, bytes) => {
        if (fail === "upload") throw new Error("R2 unavailable");
        if (bytes) artifacts.set(revision, bytes);
        assert.equal(digest(artifacts.get(revision)), revision);
      },
      compareAndSwap: async (before, after) => {
        if (fail === "switch") return false;
        if (JSON.stringify(selected) !== before) return false;
        selected = after;
        return true;
      },
      now: () => "2026-12-19T00:00:00.000Z",
    });
  return { run, served, selected: () => selected, artifacts };
}

test("a routing error, artifact failure or rejected switch leaves the old build consumable", async () => {
  for (const [fail, reason] of [
    ["routing", /bypasses Worker/],
    ["upload", /R2 unavailable/],
    ["switch", /changed during publication/],
  ]) {
    const deploy = deployment({ fail });
    await assert.rejects(deploy.run(), reason);
    assert.deepEqual(deploy.selected(), legacy);
    assert.deepEqual(deploy.served(), old);
    assert.equal(deploy.artifacts.has(build.revision), fail === "switch");
  }
});

test("publishing retains original bytes and rollback selects them without rebuilding", async () => {
  const deploy = deployment();
  await deploy.run();
  assert.deepEqual(deploy.served(), next);
  assert.equal(deploy.selected().buildTokenHash, build.buildTokenHash);
  assert.deepEqual(deploy.artifacts.get(legacy.revision), old);
  const selected = deploy.selected();
  await deploy.run();
  assert.deepEqual(deploy.selected(), selected);
  await deploy.run(true);
  assert.deepEqual(deploy.served(), old);
  assert.equal(deploy.selected().buildTokenHash, legacy.buildTokenHash);
  await assert.rejects(deploy.run(true), /does not match the rollback request/);
  assert.deepEqual(deploy.served(), old);
});

test("a legacy query alias bypassing the Worker blocks publication before storage changes", async () => {
  const origins = ["https://workshop.example", "https://assets.example"];
  const seen = new Set();
  const checkAliases = () =>
    checkChannelAliases({
      origins,
      path: "/client/stable/index.js",
      fetchAlias: async (url) => {
        const { origin, search } = new URL(url);
        seen.add(origin + search);
        const bypass = origin === origins[1] && search !== "";
        return new Response(old, {
          headers: bypass
            ? { "cache-control": "public, max-age=300" }
            : {
                "cache-control": "no-store",
                "x-workshop-client-release": releaseMarker,
                "x-workshop-client-authority": origins[0],
              },
        });
      },
    });
  await assert.rejects(
    changeChannelRelease({
      build,
      bytes: next,
      readCurrent: () => JSON.stringify(legacy),
      checkAliases,
      ensureArtifact: () => assert.fail("routing failure must not stage any object"),
      compareAndSwap: () => assert.fail("routing failure must not switch D1"),
    }),
    /assets\.example\/client\/stable\/index\.js\?v=/,
  );
  assert.deepEqual(seen, new Set(origins.flatMap((origin) => [origin, origin + "?v=workshop-release-probe"])));
});

test("query aliases must serve the same bytes even when both hosts report the pointer Worker", async () => {
  const origins = ["https://workshop.example", "https://assets.example"];
  const response = (bytes) =>
    new Response(bytes, {
      headers: {
        "cache-control": "no-store",
        "x-workshop-client-release": releaseMarker,
        "x-workshop-client-authority": origins[0],
      },
    });
  const base = { origins, path: "/client/stable/index.js" };
  await assert.rejects(
    checkChannelAliases({
      ...base,
      fetchAlias: async (url) => response(new URL(url).search && url.startsWith(origins[1]) ? old : next),
    }),
    /do not serve the same build/,
  );
  assert.deepEqual(await checkChannelAliases({ ...base, fetchAlias: async () => response(next) }), next);
});

test("build outputs distinct primary and compatibility bundles that match manifests, pin channel at runtime, and dry-run publish cleanly", async (t) => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "cw-client-build-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));

  const defaultOrigin = "https://workshop.example";
  execFileSync(process.execPath, ["scripts/build.mjs", "--outdir", outDir], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      CW_DEFAULT_ORIGIN: defaultOrigin,
      CW_CLIENT_BUILD_TOKEN: "",
      CW_CLIENT_COMPATIBILITY_BUILD_TOKEN: "",
    },
    encoding: "utf8",
  });

  const primaryPaths = channelBuildPaths(outDir, "stable");
  const stagingPaths = channelBuildPaths(outDir, "staging");
  const compatPaths = channelBuildPaths(outDir, "compatibility");
  assert.deepEqual(primaryPaths, stagingPaths);
  assert.equal(primaryPaths.label, "dist/index.js");
  assert.equal(compatPaths.label, "dist/compatibility/index.js");

  const primaryBytes = await readFile(primaryPaths.bundlePath);
  const compatBytes = await readFile(compatPaths.bundlePath);
  const primaryManifest = JSON.parse(await readFile(primaryPaths.manifestPath, "utf8"));
  const compatManifest = JSON.parse(await readFile(compatPaths.manifestPath, "utf8"));

  assert.equal(digest(primaryBytes), primaryManifest.revision);
  assert.equal(digest(compatBytes), compatManifest.revision);
  assert.notEqual(primaryManifest.revision, compatManifest.revision);
  assert.notEqual(primaryManifest.buildTokenHash, compatManifest.buildTokenHash);
  assert.equal(primaryManifest.pinnedChannel, undefined);
  assert.equal(compatManifest.pinnedChannel, "compatibility");

  assert.equal(isBuildForChannel(primaryManifest, "stable"), true);
  assert.equal(isBuildForChannel(primaryManifest, "staging"), true);
  assert.equal(isBuildForChannel(primaryManifest, "compatibility"), false);
  assert.equal(isBuildForChannel(compatManifest, "compatibility"), true);
  assert.equal(isBuildForChannel(compatManifest, "stable"), false);
  assert.equal(isBuildForChannel(compatManifest, "staging"), false);

  // Run each built bundle in an eval-like context without document.currentScript or script URLs.
  const runInEvalHost = (bundleSource) => {
    const readKeys = [];
    const actions = new Map();
    const accountStorage = {
      getItem(key) {
        readKeys.push(key);
        return null;
      },
      setItem() {},
    };
    const hostWindowObj = {
      addEventListener() {},
      document: {
        body: {},
        createElement: () => ({ style: {}, remove() {} }),
        getElementById: () => null,
      },
      SillyTavern: { getContext: () => ({ accountStorage }) },
    };
    const jqNode = {
      remove() {
        return this;
      },
      css() {
        return this;
      },
      append() {
        return this;
      },
      appendTo() {
        return this;
      },
      on() {
        return this;
      },
      text() {
        return this;
      },
      attr() {
        return this;
      },
      val() {
        return "";
      },
    };
    const jq = (arg) => {
      if (typeof arg === "function") arg();
      return jqNode;
    };
    hostWindowObj.$ = jq;
    hostWindowObj.parent = hostWindowObj;
    const context = {
      window: hostWindowObj,
      self: hostWindowObj,
      document: { currentScript: null },
      HTMLScriptElement: class HTMLScriptElement {},
      MutationObserver: class MutationObserver {
        observe() {}
        disconnect() {}
      },
      URL,
      crypto,
      console,
      $: jq,
      SillyTavern: hostWindowObj.SillyTavern,
      getScriptId: () => "card-1",
      getVariables: () => ({}),
      getButtonEvent: (name) => name,
      eventOn: (name, fn) => actions.set(name, fn),
      getScriptButtons: () => [],
      getTavernRegexes: () => [],
      updateTavernRegexesWith: async () => [],
      getWorldbookNames: () => [],
      getWorldbook: async () => [],
      createWorldbook: async () => true,
      updateWorldbookWith: async () => [],
      getCharWorldbookNames: () => ({ primary: null, additional: [] }),
    };
    vm.runInNewContext(bundleSource, context);
    // Open settings via the registered script action to trigger accountStorage key lookup.
    actions.get("工坊设置")?.();
    return readKeys;
  };

  assert.deepEqual(runInEvalHost(primaryBytes.toString("utf8")), [
    JSON.stringify(["cw-origin-v1", "stable", defaultOrigin, "card-1"]),
  ]);
  assert.deepEqual(runInEvalHost(compatBytes.toString("utf8")), [
    JSON.stringify(["cw-origin-v1", "compatibility", defaultOrigin, "card-1"]),
  ]);

  const dryRun = (extraArgs) =>
    execFileSync(process.execPath, ["scripts/publish.mjs", "--dist-dir", outDir, "--dry-run", ...extraArgs], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

  const stagingOut = dryRun(["--env", "staging", "--channel", "staging"]);
  assert.match(stagingOut, new RegExp(primaryManifest.revision));
  assert.match(stagingOut, /dist\/index\.js/);

  const stagingCompatOut = dryRun(["--env", "staging", "--channel", "compatibility"]);
  assert.match(stagingCompatOut, new RegExp(compatManifest.revision));
  assert.match(stagingCompatOut, /dist\/compatibility\/index\.js/);

  const prodStableOut = dryRun(["--env", "production", "--channel", "stable", "--allow-production"]);
  assert.match(prodStableOut, new RegExp(primaryManifest.revision));
  assert.match(prodStableOut, /dist\/index\.js/);

  const prodCompatOut = dryRun(["--env", "production", "--channel", "compatibility", "--allow-production"]);
  assert.match(prodCompatOut, new RegExp(compatManifest.revision));
  assert.match(prodCompatOut, /dist\/compatibility\/index\.js/);

  // Publishing an unpinned primary artifact to the compatibility channel must fail closed.
  await copyFile(primaryPaths.bundlePath, compatPaths.bundlePath);
  await copyFile(primaryPaths.manifestPath, compatPaths.manifestPath);
  assert.throws(
    () => dryRun(["--env", "staging", "--channel", "compatibility"]),
    /Built client manifest does not match dist\/compatibility\/index\.js for channel compatibility/,
  );
});
