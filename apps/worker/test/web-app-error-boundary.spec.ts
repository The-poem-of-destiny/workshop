import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Component, createElement, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

interface AppErrorBoundaryConstructor {
  new (props: {
    children: ReactNode;
  }): Component<{ children: ReactNode }, { failed: boolean; detail: string | null }> & {
    componentDidCatch(error: Error, info: ErrorInfo): void;
  };
  getDerivedStateFromError(error: unknown): { failed: boolean; detail: string | null };
}

// Vite injects __CW_WEB_BUILD_REVISION__ at build/dev time; Node vitest needs it before loading web-build.ts.
(globalThis as Record<string, unknown>).__CW_WEB_BUILD_REVISION__ ??= "";
// apps/worker/tsconfig.json typechecks test/**/*.ts without --jsx; web/tsconfig.json typechecks the .tsx source.
const boundaryModulePath = "../web/src/shell/AppErrorBoundary.tsx";
const { AppErrorBoundary, renderStartupFailure } = (await import(boundaryModulePath)) as {
  AppErrorBoundary: AppErrorBoundaryConstructor;
  renderStartupFailure: (error: unknown, root?: HTMLElement | null) => void;
};

const webIndexHtmlPath = resolve(fileURLToPath(new URL("../web/index.html", import.meta.url)));

function createFakeDom() {
  let reloadCalls = 0;

  class FakeElement {
    readonly tagName: string;
    id = "";
    className = "";
    type = "";
    children: FakeElement[] = [];
    attributes = new Map<string, string>();
    listeners = new Map<string, Array<() => void>>();
    parentNode: FakeElement | null = null;
    ownerDocument: FakeDocument;
    private _text = "";

    constructor(tag: string, ownerDocument: FakeDocument) {
      this.tagName = tag.toLowerCase();
      this.ownerDocument = ownerDocument;
    }

    get isConnected(): boolean {
      if (this.tagName === "body") return true;
      return Boolean(this.parentNode?.isConnected);
    }

    get textContent(): string {
      return this._text;
    }

    set textContent(value: string) {
      this._text = String(value);
      this.children = [];
    }

    set innerHTML(_value: string) {
      throw new Error("renderStartupFailure must never use innerHTML");
    }

    setAttribute(name: string, value: string): void {
      this.attributes.set(name, String(value));
    }

    appendChild(child: FakeElement): FakeElement {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    remove(): void {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((node) => node !== this);
      this.parentNode = null;
    }

    addEventListener(event: string, listener: () => void): void {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
    }

    click(): void {
      for (const listener of this.listeners.get("click") ?? []) listener();
    }
  }

  type FakeDocument = {
    body: FakeElement;
    defaultView: { location: { reload: () => void } };
    createElement: (tag: string) => FakeElement;
    getElementById: (id: string) => FakeElement | null;
  };

  function findAll(
    root: FakeElement,
    predicate: (node: FakeElement) => boolean,
    out: FakeElement[] = [],
  ): FakeElement[] {
    if (predicate(root)) out.push(root);
    for (const child of root.children) findAll(child, predicate, out);
    return out;
  }

  const doc: FakeDocument = {
    body: null as unknown as FakeElement,
    defaultView: {
      location: {
        reload: () => {
          reloadCalls += 1;
        },
      },
    },
    createElement(tag: string) {
      return new FakeElement(tag, doc);
    },
    getElementById(id: string) {
      return findAll(doc.body, (node) => node.id === id)[0] ?? null;
    },
  };
  doc.body = new FakeElement("body", doc);

  return {
    doc,
    findAll,
    getReloadCalls: () => reloadCalls,
  };
}

describe("AppErrorBoundary", () => {
  it("redacts secrets, reports render error diagnostics to Tavern host, and renders recovery panel", () => {
    const posted: Array<{ payload: unknown; origin: string }> = [];
    const originalWindow = globalThis.window;
    const originalLocation = globalThis.location;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const parentWindow = {
        postMessage: (payload: unknown, origin: string) => posted.push({ payload, origin }),
      };
      const fakeLocation = {
        search: "?embed=1&hostToolbar=1&hostBuildStamp=1&hostOrigin=https%3A%2F%2Ftavern.example",
      };
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        writable: true,
        value: fakeLocation,
      });
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: {
          parent: parentWindow,
          location: fakeLocation,
        },
      });

      const boom = new TypeError("Failed to fetch https://user:secret@site.test/api?token=abc#frag");
      boom.stack = [
        "TypeError: Failed to fetch https://user:secret@site.test/api?token=abc#frag",
        "    at App (https://workshop.test/assets/index-abc.js?token=abc:12:34)",
      ].join("\n");

      const derived = AppErrorBoundary.getDerivedStateFromError(boom);
      expect(derived.failed).toBe(true);
      expect(derived.detail).toContain("TypeError: Failed to fetch https://site.test/api");
      expect(derived.detail).not.toContain("user:secret");
      expect(derived.detail).not.toContain("token=abc");
      expect(derived.detail).not.toContain("#frag");

      const boundary = new AppErrorBoundary({ children: createElement("div", null, "ok") });
      boundary.state = derived;
      boundary.componentDidCatch(boom, { componentStack: "\n    in App" });

      expect(posted).toHaveLength(1);
      expect(posted[0]!.origin).toBe("https://tavern.example");
      expect(posted[0]!.payload).toMatchObject({
        type: "cw:diagnostic",
        kind: "error",
        name: "TypeError",
        message: "Failed to fetch https://site.test/api",
        source: "/assets/index-abc.js",
        line: 12,
        column: 34,
      });

      const markup = renderToStaticMarkup(boundary.render() as ReactElement);
      expect(markup).toContain('role="alert"');
      expect(markup).toContain("页面渲染遇到意外错误");
      expect(markup).toContain("重新加载");
      expect(markup).toContain("<details");
      expect(markup).not.toContain("open=");
      expect(markup).not.toContain("token=abc");
    } finally {
      errorSpy.mockRestore();
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        writable: true,
        value: originalLocation,
      });
    }
  });
});

