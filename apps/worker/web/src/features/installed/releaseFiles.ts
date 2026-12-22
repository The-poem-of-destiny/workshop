import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { InstallFileSet } from "@workshop/contracts";
import { type AcquisitionPayload, DiagnosticError, type ProjectSummary } from "../../api";

const kinds = ["worldbook", "regex", "start"] as const;
const SHA256_FALLBACK_CHUNK_BYTES = 256 * 1024;
const plainKindLabels: Record<(typeof kinds)[number], string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定包",
};

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function sha256HexAsync(
  bytes: ArrayBuffer,
  options?: { subtle?: Pick<SubtleCrypto, "digest"> | null; chunkSize?: number },
): Promise<string> {
  const subtle = options && "subtle" in options ? options.subtle : globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === "function") {
    try {
      const digest = await subtle.digest("SHA-256", bytes);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      // Fall back to chunked pure-JS SHA-256 when Web Crypto rejects in a restricted WebView.
    }
  }
  const chunkSize = Math.max(1, options?.chunkSize ?? SHA256_FALLBACK_CHUNK_BYTES);
  const view = new Uint8Array(bytes);
  const hasher = sha256.create();
  for (let offset = 0; offset < view.byteLength; offset += chunkSize) {
    if (offset > 0) await yieldMacrotask();
    hasher.update(view.subarray(offset, Math.min(offset + chunkSize, view.byteLength)));
  }
  return bytesToHex(hasher.digest());
}

// A missing file in an update means removal to the installer. Never forward a subset.
export async function downloadRelease(
  selected: Pick<ProjectSummary, "id" | "publishedVersionId" | "entries">,
  {
    project,
    release,
    downloads,
  }: Pick<AcquisitionPayload, "downloads" | "release"> & {
    project: Pick<AcquisitionPayload["project"], "id" | "version" | "manifestHash">;
  },
  read: (url: string) => Promise<ArrayBuffer>,
): Promise<InstallFileSet> {
  if (
    !selected.publishedVersionId ||
    selected.id !== project.id ||
    project.version !== selected.publishedVersionId ||
    release.versionId !== project.version ||
    release.manifestHash !== project.manifestHash
  )
    throw new DiagnosticError(
      "作品版本已变化，请刷新后重新选择。",
      `版本校验不一致（selected=${selected.id}@${selected.publishedVersionId ?? "<none>"}, payload=${project.id}@${project.version}, release=${release.versionId}, manifestMatch=${release.manifestHash === project.manifestHash}）`,
    );

  const expected = kinds.filter((kind) => selected.entries[kind] > 0);
  if (!expected.length || expected.length !== release.files.length || downloads.length !== expected.length)
    throw new DiagnosticError(
      "作品文件清单与所选版本不一致，请刷新后重新获取整个版本。",
      `文件数量不匹配（expected=[${expected.join(", ")}] (${expected.length}), release.files=${release.files.length}, downloads=${downloads.length}）`,
    );
  const keys = release.regexKeys;
  if (
    keys !== undefined &&
    (!Array.isArray(keys) ||
      !keys.length ||
      keys.length !== selected.entries.regex ||
      new Set(keys).size !== keys.length ||
      keys.some((key) => typeof key !== "string" || !/^[a-f0-9]{32}$/.test(key)))
  )
    throw new DiagnosticError(
      "正则文件索引信息异常，请重新获取整个版本。",
      `regex 索引元数据校验失败（expected count=${selected.entries.regex}, actual=${Array.isArray(keys) ? keys.length : typeof keys}）`,
    );
  const targets = expected.map((kind) => {
    const file = release.files.find((entry) => entry.kind === kind);
    const url = downloads.find((entry) => entry.kind === kind)?.url;
    if (!file || !url)
      throw new DiagnosticError(
        `${plainKindLabels[kind]}文件信息不完整，请重新获取整个版本。`,
        `${kind} 缺少文件清单项或下载地址（hasFile=${Boolean(file)}, hasUrl=${Boolean(url)}）`,
      );
    if (file.bytes <= 0 || !/^[a-f0-9]{64}$/.test(file.sha256))
      throw new DiagnosticError(
        `${plainKindLabels[kind]}文件校验信息异常，请重新获取整个版本。`,
        `${kind} 校验元数据无效（bytes=${file.bytes}, sha256=${file.sha256 || "<empty>"}）`,
      );
    return { file, url };
  });

  const files: InstallFileSet = {};
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const { file, url } of targets) {
    const bytes = await read(url);
    const label = plainKindLabels[file.kind];
    // An HTTPS workshop can be embedded in an HTTP tavern without Web Crypto.
    if (bytes.byteLength !== file.bytes)
      throw new DiagnosticError(
        `${label}文件下载不完整，请重新获取整个版本。`,
        `${file.kind} 文件大小与清单不符（预期 ${file.bytes} 字节，实际 ${bytes.byteLength} 字节）`,
      );
    const actualSha256 = await sha256HexAsync(bytes);
    if (actualSha256 !== file.sha256)
      throw new DiagnosticError(
        `${label}文件校验未通过，请重新获取整个版本。`,
        `${file.kind} 文件 SHA-256 校验失败（预期 ${file.sha256}，实际 ${actualSha256}）`,
      );
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      throw new DiagnosticError(
        `${label}文件编码异常，无法读取，请重新获取整个版本。`,
        `${file.kind} 文件不是有效的 UTF-8 编码（${bytes.byteLength} 字节）`,
      );
    }
    if (!text.trim())
      throw new DiagnosticError(
        `${label}文件内容为空，请重新获取整个版本。`,
        `${file.kind} 文件解码后内容为空（${bytes.byteLength} 字节）`,
      );
    files[file.kind] = text;
  }
  return files;
}
