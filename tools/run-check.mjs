#!/usr/bin/env node
import { spawn } from "node:child_process";
import os from "node:os";

const mode = process.argv[2] ?? "all";
if (mode !== "static" && mode !== "all") {
  console.error(`Usage: node tools/run-check.mjs <static|all> (got '${mode}')`);
  process.exit(2);
}

const STATIC_TASKS = [
  { name: "check:workspace", cmd: ["node", "tools/check-workspace.mjs"] },
  { name: "check:architecture", cmd: ["node", "apps/worker/tools/check-architecture.mjs"] },
  { name: "check:data-boundary", cmd: ["pnpm", "--filter", "@workshop/worker", "check:data-boundary"] },
  { name: "check:unused", cmd: ["pnpm", "check:unused"] },
  { name: "check:cycles", cmd: ["pnpm", "check:cycles"] },
  { name: "biome", cmd: ["pnpm", "exec", "biome", "ci", ".", "--error-on-warnings"] },
];

const ALL_TASKS = [
  ...STATIC_TASKS,
  { name: "typecheck", cmd: ["pnpm", "-r", "--if-present", "typecheck"] },
  { name: "check:content-manifest", cmd: ["node", "packages/content/scripts/build.mjs", "--check"] },
  { name: "workspace:test", cmd: ["pnpm", "-r", "--if-present", "test"] },
  { name: "check:schema", cmd: ["pnpm", "check:schema"] },
  { name: "migrate:cutover-delta", cmd: ["python3", "tools/migrate/test-cutover-delta.py"] },
  { name: "migrate:full-import", cmd: ["python3", "tools/migrate/test-full-import.py"] },
  { name: "migrate:full-source", cmd: ["python3", "tools/migrate/test-full-source.py"] },
  { name: "migrate:full-index", cmd: ["python3", "tools/migrate/test-full-index.py"] },
  { name: "migrate:full-integrity", cmd: ["python3", "tools/migrate/test-full-integrity.py"] },
  { name: "migrate:multiday-plan", cmd: ["python3", "tools/migrate/test-multiday-plan.py"] },
  { name: "migrate:multiday-staging", cmd: ["python3", "tools/migrate/test-multiday-staging.py"] },
  { name: "backup:test", cmd: ["node", "tools/backup/test.mjs"] },
  {
    name: "tools:node-test",
    cmd: [
      "node",
      "--test",
      "tools/check-compat.test.mjs",
      "tools/push-companion-version.test.mjs",
      "tools/remote-checker/server.test.mjs",
      "apps/worker/tools/check-architecture.test.mjs",
    ],
  },
  { name: "ci:verify-queue-cert", cmd: ["python3", ".github/scripts/test-verify-queue-certification.py"] },
  {
    name: "wrangler+bundle",
    chain: [
      ["pnpm", "--filter", "@workshop/content", "build"],
      ["node", "--test", "apps/worker/agent-submission/scripts.test.mjs"],
      ["pnpm", "--filter", "@workshop/tavern-client", "build"],
      ["pnpm", "--filter", "@workshop/worker", "check:wrangler"],
      ["pnpm", "check:bundle"],
      ["pnpm", "check:compat"],
    ],
  },
];

function runCommand(cmd) {
  return new Promise((resolve) => {
    const child = spawn(cmd[0], cmd.slice(1), {
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => {
      chunks.push(Buffer.from(`${error.message}\n`));
      resolve({ code: 1, output: Buffer.concat(chunks).toString("utf8") });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, output: Buffer.concat(chunks).toString("utf8") });
    });
  });
}

async function runTask(task) {
  const start = Date.now();
  if (task.chain) {
    const outputs = [];
    for (const cmd of task.chain) {
      const result = await runCommand(cmd);
      outputs.push(result.output);
      // The successful compatibility pass can still report advisory risks.
      if (result.code === 0 && cmd[1] === "check:compat") process.stdout.write(result.output);
      if (result.code !== 0) {
        return { name: task.name, code: result.code, ms: Date.now() - start, output: outputs.join("") };
      }
    }
    return { name: task.name, code: 0, ms: Date.now() - start, output: outputs.join("") };
  }
  const result = await runCommand(task.cmd);
  return { name: task.name, code: result.code, ms: Date.now() - start, output: result.output };
}

async function runPool(tasks, concurrency) {
  const results = new Array(tasks.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= tasks.length) return;
      const result = await runTask(tasks[index]);
      results[index] = result;
      const status = result.code === 0 ? "✓" : "✗";
      console.log(`${status} ${result.name} (${(result.ms / 1000).toFixed(2)}s)`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  return results;
}

const started = Date.now();
const tasks = mode === "static" ? STATIC_TASKS : ALL_TASKS;
const cpuCount = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
const concurrency = Math.max(2, Math.min(tasks.length, cpuCount));
const results = await runPool(tasks, concurrency);
const failed = results.filter((item) => item.code !== 0);

if (failed.length > 0) {
  console.error(`\n${failed.length} check(s) failed in ${((Date.now() - started) / 1000).toFixed(2)}s:\n`);
  for (const item of failed) {
    console.error(`=== FAILED: ${item.name} ===\n${item.output.trimEnd()}\n`);
  }
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length} check(s) passed in ${((Date.now() - started) / 1000).toFixed(2)}s.`);
}
