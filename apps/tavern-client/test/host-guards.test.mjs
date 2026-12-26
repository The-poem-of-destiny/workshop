import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { INSTALL_WRITE_PROTOCOL, MANUAL_ASSOCIATION_PROTOCOL } from "@workshop/contracts/install";
import { WORLDBOOK_MANAGER_PROTOCOL } from "@workshop/contracts/worldbook-manager";
import { build } from "esbuild";
import { worldbook as persistBook } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

const { CharacterWriteConflict, checkCharacterFilename, worldbookFilenameError } = await loadClient(
  "character-target",
  "worldbook-filename",
);

const WORKSHOP_ORIGIN = "https://workshop.example";
const CLIENT_VERSION = "0.3.0";
const CLIENT_BUILD_TOKEN = "test-build-token-0123456789";
const HOST_INSTANCES_KEY = Symbol.for("creative_workshop.official_host_instances");

let bundledClientPromise = null;
function getBundledClientSource() {
  if (!bundledClientPromise) {
    bundledClientPromise = build({
      entryPoints: ["src/index.ts"],
      bundle: true,
      format: "iife",
      platform: "browser",
      target: ["chrome83", "es2020"],
      write: false,
      logLevel: "silent",
      define: {
        __CW_CLIENT_VERSION__: JSON.stringify(CLIENT_VERSION),
        __CW_CLIENT_BUILD_TOKEN__: JSON.stringify(CLIENT_BUILD_TOKEN),
        __CW_CLIENT_BUILT_AT__: JSON.stringify("2026-12-23T00:00:00.000Z"),
        __CW_DEFAULT_ORIGIN__: JSON.stringify(WORKSHOP_ORIGIN),
        __CW_CLIENT_CHANNEL__: JSON.stringify(""),
      },
    }).then((result) => result.outputFiles[0].text);
  }
  return bundledClientPromise;
}

