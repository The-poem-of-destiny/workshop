import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

export async function loadClient(...modules) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cw-client-"));
  after(() => rm(dir, { recursive: true, force: true }));
  const outfile = path.join(dir, "client.mjs");
  await build({
    stdin: {
      contents: modules.map((name) => `export * from "./src/${name}.ts";`).join("\n"),
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "esm",
    platform: "node",
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}