describe("renderStartupFailure", () => {
  it("renders XSS-safe redacted fallback into #root and wires reload button", () => {
    const { doc, findAll, getReloadCalls } = createFakeDom();
    const root = doc.createElement("div");
    root.id = "root";
    doc.body.appendChild(root);

    const maliciousError = new Error(
      "<img src=x onerror=alert(1)> https://user:pass@workshop.test/init?secret=topsecret#hash",
    );
    renderStartupFailure(maliciousError, root as unknown as HTMLElement);

    const alert = findAll(root, (node) => node.attributes.get("role") === "alert")[0];
    expect(alert).toBeTruthy();

    const pre = findAll(root, (node) => node.tagName === "pre")[0];
    expect(pre).toBeTruthy();
    expect(pre!.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(pre!.textContent).toContain("https://workshop.test/init");
    expect(pre!.textContent).not.toContain("user:pass");
    expect(pre!.textContent).not.toContain("topsecret");
    expect(pre!.textContent).not.toContain("#hash");

    const reloadButton = findAll(root, (node) => node.tagName === "button" && node.textContent === "重新加载")[0];
    expect(reloadButton).toBeTruthy();
    reloadButton!.click();
    expect(getReloadCalls()).toBe(1);
  });

  it("falls back to document.body without clearing sibling nodes when #root is missing", () => {
    const { doc, findAll } = createFakeDom();
    const compatFallback = doc.createElement("div");
    compatFallback.id = "cw-compat-fallback";
    doc.body.appendChild(compatFallback);

    const originalDocument = globalThis.document;
    try {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        writable: true,
        value: doc,
      });

      renderStartupFailure(new Error("Missing #root"));
      expect(doc.getElementById("cw-compat-fallback")).toBe(compatFallback);
      expect(findAll(doc.body, (node) => node.id === "cw-startup-failure")).toHaveLength(1);

      // Re-invoking replaces previous startup failure node instead of duplicating it.
      renderStartupFailure(new Error("Missing #root again"));
      expect(findAll(doc.body, (node) => node.id === "cw-startup-failure")).toHaveLength(1);
    } finally {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        writable: true,
        value: originalDocument,
      });
    }
  });
});

describe("web/index.html standalone compatibility fallback", () => {
  it("stays CSP-compliant with zero inline scripts and matches Chromium 111 / Safari 16.4 CSS probe", () => {
    const html = readFileSync(webIndexHtmlPath, "utf8");

    // No inline <script> (only module script with src) and no inline event handlers.
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc=/i);
      expect(body!.trim()).toBe("");
    }
    expect(html).not.toMatch(/\bon[a-z]+\s*=/i);

    // Static fallback panel + noscript block exist.
    expect(html).toMatch(/<div\s+id="cw-compat-fallback"[^>]*role="alert"/);
    expect(html).toContain("<noscript>");

    // Probe hides #cw-compat-fallback only when the exact Chromium 111 / Safari 16.4 feature set is supported.
    expect(html).toMatch(
      /@layer\s+cw-compat-probe\s*\{[\s\S]*@media\s*\(width\s*>=\s*0px\)\s*\{[\s\S]*@supports\s*\(height:\s*1dvh\)\s+and\s+\(translate:\s*0\)\s+and\s+\(color:\s*color-mix\(in oklab,\s*#000,\s*#fff\)\)\s*\{[\s\S]*#cw-compat-fallback\s*\{\s*display:\s*none;\s*\}/,
    );

    // Unlayered .cw-static-fallback must NOT set `display`, otherwise it overrides `@layer cw-compat-probe`.
    const staticFallbackBlock = /\.cw-static-fallback\s*\{([^}]*)\}/.exec(html)?.[1] ?? "";
    expect(staticFallbackBlock).not.toMatch(/\bdisplay\s*:/i);
  });
});
