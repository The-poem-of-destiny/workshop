import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkCssBundle, checkJsBundle, runCompatChecks } from "./check-compat.mjs";

test("checkJsBundle rejects ES2021+ syntax and banned post-Chrome-83 APIs", () => {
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

test("checkCssBundle blocks layout and contrast risks and warns about missing decorative fallbacks", () => {
  const okCss = [
    ".box{top:0;right:0;bottom:0;left:0;padding-left:8px;padding-right:8px;height:100vh;height:100dvh}",
    ".dialog{translate:var(--tw-translate-x) var(--tw-translate-y)}",
    "@supports not (translate:0){.dialog{transform:translate(var(--tw-translate-x),var(--tw-translate-y))}}",
    ".zoom{scale:4.4}@supports not (scale:1){.zoom{transform:scale(4.4)}}",
    ".spin{rotate:90deg}@supports not (rotate:0deg){.spin{transform:rotate(90deg)}}",
    "@media (min-width:48rem){.box{background-color:rgba(207,169,110,0.1)}}",
    "@supports (color:color-mix(in lab, red, red)){.box{background-color:color-mix(in oklab, var(--accent) 10%, transparent)}}",
  ].join("");
  const warnings = [];
  assert.deepEqual(checkCssBundle(okCss, { file: "ok.css", warnings }), []);
  assert.deepEqual(warnings, []);

  const badCss = [
    "@layer utilities{.a{inset:0;padding-inline:8px;height:100dvh;translate:0 0;scale:2;rotate:45deg;color:oklab(0.5 0.1 0.1)}}",
    "@media (width >= 48rem){:where(.b){display:block}}",
    "@supports (-webkit-hyphens:none){*{--tw-x:0}}",
    ".bg-warning,.bg-warning\\/6{background-color:var(--warning)}@supports (color:color-mix(in lab, red, red)){.bg-warning\\/6{background-color:color-mix(in oklab, var(--warning) 6%, transparent)}}",
    ".chip-bg{background-color:var(--chip-hue)}@supports (color:color-mix(in lab, red, red)){.chip-bg{background-color:color-mix(in srgb, var(--chip-hue) 8%, #ffffff09)}}",
  ].join("");
  const failures = checkCssBundle(badCss, { file: "bad.css", warnings });
  assert.ok(failures.some((f) => f.includes("@layer")));
  assert.ok(failures.some((f) => f.includes("@media range")));
  assert.ok(failures.some((f) => f.includes("inset")));
  assert.ok(failures.some((f) => f.includes("padding/margin")));
  assert.ok(failures.some((f) => f.includes(":where()")));
  assert.ok(failures.some((f) => f.includes("-webkit-hyphens")));
  assert.ok(failures.some((f) => f.includes("oklab()/oklch()")));
  assert.ok(failures.some((f) => f.includes("vh fallback")));
  assert.ok(failures.some((f) => f.includes("@supports not (translate:0)")));
  assert.ok(warnings.some((f) => f.includes("@supports not (scale:1)")));
  assert.ok(warnings.some((f) => f.includes("@supports not (rotate:0deg)")));
  assert.ok(failures.some((f) => f.includes("var(--warning)")));
  assert.ok(failures.some((f) => f.includes("var(--chip-hue)")));
});

test("only isolated checker APIs and decoration may degrade, never entry APIs, syntax or placement", (t) => {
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
      checker: { isWorkerEntry: true, src: "src/lib/checker.worker.ts", file: worker },
    }),
  );
  put(`${web}/assets/index.js`, "void 0");
  put(`${web}/${worker}`, "items.toSorted()");
  put(`${web}/assets/index.css`, ".cover{scale:4.8}.arrow{rotate:90deg}");
  const optional = runCompatChecks(root);
  assert.deepEqual(optional.failures, []);
  assert.equal(optional.warnings.length, 3);
  assert.ok(optional.warnings.some((w) => w.includes("toSorted")));

  put(client, "el.replaceChildren(node)");
  put(`${web}/assets/checker.worker-client.js`, "items.toSorted()");
  put(`${web}/assets/index.js`, "el.replaceChildren(node)");
  put(`${web}/${worker}`, "a ||= b");
  put(`${web}/assets/index.css`, ".dialog{translate:-50% -50%}");
  const { failures } = runCompatChecks(root);
  assert.equal(failures.filter((f) => f.includes("replaceChildren")).length, 2);
  assert.ok(failures.some((f) => f.includes("checker.worker-client.js") && f.includes("toSorted")));
  assert.ok(failures.some((f) => f.includes("ES2020 syntax violation")));
  assert.ok(failures.some((f) => f.includes("translate:0")));
});
