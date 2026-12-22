import { describe, expect, it } from "vitest";
import { transformCompatCss } from "../web/compatCss";

describe("transformCompatCss (Chromium 83+ / Safari 14+ CSS downleveling)", () => {
  it("unwraps @layer blocks in cascade order and strips empty @layer statements", () => {
    const input = [
      "@layer properties{@supports (((-webkit-hyphens:none)) and (not (margin-trim:block))){*,:before,:after{--tw-translate-x:0;--tw-translate-y:0}}}",
      "@layer theme{:root{--accent:#cfa96e}}",
      "@layer components;",
      "@layer base{html{background:#111318}}",
      "@layer utilities{.text-accent{color:var(--accent)}}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).not.toContain("@layer");
    expect(out).not.toContain("-webkit-hyphens:none");
    expect(out).toContain("*,:before,:after{--tw-translate-x:0;--tw-translate-y:0}");
    expect(out.indexOf("html{background:#111318}")).toBeLessThan(out.indexOf(".text-accent{color:var(--accent)}"));
  });

  it("replaces opaque Tailwind var(--token) fallbacks before @supports color-mix with exact rgba()", () => {
    const input = [
      ":root{--accent:#cfa96e;--danger:#e88982;--surface-raised:#212530}",
      ".bg-accent\\/10{background-color:var(--accent)}",
      "@supports (color:color-mix(in lab, red, red)){.bg-accent\\/10{background-color:color-mix(in oklab, var(--accent) 10%, transparent)}}",
      ".toast{background-color:color-mix(in srgb,var(--surface-raised) 96%,transparent)}",
      ".pill{border-color:color-mix(in srgb,var(--tag-hue) 34%,rgba(255,255,255,0.14))}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).toContain(".bg-accent\\/10{background-color:rgba(207,169,110,0.1)}");
    expect(out).toContain("@supports (color:color-mix(in lab, red, red))");
    expect(out).toContain(
      ".toast{background-color:rgba(33,37,48,0.96);background-color:color-mix(in srgb,var(--surface-raised) 96%,transparent)}",
    );
    expect(out).toContain(
      ".pill{border-color:rgba(255,255,255,0.14);border-color:color-mix(in srgb,var(--tag-hue) 34%,rgba(255,255,255,0.14))}",
    );
  });

  it("expands logical properties, prepends vh fallbacks, and adds @supports not (translate:0)", () => {
    const input = [
      ".sheet{inset:0;padding-inline:max(12px,env(safe-area-inset-left));margin-block:4px 8px;height:min(92dvh,980px)}",
      ".center{--tw-translate-x:-50%;--tw-translate-y:-50%;translate:var(--tw-translate-x) var(--tw-translate-y)}",
      "@media (width >= 48rem){.md\\:reset{translate:0 0}}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).toContain("top:0;right:0;bottom:0;left:0");
    expect(out).toContain(
      "padding-left:max(12px,env(safe-area-inset-left));padding-right:max(12px,env(safe-area-inset-left))",
    );
    expect(out).toContain("margin-top:4px;margin-bottom:8px");
    expect(out).toContain("height:min(92vh,980px);height:min(92dvh,980px)");
    expect(out).toContain(
      "@supports not (translate:0){.center{transform:translate(var(--tw-translate-x),var(--tw-translate-y))}}",
    );
    expect(out).toContain(
      "@media (min-width:48rem){.md\\:reset{translate:0 0}@supports not (translate:0){.md\\:reset{transform:translate(0,0)}}}",
    );
  });

  it("expands :where() and :is() while isolating unknown legacy pseudo-classes", () => {
    const input = [
      "[hidden]:where(:not([hidden=until-found])){display:none!important}",
      ":is(:where(.group):is([open],:popover-open,:open) .group-open\\:rotate-90){rotate:90deg}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).not.toContain(":where(");
    expect(out).not.toContain(":is(");
    expect(out).toContain("[hidden]:not([hidden=until-found]){display:none!important}");
    expect(out).toContain(".group[open] .group-open\\:rotate-90{rotate:90deg}");
    expect(out).toContain("@supports not (rotate:0deg){.group[open] .group-open\\:rotate-90{transform:rotate(90deg)}}");
    expect(out).toContain(
      ".group:popover-open .group-open\\:rotate-90,.group:open .group-open\\:rotate-90{rotate:90deg}",
    );
  });

  it("patches @supports-wrapped dynamic color-mix() rules so sidebar chips retain legible fg/bg contrast", () => {
    const input = [
      ".chip-bg{background-color:var(--chip-hue)}",
      "@supports (color:color-mix(in lab, red, red)){.chip-bg{background-color:color-mix(in srgb,var(--chip-hue) 8%,#ffffff09)}}",
      ".chip-text{color:var(--chip-hue)}",
      "@supports (color:color-mix(in lab, red, red)){.chip-text{color:color-mix(in srgb,var(--chip-hue) 22%,#e6eaf2)}}",
      ".chip-border{border-color:var(--chip-hue)}",
      "@supports (color:color-mix(in lab, red, red)){.chip-border{border-color:color-mix(in srgb,var(--chip-hue) 34%,#ffffff24)}}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).toContain(".chip-bg{background-color:rgba(255,255,255,0.035)}");
    expect(out).toContain(".chip-text{color:rgb(230,234,242)}");
    expect(out).toContain(".chip-border{border-color:rgba(255,255,255,0.141)}");
  });

  it("splits LightningCSS-merged selector lists ahead of @supports color-mix without altering the base selector", () => {
    const input = [
      ":root{--warning:#e2ba68;--accent-soft:rgba(207,169,110,0.1)}",
      ".bg-warning,.bg-warning\\/6{background-color:var(--warning)}",
      "@supports (color:color-mix(in lab, red, red)){.bg-warning\\/6{background-color:color-mix(in oklab, var(--warning) 6%, transparent)}}",
      ".bg-accent-soft,.bg-accent-soft\\/50{background-color:var(--accent-soft)}",
      "@supports (color:color-mix(in lab, red, red)){.bg-accent-soft\\/50{background-color:color-mix(in oklab, var(--accent-soft) 50%, transparent)}}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).toContain(
      ".bg-warning{background-color:var(--warning)}.bg-warning\\/6{background-color:rgba(226,186,104,0.06)}",
    );
    expect(out).toContain(
      ".bg-accent-soft{background-color:var(--accent-soft)}.bg-accent-soft\\/50{background-color:rgba(207,169,110,0.05)}",
    );
  });

  it("emits @supports not (...) transform fallbacks for standalone scale, rotate, and combined transforms", () => {
    const input = [
      ".zoom{scale:4.4}",
      ".spin{rotate:180deg}",
      ".combo{translate:10px 20px;rotate:45deg;scale:1.2}",
    ].join("");
    const out = transformCompatCss(input);
    expect(out).toContain("@supports not (scale:1){.zoom{transform:scale(4.4)}}");
    expect(out).toContain("@supports not (rotate:0deg){.spin{transform:rotate(180deg)}}");
    expect(out).toContain(
      "@supports not ((translate:0) and (rotate:0deg) and (scale:1)){.combo{transform:translate(10px,20px) rotate(45deg) scale(1.2)}}",
    );
  });

  it("honors declared @layer order statements when unwrapping out-of-order @layer blocks", () => {
    const input = ["@layer base, utilities;", "@layer utilities{.a{color:red}}", "@layer base{.a{color:blue}}"].join(
      "",
    );
    const out = transformCompatCss(input);
    expect(out).not.toContain("@layer");
    expect(out.indexOf(".a{color:blue}")).toBeLessThan(out.indexOf(".a{color:red}"));
  });
});
