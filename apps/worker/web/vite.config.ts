import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import { transformCompatCss } from "./compatCss.ts";

function webBuildRevision(): string {
  const checkout = fileURLToPath(new URL(".", import.meta.url));
  let revision: string;
  try {
    revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: checkout,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    revision = "";
  }
  // Staging checks out the completed CI commit, not the workflow's outer GITHUB_SHA.
  if (process.env.HEAD_SHA && revision !== process.env.HEAD_SHA) {
    throw new Error("Web build checkout does not match the Staging source SHA");
  }
  return /^[a-f0-9]{40}$/.test(revision) ? revision : "";
}

export default defineConfig(({ command, mode }) => {
  const localPreview = command === "serve" && mode === "local-preview";
  const apiOrigin = process.env.PREVIEW_API_ORIGIN;
  if (localPreview && !apiOrigin) {
    throw new Error("PREVIEW_API_ORIGIN is not set; start local preview with `pnpm preview:debug`");
  }
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    define: { __CW_WEB_BUILD_REVISION__: JSON.stringify(command === "build" ? webBuildRevision() : "") },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "workshop-compat-css",
        enforce: "post",
        generateBundle(_options, bundle) {
          for (const asset of Object.values(bundle)) {
            if (asset.type === "asset" && asset.fileName.endsWith(".css")) {
              const source =
                typeof asset.source === "string" ? asset.source : Buffer.from(asset.source).toString("utf8");
              asset.source = transformCompatCss(source);
            }
          }
        },
      } satisfies Plugin,
      ...(localPreview
        ? [
            {
              name: "local-preview-accounts",
              configureServer(server) {
                server.middlewares.use("/__preview/accounts", (_req, res) => {
                  res.setHeader("Content-Type", "application/json");
                  res.setHeader("Cache-Control", "no-store");
                  const accounts = process.env.PREVIEW_DEBUG_ACCOUNTS;
                  res.statusCode = accounts ? 200 : 503;
                  res.end(
                    accounts || JSON.stringify({ error: "Use pnpm preview:debug to start local preview accounts" }),
                  );
                });
              },
            } satisfies Plugin,
          ]
        : []),
    ],
    server: {
      proxy: localPreview && apiOrigin ? { "/api": apiOrigin, "/assets": apiOrigin, "/client": apiOrigin } : undefined,
    },
    publicDir: "public",
    worker: {
      format: "iife",
      rolldownOptions: {
        output: {
          minify: {
            compress: { target: ["es2020", "chrome83", "safari14"] },
            mangle: true,
          },
        },
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      manifest: true,
      target: ["chrome83", "safari14"],
      cssTarget: ["chrome83", "safari14"],
      minify: "terser",
      terserOptions: {
        ecma: 2020,
        module: true,
        compress: { ecma: 2020, module: true, passes: 2 },
        format: { ecma: 2020 },
        maxWorkers: 2,
      },
      rolldownOptions: {
        output: {
          minify: {
            compress: { target: ["es2020", "chrome83", "safari14"] },
            mangle: true,
          },
        },
      },
    },
  };
});