function makeFakeDom() {
  let doc;
  class FakeNode {
    constructor(tag) {
      this.tag = tag;
      this.ownerDocument = doc;
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this.id = "";
      this.className = "";
      this.title = "";
      this.src = "";
      this.type = "";
      this.parentNode = null;
      this.parentElement = null;
      this.isConnected = false;
      this._textContent = "";
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(value) {
      this._textContent = String(value);
      this.children = [];
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === "object") {
          node.parentNode = this;
          node.parentElement = this;
          node.isConnected = true;
        }
        this.children.push(node);
      }
    }
    insertBefore(node, referenceNode) {
      if (node && typeof node === "object") {
        node.parentNode = this;
        node.parentElement = this;
        node.isConnected = true;
      }
      const index = referenceNode ? this.children.indexOf(referenceNode) : -1;
      if (index >= 0) this.children.splice(index, 0, node);
      else this.children.push(node);
      return node;
    }
    getBoundingClientRect() {
      return { width: 1280, height: 844 };
    }
    remove() {
      this.isConnected = false;
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
        this.parentNode = null;
        this.parentElement = null;
      }
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    addEventListener(name, fn) {
      const list = this.listeners.get(name) ?? [];
      list.push(fn);
      this.listeners.set(name, list);
    }
    removeEventListener(name, fn) {
      const list = this.listeners.get(name) ?? [];
      this.listeners.set(
        name,
        list.filter((item) => item !== fn),
      );
    }
    focus() {}
    querySelector() {
      return null;
    }
    attachShadow() {
      this.shadowRoot = new FakeNode("#shadow");
      return this.shadowRoot;
    }
  }

  const body = new FakeNode("body");
  body.isConnected = true;
  doc = {
    body,
    documentElement: body,
    activeElement: null,
    createElement(tag) {
      return new FakeNode(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
    getElementById(id) {
      return body.children.find((child) => child.id === id) ?? null;
    },
    querySelector() {
      return null;
    },
  };
  body.ownerDocument = doc;
  return { doc, body };
}

function createLockManager() {
  const queues = new Map();
  const requestWaiters = new Map();
  return {
    waitForNextRequest(name) {
      return new Promise((resolve) => {
        const list = requestWaiters.get(name) ?? [];
        list.push(resolve);
        requestWaiters.set(name, list);
      });
    },
    async request(name, callback) {
      const prior = queues.get(name) ?? Promise.resolve();
      let release;
      const current = new Promise((resolve) => {
        release = resolve;
      });
      queues.set(
        name,
        prior.then(() => current),
      );
      const waiters = requestWaiters.get(name);
      if (waiters?.length) {
        requestWaiters.delete(name);
        for (const notify of waiters) notify();
      }
      await prior;
      try {
        return await callback({ name, mode: "exclusive" });
      } finally {
        release();
      }
    },
  };
}

function makeBookIntent(overrides = {}) {
  return {
    action: "install",
    targetWorldbook: "BookA",
    project: {
      id: "proj-1",
      version: "1.0.0",
      title: "测试作品",
      entries: { worldbook: 1, regex: 0, start: 0 },
    },
    files: {
      worldbook: JSON.stringify({
        entries: [{ uid: 1, name: "[工坊][DLC][其他][测试作品]条目一", content: "测试内容" }],
      }),
    },
    ...overrides,
  };
}

async function createHostHarness(options = {}) {
  const code = await getBundledClientSource();
  const { doc, body } = makeFakeDom();

  const localStore = new Map([["cw_agreement_accepted", "true"]]);
  const accountStore = new Map();
  const books = new Map(
    Object.entries(options.books ?? { BookA: [], BookB: [] }).map(([name, rows]) => [
      name,
      rows.map((row) => persistBook(row)),
    ]),
  );
  const messageListeners = [];
  const buttonHandlers = new Map();
  const posted = [];
  const waiters = new Map();
  let requestSeq = 0;

  let scriptId = options.scriptId ?? "script-1";
  let storageBroken = Boolean(options.storageBroken);
  let omitLocks = Boolean(options.omitLocks);
  let hostOriginValue = options.hostOrigin ?? "http://127.0.0.1:8000";
  const requestHeadersValue = options.requestHeaders ?? { "X-CSRF-Token": "csrf-secret-123" };
  let worldbookWrites = 0;
  let updateBookHook = options.updateBookHook ?? null;
  let compatCalls = 0;
  let compatHandler =
    options.compatHandler ??
    (async (url) => {
      const parsed = new URL(String(url));
      return {
        ok: true,
        json: async () => ({
          channel: parsed.searchParams.get("channel"),
          compatible: true,
          required: parsed.searchParams.get("version"),
          publishedAt: "2026-12-23T00:00:00.000Z",
        }),
      };
    });
  let hostFetchCalls = [];
  let usersMeHandler =
    options.usersMeHandler ??
    (async () => ({
      ok: true,
      json: async () => ({ handle: "alice", created: 1700000000000 }),
    }));

  const toWorldInfo = (rows) => ({
    entries: Object.fromEntries(rows.map((row, idx) => [row.uid ?? idx, structuredClone(row)])),
  });

  const localStorageObj = {
    get length() {
      if (storageBroken) throw new Error("SecurityError: storage disabled");
      return localStore.size;
    },
    getItem(key) {
      if (storageBroken) throw new Error("SecurityError: storage disabled");
      return localStore.has(key) ? localStore.get(key) : null;
    },
    setItem(key, value) {
      if (storageBroken) throw new Error("SecurityError: storage disabled");
      localStore.set(key, String(value));
    },
    removeItem(key) {
      if (storageBroken) throw new Error("SecurityError: storage disabled");
      localStore.delete(key);
    },
  };

  const accountStorage = {
    getItem(key) {
      return accountStore.has(key) ? accountStore.get(key) : null;
    },
    setItem(key, value) {
      accountStore.set(key, String(value));
    },
  };

  const lockManager = createLockManager();
  const fakeJQuery = (arg) => {
    if (typeof arg === "function") {
      arg();
      return fakeJQuery;
    }
    return {
      remove() {
        return this;
      },
      css() {
        return this;
      },
      text() {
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
    };
  };

  const stContext = {
    characterId: 0,
    characters: [{ name: "Tester", avatar: "hero.png", data: { extensions: { regex_scripts: [] } } }],
    accountStorage,
    getRequestHeaders: options.omitRequestHeaders ? undefined : () => ({ ...requestHeadersValue }),
    loadWorldInfo: async (name) => (books.has(name) ? toWorldInfo(books.get(name)) : null),
    saveWorldInfo: async () => {},
  };

  const hostWin = {
    document: doc,
    $: fakeJQuery,
    location: {
      get href() {
        return hostOriginValue === "null" ? "about:blank" : `${hostOriginValue}/`;
      },
      get origin() {
        return hostOriginValue;
      },
      get protocol() {
        return hostOriginValue === "null" ? "about:" : new URL(hostOriginValue).protocol;
      },
      pathname: "/",
    },
    get localStorage() {
      if (storageBroken) throw new Error("SecurityError: storage disabled");
      return localStorageObj;
    },
    get navigator() {
      return omitLocks ? {} : { locks: lockManager };
    },
    SillyTavern: { getContext: () => stContext },
    toastr: { error() {} },
    addEventListener(type, fn) {
      if (type === "message") messageListeners.push(fn);
    },
    removeEventListener(type, fn) {
      if (type === "message") {
        const idx = messageListeners.indexOf(fn);
        if (idx >= 0) messageListeners.splice(idx, 1);
      }
    },
    fetch: async (url, init) => {
      const target = String(url);
      hostFetchCalls.push({ url, target, init });
      if (target.endsWith("/api/users/me")) {
        return usersMeHandler(url, init);
      }
      if (target === "/api/worldinfo/get") {
        const { name } = JSON.parse(String(init?.body ?? "{}"));
        return {
          ok: true,
          json: async () => (books.has(name) ? toWorldInfo(books.get(name)) : { entries: {} }),
        };
      }
      if (target === "/api/worldinfo/list") {
        return {
          ok: true,
          json: async () => [...books.keys()].map((file_id) => ({ file_id })),
        };
      }
      throw new Error(`Unexpected host.fetch: ${target}`);
    },
  };
  hostWin.parent = hostWin;
  hostWin.window = hostWin;

  let timeOffsetMs = 0;
  class SandboxDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(Date.now() + timeOffsetMs);
      else super(...args);
    }
    static now() {
      return Date.now() + timeOffsetMs;
    }
  }

  const sandbox = {
    window: hostWin,
    self: hostWin,
    document: doc,
    location: hostWin.location,
    get navigator() {
      return hostWin.navigator;
    },
    get localStorage() {
      return hostWin.localStorage;
    },
    $: fakeJQuery,
    SillyTavern: hostWin.SillyTavern,
    URL,
    Date: SandboxDate,
    TextEncoder,
    AbortController,
    AbortSignal,
    crypto: globalThis.crypto,
    console,
    setTimeout: (...args) => {
      const handle = setTimeout(...args);
      handle?.unref?.();
      return handle;
    },
    clearTimeout,
    HTMLScriptElement: class HTMLScriptElement {},
    MutationObserver: class MutationObserver {
      observe() {}
      disconnect() {}
    },
    fetch: async (url, init) => {
      compatCalls += 1;
      return compatHandler(url, init);
    },
    eventOn(name, fn) {
      buttonHandlers.set(name, fn);
    },
    getButtonEvent: (name) => `btn:${name}`,
    getScriptButtons: () => [{ name: "命定创意工坊" }, { name: "工坊设置" }],
    getScriptId: () => scriptId,
    getVariables: () => ({}),
    ...(options.omitRegexApi ? {} : { getTavernRegexes: () => [] }),
    updateTavernRegexesWith: async () => [],
    getWorldbookNames: () => [...books.keys()],
    getCharWorldbookNames: () => ({ primary: "BookA", additional: [] }),
    ...(options.globalWorldbooks ? { getGlobalWorldbookNames: () => [...options.globalWorldbooks] } : {}),
    ...(options.characterRegexEnabled !== undefined
      ? { isCharacterTavernRegexesEnabled: () => options.characterRegexEnabled }
      : {}),
    getWorldbook: async (name) => structuredClone(books.get(name) ?? []),
    createWorldbook: async (name, entries = []) => {
      books.set(
        name,
        entries.map((row) => persistBook(row)),
      );
      return true;
    },
    updateWorldbookWith: async (name, updater) => {
      worldbookWrites += 1;
      const current = structuredClone(books.get(name) ?? []);
      const next = updater(current);
      if (updateBookHook) {
        return updateBookHook({ name, current, next, books });
      }
      books.set(
        name,
        structuredClone(next).map((row) => persistBook(row)),
      );
      return next;
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);

  let frame = null;
  function openOverlay() {
    buttonHandlers.get("btn:命定创意工坊")();
    const overlay = body.children.find((node) => node.id === "cw-overlay");
    assert.ok(overlay, "overlay must be mounted");
    const backdrop = overlay.shadowRoot.children.find((node) => node.className === "cw-backdrop");
    frame = backdrop.children[0].children[1];
    frame.contentWindow = {
      postMessage(payload, targetOrigin) {
        const cloned = structuredClone(payload);
        const entry = { payload: cloned, targetOrigin };
        posted.push(entry);
        const key = cloned?.requestId;
        if (key && waiters.has(key)) {
          const resolve = waiters.get(key);
          waiters.delete(key);
          resolve(entry);
        }
      },
    };
    return frame;
  }

  function dispatchMessage(event) {
    for (const listener of [...messageListeners]) {
      listener(event);
    }
  }

  function sendFromFrame(data, origin = WORKSHOP_ORIGIN) {
    const requestId = data.requestId ?? `req-${++requestSeq}`;
    const payload = { ...data, requestId };
    const promise = new Promise((resolve) => {
      waiters.set(requestId, resolve);
    });
    dispatchMessage({
      origin,
      source: frame.contentWindow,
      data: payload,
    });
    return promise.then((entry) => entry.payload);
  }

  function closeOverlayViaCloseMessage() {
    dispatchMessage({
      origin: WORKSHOP_ORIGIN,
      source: frame.contentWindow,
      data: { type: "cw:close" },
    });
    const ask = [...posted].reverse().find((entry) => entry.payload?.type === "cw:request-close-state");
    assert.ok(ask, "close guard should ask iframe for close state");
    dispatchMessage({
      origin: WORKSHOP_ORIGIN,
      source: frame.contentWindow,
      data: { type: "cw:close-state", requestId: ask.payload.requestId, dirty: false },
    });
  }

  const originAccountKey = JSON.stringify(["cw-origin-v1", "stable", WORKSHOP_ORIGIN, scriptId]);

  return {
    hostWin,
    books,
    localStore,
    accountStore,
    originAccountKey,
    lockManager,
    posted,
    openOverlay,
    closeOverlayViaCloseMessage,
    dispatchMessage,
    sendFromFrame,
    getFrame: () => frame,
    getWorldbookWrites: () => worldbookWrites,
    getCompatCalls: () => compatCalls,
    resetCompatCalls: () => {
      compatCalls = 0;
    },
    setCompatHandler: (fn) => {
      compatHandler = fn;
    },
    advanceTime: (ms) => {
      timeOffsetMs += ms;
    },
    invalidateCompat: () => {
      dispatchMessage({
        origin: WORKSHOP_ORIGIN,
        source: frame.contentWindow,
        data: { type: "cw:invalidate-compatibility" },
      });
    },
    getHostFetchCalls: () => hostFetchCalls,
    clearHostFetchCalls: () => {
      hostFetchCalls = [];
    },
    setUsersMeHandler: (fn) => {
      usersMeHandler = fn;
    },
    setUpdateBookHook: (fn) => {
      updateBookHook = fn;
    },
    setScriptId: (next) => {
      scriptId = next;
    },
    setWorkshopOriginOverride: (nextOrigin) => {
      accountStore.set(originAccountKey, nextOrigin);
    },
    setStorageBroken: (broken) => {
      storageBroken = broken;
    },
    setOmitLocks: (omit) => {
      omitLocks = omit;
    },
    setHostOrigin: (next) => {
      hostOriginValue = next;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Character filename guard (src/character-target.ts)
// ---------------------------------------------------------------------------

test("checkCharacterFilename rejects SillyTavern .png aliasing, missing/wrong suffix, empty names, separators, and NUL", () => {
  const invalid = [
    // SillyTavern 1.19.1 .png stripping / aliasing & empty stem
    "a.png.png",
    "hero.png.bak.png",
    ".png.png",
    ".png",
    "   .png",
    // Missing or wrong-case suffix / trailing whitespace
    "hero",
    "hero.jpg",
    "hero.png.bak",
    "hero.PNG",
    "HERO.PNG",
    "hero.png ",
    // Empty / whitespace-only
    "",
    "   ",
    "\t\n",
    // Path separators and NUL byte
    "dir/hero.png",
    "../hero.png",
    "dir\\hero.png",
    "/hero.png",
    "hero\0.png",
    "hero.png\0",
  ];
  for (const avatar of invalid) {
    assert.throws(
      () => checkCharacterFilename(avatar),
      (error) => error instanceof CharacterWriteConflict && /重命名角色卡/.test(error.message),
      `expected checkCharacterFilename(${JSON.stringify(avatar)}) to throw CharacterWriteConflict`,
    );
  }
});

test("checkCharacterFilename accepts valid single-suffix .png filenames", () => {
  const valid = ["hero.png", "A.png", "命定之诗 角色.png", "my hero.png", "hero.v2.png", "hero.v2.final.png"];
  for (const avatar of valid) {
    assert.doesNotThrow(() => checkCharacterFilename(avatar), `expected ${JSON.stringify(avatar)} to be valid`);
  }
});

// ---------------------------------------------------------------------------
// 2. Worldbook filename guard (src/worldbook-filename.ts)
// ---------------------------------------------------------------------------

test("worldbookFilenameError rejects empty, invalid filesystem chars, control chars, dot-only/trailing dot-space, and Windows reserved names", () => {
  const empty = ["", "   ", "\t\n"];
  for (const name of empty) {
    assert.ok(worldbookFilenameError(name), `empty name ${JSON.stringify(name)} must fail`);
  }

  for (const ch of ["/", "\\", "?", ":", "<", ">", "*", "|", '"']) {
    assert.ok(worldbookFilenameError(`book${ch}name`), `illegal char ${JSON.stringify(ch)} must fail`);
  }

  for (const code of [0x00, 0x07, 0x1f, 0x7f, 0x80, 0x9f]) {
    assert.ok(
      worldbookFilenameError(`book${String.fromCharCode(code)}name`),
      `control char 0x${code.toString(16)} must fail`,
    );
  }
  assert.equal(worldbookFilenameError("book name"), null);
  assert.equal(worldbookFilenameError("book~name"), null);
  assert.equal(worldbookFilenameError("book\u00a0name"), null);

  // Directory traversal / dot-only and trailing spaces or dots (sanitize-filename aliases)
  for (const name of [".", "..", "...", "book.", "book..", "book ", "book. ", "con "]) {
    assert.ok(worldbookFilenameError(name), `dot/trailing-space alias ${JSON.stringify(name)} must fail`);
  }
  for (const name of ["my.book", "my book", ".hidden", "命定世界书"]) {
    assert.equal(worldbookFilenameError(name), null, `valid name ${JSON.stringify(name)} must pass`);
  }

  // Windows reserved names (bare and with .ext, case-insensitive)
  const reservedBases = [
    "CON",
    "PRN",
    "AUX",
    "NUL",
    ...Array.from({ length: 10 }, (_, i) => `COM${i}`),
    ...Array.from({ length: 10 }, (_, i) => `LPT${i}`),
  ];
  for (const base of reservedBases) {
    assert.ok(worldbookFilenameError(base), `${base} must fail`);
    assert.ok(worldbookFilenameError(base.toLowerCase()), `${base.toLowerCase()} must fail`);
    assert.ok(worldbookFilenameError(`${base.toLowerCase()}.txt`), `${base.toLowerCase()}.txt must fail`);
    assert.ok(worldbookFilenameError(`${base}.json`), `${base}.json must fail`);
  }

  // Non-reserved lookalikes must pass
  for (const allowed of ["console", "nullify", "con1", "lpt10", "com", "aux_book", "mycon"]) {
    assert.equal(worldbookFilenameError(allowed), null, `non-reserved name ${JSON.stringify(allowed)} must pass`);
  }
});

test("worldbookFilenameError enforces exact 255-byte UTF-8 limit including .json suffix", () => {
  // ASCII: 250 + 5 (".json") = 255 allowed; 251 + 5 = 256 rejected
  assert.equal(worldbookFilenameError("a".repeat(250)), null);
  assert.ok(worldbookFilenameError("a".repeat(251)));

  // CJK (3 UTF-8 bytes each): 83*3 = 249 (+5 = 254) allowed; +1 ASCII = 255 allowed; +2 ASCII = 256 rejected; 84*3 = 252 (+5 = 257) rejected
  assert.equal(worldbookFilenameError("汉".repeat(83)), null);
  assert.equal(worldbookFilenameError("汉".repeat(83) + "a"), null);
  assert.ok(worldbookFilenameError("汉".repeat(83) + "aa"));
  assert.ok(worldbookFilenameError("汉".repeat(84)));
});

// ---------------------------------------------------------------------------
// 3. Host Runtime Guards (src/index.ts)
// ---------------------------------------------------------------------------

test("liveOfficialInstanceCount prunes dead/throwing instances and blocks duplicate live instances across probes, writes, manual ops, and withInstallLock", async () => {
  const h = await createHostHarness();
  h.openOverlay();

  const instances = h.hostWin[HOST_INSTANCES_KEY];
  assert.equal(instances.size, 1);

  // Dead and throwing instance callbacks must be pruned without false-blocking.
  instances.set("dead-instance", () => false);
  instances.set("throwing-instance", () => {
    throw new Error("detached iframe");
  });
  const readyOk = await h.sendFromFrame({ type: "cw:ready" });
  assert.equal(readyOk.connected, true);
  assert.equal(readyOk.duplicateHost, undefined);
  assert.equal(readyOk.installCompatibility?.state, "compatible");
  assert.equal(instances.size, 1);
  assert.equal(instances.has("dead-instance"), false);
  assert.equal(instances.has("throwing-instance"), false);

  // Create a valid preview before introducing a 2nd live official instance.
  const previewRes = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(previewRes.ok, true);
  const previewId = previewRes.result.previewId;

  // Register a second live official instance.
  instances.set("second-live", () => true);
  h.resetCompatCalls();
  h.clearHostFetchCalls();

  for (const probeType of ["cw:ready", "cw:request-context"]) {
    const res = await h.sendFromFrame({ type: probeType });
    assert.equal(res.type, "cw:context");
    assert.equal(res.connected, false);
    assert.equal(res.duplicateHost, true);
    assert.match(res.error, /多个创意工坊客户端脚本/);
  }
  assert.equal(h.getCompatCalls(), 0, "duplicate host probe must not call compatibility endpoint");

  // All write handlers must be blocked; cw:confirm-install must include writeOutcome: "not_started".
  const blockedPreview = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(blockedPreview.ok, false);
  assert.match(blockedPreview.message, /多个创意工坊客户端脚本/);

  const blockedConfirm = await h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId,
  });
  assert.equal(blockedConfirm.ok, false);
  assert.equal(blockedConfirm.writeOutcome, "not_started");
  assert.match(blockedConfirm.message, /多个创意工坊客户端脚本/);

  const blockedRepair = await h.sendFromFrame({
    type: "cw:repair-ambiguous",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbooks: ["BookA"],
    repairIds: [],
  });
  assert.equal(blockedRepair.ok, false);
  assert.match(blockedRepair.message, /多个创意工坊客户端脚本/);

  const blockedConvert = await h.sendFromFrame({
    type: "cw:convert-legacy",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbooks: ["BookA"],
  });
  assert.equal(blockedConvert.ok, false);
  assert.match(blockedConvert.message, /多个创意工坊客户端脚本/);

  // Manual association handlers must also be blocked without touching /api/users/me.
  for (const manualType of ["cw:manual-list", "cw:manual-find", "cw:manual-associate", "cw:manual-unlink"]) {
    const res = await h.sendFromFrame({
      type: manualType,
      manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
      manual: {},
    });
    assert.equal(res.ok, false);
    assert.match(res.message, /多个创意工坊客户端脚本/);
  }
  assert.equal(h.getHostFetchCalls().length, 0);
  assert.equal(h.getWorldbookWrites(), 0);

  // Remove 2nd instance, then hold the install Web Lock while starting confirm-install and
  // inject a 2nd live instance right before the lock is released so withInstallLock rejects it.
  instances.delete("second-live");
  let releaseLock;
  const lockHeld = new Promise((resolve) => {
    releaseLock = resolve;
  });
  let lockAcquired;
  const waitLockAcquired = new Promise((resolve) => {
    lockAcquired = resolve;
  });
  const holder = h.lockManager.request("creative-workshop:install-host", async () => {
    lockAcquired();
    await lockHeld;
  });
  await waitLockAcquired;

  const secondQueued = h.lockManager.waitForNextRequest("creative-workshop:install-host");
  const confirmPromise = h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId,
  });
  // Wait deterministically until confirm-install passes pre-checks and queues on the Web Lock.
  await secondQueued;
  instances.set("late-second-live", () => true);
  releaseLock();
  await holder;

  const lockBlocked = await confirmPromise;
  assert.equal(lockBlocked.ok, false);
  assert.equal(lockBlocked.writeOutcome, "content_not_written");
  assert.match(lockBlocked.message, /多个创意工坊客户端脚本/);
  assert.equal(h.getWorldbookWrites(), 0, "withInstallLock must stop before any worldbook write");
});

