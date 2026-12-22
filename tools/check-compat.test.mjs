import assert from "node:assert/strict";
import test from "node:test";
import { checkCssBundle, checkJsBundle } from "./check-compat.mjs";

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
      "fetch(u, { signal: AbortSignal.timeout(1000) });",
      "Object.hasOwn(o, 'k');",
      "window.scrollTo({ top: 0, behavior: 'instant' });",
      "btn.popoverTarget = 'x';",
      "arr.findLast((x) => x > 0);",
      "const copy = structuredClone(obj);",
    ].join("\n"),
    { file: "bad-apis.js", sourceType: "script" },
  );
  assert.equal(apis.length, 7);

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

test("checkCssBundle rejects unsupported modern CSS and accepts properly downleveled CSS", () => {
  const okCss = [
    ".box{top:0;right:0;bottom:0;left:0;padding-left:8px;padding-right:8px;height:100vh;height:100dvh}",
    ".dialog{translate:var(--tw-translate-x) var(--tw-translate-y)}",
    "@supports not (translate:0){.dialog{transform:translate(var(--tw-translate-x),var(--tw-translate-y))}}",
    "@media (min-width:48rem){.box{background-color:rgba(207,169,110,0.1)}}",
    "@supports (color:color-mix(in lab, red, red)){.box{background-color:color-mix(in oklab, var(--accent) 10%, transparent)}}",
  ].join("");
  assert.deepEqual(checkCssBundle(okCss, { file: "ok.css" }), []);

  const badCss = [
    "@layer utilities{.a{inset:0;padding-inline:8px;height:100dvh;translate:0 0;color:oklab(0.5 0.1 0.1)}}",
    "@media (width >= 48rem){:where(.b){display:block}}",
    "@supports (-webkit-hyphens:none){*{--tw-x:0}}",
  ].join("");
  const failures = checkCssBundle(badCss, { file: "bad.css" });
  assert.ok(failures.some((f) => f.includes("@layer")));
  assert.ok(failures.some((f) => f.includes("@media range")));
  assert.ok(failures.some((f) => f.includes("inset")));
  assert.ok(failures.some((f) => f.includes("padding/margin")));
  assert.ok(failures.some((f) => f.includes(":where()")));
  assert.ok(failures.some((f) => f.includes("-webkit-hyphens")));
  assert.ok(failures.some((f) => f.includes("oklab()/oklch()")));
  assert.ok(failures.some((f) => f.includes("vh fallback")));
  assert.ok(failures.some((f) => f.includes("@supports not (translate:0)")));
});
