import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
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
      this.parentNode = null;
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
          node.isConnected = true;
        }
        this.children.push(node);
      }
    }
    insertBefore(node, referenceNode) {
      if (node && typeof node === "object") {
        node.parentNode = this;
        node.isConnected = true;
      }
      const index = referenceNode ? this.children.indexOf(referenceNode) : -1;
      if (index >= 0) this.children.splice(index, 0, node);
      else this.children.push(node);
      return node;
    }
    remove() {
      this.isConnected = false;
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
        this.parentNode = null;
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
    getBoundingClientRect() {
      return { width: 390, height: 804 };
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
      return Object.assign(new FakeNode(tag), { ownerDocument: doc });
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

function collectText(node) {
  if (!node || typeof node !== "object") return "";
  if (node.nodeType === 3) return node.textContent;
  return node.children.length > 0 ? node.children.map(collectText).join(" ") : node.textContent;
}

function findNode(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (predicate(node)) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

let builtBundlePromise = null;
let builtBundleDir = null;

async function getBuiltClientBundle() {
  if (!builtBundlePromise) {
    builtBundlePromise = (async () => {
      builtBundleDir = await mkdtemp(path.join(os.tmpdir(), "cw-chrome83-"));
      execFileSync(process.execPath, ["scripts/build.mjs", "--outdir", builtBundleDir], {
        cwd: process.cwd(),
        env: { ...process.env, CW_DEFAULT_ORIGIN: "https://workshop.example" },
      });
      return readFile(path.join(builtBundleDir, "index.js"), "utf8");
    })();
  }
  return builtBundlePromise;
}

after(async () => {
  if (builtBundleDir) await rm(builtBundleDir, { recursive: true, force: true });
});

function createChrome83Sandbox({ doc, hostWin, storage, buttonHandlers, consoleImpl = console, fetchImpl }) {
  hostWin.parent = hostWin;
  hostWin.window = hostWin;
  hostWin.navigator = {};
  const sandbox = {
    ...hostWin,
    console: consoleImpl,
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
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  };
  sandbox.document = doc;
  sandbox.globalThis = sandbox;
  return sandbox;
}

test("built tavern-client opens overlay and verifies compatibility on Chromium 83 (no replaceChildren / AbortSignal.timeout)", async () => {
  const code = await getBuiltClientBundle();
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
    location: { href: "http://127.0.0.1:8000/", origin: "http://127.0.0.1:8000", protocol: "http:", pathname: "/" },
    toastr: { error: (msg) => toastrErrors.push(msg) },
    addEventListener(type, fn) {
      if (type === "message") messageListeners.push(fn);
    },
    removeEventListener() {},
  };
  const sandbox = createChrome83Sandbox({
    doc,
    hostWin,
    storage,
    buttonHandlers,
    fetchImpl: async (url, init) => {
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
  });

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

    const agg = Object.assign(new Error("无法核实写入，请重新扫描"), {
      name: "AggregateError",
      errors: [new Error("读取失败"), new Error("回执丢失")],
    });
    assert.equal(client.isAggregateErrorLike(agg), true);
    assert.equal(client.extractDiagnostic(agg), "无法核实写入，请重新扫描；读取失败；回执丢失");
    const writeErr = new client.InstallWriteError("content_not_written", agg);
    assert.equal(writeErr.receipt, "作品内容尚未写入。无法核实写入，请重新扫描");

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

test("showHostToast renders Chromium-83-safe non-blocking banner with manual close and auto-dismiss", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { doc } = makeLegacyDom();
  const fakeWindow = { document: doc };
  fakeWindow.parent = fakeWindow;
  fakeWindow.window = fakeWindow;

  const prevWindow = globalThis.window;
  globalThis.window = fakeWindow;
  try {
    const dismiss1 = client.showHostToast("无法打开创意工坊窗口", "命定创意工坊", { durationMs: 0 });
    assert.equal(typeof dismiss1, "function");
    const stack = doc.getElementById("cw-host-toast-stack");
    assert.ok(stack, "toast stack must mount on host body");
    assert.equal(stack.style.position, "fixed");
    assert.ok(stack.style.top && stack.style.right, "must use physical top/right positioning");
    assert.equal(stack.style.inset, undefined);
    assert.equal(stack.style.gap, undefined);
    assert.equal(stack.children.length, 1);

    const toast1 = stack.children[0];
    assert.equal(toast1.attributes.get("role"), "alert");
    const closeBtn = findNode(toast1, (node) => node.tag === "button");
    assert.ok(closeBtn, "toast must include a manual close button");

    // Second toast shares the same stack, renders collapsed diagnostic details, and pauses auto-dismiss while open.
    client.showHostToast("第二条错误", "命定创意工坊", {
      durationMs: 5000,
      detail: "[命定创意工坊] CW-WINDOW\n错误：TypeError: boom",
    });
    assert.equal(stack.children.length, 2);
    const toast2 = stack.children[1];
    const details = findNode(toast2, (node) => node.tag === "details");
    assert.ok(details, "toast with detail must render collapsed <details>");
    assert.ok(!details.open, "diagnostic details must be collapsed by default");
    const copyBtn = findNode(details, (node) => node.tag === "button" && collectText(node) === "复制排障详情");
    assert.ok(copyBtn, "toast details must include copy button");

    // Clicking manual close dismisses the first toast while keeping the stack for the second
    const clickHandlers = closeBtn.listeners.get("click") ?? [];
    assert.equal(clickHandlers.length, 1);
    clickHandlers[0]();
    assert.equal(stack.children.length, 1);
    assert.equal(doc.getElementById("cw-host-toast-stack"), stack);

    // Opening <details> pauses auto-dismiss; closing it resumes the timer.
    details.open = true;
    for (const fn of details.listeners.get("toggle") ?? []) fn();
    t.mock.timers.tick(5000);
    assert.equal(stack.children.length, 1, "open diagnostic details must pause auto-dismiss");

    details.open = false;
    for (const fn of details.listeners.get("toggle") ?? []) fn();
    t.mock.timers.tick(5000);
    assert.equal(doc.getElementById("cw-host-toast-stack"), null);
  } finally {
    globalThis.window = prevWindow;
  }
});

test("built tavern-client falls back to non-blocking DOM toast (never host.alert) when toastr is missing", async () => {
  const code = await getBuiltClientBundle();
  const { FakeNode, doc } = makeLegacyDom();
  const buttonHandlers = new Map();
  let alertCalls = 0;

  FakeNode.prototype.attachShadow = () => {
    throw new TypeError("shadow unavailable");
  };

  const hostWin = {
    document: doc,
    $: (fn) => {
      if (typeof fn === "function") fn();
      return { remove() {}, appendTo() {}, on() {} };
    },
    // Deliberately omit `toastr` to exercise the non-blocking DOM toast fallback
    location: { href: "http://127.0.0.1:8000/", origin: "http://127.0.0.1:8000", protocol: "http:", pathname: "/" },
    alert: () => {
      alertCalls += 1;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const storage = new Map([["cw_agreement_accepted", "true"]]);
  const sandbox = createChrome83Sandbox({
    doc,
    hostWin,
    storage,
    buttonHandlers,
    consoleImpl: { error() {}, warn() {}, log() {} },
  });

  vm.runInNewContext(code, sandbox);

  const openHandler = buttonHandlers.get("btn:命定创意工坊");
  assert.equal(typeof openHandler, "function");
  openHandler();
  await new Promise((r) => setImmediate(r));

  assert.equal(alertCalls, 0, "must never call blocking host.alert()");
  const stack = doc.getElementById("cw-host-toast-stack");
  const toast = stack && findNode(stack, (node) => node.attributes?.get("role") === "alert");
  assert.ok(toast, "must render non-blocking fallback toast with role=alert");
  const toastText = collectText(toast);
  assert.ok(
    toastText.includes("创建工坊窗口") && toastText.includes("重试") && toastText.includes("日志查看器"),
    `unexpected toast text: ${toastText}`,
  );
  const details = findNode(toast, (node) => node.tag === "details");
  assert.ok(details, "fallback host error toast must include collapsed diagnostic details");
  assert.ok(collectText(details).includes("TypeError: shadow unavailable"));
  const closeBtn = findNode(
    toast,
    (node) => node.tag === "button" && node.attributes?.get("aria-label") === "关闭通知",
  );
  assert.ok(closeBtn, "fallback toast must include a close button");
  closeBtn.listeners.get("click")[0]();
  assert.equal(doc.getElementById("cw-host-toast-stack"), null);
});