test("compatibility checks map all server/network states accurately and block non-compatible install preview/confirm with writeOutcome: not_started", async () => {
  const h = await createHostHarness();
  h.openOverlay();

  // First get a valid preview while compatible so we can test cw:confirm-install blocking too.
  const initialPreview = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(initialPreview.ok, true);
  const previewId = initialPreview.result.previewId;

  const cases = [
    {
      name: "compatible",
      handler: async (url, init) => {
        assert.ok(
          init?.signal && typeof init.signal.aborted === "boolean",
          "compatibility fetch must pass AbortSignal",
        );
        const parsed = new URL(String(url));
        return {
          ok: true,
          json: async () => ({
            channel: parsed.searchParams.get("channel"),
            compatible: true,
            required: parsed.searchParams.get("version"),
            publishedAt: "2026-12-23T01:02:03.000Z",
          }),
        };
      },
      expected: { state: "compatible", publishedAt: "2026-12-23T01:02:03.000Z" },
      blocksWrite: false,
    },
    {
      name: "client_unverified",
      handler: async (url) => ({
        ok: true,
        json: async () => ({
          channel: new URL(String(url)).searchParams.get("channel"),
          compatible: false,
          reason: "client_unverified",
          publishedAt: "2026-12-23T01:02:03.000Z",
        }),
      }),
      expected: { state: "client_unverified", publishedAt: "2026-12-23T01:02:03.000Z" },
      blocksWrite: true,
    },
    {
      name: "version_mismatch",
      handler: async (url) => ({
        ok: true,
        json: async () => ({
          channel: new URL(String(url)).searchParams.get("channel"),
          compatible: false,
          reason: "version_mismatch",
          required: "0.4.0",
          publishedAt: "2026-12-23T01:02:03.000Z",
        }),
      }),
      expected: { state: "version_mismatch", required: "0.4.0", publishedAt: "2026-12-23T01:02:03.000Z" },
      blocksWrite: true,
    },
    {
      name: "channel_unavailable",
      handler: async (url) => ({
        ok: true,
        json: async () => ({
          channel: new URL(String(url)).searchParams.get("channel"),
          compatible: false,
          reason: "channel_unavailable",
        }),
      }),
      expected: { state: "channel_unavailable" },
      blocksWrite: true,
    },
    {
      name: "http 503 -> unverified with diagnostic",
      handler: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      expected: { state: "unverified", diagnostic: "HTTP 503" },
      blocksWrite: true,
    },
    {
      name: "http 500 with body code and requestId -> unverified with diagnostic",
      handler: async () => ({
        ok: false,
        status: 500,
        headers: { get: (k) => (k === "x-request-id" ? "hdr-ignored" : null) },
        json: async () => ({ error: { code: "internal_error", requestId: "req-body-500" } }),
      }),
      expected: { state: "unverified", diagnostic: "HTTP 500 (internal_error) · req-body-500" },
      blocksWrite: true,
    },
    {
      name: "http 502 non-json with x-request-id header -> unverified with diagnostic",
      handler: async () => ({
        ok: false,
        status: 502,
        headers: { get: (k) => (k === "x-request-id" ? "req-hdr-502" : null) },
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      }),
      expected: { state: "unverified", diagnostic: "HTTP 502 · req-hdr-502" },
      blocksWrite: true,
    },
    {
      name: "network error -> unverified",
      handler: async () => {
        throw new Error("ECONNRESET");
      },
      expected: { state: "unverified" },
      blocksWrite: true,
    },
    {
      name: "timeout / abort -> unverified",
      handler: async () => {
        const err = new Error("The operation was aborted.");
        err.name = "AbortError";
        throw err;
      },
      expected: { state: "unverified" },
      blocksWrite: true,
    },
  ];

  for (const tc of cases) {
    h.setCompatHandler(tc.handler);
    h.invalidateCompat();
    const ctx = await h.sendFromFrame({ type: "cw:request-context" });
    assert.equal(ctx.connected, true, tc.name);
    assert.deepEqual(ctx.installCompatibility, tc.expected, tc.name);

    if (tc.blocksWrite) {
      const prev = await h.sendFromFrame({
        type: "cw:preview-install",
        installWriteProtocol: INSTALL_WRITE_PROTOCOL,
        intent: makeBookIntent(),
      });
      assert.equal(prev.ok, false, `${tc.name}: preview must reject`);
      assert.match(prev.message, /无法确认当前客户端可安装/);

      // Even if a malicious frame injects intent.action="uninstall" on confirm-install,
      // the stored install preview action must still require compatibility verification.
      const conf = await h.sendFromFrame({
        type: "cw:confirm-install",
        installWriteProtocol: INSTALL_WRITE_PROTOCOL,
        previewId,
        intent: { action: "uninstall" },
      });
      assert.equal(conf.ok, false, `${tc.name}: confirm must reject`);
      assert.equal(conf.writeOutcome, "not_started", `${tc.name}: pre-write confirm rejection must tag not_started`);
      assert.match(conf.message, /无法确认当前客户端可安装/);
    }
  }
  assert.equal(h.getWorldbookWrites(), 0);
});

