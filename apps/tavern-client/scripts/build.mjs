import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const out = process.argv[2] === "--outdir" ? path.resolve(process.argv[3]) : path.join(root, "dist");
await mkdir(out, { recursive: true });

const buildToken = process.env.CW_CLIENT_BUILD_TOKEN?.trim() || randomBytes(24).toString("base64url");
if (buildToken.length < 16 || buildToken.length > 128 || !/^[0-9A-Za-z_-]+$/.test(buildToken)) {
  throw new Error("CW_CLIENT_BUILD_TOKEN must be 16-128 base64url characters");
}
const buildTokenHash = createHash("sha256").update(buildToken).digest("hex");
const builtAt = new Date().toISOString();

await build({
  entryPoints: [path.join(root, "src/index.ts")],
  outfile: path.join(out, "index.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  legalComments: "none",
  sourcemap: false,
  define: {
    __CW_CLIENT_VERSION__: JSON.stringify(packageJson.version),
    __CW_CLIENT_BUILD_TOKEN__: JSON.stringify(buildToken),
    __CW_CLIENT_BUILT_AT__: JSON.stringify(builtAt),
    __CW_DEFAULT_ORIGIN__: JSON.stringify(
      process.env.CW_DEFAULT_ORIGIN ?? "https://workshop.poem-of-destiny.3378469.xyz",
    ),
  },
});

const bytes = await readFile(path.join(out, "index.js"));
const sha256 = createHash("sha256").update(bytes).digest("hex");
await writeFile(
  path.join(out, "manifest.json"),
  JSON.stringify(
    {
      revision: sha256,
      version: packageJson.version,
      size: bytes.byteLength,
      buildTokenHash,
      builtAt,
    },
    null,
    2,
  ) + "\n",
);
console.log(`tavern client built: ${packageJson.version} ${sha256}`);
