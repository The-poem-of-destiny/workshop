import os from "node:os";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const cpuCount = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
// Keep 2 workers on 4-vCPU CI (runs alongside wrangler+bundle), scale up to 4 on 8+ core local machines.
const maxWorkers = Math.max(2, Math.min(4, Math.floor(cpuCount / 2)));

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        assets: { directory: "./test/fixtures/web", binding: "ASSETS", run_worker_first: true },
        bindings: {
          APP_VERSION: "test",
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    maxWorkers,
    // Avoid parked console RPCs hanging teardown: cloudflare/workers-sdk#15719.
    disableConsoleIntercept: true,
  },
});