test("local operations honor verifiedFrame across transient unverified network blips, but explicit non-compatible responses revoke verifiedFrame", async () => {
  const h = await createHostHarness();
  h.openOverlay();

  // 1. Verify frame as compatible and install a worldbook project so uninstall/migrate have a real target.
  const ready = await h.sendFromFrame({ type: "cw:ready" });
  assert.equal(ready.installCompatibility?.state, "compatible");

  const installPreview = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(installPreview.ok, true);
  const installConfirm = await h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId: installPreview.result.previewId,
  });
  assert.equal(installConfirm.ok, true);
  const instanceId = installConfirm.result.instanceId;

  // 2. Simulate transient network failure (unverified) after the 5-min positive cache expires.
  h.setCompatHandler(async () => ({ ok: false, status: 502, json: async () => ({}) }));
  h.advanceTime(5 * 60_000 + 1);
  const ctxDuringBlip = await h.sendFromFrame({ type: "cw:request-context" });
  assert.equal(ctxDuringBlip.installCompatibility?.state, "unverified");

  // Remote install is blocked during transient unverified.
  const blockedInstall = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent({
      project: { id: "proj-2", version: "1.0.0", entries: { worldbook: 1, regex: 0, start: 0 } },
    }),
  });
  assert.equal(blockedInstall.ok, false);

  // Local ops (migrate, uninstall, convert-legacy, repair-ambiguous) reuse verifiedFrame cleanly.
  const migratePreview = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: { action: "migrate", instanceId, targetWorldbook: "BookB" },
  });
  assert.equal(migratePreview.ok, true, "migrate preview should succeed during transient unverified");

  const uninstallPreview = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: { action: "uninstall", instanceId },
  });
  assert.equal(uninstallPreview.ok, true, "uninstall preview should succeed during transient unverified");

  const convertRes = await h.sendFromFrame({
    type: "cw:convert-legacy",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbooks: ["BookA", "BookB"],
  });
  assert.equal(convertRes.ok, true, "convert-legacy should succeed during transient unverified");

  const repairRes = await h.sendFromFrame({
    type: "cw:repair-ambiguous",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbooks: ["BookA", "BookB"],
    repairIds: [],
  });
  // Empty repairIds reaches executeAmbiguousRepairs (past compatibility guard!) rather than failing compatibility.
  assert.doesNotMatch(repairRes.message ?? "", /无法确认当前客户端可安装/);

  // 3. Explicit non-compatible states must clear verifiedFrame and block even local ops.
  for (const reason of ["client_unverified", "version_mismatch", "channel_unavailable"]) {
    // Re-verify frame first so each explicit rejection independently proves revocation.
    h.setCompatHandler(async (url) => {
      const parsed = new URL(String(url));
      return {
        ok: true,
        json: async () => ({
          channel: parsed.searchParams.get("channel"),
          compatible: true,
          required: parsed.searchParams.get("version"),
        }),
      };
    });
    assert.equal((await h.sendFromFrame({ type: "cw:request-context" })).installCompatibility?.state, "compatible");

    h.setCompatHandler(async (url) => ({
      ok: true,
      json: async () => ({
        channel: new URL(String(url)).searchParams.get("channel"),
        compatible: false,
        reason,
        ...(reason === "version_mismatch" ? { required: "9.9.9" } : {}),
      }),
    }));
    h.advanceTime(5 * 60_000 + 1);
    const revokedCtx = await h.sendFromFrame({ type: "cw:request-context" });
    assert.equal(revokedCtx.installCompatibility?.state, reason);

    // Switch back to transient 500: because verifiedFrame was cleared, local ops must remain blocked.
    h.setCompatHandler(async () => ({ ok: false, status: 500, json: async () => ({}) }));

    const blockedConvert = await h.sendFromFrame({
      type: "cw:convert-legacy",
      installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      worldbooks: ["BookA", "BookB"],
    });
    assert.equal(blockedConvert.ok, false, `${reason}: convert-legacy must be blocked after revocation`);
    assert.match(blockedConvert.message, /无法确认当前客户端可安装/);

    const blockedRepair = await h.sendFromFrame({
      type: "cw:repair-ambiguous",
      installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      worldbooks: ["BookA", "BookB"],
      repairIds: [],
    });
    assert.equal(blockedRepair.ok, false, `${reason}: repair-ambiguous must be blocked after revocation`);
    assert.match(blockedRepair.message, /无法确认当前客户端可安装/);

    const blockedUninstall = await h.sendFromFrame({
      type: "cw:preview-install",
      installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      intent: { action: "uninstall", instanceId },
    });
    assert.equal(blockedUninstall.ok, false, `${reason}: uninstall preview must be blocked after revocation`);
    assert.match(blockedUninstall.message, /无法确认当前客户端可安装/);

    const blockedMigrate = await h.sendFromFrame({
      type: "cw:preview-install",
      installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      intent: { action: "migrate", instanceId, targetWorldbook: "BookB" },
    });
    assert.equal(blockedMigrate.ok, false, `${reason}: migrate preview must be blocked after revocation`);
    assert.match(blockedMigrate.message, /无法确认当前客户端可安装/);
  }
});

