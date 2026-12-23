import { describe, expect, it } from "vitest";
import {
  extractErrorDetail,
  MAX_ERROR_MESSAGE_LENGTH,
  MAX_ERROR_STACK_LENGTH,
  sanitizeErrorMessage,
  sanitizeErrorName,
  sanitizeErrorStack,
  sanitizeSourcePath,
  validCoordinate,
} from "../src/error-location";

describe("extractErrorDetail", () => {
  it("extracts actual name, sanitized message, chunk path, line:col, and frames from Chromium/V8 stacks", () => {
    const err = {
      name: "ApiError",
      message: "Request failed at https://user:secret@workshop.test/api/v1/items?token=abc123#frag (code 12:34:56)",
      stack: [
        "ApiError: Request failed at https://user:secret@workshop.test/api/v1/items?token=abc123#frag (code 12:34:56)",
        "    at fetchItem (https://workshop.test/assets/index-abcd1234.js?v=9:42:17)",
        "    at async loadDetail (https://workshop.test/assets/ProjectDetail-ef56.js:99:3)",
      ].join("\n"),
    };
    const detail = extractErrorDetail(err);
    expect(detail.name).toBe("ApiError");
    expect(detail.message).toBe("Request failed at https://workshop.test/api/v1/items (code 12:34:56)");
    expect(detail.message).not.toContain("secret");
    expect(detail.message).not.toContain("abc123");
    expect(detail.message).not.toContain("#frag");
    expect(detail.source).toBe("/assets/index-abcd1234.js");
    expect(detail.line).toBe(42);
    expect(detail.column).toBe(17);
    expect(detail.stack).toBe(
      ["fetchItem (/assets/index-abcd1234.js:42:17)", "async loadDetail (/assets/ProjectDetail-ef56.js:99:3)"].join(
        "\n",
      ),
    );
  });

  it("extracts frame 1 coordinates and sanitized paths from WebKit/Safari/WebKitGTK stacks without a header line", () => {
    expect(
      extractErrorDetail({
        name: "DOMException",
        message: "The operation is insecure.",
        stack: [
          "render@https://workshop.test/assets/index-1122.js?token=xyz:12:34",
          "global code@https://workshop.test/assets/index-1122.js:99:1",
        ].join("\n"),
      }),
    ).toEqual({
      name: "DOMException",
      message: "The operation is insecure.",
      source: "/assets/index-1122.js",
      line: 12,
      column: 34,
      stack: ["render (/assets/index-1122.js:12:34)", "global code (/assets/index-1122.js:99:1)"].join("\n"),
    });

    expect(
      extractErrorDetail({
        name: "Error",
        message: "boom",
        stack: "https://workshop.test/assets/index.js?k=1:18:6",
      }),
    ).toEqual({
      name: "Error",
      message: "boom",
      source: "/assets/index.js",
      line: 18,
      column: 6,
      stack: "/assets/index.js:18:6",
    });

    expect(
      extractErrorDetail({
        name: "SecurityError",
        message: "blocked",
        stack: "postToHost@tauri://localhost/assets/index.js:7:9",
      }),
    ).toEqual({
      name: "SecurityError",
      message: "blocked",
      source: "/assets/index.js",
      line: 7,
      column: 9,
      stack: "postToHost (/assets/index.js:7:9)",
    });
  });

  it("skips WebKit native frames when selecting primary source:line:col while preserving frame order", () => {
    const detail = extractErrorDetail({
      name: "TypeError",
      message: "undefined is not an object",
      stack: ["forEach@[native code]", "applyFilters@https://workshop.test/assets/index.js:55:8"].join("\n"),
    });
    expect(detail.source).toBe("/assets/index.js");
    expect(detail.line).toBe(55);
    expect(detail.column).toBe(8);
    expect(detail.stack).toContain("applyFilters (/assets/index.js:55:8)");
  });

  it("bounds long messages/stacks, sanitizes strings, and handles throwing getters safely", () => {
    const longMsg = sanitizeErrorMessage("a".repeat(500));
    expect(longMsg.length).toBe(MAX_ERROR_MESSAGE_LENGTH);

    const manyFrames = Array.from(
      { length: 12 },
      (_, i) => `    at frame${i} (https://workshop.test/assets/${"chunk".repeat(25)}-${i}.js:${i + 1}:1)`,
    ).join("\n");
    const bounded = extractErrorDetail({ name: "Error", message: "overflow", stack: `Error: overflow\n${manyFrames}` });
    expect(bounded.stack.length).toBeLessThanOrEqual(MAX_ERROR_STACK_LENGTH);
    expect(bounded.stack.split("\n").length).toBeLessThanOrEqual(6);

    expect(extractErrorDetail("plain string rejection https://x.test/p?secret=1")).toEqual({
      name: "Error",
      message: "plain string rejection https://x.test/p",
      source: "",
      line: 0,
      column: 0,
      stack: "",
    });

    const hostile = Object.defineProperty({}, "stack", {
      get() {
        throw new Error("boom");
      },
    });
    expect(extractErrorDetail(hostile)).toEqual({
      name: "Error",
      message: "",
      source: "",
      line: 0,
      column: 0,
      stack: "",
    });
    expect(sanitizeErrorName("CustomWorkshopError")).toBe("CustomWorkshopError");
    expect(sanitizeSourcePath("https://user:pw@site.test/client/stable/index.js?token=123#h")).toBe(
      "/client/stable/index.js",
    );
    expect(validCoordinate(0)).toBe(true);
    expect(validCoordinate(-1)).toBe(false);
  });

  it("keeps sanitizeErrorStack strictly idempotent across cw:diagnostic relay and strips control chars / @-in-password", () => {
    const samples = [
      {
        name: "TypeError",
        message: "boom",
        stack: [
          "TypeError: boom",
          "    at fetchItem (https://workshop.test/assets/index-abcd1234.js?v=1:42:17)",
          "    at async loadDetail (https://workshop.test/assets/ProjectDetail-ef56.js:99:3)",
          "    at https://workshop.test/assets/boot.js:1:2",
        ].join("\n"),
      },
      {
        name: "DOMException",
        message: "insecure",
        stack: [
          "forEach@[native code]",
          "render@https://workshop.test/assets/index.js:12:34",
          "https://workshop.test/assets/entry.js:1:1",
        ].join("\n"),
      },
    ];
    for (const sample of samples) {
      const detail = extractErrorDetail(sample);
      expect(detail.stack.length).toBeGreaterThan(0);
      expect(sanitizeErrorStack(detail.stack)).toBe(detail.stack);
      expect(sanitizeErrorStack(sanitizeErrorStack(detail.stack))).toBe(detail.stack);
    }

    const withControls = sanitizeErrorMessage("bad \x1b[31mred\x00\x7f\u2028line\u2029next");
    expect(withControls).toBe("bad [31mred line next");
    expect(sanitizeSourcePath("/assets/index\x1b\x00.js\u2028?k=1")).toBe("/assets/index.js");

    // Malformed URL fallback must still strip passwords containing '@'.
    const withAtPassword = sanitizeErrorMessage("failed at https://user:p@ss@host.test:999999/api/x?token=sec#h");
    expect(withAtPassword).toBe("failed at https://host.test:999999/api/x");
    expect(withAtPassword).not.toContain("p@ss");
    expect(withAtPassword).not.toContain("token=sec");
  });
});
