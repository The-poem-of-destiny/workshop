import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const out = process.argv[2] === "--outdir" ? path.resolve(process.argv[3]) : path.join(root, "dist");
const defaultOrigin = process.env.CW_DEFAULT_ORIGIN ?? "https://workshop.poem-of-destiny.3378469.xyz";
const builtAt = new Date().toISOString();

function readBuildToken(envName) {
  const token = process.env[envName]?.trim() || randomBytes(24).toString("base64url");
  if (token.length < 16 || token.length > 128 || !/^[0-9A-Za-z_-]+$/.test(token)) {
    throw new Error(`${envName} must be 16-128 base64url characters`);
  }
  return token;
}

async function buildVariant({ outDir, pinnedChannel, buildToken }) {
  await mkdir(outDir, { recursive: true });
  const buildTokenHash = createHash("sha256").update(buildToken).digest("hex");
  const outfile = path.join(outDir, "index.js");

  await build({
    entryPoints: [path.join(root, "src/index.ts")],
    outfile,
    bundle: true,
    format: "iife",
    platform: "browser",
    // Keep the shell able to explain unsupported Web layouts.
    target: ["chrome83", "safari16.4", "es2020"],
    legalComments: "none",
    sourcemap: false,
    define: {
      __CW_CLIENT_VERSION__: JSON.stringify(packageJson.version),
      __CW_CLIENT_BUILD_TOKEN__: JSON.stringify(buildToken),
      __CW_CLIENT_BUILT_AT__: JSON.stringify(builtAt),
      __CW_DEFAULT_ORIGIN__: JSON.stringify(defaultOrigin),
      __CW_CLIENT_CHANNEL__: JSON.stringify(pinnedChannel),
    },
  });

  const bytes = await readFile(outfile);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await writeFile(
    path.join(outDir, "manifest.json"),
    JSON.stringify(
      {
        revision: sha256,
        version: packageJson.version,
        size: bytes.byteLength,
        buildTokenHash,
        builtAt,
        ...(pinnedChannel ? { pinnedChannel } : {}),
      },
      null,
      2,
    ) + "\n",
  );
  return { sha256 };
}

const primary = await buildVariant({
  outDir: out,
  pinnedChannel: "",
  buildToken: readBuildToken("CW_CLIENT_BUILD_TOKEN"),
});
const compatibility = await buildVariant({
  outDir: path.join(out, "compatibility"),
  pinnedChannel: "compatibility",
  buildToken: readBuildToken("CW_CLIENT_COMPATIBILITY_BUILD_TOKEN"),
});

console.log(`tavern client built: ${packageJson.version} ${primary.sha256}`);
console.log(`tavern client built (compatibility): ${packageJson.version} ${compatibility.sha256}`);
