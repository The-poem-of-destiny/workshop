import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkJsBundle, runCompatChecks } from "./check-compat.mjs";

test("Tavern keeps ES2020, legacy API and embedded CSS checks", () => {
  assert.deepEqual(
    checkJsBundle("export const x = a?.b ?? 1; const ok = Object.prototype.hasOwnProperty.call({}, 'a');", {
      file: "ok.js",
      sourceType: "module",
    }),
    [],
  );

  const logicalAssign = checkJsBundle("let a = 0; a ||= 1;", { file: "bad-syntax.js", sourceType: "module" });
  assert.equal(logicalAssign.length, 1);
  assert.match(logicalAssign[0], /ES2020 syntax violation/);

  const classField = checkJsBundle("class Foo { bar = 1; }", { file: "class-field.js", sourceType: "script" });
  assert.equal(classField.length, 1);
  assert.match(classField[0], /ES2020 syntax violation/);

  const apis = checkJsBundle(
    [
      "el.replaceChildren(node);",
      "str.replaceAll('a', 'b');",
      "fetch(u, { signal: AbortSignal.timeout(1000) });",
      "AbortSignal.any([]);",
      "Object.hasOwn(o, 'k');",
      "Object.groupBy([], (x) => x);",
      "Map.groupBy([], (x) => x);",
      "Promise.any([]);",
      "Promise.withResolvers();",
      "URL.canParse('https://a.test');",
      "window.scrollTo({ top: 0, behavior: 'instant' });",
      "btn.popoverTarget = 'x';",
      "arr.findLast((x) => x > 0);",
      "const copy = structuredClone(obj);",
    ].join("\n"),
    { file: "bad-apis.js", sourceType: "script" },
  );
  assert.equal(apis.length, 14);

  // Feature-detected globalThis.structuredClone wrapper is allowed.
  assert.deepEqual(
    checkJsBundle(
      "export function clone(v){return typeof globalThis.structuredClone==='function'?globalThis.structuredClone(v):v}",
      { file: "guarded-clone.js", sourceType: "module" },
    ),
    [],
  );

  // Embedded CSS check for tavern-client bundle
  const embedded = checkJsBundle('const CSS = ":host{inset:0;height:100dvh}";', {
    file: "client.js",
    sourceType: "script",
    checkEmbeddedCss: true,
  });
  assert.equal(embedded.length, 2);
});

test("Web accepts Chrome 108 / iOS Safari 16.4 features but rejects newer APIs", () => {
  const web = { file: "index.js", web: true };
  assert.deepEqual(
    checkJsBundle(
      `
      class List { items = []; }
      entries ||= structuredClone(items);
      el.replaceChildren(node);
      Object.hasOwn(o, "k");
      str.replaceAll("a", "b");
      AbortSignal.timeout(1000);
      Promise.any([]);
      entries.findLast(fn);
    `,
      web,
    ),
    [],
  );
  for (const api of [
    "items.toSorted()",
    "items.toReversed()",
    "items.toSpliced(0, 1)",
    "Promise.withResolvers()",
    "Object.groupBy(items, fn)",
    "Map.groupBy(items, fn)",
    "URL.canParse(url)",
    "AbortSignal.any([])",
    "el.showPopover()",
    "button.popoverTargetElement = el",
    "el.matches(':popover-open')",
  ]) {
    assert.match(checkJsBundle(api, web).join(" "), /unsupported API/, api);
  }
});

test("isolated checks and deferred views may degrade, while shared APIs and syntax stay strict", (t) => {
  const root = mkdtempSync(join(tmpdir(), "workshop-compat-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(path, text) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }

  const web = "apps/worker/web/dist";
  const worker = "assets/checker.worker-build.js";
  const client = "apps/tavern-client/dist/index.js";
  put(client, "document.body.appendChild(node)");
  put("apps/tavern-client/dist/compatibility/index.js", "void 0");
  put("packages/content/dist/browser-checker.js", "void 0");
  put(
    `${web}/.vite/manifest.json`,
    JSON.stringify({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: ["author", "detail"] },
      author: {
        file: "assets/author.js",
        isDynamicEntry: true,
        src: "src/features/projects/MyProjects.tsx",
        imports: ["editor", "shared"],
      },
      editor: { file: "assets/editor.js", imports: ["author"] },
      detail: {
        file: "assets/detail.js",
        isDynamicEntry: true,
        src: "src/features/projects/ProjectDetail.tsx",
        imports: ["preview"],
      },
      preview: { file: "assets/preview.js", imports: ["shared"] },
      shared: { file: "assets/shared.js" },
      checker: { isWorkerEntry: true, src: "src/lib/checker.worker.ts", file: worker },
    }),
  );
  put(`${web}/assets/index.js`, "el.replaceChildren(node)");
  put(`${web}/assets/author.js`, "Object.groupBy(items, fn)");
  put(`${web}/assets/editor.js`, "Promise.withResolvers()");
  put(`${web}/assets/detail.js`, "void 0");
  put(`${web}/assets/preview.js`, "void 0");
  put(`${web}/assets/shared.js`, "void 0");
  put(`${web}/${worker}`, "URL.canParse(url)");
  put(
    `${web}/assets/index.css`,
    "@layer utilities{.sheet{inset:0;height:100dvh;translate:-50% -50%;color:oklch(.8 .1 240)}}",
  );
  const optional = runCompatChecks(root);
  assert.deepEqual(optional.failures, []);
  assert.equal(optional.warnings.length, 3);
  assert.ok(optional.warnings.some((w) => w.includes("Object.groupBy")));
  assert.ok(optional.warnings.some((w) => w.includes("Promise.withResolvers")));
  assert.ok(optional.warnings.some((w) => w.includes("URL.canParse")));

  put(client, "el.replaceChildren(node)");
  put(`${web}/assets/shared.js`, "Promise.withResolvers()");
  put(`${web}/assets/checker.worker-client.js`, "URL.canParse(url)");
  put(`${web}/assets/index.js`, "AbortSignal.any([])");
  put(`${web}/${worker}`, "using resource = acquire()");
  put(`${web}/assets/index.css`, "");
  const { failures } = runCompatChecks(root);
  assert.ok(failures.some((f) => f.includes("replaceChildren")));
  assert.ok(failures.some((f) => f.includes("AbortSignal.any")));
  assert.ok(failures.some((f) => f.includes("shared.js") && f.includes("Promise.withResolvers")));
  assert.ok(failures.some((f) => f.includes("checker.worker-client.js") && f.includes("URL.canParse")));
  assert.ok(failures.some((f) => f.includes("ES2022 syntax violation")));
  assert.ok(failures.some((f) => f.includes("Empty built Web stylesheet")));

  put(
    `${web}/.vite/manifest.json`,
    JSON.stringify({
      "index.html": { file: "assets/index.js", isEntry: true, imports: ["missing"] },
    }),
  );
  assert.throws(() => runCompatChecks(root), /Missing Web chunk.*missing/);
});