test("confirm-install tags writeOutcome: not_started only on pre-write rejections and preserves post-entry InstallWriteError outcomes", async () => {
  const h = await createHostHarness();
  h.openOverlay();

  const p1 = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(p1.ok, true);

  // 1. Pre-write protocol mismatch -> writeOutcome: "not_started"
  const badProto = await h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: "wrong-protocol",
    previewId: p1.result.previewId,
  });
  assert.equal(badProto.ok, false);
  assert.equal(badProto.writeOutcome, "not_started");
  assert.match(badProto.message, /写入协议不匹配/);

  // 2. Origin drift while verifyFrame is in flight -> "会话已关闭" + writeOutcome: "not_started"
  let releaseCompat;
  let notifyCompatEntered;
  const compatEntered = new Promise((resolve) => {
    notifyCompatEntered = resolve;
  });
  h.setCompatHandler(
    () =>
      new Promise((resolve) => {
        notifyCompatEntered();
        releaseCompat = () =>
          resolve({
            ok: true,
            json: async () => ({
              channel: "stable",
              compatible: true,
              required: CLIENT_VERSION,
            }),
          });
      }),
  );
  h.invalidateCompat();
  const driftedConfirmPromise = h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId: p1.result.previewId,
  });
  await compatEntered;
  h.setWorkshopOriginOverride("https://other-workshop.example");
  releaseCompat();
  const driftedConfirm = await driftedConfirmPromise;
  assert.equal(driftedConfirm.ok, false);
  assert.equal(driftedConfirm.writeOutcome, "not_started");
  assert.match(driftedConfirm.message, /会话已关闭/);
  assert.equal(h.getWorldbookWrites(), 0);

  // Restore origin and test overlay closed while verifyFrame is in flight -> zero writes, no reply to closed frame.
  h.setWorkshopOriginOverride("");
  h.invalidateCompat();
  let releaseClosedCompat;
  let notifyClosedCompatEntered;
  const closedCompatEntered = new Promise((resolve) => {
    notifyClosedCompatEntered = resolve;
  });
  h.setCompatHandler(
    () =>
      new Promise((resolve) => {
        notifyClosedCompatEntered();
        releaseClosedCompat = () =>
          resolve({
            ok: true,
            json: async () => ({
              channel: "stable",
              compatible: true,
              required: CLIENT_VERSION,
            }),
          });
      }),
  );
  const beforeCloseCount = h.posted.length;
  h.dispatchMessage({
    origin: WORKSHOP_ORIGIN,
    source: h.getFrame().contentWindow,
    data: {
      type: "cw:confirm-install",
      requestId: "closed-confirm",
      installWriteProtocol: INSTALL_WRITE_PROTOCOL,
      previewId: p1.result.previewId,
    },
  });
  await closedCompatEntered;
  h.closeOverlayViaCloseMessage();
  releaseClosedCompat();
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  assert.equal(h.getWorldbookWrites(), 0, "closed session must not enter write handler");
  assert.equal(
    h.posted.slice(beforeCloseCount).some((m) => m.payload?.requestId === "closed-confirm"),
    false,
    "closed overlay must not post late confirm reply",
  );

  // Reopen overlay with compatible handler for post-entry failure tests.
  h.openOverlay();
  h.setCompatHandler(async (url) => {
    const parsed = new URL(String(url));
    return {
      ok: true,
      json: async () => ({
        channel: parsed.searchParams.get("channel"),
        compatible: true,
        required: parsed.searchParams.get("version"),
      }),
    };
  });

  // 3. Post-entry failure after updateBook proposes replacement -> preserves writeOutcome: "partial_write"
  const p2 = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(p2.ok, true);
  h.setUpdateBookHook(async () => {
    throw new Error("disk IO interrupted");
  });
  const partialRes = await h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId: p2.result.previewId,
  });
  assert.equal(partialRes.ok, false);
  assert.equal(partialRes.writeOutcome, "partial_write");
  assert.notEqual(partialRes.writeOutcome, "not_started");

  // 4. Post-entry bindWorldbook failure after worldbook verified -> preserves writeOutcome: "worldbook_written_binding_unconfirmed"
  h.setUpdateBookHook(null);
  const p3 = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent({ bindWorldbook: true }),
  });
  assert.equal(p3.ok, true);
  const bindUnconfirmed = await h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId: p3.result.previewId,
  });
  assert.equal(bindUnconfirmed.ok, false);
  assert.equal(bindUnconfirmed.writeOutcome, "worldbook_written_binding_unconfirmed");
  assert.notEqual(bindUnconfirmed.writeOutcome, "not_started");

  // 5. Non-confirm write handler failure after entering handler does NOT get tagged writeOutcome: "not_started"
  const convertFail = await h.sendFromFrame({
    type: "cw:convert-legacy",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbooks: ["NonExistentBook"],
  });
  assert.equal(convertFail.ok, false);
  assert.equal(convertFail.writeOutcome, undefined);
});

