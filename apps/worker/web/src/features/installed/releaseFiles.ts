import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { InstallFileSet } from "@workshop/contracts";
import type { AcquisitionPayload, ProjectSummary } from "../../api";

const kinds = ["worldbook", "regex", "start"] as const;
const incomplete = "作品文件不完整或已变化，请重新获取整个版本。";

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
    throw new Error("作品版本已变化，请刷新后重新选择。");

  const expected = kinds.filter((kind) => selected.entries[kind] > 0);
  if (!expected.length || expected.length !== release.files.length || downloads.length !== expected.length)
    throw new Error(incomplete);
  const keys = release.regexKeys;
  if (
    keys !== undefined &&
    (!Array.isArray(keys) ||
      !keys.length ||
      keys.length !== selected.entries.regex ||
      new Set(keys).size !== keys.length ||
      keys.some((key) => typeof key !== "string" || !/^[a-f0-9]{32}$/.test(key)))
  )
    throw new Error(incomplete);
  const targets = expected.map((kind) => {
    const file = release.files.find((entry) => entry.kind === kind);
    const url = downloads.find((entry) => entry.kind === kind)?.url;
    if (!file || !url || file.bytes <= 0 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error(incomplete);
    return { file, url };
  });

  const files: InstallFileSet = {};
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const { file, url } of targets) {
    const bytes = await read(url);
    // An HTTPS workshop can be embedded in an HTTP tavern without Web Crypto.
    if (bytes.byteLength !== file.bytes || bytesToHex(sha256(new Uint8Array(bytes))) !== file.sha256)
      throw new Error(incomplete);
    const text = decoder.decode(bytes);
    if (!text.trim()) throw new Error(incomplete);
    files[file.kind] = text;
  }
  return files;
}
