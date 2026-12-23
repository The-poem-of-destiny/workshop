import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { loadClient } from "./load-client.mjs";

const lib = await loadClient("lib");

test("legacy worldbook downloads accept a bare array but reject an empty one", () => {
  assert.equal(lib.worldbookEntries([{ uid: 4 }])[0].entryKey, "uid:4");
  assert.throws(() => lib.worldbookEntries([]));
});

test("legacy regex containers normalize to entry arrays", () => {
  const rule = { scriptName: "single", replaceString: "x" };
  const [legacy] = lib.regexEntries({ regex_scripts: [{ script_name: "old", replace_string: "" }] });
  assert.equal(legacy.scriptName, "old");
  assert.equal(legacy.replaceString, "");
  assert.throws(() => lib.regexEntries({ scripts: [] }));
  assert.throws(() => lib.regexEntries({ scripts: [rule], regex_scripts: [rule] }));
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

test("pinned compatibility channel never falls back to stable when script URL is missing, blob, eval, or proxied", async () => {
  const prod = "https://workshop.poem-of-destiny.3378469.xyz";
  const staging = "https://workshop-staging.poem-of-destiny.3378469.xyz";
  const evalUrl = lib.detectCurrentScriptUrl(null, "Error\n    at eval (<anonymous>:1:1)");
  for (const scriptUrl of [
    null,
    undefined,
    "",
    evalUrl,
    "blob:https://tavern.example/550e8400-e29b-41d4-a716-446655440000",
    "https://cdn.example/custom-proxy/workshop.js",
  ]) {
    assert.deepEqual(lib.resolveScriptRuntime(scriptUrl, prod, "compatibility"), {
      channel: "compatibility",
      defaultOrigin: prod,
    });
  }
  assert.deepEqual(
    lib.resolveScriptRuntime(
      "https://assets-staging.poem-of-destiny.3378469.xyz/client/compatibility/index.js",
      prod,
      "compatibility",
    ),
    { channel: "compatibility", defaultOrigin: staging },
  );
  assert.deepEqual(
    lib.resolveScriptRuntime(
      "https://workshop-staging.poem-of-destiny.3378469.xyz/client/compatibility/index.js?v=2",
      prod,
      "compatibility",
    ),
    { channel: "compatibility", defaultOrigin: staging },
  );
  assert.deepEqual(
    lib.resolveScriptRuntime(
      "https://assets-staging.poem-of-destiny.3378469.xyz/client/staging/index.js",
      prod,
      "compatibility",
    ),
    { channel: "compatibility", defaultOrigin: staging },
  );
  assert.deepEqual(
    lib.resolveScriptRuntime(
      "https://assets.poem-of-destiny.3378469.xyz/client/compatibility/index.js",
      prod,
      "compatibility",
    ),
    { channel: "compatibility", defaultOrigin: prod },
  );

  // Verify origin-settings honors __CW_CLIENT_CHANNEL__ even when document.currentScript throws.
  const bundleOriginSettings = async (pinnedChannel) => {
    const { outputFiles } = await build({
      entryPoints: ["./src/origin-settings.ts"],
      bundle: true,
      format: "iife",
      globalName: "originSettings",
      define: {
        __CW_DEFAULT_ORIGIN__: JSON.stringify(prod),
        __CW_CLIENT_CHANNEL__: JSON.stringify(pinnedChannel),
      },
      write: false,
    });
    return {
      ...vm.runInNewContext(`${outputFiles[0].text}\noriginSettings.SCRIPT_RUNTIME`, {
        document: {
          get currentScript() {
            throw new Error("sandboxed host");
          },
        },
      }),
    };
  };
  assert.deepEqual(await bundleOriginSettings("compatibility"), {
    channel: "compatibility",
    defaultOrigin: prod,
  });
  assert.deepEqual(await bundleOriginSettings(""), {
    channel: "stable",
    defaultOrigin: prod,
  });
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

test("resolveHostOriginParam propagates http, https, and exact tauri://localhost only", () => {
  assert.equal(
    lib.resolveHostOriginParam({ protocol: "https:", origin: "https://tavern.example" }),
    "https://tavern.example",
  );
  assert.equal(
    lib.resolveHostOriginParam({ protocol: "http:", origin: "http://127.0.0.1:8000" }),
    "http://127.0.0.1:8000",
  );
  assert.equal(lib.resolveHostOriginParam({ protocol: "tauri:", origin: "tauri://localhost" }), "tauri://localhost");
  assert.equal(lib.resolveHostOriginParam({ protocol: "tauri:", origin: "tauri://other" }), null);
  assert.equal(lib.resolveHostOriginParam({ protocol: "file:", origin: "null" }), null);
  assert.equal(lib.resolveHostOriginParam({ protocol: "https:", origin: "null" }), null);
  assert.equal(lib.resolveHostOriginParam({ protocol: "http:", origin: "null" }), null);
});

test("openExternalUrlInHost validates URLs, prefers Tauri opener, and falls back to bare window.open", async (t) => {
  const workshopOrigin = "https://workshop.example";
  const localOrigin = "http://192.168.1.10:8787";

  // Reject dangerous or disallowed URLs before invoking any host API.
  const openSpy = t.mock.fn(() => ({ closed: false }));
  const invokeSpy = t.mock.fn(async () => undefined);
  const host = { __TAURI__: { core: { invoke: invokeSpy } }, open: openSpy };
  for (const bad of [
    "",
    "   ",
    null,
    123,
    "javascript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,<h1>hi</h1>",
    "http://evil.example/oauth",
    "https://user:pass@discord.com/oauth2",
    `https://discord.com/${"a".repeat(4090)}`,
  ]) {
    await assert.rejects(() => lib.openExternalUrlInHost(host, bad, workshopOrigin));
  }
  assert.equal(invokeSpy.mock.callCount(), 0);
  assert.equal(openSpy.mock.callCount(), 0);

  // Tauri opener succeeds directly without calling host.open.
  const tauriRes = await lib.openExternalUrlInHost(host, "https://discord.com/oauth2/authorize?x=1", workshopOrigin);
  assert.deepEqual(tauriRes, { opened: true });
  assert.equal(invokeSpy.mock.callCount(), 1);
  assert.deepEqual(invokeSpy.mock.calls[0].arguments, [
    "plugin:opener|open_url",
    { url: "https://discord.com/oauth2/authorize?x=1" },
  ]);
  assert.equal(openSpy.mock.callCount(), 0);

  // Tauri opener failure falls back to host.open(url, "_blank") with NO window features.
  const warnMock = t.mock.method(console, "warn", () => {});
  const failingTauriHost = {
    __TAURI__: {
      core: {
        invoke: async () => {
          throw new Error("permission denied");
        },
      },
    },
    open: t.mock.fn(() => ({ closed: false })),
  };
  const fallbackRes = await lib.openExternalUrlInHost(
    failingTauriHost,
    "http://192.168.1.10:8787/api/v1/auth/flow",
    localOrigin,
  );
  assert.deepEqual(fallbackRes, { opened: true });
  assert.equal(warnMock.mock.callCount(), 1);
  assert.equal(failingTauriHost.open.mock.callCount(), 1);
  assert.deepEqual(failingTauriHost.open.mock.calls[0].arguments, [
    "http://192.168.1.10:8787/api/v1/auth/flow",
    "_blank",
  ]);

  // Mobile compat flag reports opened even when host.open returns null, and localhost http is allowed.
  const mobileHost = {
    __TAURITAVERN_MOBILE_WINDOW_OPEN_COMPAT__: true,
    open: t.mock.fn(() => null),
  };
  assert.deepEqual(await lib.openExternalUrlInHost(mobileHost, "http://127.0.0.1:8787/auth", workshopOrigin), {
    opened: true,
  });
  assert.deepEqual(mobileHost.open.mock.calls[0].arguments, ["http://127.0.0.1:8787/auth", "_blank"]);

  // __TAURI_INTERNALS__.invoke is called as a method (preserving `this`).
  const internalsHost = {
    __TAURI_INTERNALS__: {
      marker: "bound",
      async invoke(cmd, args) {
        assert.equal(this.marker, "bound");
        assert.equal(cmd, "plugin:opener|open_url");
        assert.deepEqual(args, { url: "https://discord.com/oauth2/authorize?internals=1" });
      },
    },
    open: t.mock.fn(() => null),
  };
  assert.equal(lib.hasNativeExternalOpener(internalsHost), true);
  assert.deepEqual(
    await lib.openExternalUrlInHost(internalsHost, "https://discord.com/oauth2/authorize?internals=1", workshopOrigin),
    { opened: true },
  );
  assert.equal(internalsHost.open.mock.callCount(), 0);

  // __TAURITAVERN__ and __TAURITAVERN_HOST__ report opened when host.open returns null,
  // but report opened: false when host.open is missing or throws.
  const ttHost = { __TAURITAVERN__: { api: {} }, open: t.mock.fn(() => null) };
  const ttMetaHost = { __TAURITAVERN_HOST__: { kind: "mobile" }, open: t.mock.fn(() => null) };
  const ttMissingOpen = { __TAURITAVERN__: { api: {} } };
  const ttThrowingOpen = {
    __TAURITAVERN__: { api: {} },
    open: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(await lib.openExternalUrlInHost(ttHost, "https://discord.com/oauth2/authorize", workshopOrigin), {
    opened: true,
  });
  assert.deepEqual(
    await lib.openExternalUrlInHost(ttMetaHost, "https://discord.com/oauth2/authorize", workshopOrigin),
    {
      opened: true,
    },
  );
  assert.deepEqual(
    await lib.openExternalUrlInHost(ttMissingOpen, "https://discord.com/oauth2/authorize", workshopOrigin),
    { opened: false },
  );
  assert.deepEqual(
    await lib.openExternalUrlInHost(ttThrowingOpen, "https://discord.com/oauth2/authorize", workshopOrigin),
    { opened: false },
  );

  // Blocked popup without mobile compat reports opened: false.
  const blockedHost = { open: t.mock.fn(() => null) };
  assert.deepEqual(await lib.openExternalUrlInHost(blockedHost, "http://localhost:8787/auth", workshopOrigin), {
    opened: false,
  });

  // hasNativeExternalOpener is true for Tauri/TauriTavern hosts, false for plain browsers.
  assert.equal(lib.hasNativeExternalOpener(host), true);
  assert.equal(lib.hasNativeExternalOpener(mobileHost), true);
  assert.equal(lib.hasNativeExternalOpener(ttHost), true);
  assert.equal(lib.hasNativeExternalOpener(ttMetaHost), true);
  assert.equal(lib.hasNativeExternalOpener(blockedHost), false);
});