test("reuses positive compatibility result across ready/preview/confirm until cw:invalidate-compatibility clears it", async () => {
  const h = await createHostHarness();
  h.openOverlay();
  h.resetCompatCalls();

  const ready = await h.sendFromFrame({ type: "cw:ready" });
  assert.equal(ready.installCompatibility?.state, "compatible");
  const preview = await h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  assert.equal(preview.ok, true);
  const confirm = await h.sendFromFrame({
    type: "cw:confirm-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    previewId: preview.result.previewId,
  });
  assert.equal(confirm.ok, true);
  assert.equal(h.getCompatCalls(), 1);

  h.setCompatHandler(async (url) => ({
    ok: true,
    json: async () => ({
      channel: new URL(String(url)).searchParams.get("channel"),
      compatible: false,
      reason: "version_mismatch",
      required: "9.9.9",
    }),
  }));
  h.invalidateCompat();
  const afterInvalidate = await h.sendFromFrame({ type: "cw:request-context" });
  assert.equal(afterInvalidate.installCompatibility?.state, "version_mismatch");
  assert.equal(h.getCompatCalls(), 2);
});

test("stale in-flight compatibility probe cannot resurrect verifiedFrame or authorize writes after invalidation", async () => {
  const h = await createHostHarness({
    books: { BookA: [], BookB: [] },
  });
  h.openOverlay();

  // 1. Slow probe P1 starts before invalidation; P2 resolves version_mismatch after invalidation; P1 resolves late with compatible.
  let releaseP1;
  let notifyP1Entered;
  const p1Entered = new Promise((resolve) => {
    notifyP1Entered = resolve;
  });
  h.setCompatHandler(
    (url) =>
      new Promise((resolve) => {
        notifyP1Entered();
        releaseP1 = () =>
          resolve({
            ok: true,
            json: async () => ({
              channel: new URL(String(url)).searchParams.get("channel"),
              compatible: true,
              required: CLIENT_VERSION,
            }),
          });
      }),
  );
  h.dispatchMessage({
    origin: WORKSHOP_ORIGIN,
    source: h.getFrame().contentWindow,
    data: { type: "cw:request-context", requestId: "stale-probe" },
  });
  await p1Entered;

  h.invalidateCompat();
  h.setCompatHandler(async (url) => ({
    ok: true,
    json: async () => ({
      channel: new URL(String(url)).searchParams.get("channel"),
      compatible: false,
      reason: "version_mismatch",
      required: "9.9.9",
    }),
  }));
  const p2 = await h.sendFromFrame({ type: "cw:request-context" });
  assert.equal(p2.installCompatibility?.state, "version_mismatch");

  releaseP1();
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  assert.equal(
    h.posted.some((msg) => msg.payload?.type === "cw:context" && msg.payload?.requestId === "stale-probe"),
    false,
    "stale pre-invalidation cw:context reply must be dropped",
  );

  h.setCompatHandler(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  const blockedConvert = await h.sendFromFrame({
    type: "cw:convert-legacy",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    worldbooks: ["BookA", "BookB"],
  });
  assert.equal(blockedConvert.ok, false);
  assert.match(blockedConvert.message, /无法确认当前客户端可安装/);

  // 2. An in-flight preview-install started before invalidation must be rejected even if its probe resolves compatible.
  let releasePreviewProbe;
  let notifyPreviewProbeEntered;
  const previewProbeEntered = new Promise((resolve) => {
    notifyPreviewProbeEntered = resolve;
  });
  h.setCompatHandler(
    (url) =>
      new Promise((resolve) => {
        notifyPreviewProbeEntered();
        releasePreviewProbe = () =>
          resolve({
            ok: true,
            json: async () => ({
              channel: new URL(String(url)).searchParams.get("channel"),
              compatible: true,
              required: CLIENT_VERSION,
            }),
          });
      }),
  );
  const previewPromise = h.sendFromFrame({
    type: "cw:preview-install",
    installWriteProtocol: INSTALL_WRITE_PROTOCOL,
    intent: makeBookIntent(),
  });
  await previewProbeEntered;
  h.invalidateCompat();
  releasePreviewProbe();
  const previewResult = await previewPromise;
  assert.equal(previewResult.ok, false);
  assert.match(previewResult.message, /无法确认当前客户端可安装/);
  assert.equal(h.getWorldbookWrites(), 0);
});

test("manualStorage verifies same-origin /api/users/me with CSRF headers and rejects non-OK, timeout, invalid payload, drift, and localManual guard violations", async () => {
  const h = await createHostHarness({
    books: {
      BookA: [{ uid: 1, name: "[工坊][DLC][其他][测试作品]条目一", content: "正文" }],
    },
  });
  h.openOverlay();

  // 1. Valid request verifies exact fetch options, real timeout signal wiring, and account-scoped storage.
  const ctx = await h.sendFromFrame({ type: "cw:ready" });
  assert.equal(ctx.manualAssociationProtocol, MANUAL_ASSOCIATION_PROTOCOL);

  const okList = await h.sendFromFrame({
    type: "cw:manual-list",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
  });
  assert.equal(okList.ok, true);
  assert.deepEqual(okList.result, { associations: [] });
  const meCall = h.getHostFetchCalls().find((call) => call.target.endsWith("/api/users/me"));
  assert.ok(meCall, "manual-list must fetch /api/users/me");
  assert.equal(meCall.url.href, "http://127.0.0.1:8000/api/users/me");
  assert.equal(meCall.init.method, "GET");
  assert.deepEqual(meCall.init.headers, { "X-CSRF-Token": "csrf-secret-123" });
  assert.equal(meCall.init.credentials, "same-origin");
  assert.equal(meCall.init.redirect, "error");
  assert.equal(meCall.init.cache, "no-store");
  assert.ok(meCall.init.signal && typeof meCall.init.signal.aborted === "boolean");
  assert.equal(meCall.init.signal.aborted, false);

  // Save a manual association for alice and verify bob's session cannot read alice's associations.
  const found = await h.sendFromFrame({
    type: "cw:manual-find",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
    manual: { projectId: "proj-manual", title: "测试作品", scope: { kind: "worldbook", name: "BookA" } },
  });
  assert.equal(found.ok, true);
  assert.equal(found.result.candidates.length, 1);
  const assoc = await h.sendFromFrame({
    type: "cw:manual-associate",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
    manual: { scanId: found.result.scanId, tokens: [found.result.candidates[0].token] },
  });
  assert.equal(assoc.ok, true);
  const aliceList = await h.sendFromFrame({
    type: "cw:manual-list",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
  });
  assert.equal(aliceList.ok, true);
  assert.equal(aliceList.result.associations.length, 1);
  h.setUsersMeHandler(async () => ({ ok: true, json: async () => ({ handle: "bob", created: 1700000000000 }) }));
  const bobList = await h.sendFromFrame({
    type: "cw:manual-list",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
  });
  assert.equal(bobList.ok, true);
  assert.deepEqual(bobList.result, { associations: [] });

  // 2. Non-OK response, fetch timeout/abort, invalid JSON, invalid identity payload -> all rejected cleanly.
  const badMeCases = [
    { name: "HTTP 401", handler: async () => ({ ok: false, status: 401, json: async () => ({}) }) },
    { name: "HTTP 500", handler: async () => ({ ok: false, status: 500, json: async () => ({}) }) },
    {
      name: "fetch abort / timeout",
      handler: async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      },
    },
    {
      name: "invalid JSON body",
      handler: async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      }),
    },
    {
      name: "missing created field",
      handler: async () => ({ ok: true, json: async () => ({ handle: "alice" }) }),
    },
    {
      name: "empty handle",
      handler: async () => ({ ok: true, json: async () => ({ handle: "   ", created: 100 }) }),
    },
    {
      name: "array payload",
      handler: async () => ({ ok: true, json: async () => ["alice", 100] }),
    },
  ];
  for (const tc of badMeCases) {
    h.setUsersMeHandler(tc.handler);
    const res = await h.sendFromFrame({
      type: "cw:manual-list",
      manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
    });
    assert.equal(res.ok, false, `${tc.name} must fail manual-list`);
    assert.match(res.message, /无法核对并保存手动关联/);
  }

  // 3. workshopOrigin() drift during /api/users/me fetch -> returns null / rejects.
  h.setUsersMeHandler(async () => {
    h.setWorkshopOriginOverride("https://drifted.example");
    return { ok: true, json: async () => ({ handle: "alice", created: 1700000000000 }) };
  });
  const originDrift = await h.sendFromFrame({
    type: "cw:manual-list",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
  });
  assert.equal(originDrift.ok, false);
  assert.match(originDrift.message, /无法核对并保存手动关联/);
  h.setWorkshopOriginOverride("");

  // 4. getScriptId() drift during /api/users/me fetch -> returns null / rejects.
  h.setUsersMeHandler(async () => {
    h.setScriptId("script-other");
    return { ok: true, json: async () => ({ handle: "alice", created: 1700000000000 }) };
  });
  const scriptDrift = await h.sendFromFrame({
    type: "cw:manual-list",
    manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
  });
  assert.equal(scriptDrift.ok, false);
  assert.match(scriptDrift.message, /无法核对并保存手动关联/);
  h.setScriptId("script-1");

  // 5. localManual rejects wrong manualAssociationProtocol without fetching /api/users/me.
  h.clearHostFetchCalls();
  h.setUsersMeHandler(async () => ({ ok: true, json: async () => ({ handle: "alice", created: 1700000000000 }) }));
  const badProtocol = await h.sendFromFrame({
    type: "cw:manual-list",
    manualAssociationProtocol: "wrong-manual-protocol",
  });
  assert.equal(badProtocol.ok, false);
  assert.match(badProtocol.message, /暂不支持手动关联/);
  assert.equal(h.getHostFetchCalls().length, 0);

  // 6. Unavailable browser storage, missing Web Locks, or opaque "null" origin -> context omits protocol & localManual rejects without fetching.
  for (const [label, disable, restore] of [
    ["broken localStorage", () => h.setStorageBroken(true), () => h.setStorageBroken(false)],
    ["missing navigator.locks", () => h.setOmitLocks(true), () => h.setOmitLocks(false)],
    ["opaque null origin", () => h.setHostOrigin("null"), () => h.setHostOrigin("http://127.0.0.1:8000")],
  ]) {
    disable();
    h.clearHostFetchCalls();
    const unavailableCtx = await h.sendFromFrame({ type: "cw:request-context" });
    assert.equal(
      unavailableCtx.manualAssociationProtocol,
      undefined,
      `${label}: context must omit manualAssociationProtocol`,
    );
    const unavailableManual = await h.sendFromFrame({
      type: "cw:manual-list",
      manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL,
    });
    assert.equal(unavailableManual.ok, false, `${label}: manual-list must reject`);
    assert.match(unavailableManual.message, /暂不支持手动关联/);
    assert.equal(h.getHostFetchCalls().length, 0, `${label}: must not fetch /api/users/me`);
    restore();
  }
});

