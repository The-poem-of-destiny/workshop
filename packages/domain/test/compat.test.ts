import { describe, expect, it } from "vitest";
import { cloneValue, isRegExp } from "../src/compat.js";

describe("compat cross-realm RegExp handling", () => {
  it("detects and deep-clones cross-realm RegExp values even without structuredClone", () => {
    const foreignRegex = Object.assign(Object.create(null), {
      source: "hero-[0-9]+",
      flags: "gi",
      [Symbol.toStringTag]: "RegExp",
    }) as RegExp;
    expect(foreignRegex instanceof RegExp).toBe(false);
    expect(isRegExp(foreignRegex)).toBe(true);
    expect(isRegExp("/hero/gi")).toBe(false);
    expect(isRegExp({ source: "a", flags: "g" })).toBe(false);

    const originalStructuredClone = globalThis.structuredClone;
    Object.defineProperty(globalThis, "structuredClone", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const cloned = cloneValue({ nested: [foreignRegex] });
      expect(cloned.nested[0]).toBeInstanceOf(RegExp);
      expect(cloned.nested[0]?.source).toBe("hero-[0-9]+");
      expect(cloned.nested[0]?.flags).toBe("gi");
      expect(cloned.nested[0]).not.toBe(foreignRegex);
    } finally {
      Object.defineProperty(globalThis, "structuredClone", {
        value: originalStructuredClone,
        configurable: true,
        writable: true,
      });
    }
  });
});
