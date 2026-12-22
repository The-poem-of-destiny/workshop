import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { DiagnosticError } from "../web/src/api";
import { downloadRelease, sha256HexAsync } from "../web/src/features/installed/releaseFiles";

const selected = { id: "p", publishedVersionId: "r1", entries: { worldbook: 1, regex: 1, start: 0 } };
const text = { worldbook: '{"entries":[{"content":"字"}]}', regex: '[{"scriptName":"R","replaceString":"b"}]' };
const kinds = ["worldbook", "regex"] as const;
const TECHNICAL_LEAK = /worldbook|regex|start|sha-?256|utf-?8|\d+\s*字节/i;

function payload() {
  return {
    project: { id: "p", version: "r1", manifestHash: null },
    release: {
      versionId: "r1",
      manifestHash: null,
      files: kinds.map((kind) => ({
        kind,
        bytes: new TextEncoder().encode(text[kind]).length,
        mime: "application/json",
        sha256: createHash("sha256").update(text[kind]).digest("hex"),
      })),
    },
    downloads: kinds.map((kind) => ({ kind, url: "/" + kind })),
  };
}

async function expectReleaseError(promise: Promise<unknown>, primaryPattern: RegExp, diagnosticPattern: RegExp) {
  const error: unknown = await promise.catch((reason) => reason);
  expect(error).toBeInstanceOf(DiagnosticError);
  if (!(error instanceof DiagnosticError)) throw new Error("expected DiagnosticError");
  expect(error.message).toMatch(primaryPattern);
  expect(error.message).not.toMatch(TECHNICAL_LEAK);
  expect(error.diagnostic).toMatch(diagnosticPattern);
}

it("hands over all verified bytes together and separates plain Chinese copy from technical diagnostics", async () => {
  const bytes = (value: string) => new TextEncoder().encode(value).buffer;
  const read = async (url: string) => bytes(url === "/regex" ? text.regex : text.worldbook);
  await expect(downloadRelease(selected, payload(), read)).resolves.toEqual(text);

  await expectReleaseError(
    downloadRelease(selected, payload(), async (url) =>
      url === "/regex" ? bytes(text.regex.replace('"b"', '"c"')) : read(url),
    ),
    /正则文件校验未通过，请重新获取整个版本。/,
    /regex 文件 SHA-256 校验失败/,
  );

  await expectReleaseError(
    downloadRelease(selected, payload(), async (url) => (url === "/regex" ? bytes(`${text.regex} `) : read(url))),
    /正则文件下载不完整，请重新获取整个版本。/,
    /regex 文件大小与清单不符（预期 \d+ 字节，实际 \d+ 字节）/,
  );

  const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
  const utf8Payload = payload();
  utf8Payload.release.files[0] = {
    ...utf8Payload.release.files[0]!,
    bytes: invalidUtf8.byteLength,
    sha256: createHash("sha256").update(invalidUtf8).digest("hex"),
  };
  await expectReleaseError(
    downloadRelease(selected, utf8Payload, async (url) => (url === "/worldbook" ? invalidUtf8.buffer : read(url))),
    /世界书文件编码异常，无法读取，请重新获取整个版本。/,
    /worldbook 文件不是有效的 UTF-8 编码/,
  );

  const blankBytes = new TextEncoder().encode("   ");
  const blankPayload = payload();
  blankPayload.release.files[0] = {
    ...blankPayload.release.files[0]!,
    bytes: blankBytes.byteLength,
    sha256: createHash("sha256").update(blankBytes).digest("hex"),
  };
  await expectReleaseError(
    downloadRelease(selected, blankPayload, async (url) => (url === "/worldbook" ? blankBytes.buffer : read(url))),
    /世界书文件内容为空，请重新获取整个版本。/,
    /worldbook 文件解码后内容为空/,
  );

  const missingUrlPayload = payload();
  missingUrlPayload.downloads[1] = { kind: "regex", url: "" };
  await expectReleaseError(
    downloadRelease(selected, missingUrlPayload, read),
    /正则文件信息不完整，请重新获取整个版本。/,
    /regex 缺少文件清单项或下载地址/,
  );
});

it("computes identical SHA-256 hex across native Web Crypto and chunked fallback paths", async () => {
  const payloadBytes = new Uint8Array(700 * 1024);
  for (let i = 0; i < payloadBytes.length; i += 1) payloadBytes[i] = (i * 31 + 17) & 0xff;
  const expected = createHash("sha256").update(payloadBytes).digest("hex");

  const nativeHash = await sha256HexAsync(payloadBytes.buffer);
  expect(nativeHash).toBe(expected);

  const fallbackHash = await sha256HexAsync(payloadBytes.buffer, { subtle: null, chunkSize: 128 * 1024 });
  expect(fallbackHash).toBe(expected);

  const rejectingSubtle = {
    digest: async () => {
      throw new Error("Web Crypto unavailable");
    },
  };
  const recoveredHash = await sha256HexAsync(payloadBytes.buffer, {
    subtle: rejectingSubtle,
    chunkSize: 256 * 1024,
  });
  expect(recoveredHash).toBe(expected);

  const emptyExpected = createHash("sha256").update(new Uint8Array(0)).digest("hex");
  expect(await sha256HexAsync(new ArrayBuffer(0), { subtle: null })).toBe(emptyExpected);
});
