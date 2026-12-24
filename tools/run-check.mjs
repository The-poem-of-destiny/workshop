#!/usr/bin/env node
import { spawn } from "node:child_process";
import os from "node:os";

const mode = process.argv[2] ?? "all";
if (mode !== "static" && mode !== "all" && mode !== "migrate") {
  console.error(`Usage: node tools/run-check.mjs <static|all|migrate> (got '${mode}')`);
  process.exit(2);
}

const cpuCount = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
const maxWeight = Math.max(2, cpuCount);
// Reserve the exact CPU slots that Worker Cloudflare Vitest uses (`maxWorkers`),
// preventing oversubscription and 5s test timeouts while other tasks backfill spare cores.
const workspaceTestWeight = Math.max(2, Math.min(4, Math.floor(cpuCount / 2)));

// Ordered longest-processing-time-first (LPT) with CPU weights so heavy multi-process
// tasks start immediately without starving Cloudflare Vitest into spurious timeouts.
const STATIC_TASKS = [
  { name: "check:unused", cmd: ["pnpm", "check:unused"], weight: 2 },
  { name: "check:cycles", cmd: ["pnpm", "check:cycles"], weight: 2 },
  { name: "biome", cmd: ["pnpm", "exec", "biome", "ci", ".", "--error-on-warnings"], weight: 2 },
  { name: "check:data-boundary", cmd: ["node", "apps/worker/tools/check-data-boundary.mjs"], weight: 1 },
  { name: "check:architecture", cmd: ["node", "apps/worker/tools/check-architecture.mjs"], weight: 1 },
  { name: "check:workspace", cmd: ["node", "tools/check-workspace.mjs"], weight: 1 },
];

const MIGRATE_TASKS = [
  { name: "migrate:full-index", cmd: ["python3", "tools/migrate/test-full-index.py"], weight: 1 },
  { name: "migrate:full-source", cmd: ["python3", "tools/migrate/test-full-source.py"], weight: 1 },
  { name: "migrate:cutover-delta", cmd: ["python3", "tools/migrate/test-cutover-delta.py"], weight: 1 },
  { name: "migrate:multiday-plan", cmd: ["python3", "tools/migrate/test-multiday-plan.py"], weight: 1 },
  { name: "migrate:multiday-staging", cmd: ["python3", "tools/migrate/test-multiday-staging.py"], weight: 1 },
  { name: "migrate:full-integrity", cmd: ["python3", "tools/migrate/test-full-integrity.py"], weight: 1 },
  { name: "migrate:full-import", cmd: ["python3", "tools/migrate/test-full-import.py"], weight: 1 },
];

const ALL_TASKS = [
  { name: "workspace:test", cmd: ["pnpm", "-r", "--if-present", "test"], weight: workspaceTestWeight },
  {
    name: "wrangler+bundle",
    weight: 2,
    chain: [
      // Builds packages/content/dist/ once and verifies src/bundle-manifest.json without mutating it.
      ["node", "packages/content/scripts/build.mjs", "--check", "--write-dist"],
      ["node", "--test", "apps/worker/agent-submission/scripts.test.mjs"],
      ["pnpm", "--filter", "@workshop/tavern-client", "build"],
      ["pnpm", "--filter", "@workshop/worker", "check:wrangler"],
      ["pnpm", "check:bundle"],
      ["pnpm", "check:compat"],
    ],
  },
  { name: "typecheck", cmd: ["pnpm", "-r", "--if-present", "typecheck"], weight: 2 },
  ...STATIC_TASKS,
  {
    name: "tools:node-test",
    cmd: [
      "node",
      "--test",
      "tools/check-compat.test.mjs",
      "tools/push-companion-version.test.mjs",
      "tools/remote-checker/server.test.mjs",
      "tools/e2e-local.test.mjs",
      "tools/verify-stored-json.test.mjs",
      "apps/worker/tools/check-architecture.test.mjs",
      "apps/worker/tools/check-data-boundary.test.mjs",
      ".github/scripts/should-run-migrate.test.mjs",
    ],
    weight: 1,
  },
  { name: "check:schema", cmd: ["pnpm", "check:schema"], weight: 1 },
  { name: "backup:test", cmd: ["node", "tools/backup/test.mjs"], weight: 1 },
  { name: "ci:verify-queue-cert", cmd: ["python3", ".github/scripts/test-verify-queue-certification.py"], weight: 1 },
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

async function runPool(tasks, maxWeight) {
  const results = new Array(tasks.length);
  const pending = tasks.map((task, index) => ({ task, index, weight: Math.min(task.weight ?? 1, maxWeight) }));
  let usedWeight = 0;
  let activeCount = 0;

  return new Promise((resolve) => {
    function schedule() {
      while (pending.length > 0) {
        const nextPos = pending.findIndex((item) => usedWeight + item.weight <= maxWeight);
        if (nextPos === -1) break;
        const [item] = pending.splice(nextPos, 1);
        usedWeight += item.weight;
        activeCount += 1;
        runTask(item.task).then((result) => {
          results[item.index] = result;
          usedWeight -= item.weight;
          activeCount -= 1;
          const status = result.code === 0 ? "✓" : "✗";
          console.log(`${status} ${result.name} (${(result.ms / 1000).toFixed(2)}s)`);
          if (pending.length === 0 && activeCount === 0) {
            resolve(results);
          } else {
            schedule();
          }
        });
      }
    }
    if (pending.length === 0) resolve(results);
    else schedule();
  });
}

const started = Date.now();
const tasks = mode === "static" ? STATIC_TASKS : mode === "migrate" ? MIGRATE_TASKS : ALL_TASKS;
const results = await runPool(tasks, maxWeight);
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
