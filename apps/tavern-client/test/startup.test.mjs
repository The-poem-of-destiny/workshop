import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import vm from "node:vm";
import { extractErrorDetail } from "../../../packages/domain/src/error-location.ts";
import { loadClient } from "./load-client.mjs";

const client = await loadClient("diagnostics", "host-runtime", "startup");

let builtBundlePromise = null;
let builtBundleDir = null;

async function getBuiltClientBundle() {
  if (!builtBundlePromise) {
    builtBundlePromise = (async () => {
      builtBundleDir = await mkdtemp(path.join(os.tmpdir(), "cw-startup-"));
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

function createDom({ rectProvider, layoutReady = true } = {}) {
  class FakeElement {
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
      this.value = "";
      this.parentNode = null;
      this.host = null;
      this.focused = false;
      this._textContent = "";
    }
    get isConnected() {
      if (this.tag === "html") return true;
      if (this.host) return this.host.isConnected;
      return Boolean(this.parentNode?.isConnected);
    }
    get parentElement() {
      return this.parentNode && this.parentNode.tag !== "#shadow" ? this.parentNode : null;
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
          if (node.parentNode) node.remove();
          node.parentNode = this;
        }
        this.children.push(node);
      }
    }
    insertBefore(node, referenceNode) {
      if (node && typeof node === "object") {
        if (node.parentNode) node.remove();
        node.parentNode = this;
      }
      const index = referenceNode ? this.children.indexOf(referenceNode) : -1;
      if (index >= 0) this.children.splice(index, 0, node);
      else this.children.push(node);
      return node;
    }
    remove() {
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
    dispatch(name, event = {}) {
      const payload = { target: this, stopPropagation() {}, preventDefault() {}, ...event };
      for (const fn of [...(this.listeners.get(name) ?? [])]) fn(payload);
      if (name === "click" && typeof this.onclick === "function") this.onclick(payload);
    }
    getBoundingClientRect() {
      return rectProvider ? rectProvider(this) : { width: 390, height: 804 };
    }
    focus() {
      this.focused = true;
    }
    querySelector() {
      return null;
    }
    attachShadow() {
      this.shadowRoot = new FakeElement("#shadow");
      this.shadowRoot.host = this;
      return this.shadowRoot;
    }
  }

  const documentElement = new FakeElement("html");
  const body = new FakeElement("body");
  documentElement.append(body);

  function findAll(root, predicate, out = []) {
    if (!root || typeof root !== "object") return out;
    if (predicate(root)) out.push(root);
    for (const child of root.children ?? []) findAll(child, predicate, out);
    if (root.shadowRoot) findAll(root.shadowRoot, predicate, out);
    return out;
  }

  const doc = {
    readyState: "complete",
    documentElement,
    body,
    activeElement: null,
    listeners: new Map(),
    createElement(tag) {
      return Object.assign(new FakeElement(tag), { ownerDocument: doc });
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
    getElementById(id) {
      return findAll(documentElement, (node) => node.id === id)[0] ?? null;
    },
    querySelectorAll(selector) {
      const ids = selector
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.startsWith("#"))
        .map((part) => part.slice(1));
      return findAll(documentElement, (node) => ids.includes(node.id));
    },
    querySelector() {
      return null;
    },
    addEventListener(name, fn) {
      const list = this.listeners.get(name) ?? [];
      list.push(fn);
      this.listeners.set(name, list);
    },
    removeEventListener(name, fn) {
      const list = this.listeners.get(name) ?? [];
      this.listeners.set(
        name,
        list.filter((item) => item !== fn),
      );
    },
  };

  return { FakeElement, doc, body, findAll, layoutReady };
}

function collectText(node) {
  if (!node || typeof node !== "object") return "";
  if (node.nodeType === 3) return node.textContent;
  return node.children?.length ? node.children.map(collectText).join(" ") : (node.textContent ?? "");
}

function runBundle(code, options = {}) {
  const {
    doc,
    location = {
      href: "http://127.0.0.1:8000/",
      origin: "http://127.0.0.1:8000",
      protocol: "http:",
      pathname: "/",
    },
    storage = new Map(),
    layoutReady = true,
    includeJQuery = false,
    scriptButtons = [{ name: "命定创意工坊" }, { name: "工坊设置" }],
    rafQueue = null,
    userAgent = "Mozilla/5.0 Chrome/111.0.0.0",
    mutationObservers = [],
    sendBeacon = null,
    fetch: fetchImpl = null,
    localStorage: customLocalStorage = null,
    hostExtras = {},
    helperVersion,
    computedStyleProvider,
  } = options;

  const logs = [];
  const messageListeners = [];
  const resizeListeners = [];
  const buttonHandlers = new Map();
  const timers = [];
  let nextTimerId = 1;

  const hostWin = {
    document: doc,
    location,
    innerWidth: 390,
    innerHeight: 844,
    navigator: sendBeacon ? { userAgent, sendBeacon } : { userAgent },
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
    getComputedStyle: (el) => {
      const extra = computedStyleProvider ? computedStyleProvider(el) : {};
      return {
        ...extra,
        getPropertyValue(prop) {
          if (prop === "--cw-layout-ready" && layoutReady) return "1";
          return extra?.[prop] ?? "";
        },
      };
    },
    requestAnimationFrame(cb) {
      if (rafQueue) {
        rafQueue.push(cb);
      } else {
        queueMicrotask(() => cb(16));
      }
      return 1;
    },
    addEventListener(type, fn) {
      if (type === "message") messageListeners.push(fn);
      if (type === "resize") resizeListeners.push(fn);
    },
    removeEventListener(type, fn) {
      if (type === "resize") {
        const idx = resizeListeners.indexOf(fn);
        if (idx >= 0) resizeListeners.splice(idx, 1);
      }
    },
    ...hostExtras,
  };
  if (includeJQuery) {
    hostWin.$ = (fn) => {
      if (typeof fn === "function") fn();
      return { remove() {} };
    };
  }
  hostWin.parent = hostWin;
  hostWin.window = hostWin;

  const sandbox = {
    ...hostWin,
    console: {
      error: (text) => logs.push({ level: "error", text: String(text) }),
      warn: (text) => logs.push({ level: "warn", text: String(text) }),
      log: () => {},
    },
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
    setTimeout(fn, ms) {
      const entry = { id: nextTimerId++, fn, ms, cleared: false };
      timers.push(entry);
      return entry.id;
    },
    clearTimeout(id) {
      const entry = timers.find((t) => t.id === id);
      if (entry) entry.cleared = true;
    },
    AbortController,
    AbortSignal: {},
    localStorage: customLocalStorage ?? {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    crypto: {
      getRandomValues: (arr) => {
        for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 19 + 7) & 0xff;
        return arr;
      },
    },
    MutationObserver: class {
      constructor(cb) {
        this.cb = cb;
        this.active = false;
        mutationObservers.push(this);
      }
      observe() {
        this.active = true;
      }
      disconnect() {
        this.active = false;
      }
    },
    eventOn(name, fn) {
      buttonHandlers.set(name, fn);
    },
    getButtonEvent(name) {
      return `btn:${name}`;
    },
    getScriptButtons: () => scriptButtons,
    getCharWorldbookNames: () => ({ primary: "main", additional: [] }),
    getWorldbookNames: () => ["main"],
    getTavernRegexes: () => [],
    updateTavernRegexesWith: async () => {},
    getVariables: () => ({}),
    getWorldbook: async () => [],
    updateWorldbookWith: async () => {},
    createWorldbook: async () => {},
    getScriptId: () => "script-1",
    ...(helperVersion !== undefined ? { getTavernHelperVersion: () => helperVersion } : {}),
  };
  sandbox.document = doc;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);

  return {
    hostWin,
    logs,
    timers,
    messageListeners,
    resizeListeners,
    buttonHandlers,
    storage,
    mutationObservers,
    runTimers(minMs = 0) {
      for (const timer of [...timers]) {
        if (!timer.cleared && timer.ms >= minMs) {
          timer.cleared = true;
          timer.fn();
        }
      }
    },
  };
}

test("parseEngineMajor extracts Chromium, Safari Version, and AppleWebKit majors", () => {
  assert.equal(
    client.parseEngineMajor(
      "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.5563.116 Mobile Safari/537.36",
    ),
    "111",
  );
  assert.equal(
    client.parseEngineMajor(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1",
    ),
    "Safari 16",
  );
  assert.equal(
    client.parseEngineMajor(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    ),
    "WebKit 605",
  );
  assert.equal(
    client.parseEngineMajor("Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0"),
    "未知",
  );
  assert.equal(client.parseEngineMajor(undefined), "未知");
});

test("describeHostRuntime distinguishes TauriTavern, Tauri, SillyTavern, WebView, and browser shells without leaking URLs", () => {
  assert.equal(
    client.describeHostRuntime({
      host: {
        __TAURITAVERN_MOBILE_WINDOW_OPEN_COMPAT__: true,
        location: { protocol: "tauri:" },
        SillyTavern: { getContext: () => ({}) },
      },
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/153.0.0.0 Mobile Safari/537.36",
    }),
    "TauriTavern(Android WebView, tauri:)",
  );
  assert.equal(
    client.describeHostRuntime({
      host: {
        __TAURI_INTERNALS__: { invoke: async () => {} },
        location: { protocol: "http:" },
      },
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/153.0.0.0",
    }),
    "Tauri(http:)",
  );
  assert.equal(
    client.describeHostRuntime({
      host: {
        location: { protocol: "https:", hostname: "tauri.localhost" },
      },
      userAgent: "Mozilla/5.0 (Linux; Android 14; wv) Chrome/153.0.0.0",
    }),
    "Tauri(Android WebView, https:)",
  );
  assert.equal(
    client.describeHostRuntime({
      host: {
        location: { protocol: "https:" },
        SillyTavern: { getContext: () => ({}) },
      },
      userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/153.0.0.0 Mobile Safari/537.36",
    }),
    "SillyTavern(浏览器, https:)",
  );
  assert.equal(
    client.describeHostRuntime({
      host: { location: { protocol: "https:" } },
      hasSillyTavernContext: true,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    }),
    "SillyTavern(iOS WebView, https:)",
  );
  assert.equal(
    client.describeHostRuntime({
      host: { Capacitor: {}, location: { protocol: "capacitor:" } },
      userAgent: "Mozilla/5.0 (Linux; Android 14; wv) Chrome/153.0.0.0",
    }),
    "Capacitor(Android WebView, capacitor:)",
  );
  assert.equal(
    client.describeHostRuntime({
      host: { location: { protocol: "javascript:" } },
      userAgent: "",
    }),
    "未知宿主",
  );
});

test("jQuery-less boot cleans legacy nodes, mounts menu actions, opens native agreement dialog, and opens overlay", async () => {
  const code = await getBuiltClientBundle();
  const { doc, body, findAll } = createDom();
  doc.readyState = "loading";

  const staleFab = doc.createElement("div");
  staleFab.id = "cw-fab-root";
  const menu = doc.createElement("div");
  menu.id = "extensionsMenu";
  body.append(staleFab, menu);

  const env = runBundle(code, { doc, includeJQuery: false, scriptButtons: [] });
  // Deferred until DOMContentLoaded when readyState === "loading".
  assert.equal(doc.getElementById("cw-fab-root"), staleFab);

  doc.readyState = "interactive";
  for (const fn of [...(doc.listeners.get("DOMContentLoaded") ?? [])]) fn();
  assert.equal(doc.getElementById("cw-fab-root"), null, "native querySelectorAll cleanup removes legacy nodes");
  assert.equal(env.messageListeners.length, 1, "message listener registers without jQuery");
  assert.equal(menu.children.length, 2, "missing menu actions mount without jQuery");

  // Click open action -> native agreement dialog renders without jQuery
  menu.children[0].dispatch("click");
  const agreement = doc.getElementById("cw-agreement");
  assert.ok(agreement, "native agreement dialog renders without jQuery");
  const acceptBtn = findAll(agreement, (n) => n.tag === "button" && collectText(n).includes("同意并继续"))[0];
  assert.ok(acceptBtn);
  acceptBtn.dispatch("click");
  await new Promise((r) => setImmediate(r));

  assert.equal(env.storage.get("cw_agreement_accepted"), "true");
  const overlay = doc.getElementById("cw-overlay");
  assert.ok(overlay, "overlay opens cleanly without jQuery");
});

test("mountMissingActions backs off and logs CW-MENU on runaway host removal thrashing", async () => {
  const code = await getBuiltClientBundle();
  const { doc, body } = createDom();
  const menu = doc.createElement("div");
  menu.id = "extensionsMenu";
  body.append(menu);

  const mutationObservers = [];
  const env = runBundle(code, { doc, scriptButtons: [], mutationObservers });
  assert.equal(mutationObservers.length, 1);
  const observer = mutationObservers[0];
  assert.equal(observer.active, true);

  // Repeatedly strip inserted buttons and trigger the observer to simulate host thrashing.
  for (let i = 0; i < 12; i += 1) {
    for (const child of [...menu.children]) child.remove();
    if (observer.active) observer.cb();
  }
  assert.equal(observer.active, false, "observer disconnects once re-insert threshold is exceeded");
  assert.equal(
    env.logs.filter((entry) => entry.level === "warn" && entry.text.includes("CW-MENU")).length,
    1,
    "logs a single CW-MENU warning on thrash backoff",
  );
});

test("deferred getBoundingClientRect tolerates transient 0x0 and fails only after 2 rAF ticks", async () => {
  const code = await getBuiltClientBundle();

  // Case 1: 0x0 on initial read and rAF tick 1, recovers on rAF tick 2 -> succeeds and persists agreement.
  let reads = 0;
  const dom1 = createDom({
    rectProvider: () => {
      reads += 1;
      return reads < 3 ? { width: 0, height: 0 } : { width: 390, height: 804 };
    },
  });
  const rafQueue1 = [];
  const env1 = runBundle(code, { doc: dom1.doc, rafQueue: rafQueue1 });
  env1.buttonHandlers.get("btn:命定创意工坊")();
  const accept1 = dom1.findAll(
    dom1.doc.getElementById("cw-agreement"),
    (n) => n.tag === "button" && collectText(n).includes("同意并继续"),
  )[0];
  accept1.dispatch("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(env1.storage.get("cw_agreement_accepted"), undefined, "agreement waits for frame size check");
  assert.equal(rafQueue1.length, 1);
  rafQueue1.shift()(16);
  await new Promise((r) => setImmediate(r));
  assert.equal(rafQueue1.length, 1);
  rafQueue1.shift()(32);
  await new Promise((r) => setImmediate(r));
  assert.equal(env1.storage.get("cw_agreement_accepted"), "true");
  const frame1 = dom1.findAll(dom1.doc.getElementById("cw-overlay"), (n) => n.tag === "iframe")[0];
  assert.match(frame1.src, /^https:\/\/workshop\.example\//);

  // Case 2: persistent 0x0 even after viewport fallback + 2 rAF ticks -> fails with WindowSizeError (fb=1 + containing-block flags), cleans up resize listener, and does not persist agreement.
  const dom2 = createDom({ rectProvider: () => ({ width: 0, height: 0 }) });
  const origCreate2 = dom2.doc.createElement.bind(dom2.doc);
  dom2.doc.createElement = (tag) => {
    const el = origCreate2(tag);
    const props = new Map();
    el.style = {
      props,
      setProperty(name, value) {
        props.set(name, String(value));
      },
    };
    return el;
  };
  const rafQueue2 = [];
  const env2 = runBundle(code, {
    doc: dom2.doc,
    rafQueue: rafQueue2,
    computedStyleProvider: (el) => {
      if (el === dom2.doc.documentElement) return { translate: "0px 0px" };
      if (el === dom2.doc.body) return { transform: "matrix(1, 0, 0, 1, 0, 0)" };
      return {};
    },
  });
  env2.buttonHandlers.get("btn:命定创意工坊")();
  const agreement2 = dom2.doc.getElementById("cw-agreement");
  assert.equal(agreement2.parentNode, dom2.doc.documentElement, "agreement dialog mounts on documentElement");
  const accept2 = dom2.findAll(agreement2, (n) => n.tag === "button" && collectText(n).includes("同意并继续"))[0];
  accept2.dispatch("click");
  await new Promise((r) => setImmediate(r));
  rafQueue2.shift()(16);
  await new Promise((r) => setImmediate(r));
  assert.equal(env2.resizeListeners.length, 1, "viewport fallback registers resize listener before final check");
  rafQueue2.shift()(32);
  await new Promise((r) => setImmediate(r));
  assert.equal(env2.storage.get("cw_agreement_accepted"), undefined);
  assert.equal(dom2.doc.getElementById("cw-overlay"), null);
  assert.equal(env2.resizeListeners.length, 0, "WindowSizeError failure cleans up resize listener");
  const sizeLog = env2.logs.find((entry) => entry.text.includes("检查窗口尺寸"));
  assert.ok(sizeLog, "must log CW-WINDOW when frame stays 0x0");
  assert.match(
    sizeLog.text,
    /WindowSizeError: mount=html conn=1\/1 ov=0x0 card=0x0 bar=0x0 fr=0x0 fb=1 .*html=translate body=transform/,
    "WindowSizeError must report fb=1 geometry snapshot and containing-block flags",
  );

  // Case 3: Mounts on documentElement, recovers via viewport CSS vars when html collapses, cleans up resize listener, and logs host + helper version on failures.
  const dom3 = createDom({
    rectProvider: () => {
      const overlay = dom3.doc.getElementById("cw-overlay");
      const hasFallback = overlay?.style?.props?.get("--cw-host-height") === "844px";
      return hasFallback ? { width: 390, height: 804 } : { width: 0, height: 0 };
    },
  });
  const origCreateElement = dom3.doc.createElement.bind(dom3.doc);
  dom3.doc.createElement = (tag) => {
    const el = origCreateElement(tag);
    const props = new Map();
    el.style = {
      props,
      setProperty(name, value) {
        props.set(name, String(value));
      },
    };
    return el;
  };
  const rafQueue3 = [];
  const env3 = runBundle(code, {
    doc: dom3.doc,
    rafQueue: rafQueue3,
    storage: new Map([["cw_agreement_accepted", "true"]]),
    hostExtras: { __TAURITAVERN__: true },
    location: { href: "tauri://localhost/", origin: "tauri://localhost", protocol: "tauri:", pathname: "/" },
    userAgent: "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/153.0.0.0 Mobile Safari/537.36",
    helperVersion: "4.14.0",
  });
  env3.buttonHandlers.get("btn:命定创意工坊")();
  await new Promise((r) => setImmediate(r));
  const mountedOverlay = dom3.doc.getElementById("cw-overlay");
  assert.equal(mountedOverlay.parentNode, dom3.doc.documentElement, "overlay mounts on documentElement to bypass body");
  assert.equal(rafQueue3.length, 1);
  rafQueue3.shift()(16);
  await new Promise((r) => setImmediate(r));
  assert.equal(mountedOverlay.style.props.get("--cw-host-width"), "390px");
  assert.equal(mountedOverlay.style.props.get("--cw-host-height"), "844px");
  assert.equal(env3.resizeListeners.length, 1, "viewport fallback tracks host resize");
  const frame3 = dom3.findAll(mountedOverlay, (n) => n.tag === "iframe")[0];
  assert.match(frame3.src, /^https:\/\/workshop\.example\//);
  // Trigger timeout to verify environment line includes host shell and TavernHelper version.
  env3.runTimers(15000);
  const timeoutLog = env3.logs.find((entry) => entry.text.includes("CW-START-TIMEOUT"));
  assert.ok(timeoutLog);
  assert.match(timeoutLog.text, /环境：宿主 TauriTavern\(Android WebView, tauri:\) · 助手 4\.14\.0 · 客户端 /);
  // Closing overlay removes the fallback resize listener.
  const closeBtn3 = dom3.findAll(mountedOverlay, (n) => n.className === "cw-close")[0];
  closeBtn3.dispatch("click");
  env3.runTimers(1500);
  const leaveBtn3 = dom3.findAll(mountedOverlay, (n) => n.tag === "button" && collectText(n).includes("仍要关闭"))[0];
  if (leaveBtn3) leaveBtn3.dispatch("click");
  assert.equal(env3.resizeListeners.length, 0, "closing overlay cleans up resize listener");
});

test("CW-LAYOUT does not persist agreement and omits dismiss button; CW-ORIGIN skips 15s timeout", async () => {
  const code = await getBuiltClientBundle();

  // Case 1: Unsupported CSS capability probe
  const dom1 = createDom();
  const env1 = runBundle(code, { doc: dom1.doc, layoutReady: false });
  env1.buttonHandlers.get("btn:命定创意工坊")();
  const accept1 = dom1.findAll(
    dom1.doc.getElementById("cw-agreement"),
    (n) => n.tag === "button" && collectText(n).includes("同意并继续"),
  )[0];
  accept1.dispatch("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(env1.storage.get("cw_agreement_accepted"), undefined, "CW-LAYOUT must not persist agreement");
  const overlay1 = dom1.doc.getElementById("cw-overlay");
  assert.ok(overlay1, "CW-LAYOUT keeps overlay open to show upgrade guidance");
  const overlayStyle = dom1.findAll(overlay1, (n) => n.tag === "style")[0];
  assert.ok(overlayStyle, "overlay shadow root must mount capability probe stylesheet");
  assert.match(
    overlayStyle.textContent,
    /@layer\s+cw-probe\s*\{[\s\S]*@media\s*\(width\s*>=\s*0px\)\s*\{[\s\S]*@supports\s*\(height:\s*1dvh\)\s+and\s+\(translate:\s*0\)\s+and\s+\(color:\s*color-mix\(in oklab,\s*#000,\s*#fff\)\)\s*\{[\s\S]*--cw-layout-ready:\s*1/,
    "CSS capability probe must match Chromium 111 / Safari 16.4 baseline including color-mix(in oklab, ...)",
  );
  const buttons1 = dom1.findAll(overlay1, (n) => n.tag === "button").map((n) => collectText(n));
  assert.ok(buttons1.includes("重试"));
  assert.ok(!buttons1.includes("隐藏提示"), "CW-LAYOUT must not offer dismiss button when page never loaded");
  assert.ok(env1.logs.some((entry) => entry.text.includes("CW-LAYOUT")));

  // Case 2: Opaque / unrecognized hostOrigin skips 15s timeout, logs CW-ORIGIN warning,
  // and immediately shows unknown-state close confirmation without waiting 1.5s.
  const dom2 = createDom();
  const env2 = runBundle(code, {
    doc: dom2.doc,
    location: { href: "file:///app/index.html", origin: "null", protocol: "file:", pathname: "/app/index.html" },
    storage: new Map([["cw_agreement_accepted", "true"]]),
  });
  env2.buttonHandlers.get("btn:命定创意工坊")();
  await new Promise((r) => setImmediate(r));
  assert.ok(env2.logs.some((entry) => entry.level === "warn" && entry.text.includes("CW-ORIGIN")));
  env2.runTimers(15000);
  assert.ok(
    !env2.logs.some((entry) => entry.text.includes("CW-START-TIMEOUT")),
    "opaque hostOrigin must not trigger CW-START-TIMEOUT",
  );
  const overlay2 = dom2.doc.getElementById("cw-overlay");
  assert.equal(dom2.findAll(overlay2, (n) => n.className === "cw-startup").length, 0);

  const posted2 = [];
  const frame2 = dom2.findAll(overlay2, (n) => n.tag === "iframe")[0];
  frame2.contentWindow = { postMessage: (payload) => posted2.push(payload) };
  const closeBtn2 = dom2.findAll(overlay2, (n) => n.className === "cw-close")[0];
  closeBtn2.dispatch("click");
  assert.equal(posted2.length, 0, "CW-ORIGIN close must not send cw:request-close-state");
  const dialogs1 = dom2.findAll(overlay2, (n) => n.tag === "dialog");
  assert.equal(dialogs1.length, 1, "CW-ORIGIN close must show confirmation dialog immediately without 1.5s wait");
  const dialogBtns1 = dom2.findAll(dialogs1[0], (n) => n.tag === "button");
  dialogBtns1[0].dispatch("click");
  assert.ok(dom2.doc.getElementById("cw-overlay"), "stay button must keep overlay open");
  assert.equal(dom2.findAll(overlay2, (n) => n.tag === "dialog").length, 0);
  closeBtn2.dispatch("click");
  const dialogs2 = dom2.findAll(overlay2, (n) => n.tag === "dialog");
  assert.equal(dialogs2.length, 1);
  dom2.findAll(dialogs2[0], (n) => n.tag === "button")[1].dispatch("click");
  assert.equal(dom2.doc.getElementById("cw-overlay"), null, "confirming discard must close overlay");
});

test("CW-LAYOUT sends one anonymous startup-blocked report per UTC day without custom headers and reports nothing on normal path", async () => {
  const code = await getBuiltClientBundle();
  const today = new Date().toISOString().slice(0, 10);

  // Case 1: sendBeacon available -> sends once per UTC day even across retries.
  const dom1 = createDom();
  const beacons = [];
  const fetches1 = [];
  const env1 = runBundle(code, {
    doc: dom1.doc,
    layoutReady: false,
    storage: new Map([["cw_agreement_accepted", "true"]]),
    sendBeacon(url, body) {
      beacons.push({ url, body });
      return true;
    },
    fetch: async (url, init) => {
      fetches1.push({ url, init });
      return { ok: true, status: 204 };
    },
  });
  env1.buttonHandlers.get("btn:命定创意工坊")();
  await new Promise((r) => setImmediate(r));
  const retry1 = dom1.findAll(dom1.doc.getElementById("cw-overlay"), (n) => n.tag === "button")[1];
  retry1.dispatch("click");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(beacons, [
    {
      url: "https://workshop.example/api/v1/client/startup-blocked",
      body: '{"source":"script","check":"layout"}',
    },
  ]);
  assert.equal(fetches1.length, 0);
  assert.equal(env1.storage.get("cw_startup_blocked_reported_day"), today);

  // Case 2: sendBeacon absent and localStorage broken -> fetch fallback once per script lifetime, silent on failure.
  const dom2 = createDom();
  const fetches2 = [];
  const env2 = runBundle(code, {
    doc: dom2.doc,
    layoutReady: false,
    localStorage: {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("SecurityError");
      },
    },
    fetch: async (url, init) => {
      fetches2.push({ url, init });
      throw new Error("network down");
    },
  });
  env2.buttonHandlers.get("btn:命定创意工坊")();
  const accept2 = dom2.findAll(
    dom2.doc.getElementById("cw-agreement"),
    (n) => n.tag === "button" && collectText(n).includes("同意并继续"),
  )[0];
  accept2.dispatch("click");
  await new Promise((r) => setImmediate(r));
  const retry2 = dom2.findAll(dom2.doc.getElementById("cw-overlay"), (n) => n.tag === "button")[1];
  retry2.dispatch("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(fetches2.length, 1);
  assert.equal(fetches2[0].url, "https://workshop.example/api/v1/client/startup-blocked");
  assert.equal(fetches2[0].init.method, "POST");
  assert.equal(fetches2[0].init.body, '{"source":"script","check":"layout"}');
  assert.equal(fetches2[0].init.keepalive, true);
  assert.equal(fetches2[0].init.mode, "cors");
  assert.equal(fetches2[0].init.credentials, "omit");
  assert.equal(fetches2[0].init.headers, undefined);
  assert.ok(!env2.logs.some((entry) => entry.text.includes("network down")));

  // Case 3: Normal layout-ready path reports nothing.
  const dom3 = createDom();
  const beacons3 = [];
  const fetches3 = [];
  const env3 = runBundle(code, {
    doc: dom3.doc,
    layoutReady: true,
    storage: new Map([["cw_agreement_accepted", "true"]]),
    sendBeacon(url, body) {
      beacons3.push({ url, body });
      return true;
    },
    fetch: async (url, init) => {
      fetches3.push({ url, init });
      return { ok: true, status: 204 };
    },
  });
  env3.buttonHandlers.get("btn:命定创意工坊")();
  await new Promise((r) => setImmediate(r));
  assert.equal(beacons3.length, 0);
  assert.equal(fetches3.length, 0);
  assert.equal(env3.storage.get("cw_startup_blocked_reported_day"), undefined);
});

test("timeout panel offers dismiss button, close button cancels pending retry, and buildStamp recovers before closeButton", async () => {
  const code = await getBuiltClientBundle();
  const dom = createDom();
  const env = runBundle(code, {
    doc: dom.doc,
    storage: new Map([["cw_agreement_accepted", "true"]]),
  });

  // Fail initial buildStamp population once, then allow recovery via cw:web-build.
  let failInsert = true;
  const origInsertBefore = dom.FakeElement.prototype.insertBefore;
  dom.FakeElement.prototype.insertBefore = function (node, ref) {
    if (failInsert && node?.className === "cw-build-stamp") {
      failInsert = false;
      throw new TypeError("transient stamp failure");
    }
    return origInsertBefore.call(this, node, ref);
  };

  env.buttonHandlers.get("btn:命定创意工坊")();
  await new Promise((r) => setImmediate(r));

  const overlay = dom.doc.getElementById("cw-overlay");
  const bar = dom.findAll(overlay, (n) => n.className === "cw-bar")[0];
  const frame = dom.findAll(overlay, (n) => n.tag === "iframe")[0];
  const posted = [];
  frame.contentWindow = { postMessage: (payload) => posted.push(payload) };

  // Trigger web-build recovery and verify buildStamp is inserted before closeButton.
  const docId = "a".repeat(32);
  for (const listener of env.messageListeners) {
    listener({
      origin: "https://workshop.example",
      source: frame.contentWindow,
      data: { type: "cw:web-build-ready", documentId: docId },
    });
  }
  const buildReq = posted.find((m) => m.type === "cw:request-web-build");
  assert.ok(buildReq);
  for (const listener of env.messageListeners) {
    listener({
      origin: "https://workshop.example",
      source: frame.contentWindow,
      data: { type: "cw:web-build", requestId: buildReq.requestId, documentId: docId, revision: "b".repeat(40) },
    });
  }
  assert.equal(bar.children[0].className, "cw-build-stamp", "recovered buildStamp stays before closeButton");
  assert.equal(bar.children[1].className, "cw-close");

  // Trigger 15s timeout -> panel has 隐藏提示 and collapsed <details class="cw-diag"> with copy button.
  env.runTimers(15000);
  const panel = dom.findAll(overlay, (n) => n.className === "cw-startup")[0];
  assert.ok(panel);
  const diagDetails = dom.findAll(panel, (n) => n.tag === "details" && n.className === "cw-diag")[0];
  assert.ok(diagDetails, "startup failure panel must include collapsed diagnostic details");
  assert.ok(!diagDetails.open, "diagnostic details must be collapsed by default");
  assert.ok(collectText(diagDetails).includes("CW-START-TIMEOUT"));
  assert.ok(
    dom.findAll(diagDetails, (n) => n.tag === "button" && collectText(n) === "复制排障详情").length === 1,
    "diagnostic details must include copy button",
  );
  const dismissBtn = dom.findAll(panel, (n) => n.tag === "button" && collectText(n) === "隐藏提示")[0];
  assert.ok(dismissBtn, "timeout panel must include 隐藏提示");
  const retryBtn = dom.findAll(panel, (n) => n.tag === "button" && collectText(n) === "重试")[0];
  assert.ok(retryBtn);

  // Start retry (sets retry=true while awaiting close-state), then click top-right close button before close-state returns.
  retryBtn.dispatch("click");
  const closeReq = posted.find((m) => m.type === "cw:request-close-state");
  assert.ok(closeReq);
  bar.children[1].dispatch("click");
  // Now resolve close-state as clean (dirty: false) -> overlay must close and NOT reopen!
  for (const listener of env.messageListeners) {
    listener({
      origin: "https://workshop.example",
      source: frame.contentWindow,
      data: { type: "cw:close-state", requestId: closeReq.requestId, dirty: false },
    });
  }
  await new Promise((r) => setImmediate(r));
  assert.equal(dom.doc.getElementById("cw-overlay"), null, "clicking close button must cancel pending retry");

  // Reopen once more and verify 隐藏提示 dismisses the timeout panel without closing the overlay.
  env.buttonHandlers.get("btn:命定创意工坊")();
  await new Promise((r) => setImmediate(r));
  env.runTimers(15000);
  const overlay2 = dom.doc.getElementById("cw-overlay");
  const panel2 = dom.findAll(overlay2, (n) => n.className === "cw-startup")[0];
  const frame2 = dom.findAll(overlay2, (n) => n.tag === "iframe")[0];
  const dismissBtn2 = dom.findAll(panel2, (n) => n.tag === "button" && collectText(n) === "隐藏提示")[0];
  dismissBtn2.dispatch("click");
  assert.equal(dom.findAll(overlay2, (n) => n.className === "cw-startup").length, 0);
  assert.equal(frame2.focused, true);
});

test("diagnostics relay extractErrorDetail() output without dropping or corrupting stack frames while redacting secrets", () => {
  const originalError = console.error;
  const originalWarn = console.warn;
  const captured = [];
  console.error = (text) => captured.push({ level: "error", text: String(text) });
  console.warn = (text) => captured.push({ level: "warn", text: String(text) });
  try {
    const report = client.createWebReporter();
    const extracted = extractErrorDetail({
      name: "DOMException",
      message: "Blocked postMessage to https://user:pw@host.test/app?token=secret_tok#frag",
      stack: [
        "DOMException: Blocked postMessage",
        "    at postToHost (https://site.test/assets/index-a1b2c3.js?token=secret_tok:42:17)",
        "    at sendProbe (https://site.test/assets/index-a1b2c3.js:88:5)",
      ].join("\n"),
    });
    report({ type: "cw:diagnostic", kind: "error", ...extracted }, true);
    assert.equal(captured.length, 1);
    const text = captured[0].text;
    assert.match(text, /^\[命定创意工坊\] CW-WEB-ERROR/);
    assert.match(text, /错误：DOMException: Blocked postMessage to https:\/\/host\.test\/app/);
    assert.match(text, /位置：\/assets\/index-a1b2c3\.js:42:17/);
    assert.match(
      text,
      /堆栈：\n {2}postToHost \(\/assets\/index-a1b2c3\.js:42:17\)\n {2}sendProbe \(\/assets\/index-a1b2c3\.js:88:5\)/,
    );
    assert.doesNotMatch(text, /secret_tok|user:pw|#frag/);

    // Over-length or malformed payloads are rejected without logging.
    report(
      {
        type: "cw:diagnostic",
        kind: "error",
        name: "x".repeat(128),
        message: "bad",
        source: "",
        line: 1,
        column: 1,
        stack: "",
      },
      true,
    );
    assert.equal(captured.length, 1);
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
  }
});
