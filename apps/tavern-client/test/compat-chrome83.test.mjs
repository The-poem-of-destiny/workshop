import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { sanitizeWorldbookGroupName } from "@workshop/domain/worldbook-format";
import { loadClient } from "./load-client.mjs";

const client = await loadClient("install-model", "install-error", "installation", "dialogs");

function makeLegacyDom() {
  class FakeNode {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this.id = "";
      this.className = "";
      this.title = "";
      this.src = "";
      this.type = "";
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
        if (node && typeof node === "object") node.isConnected = true;
        this.children.push(node);
      }
    }
    remove() {
      this.isConnected = false;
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

  // Deliberately NO `replaceChildren` on FakeNode (simulating Chromium 83-85).
  const body = new FakeNode("body");
  body.isConnected = true;
  const doc = {
    body,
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
  return { FakeNode, body, doc };
}

test("built tavern-client opens overlay and verifies compatibility on Chromium 83 (no replaceChildren / AbortSignal.timeout)", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "cw-chrome83-"));
  try {
    execFileSync(process.execPath, ["scripts/build.mjs", "--outdir", outDir], {
      cwd: process.cwd(),
      env: { ...process.env, CW_DEFAULT_ORIGIN: "https://workshop.example" },
    });
    const code = await readFile(path.join(outDir, "index.js"), "utf8");
    const { doc, body } = makeLegacyDom();

    const storage = new Map();
    const buttonHandlers = new Map();
    const messageListeners = [];
    const postedToFrame = [];
    const toastrErrors = [];
    let fetchCalledWithAbortSignal = false;

    const fakeJQuery = (selector) => {
      if (typeof selector === "function") {
        selector();
        return fakeJQuery;
      }
      const el = {
        0: doc.createElement("div"),
        css() {
          return el;
        },
        text() {
          return el;
        },
        append() {
          return el;
        },
        appendTo() {
          return el;
        },
        remove() {
          return el;
        },
        on(event, handler) {
          if (event === "click" && typeof selector === "string" && selector.includes("同意并继续")) {
            // Immediately trigger user acceptance click on next microtask
            queueMicrotask(() => handler());
          }
          return el;
        },
      };
      return el;
    };

    const hostWin = {
      document: doc,
      $: fakeJQuery,
      location: { href: "http://127.0.0.1:8000/", origin: "http://127.0.0.1:8000", pathname: "/" },
      toastr: { error: (msg) => toastrErrors.push(msg) },
      addEventListener(type, fn) {
        if (type === "message") messageListeners.push(fn);
      },
      removeEventListener() {},
    };
    hostWin.parent = hostWin;
    hostWin.window = hostWin;
    hostWin.navigator = {};

    const sandbox = {
      ...hostWin,
      console,
      URL,
      Set,
      Map,
      Promise,
      Date,
      Math,
      JSON,
      RegExp,
      Error,
      TypeError,
      Uint8Array,
      Symbol,
      setTimeout,
      clearTimeout,
      AbortController,
      // Explicitly omit AbortSignal.timeout, structuredClone, AggregateError
      AbortSignal: {},
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
      },
      crypto: {
        getRandomValues: (arr) => {
          for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 17 + 3) & 0xff;
          return arr;
        },
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      eventOn(name, fn) {
        buttonHandlers.set(name, fn);
      },
      getButtonEvent(name) {
        return `btn:${name}`;
      },
      getScriptButtons() {
        return [{ name: "命定创意工坊" }, { name: "工坊设置" }];
      },
      getCharWorldbookNames: () => ({ primary: "main-book", additional: [] }),
      getWorldbookNames: () => ["main-book"],
      getTavernRegexes: () => [],
      updateTavernRegexesWith: async () => {},
      getVariables: () => ({}),
      getWorldbook: async () => [],
      updateWorldbookWith: async () => {},
      createWorldbook: async () => {},
      getScriptId: () => "script-1",
      fetch: async (url, init) => {
        fetchCalledWithAbortSignal = Boolean(init?.signal && typeof init.signal.aborted === "boolean");
        const parsed = new URL(String(url));
        return {
          ok: true,
          json: async () => ({
            channel: parsed.searchParams.get("channel"),
            compatible: true,
            required: parsed.searchParams.get("version"),
          }),
        };
      },
    };
    sandbox.globalThis = sandbox;

    vm.runInNewContext(code, sandbox);

    const openHandler = buttonHandlers.get("btn:命定创意工坊");
    assert.equal(typeof openHandler, "function");
    openHandler();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(toastrErrors.length, 0);
    assert.equal(storage.get("cw_agreement_accepted"), "true");
    const overlay = body.children.find((node) => node.id === "cw-overlay");
    assert.ok(overlay, "overlay must mount without Element.prototype.replaceChildren");
    const backdrop = overlay.shadowRoot.children.find((node) => node.className === "cw-backdrop");
    const card = backdrop.children[0];
    const bar = card.children[0];
    const frame = card.children[1];
    assert.equal(bar.children[0].children.length, 2, "buildStamp must render text node + buildCodeEl");

    // Simulate iframe cw:ready handshake and verify checkInstallCompatibility works without AbortSignal.timeout
    frame.contentWindow = { postMessage: (payload) => postedToFrame.push(payload) };
    for (const listener of messageListeners) {
      listener({
        origin: "https://workshop.example",
        source: frame.contentWindow,
        data: { type: "cw:ready", requestId: "r1" },
      });
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalledWithAbortSignal, true);
    const contextMsg = postedToFrame.find((m) => m.type === "cw:context");
    assert.equal(contextMsg?.installCompatibility?.state, "compatible");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test("copy, aggregate diagnostics, and worldbook group formatting work without structuredClone, AggregateError, or replaceAll", () => {
  const originalStructuredClone = globalThis.structuredClone;
  const originalAggregateError = globalThis.AggregateError;
  const originalReplaceAll = String.prototype.replaceAll;
  try {
    Object.defineProperty(globalThis, "structuredClone", { value: undefined, configurable: true, writable: true });
    Object.defineProperty(globalThis, "AggregateError", { value: undefined, configurable: true, writable: true });
    Object.defineProperty(String.prototype, "replaceAll", { value: undefined, configurable: true, writable: true });

    const source = { nested: { list: [1, 2], regex: /abc/gi, when: new Date(1700000000000) } };
    const cloned = client.copy(source);
    assert.deepEqual(cloned, source);
    assert.notEqual(cloned.nested, source.nested);
    assert.notEqual(cloned.nested.list, source.nested.list);
    assert.ok(cloned.nested.regex instanceof RegExp);
    assert.ok(cloned.nested.when instanceof Date);

    const agg = client.createAggregateError(
      [new Error("读取失败"), new Error("回滚失败")],
      "无法恢复安装记录，请重新扫描",
    );
    assert.equal(client.isAggregateErrorLike(agg), true);
    assert.equal(client.extractDiagnostic(agg), "无法恢复安装记录，请重新扫描；读取失败；回滚失败");
    const writeErr = new client.InstallWriteError("content_not_written", agg);
    assert.equal(writeErr.receipt, "作品内容尚未写入。无法恢复安装记录，请重新扫描");

    assert.equal(sanitizeWorldbookGroupName("[星穹]测试"), "【星穹】测试");
  } finally {
    Object.defineProperty(globalThis, "structuredClone", {
      value: originalStructuredClone,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "AggregateError", {
      value: originalAggregateError,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(String.prototype, "replaceAll", {
      value: originalReplaceAll,
      configurable: true,
      writable: true,
    });
  }
});

test("showCloseDialog legacy fallback sets display:block and dismisses on Escape and backdrop click", () => {
  const { FakeNode, doc } = makeLegacyDom();
  const keyListeners = new Map();
  const fakeWindow = {
    document: doc,
    $: (selector) => {
      const node = typeof selector === "string" ? new FakeNode("el") : selector;
      const api = {
        0: node,
        css() {
          return api;
        },
        text() {
          return api;
        },
        append() {
          return api;
        },
        on() {
          return api;
        },
      };
      return api;
    },
    addEventListener(type, fn, capture) {
      keyListeners.set(`${type}:${Boolean(capture)}`, fn);
    },
    removeEventListener(type, fn, capture) {
      const k = `${type}:${Boolean(capture)}`;
      if (keyListeners.get(k) === fn) keyListeners.delete(k);
    },
  };
  fakeWindow.parent = fakeWindow;
  fakeWindow.window = fakeWindow;
  doc.defaultView = fakeWindow;

  const prevWindow = globalThis.window;
  globalThis.window = fakeWindow;
  try {
    // Case 1: Escape key dismisses with discard=false and cleans up listener
    const container1 = new FakeNode("div");
    container1.ownerDocument = doc;
    let choice1 = null;
    client.showCloseDialog(container1, false, (discard) => {
      choice1 = discard;
    });
    const overlay1 = container1.children[0];
    const dialog1 = overlay1.children[0];
    assert.equal(dialog1.style.display, "block");
    assert.equal(dialog1.attributes.get("open"), "");
    assert.equal(keyListeners.has("keydown:true"), true);

    let prevented = false;
    let stopped = false;
    keyListeners.get("keydown:true")({
      key: "Escape",
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(choice1, false);
    assert.equal(keyListeners.has("keydown:true"), false);

    // Case 2: Backdrop click dismisses with discard=false
    const container2 = new FakeNode("div");
    container2.ownerDocument = doc;
    let choice2 = null;
    client.showCloseDialog(container2, true, (discard) => {
      choice2 = discard;
    });
    const overlay2 = container2.children[0];
    const clickHandlers = overlay2.listeners.get("click") ?? [];
    assert.equal(clickHandlers.length, 1);
    // Click on inner dialog does not dismiss
    clickHandlers[0]({ target: overlay2.children[0] });
    assert.equal(choice2, null);
    // Click on overlay backdrop dismisses
    clickHandlers[0]({ target: overlay2 });
    assert.equal(choice2, false);
    assert.equal(keyListeners.has("keydown:true"), false);
  } finally {
    globalThis.window = prevWindow;
  }
});