test("a missing regex API does not prevent startup or worldbook browsing", async () => {
  const h = await createHostHarness({ omitRegexApi: true });
  h.openOverlay();
  const request = (type) => h.sendFromFrame({ type, worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL });
  assert.equal((await request("cw:regex-snapshot")).ok, false);
  assert.equal((await request("cw:wb-snapshot")).ok, true);
});

test("worldbook manager protocol advertises in cw:context, enforces protocol and duplicate guards, and runs locally without compat fetch", async () => {
  const h = await createHostHarness({
    books: {
      BookA: [{ uid: 1, name: "[DLC][测试]条目一", enabled: true, content: "内容一" }],
      GlobalB: [{ uid: 2, name: "[全局]条目二", enabled: false, content: "内容二" }],
    },
    globalWorldbooks: ["GlobalB"],
    characterRegexEnabled: true,
    compatHandler: async () => {
      throw new Error("offline");
    },
  });
  h.openOverlay();

  const ctx = await h.sendFromFrame({ type: "cw:request-context" });
  assert.equal(ctx.connected, true);
  assert.equal(ctx.worldbookManagerProtocol, WORLDBOOK_MANAGER_PROTOCOL);
  assert.deepEqual(ctx.worldbooks.global, ["GlobalB"]);

  const compatBefore = h.getCompatCalls();

  // Wrong protocol is rejected.
  const badProto = await h.sendFromFrame({
    type: "cw:wb-snapshot",
    worldbookManagerProtocol: "wrong-protocol",
  });
  assert.equal(badProto.ok, false);
  assert.match(badProto.message, /协议不匹配/);

  // Valid snapshot works even when online compatibility endpoint is offline (no extra compat call).
  const snap = await h.sendFromFrame({
    type: "cw:wb-snapshot",
    worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL,
  });
  assert.equal(snap.ok, true);
  assert.deepEqual(
    snap.result.books.map((b) => b.name),
    ["BookA", "GlobalB"],
  );
  assert.equal("content" in snap.result.entries[0], false);

  const detail = await h.sendFromFrame({
    type: "cw:wb-read-entry",
    worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL,
    bookName: "BookA",
    uid: 1,
  });
  assert.equal(detail.ok, true);
  assert.equal(detail.result.content, "内容一");

  const regexSnap = await h.sendFromFrame({
    type: "cw:regex-snapshot",
    worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL,
  });
  assert.equal(regexSnap.ok, true);
  assert.equal(regexSnap.result.character, "hero.png");
  assert.equal(regexSnap.result.characterRegexEnabled, true);
  assert.equal(h.getCompatCalls(), compatBefore);
});
