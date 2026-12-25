#!/usr/bin/env node
/**
 * Local HTTP + Browser E2E: starts the real Worker in workerd against local D1/R2,
 * seeds an author, member and owner, then exercises the full author -> review -> public flow.
 *
 * Usage:
 *   node tools/e2e-local.mjs                       # Full suite (sequential)
 *   node tools/e2e-local.mjs --concurrency 2       # Full suite across 2 isolated workerd + Chromium shards
 *   node tools/e2e-local.mjs --only tavern         # Targeted browser suite(s), comma-separated
 *   node tools/e2e-local.mjs --only public,installed
 *   node tools/e2e-local.mjs --list                # List available browser suite names & dependencies
 *   node tools/e2e-local.mjs --http-only           # HTTP-only smoke (does not verify browser journeys)
 *
 * Requires: built apps/worker/web/dist and local D1 migrations.
 */
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAdminReviewChecks, runPolicyGateCheck } from "./e2e/browser-admin.mjs";
import {
  runAuthorCollectionCheck,
  runAuthoringDraftCheck,
  runAuthorReviseRejectedCheck,
  runWithdrawAndDeleteCheck,
} from "./e2e/browser-authoring.mjs";
import { runDeviceLoginCheck } from "./e2e/browser-device-login.mjs";
import { runDraftShortcutCheck } from "./e2e/browser-draft-shortcut.mjs";
import {
  runInstalledCopyCheck,
  runInstalledDialogScrollCheck,
  runInstalledSessionCheck,
} from "./e2e/browser-installed-session.mjs";
import { runBrowserPublicChecks } from "./e2e/browser-public.mjs";
import { runStartPackCheck } from "./e2e/browser-start-pack.mjs";
import { runTavernClientCheck } from "./e2e/browser-tavern-client.mjs";
import { runUploadRecoveryChecks } from "./e2e/browser-upload-recovery.mjs";
import { runWorldbookEstimateReceiptCheck } from "./e2e/browser-worldbook-estimate.mjs";
import { chromiumExecutable, createHarness } from "./e2e/harness.mjs";
import { runHttpChecks } from "./e2e/http-checks.mjs";

const SHARD_RESULT_PREFIX = "__E2E_SHARD_RESULT__ ";

// Canonical suite registry in default sequential execution order.
// `deps` declares same-shard prerequisites (e.g. `collection` edits `E2E Taxonomy Draft`
// from `authoring-draft` and searches for `E2E Pending` published by `revise-rejected`,
// which revises the rejection from `admin-review`; `withdraw-delete` deletes `E2E Taxonomy Draft`).
export const BROWSER_SUITES = [
  {
    name: "public",
    weight: 78,
    deps: [],
    run: (ctx, state) => runBrowserPublicChecks(ctx, state),
  },
  {
    name: "tavern",
    weight: 83,
    deps: [],
    run: (ctx, state) => runTavernClientCheck(ctx, state.mixedProject),
  },
  {
    name: "device-login",
    weight: 10,
    deps: [],
    run: (ctx) => runDeviceLoginCheck(ctx),
  },
  {
    name: "authoring-draft",
    weight: 25,
    deps: [],
    run: (ctx) => runAuthoringDraftCheck(ctx),
  },
  {
    name: "worldbook-estimate",
    weight: 4,
    deps: [],
    run: (ctx) => runWorldbookEstimateReceiptCheck(ctx),
  },
  {
    name: "admin-review",
    weight: 18,
    deps: [],
    run: (ctx, state) => runAdminReviewChecks(ctx, state),
  },
  {
    name: "revise-rejected",
    weight: 7,
    deps: ["admin-review"],
    run: (ctx, state) => runAuthorReviseRejectedCheck(ctx, state),
  },
  {
    name: "policy-gate",
    weight: 4,
    deps: [],
    run: (ctx) => runPolicyGateCheck(ctx),
  },
  {
    name: "collection",
    weight: 14,
    deps: ["revise-rejected", "authoring-draft"],
    run: (ctx) => runAuthorCollectionCheck(ctx),
  },
  {
    name: "withdraw-delete",
    weight: 14,
    deps: ["authoring-draft"],
    run: (ctx) => runWithdrawAndDeleteCheck(ctx),
  },
  {
    name: "draft-shortcut",
    weight: 8,
    deps: [],
    run: (ctx) => runDraftShortcutCheck(ctx),
  },
  {
    name: "start-pack",
    weight: 12,
    deps: [],
    run: (ctx) => runStartPackCheck(ctx),
  },
  {
    name: "upload-recovery",
    weight: 15,
    deps: [],
    run: (ctx) => runUploadRecoveryChecks(ctx),
  },
  {
    name: "installed",
    weight: 12,
    deps: [],
    run: async (ctx, state) => {
      await runInstalledSessionCheck(ctx, state.project.project.id);
      await runInstalledDialogScrollCheck(ctx, state.project.project.id);
      await runInstalledCopyCheck(ctx, state.mixedProject);
    },
  },
];

const SUITE_MAP = new Map(BROWSER_SUITES.map((suite) => [suite.name, suite]));

function parseOnlySuites(raw) {
  if (!raw || raw.startsWith("--")) {
    throw new Error("--only requires a comma-separated list of suite names (use --list to inspect)");
  }
  const names = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (names.length === 0) {
    throw new Error("--only requires at least one suite name");
  }
  return names;
}

function parseConcurrency(raw) {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 16 || String(parsed) !== String(raw).trim()) {
    throw new Error(`--concurrency must be an integer between 1 and 16 (got '${raw ?? ""}')`);
  }
  return parsed;
}

export function parseArgs(argv) {
  const options = {
    list: false,
    httpOnly: false,
    only: null,
    concurrency: 1,
    shardSeedOnlyHttp: false,
    shardEmitResult: false,
  };

  const booleanFlags = {
    "--list": "list",
    "--help": "list",
    "-h": "list",
    "--http-only": "httpOnly",
    "--shard-seed-only-http": "shardSeedOnlyHttp",
    "--shard-emit-result": "shardEmitResult",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in booleanFlags) {
      options[booleanFlags[arg]] = true;
    } else if (arg === "--only" || arg.startsWith("--only=")) {
      const raw = arg === "--only" ? argv[++i] : arg.slice("--only=".length);
      const names = parseOnlySuites(raw);
      options.only = options.only ? [...options.only, ...names] : names;
    } else if (arg === "--concurrency" || arg.startsWith("--concurrency=")) {
      const raw = arg === "--concurrency" ? argv[++i] : arg.slice("--concurrency=".length);
      options.concurrency = parseConcurrency(raw);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (options.httpOnly && options.only) {
    throw new Error("--http-only cannot be combined with --only");
  }
  if (options.httpOnly && options.concurrency > 1) {
    throw new Error("--http-only cannot be combined with --concurrency > 1");
  }
  return options;
}

/**
 * Resolve requested suite names into canonical execution order, automatically
 * including transitive prerequisites so targeted runs stay self-contained.
 */
export function resolveSelectedSuites(requestedNames) {
  if (!requestedNames) {
    return { suites: [...BROWSER_SUITES], addedDeps: [] };
  }
  const requestedSet = new Set();
  for (const name of requestedNames) {
    if (!SUITE_MAP.has(name)) {
      const valid = BROWSER_SUITES.map((suite) => suite.name).join(", ");
      throw new Error(`Unknown E2E suite '${name}'. Valid suites: ${valid}`);
    }
    requestedSet.add(name);
  }
  const included = new Set();
  const addedDeps = [];
  function includeWithDeps(name) {
    if (included.has(name)) return;
    const suite = SUITE_MAP.get(name);
    for (const dep of suite.deps) {
      includeWithDeps(dep);
      if (!requestedSet.has(dep) && !addedDeps.includes(dep)) {
        addedDeps.push(dep);
      }
    }
    included.add(name);
  }
  for (const name of requestedSet) includeWithDeps(name);
  const suites = BROWSER_SUITES.filter((suite) => included.has(suite.name));
  return { suites, addedDeps };
}

/**
 * Partition selected suites into `<= concurrency` balanced shards while keeping
 * every dependency chain atomic inside one shard in canonical order.
 */
export function partitionSuitesIntoShards(suites, concurrency) {
  if (concurrency <= 1 || suites.length <= 1) {
    return [suites];
  }
  const selectedNames = new Set(suites.map((suite) => suite.name));
  const adjacency = new Map(suites.map((suite) => [suite.name, new Set()]));
  for (const suite of suites) {
    for (const dep of suite.deps) {
      if (!selectedNames.has(dep)) continue;
      adjacency.get(suite.name).add(dep);
      adjacency.get(dep).add(suite.name);
    }
  }

  const visited = new Set();
  const components = [];
  for (const suite of suites) {
    if (visited.has(suite.name)) continue;
    const members = new Set();
    const queue = [suite.name];
    visited.add(suite.name);
    while (queue.length > 0) {
      const current = queue.shift();
      members.add(current);
      for (const neighbor of adjacency.get(current)) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
    const ordered = suites.filter((item) => members.has(item.name));
    const weight = ordered.reduce((sum, item) => sum + item.weight, 0);
    components.push({ suites: ordered, weight });
  }

  const shardCount = Math.min(concurrency, components.length);
  if (shardCount <= 1) {
    return [suites];
  }

  // LPT bin-packing: assign heaviest atomic chains first to the lightest shard.
  components.sort((a, b) => b.weight - a.weight);
  const shards = Array.from({ length: shardCount }, () => ({ suites: [], weight: 0 }));
  for (const component of components) {
    let lightest = shards[0];
    for (const candidate of shards) {
      if (candidate.weight < lightest.weight) lightest = candidate;
    }
    lightest.suites.push(...component.suites);
    lightest.weight += component.weight;
  }

  // Restore canonical order inside each shard (e.g., `public` always runs first in its shard).
  const orderIndex = new Map(BROWSER_SUITES.map((suite, index) => [suite.name, index]));
  return shards.map((shard) => shard.suites.sort((a, b) => orderIndex.get(a.name) - orderIndex.get(b.name)));
}

async function allocateFreePorts(count, host = "127.0.0.1") {
  const servers = [];
  const ports = [];
  try {
    for (let i = 0; i < count; i += 1) {
      const server = net.createServer();
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, host, resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Failed to allocate ephemeral TCP port");
      }
      servers.push(server);
      ports.push(address.port);
    }
  } finally {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise((resolve) => {
            server.close(() => resolve());
          }),
      ),
    );
  }
  return ports;
}

async function runSingleShard(suites, options) {
  const harness = createHarness();
  let shuttingDown = false;
  const handleSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    harness
      .close(3_000)
      .catch(() => {})
      .finally(() => {
        process.exit(signal === "SIGINT" ? 130 : 143);
      });
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  try {
    await harness.start();
    const httpCtx = options.shardSeedOnlyHttp
      ? {
          ...harness,
          check: async (_name, fn) => {
            await fn();
          },
        }
      : harness;
    const state = await runHttpChecks(httpCtx);

    const executablePath = options.httpOnly ? null : chromiumExecutable();
    if (!options.httpOnly && executablePath) {
      await harness.runWithBrowser(executablePath, async (browserCtx) => {
        for (const suite of suites) {
          const suiteStart = Date.now();
          await suite.run(browserCtx, state);
          if (process.env.E2E_TIMINGS) {
            console.log(`[timing] ${suite.name}: ${((Date.now() - suiteStart) / 1000).toFixed(2)}s`);
          }
        }
      });
    } else if (!options.httpOnly) {
      throw new Error(
        "Browser E2E requires cached Chromium or PLAYWRIGHT_CHROMIUM_EXECUTABLE; refusing to skip journeys",
      );
    }

    if (options.shardEmitResult) {
      console.log(`${SHARD_RESULT_PREFIX}${JSON.stringify({ passed: harness.passed })}`);
    } else {
      console.log(`E2E ${harness.passed.length}/${harness.passed.length} passed`);
    }
  } finally {
    process.removeListener("SIGINT", handleSignal);
    process.removeListener("SIGTERM", handleSignal);
    await harness.close(3_000);
  }
}

async function runSharded(shards) {
  const scriptPath = fileURLToPath(import.meta.url);
  const host = process.env.E2E_HOST ?? "127.0.0.1";
  const ports = await allocateFreePorts(shards.length * 2, host);
  const started = Date.now();
  const children = new Set();
  const childExits = [];

  const stopAll = (signal = "SIGTERM") => {
    for (const child of children) {
      if (!child.killed && child.exitCode === null) {
        try {
          child.kill(signal);
        } catch {
          /* already exited */
        }
      }
    }
  };

  let shuttingDown = false;
  const onSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopAll("SIGTERM");
    Promise.race([Promise.allSettled(childExits), new Promise((resolve) => setTimeout(resolve, 3_500))]).finally(() => {
      stopAll("SIGKILL");
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  console.log(
    `Launching ${shards.length} isolated E2E shards:\n${shards
      .map((shard, index) => `  shard ${index + 1}/${shards.length}: ${shard.map((s) => s.name).join(", ")}`)
      .join("\n")}`,
  );

  try {
    let firstFailure = null;
    const shardPromises = shards.map((shard, index) => {
      const port = ports[index * 2];
      const inspectorPort = ports[index * 2 + 1];
      const label = `shard ${index + 1}/${shards.length}`;
      const args = [
        scriptPath,
        "--only",
        shard.map((suite) => suite.name).join(","),
        "--shard-emit-result",
        ...(index > 0 ? ["--shard-seed-only-http"] : []),
      ];
      const env = {
        ...process.env,
        E2E_PORT: String(port),
        E2E_INSPECTOR_PORT: String(inspectorPort),
        E2E_SHARD_LABEL: label,
      };
      // Each shard must own its own isolated D1/R2 state dir.
      delete env.E2E_STATE_DIR;

      const shardPromise = new Promise((resolve) => {
        const shardStart = Date.now();
        const child = spawn(process.execPath, args, {
          stdio: ["ignore", "pipe", "pipe"],
          env,
        });
        children.add(child);
        const stderrChunks = [];
        let stdoutRemainder = "";
        let parsedResult = null;
        let settled = false;

        const finish = (outcome) => {
          if (settled) return;
          settled = true;
          children.delete(child);
          resolve(outcome);
        };

        child.stdout.on("data", (chunk) => {
          stdoutRemainder += chunk.toString("utf8");
          let newlineIndex = stdoutRemainder.indexOf("\n");
          while (newlineIndex !== -1) {
            const line = stdoutRemainder.slice(0, newlineIndex);
            stdoutRemainder = stdoutRemainder.slice(newlineIndex + 1);
            if (line.startsWith(SHARD_RESULT_PREFIX)) {
              parsedResult = JSON.parse(line.slice(SHARD_RESULT_PREFIX.length));
            } else {
              process.stdout.write(`${line}\n`);
            }
            newlineIndex = stdoutRemainder.indexOf("\n");
          }
        });
        child.stderr.on("data", (chunk) => {
          stderrChunks.push(chunk);
        });
        child.on("error", (error) => {
          const durationSec = ((Date.now() - shardStart) / 1000).toFixed(2);
          const reason = `${label} failed to spawn after ${durationSec}s: ${error.message}`;
          if (!firstFailure) {
            firstFailure = { label, reason, stderr: error.stack ?? error.message };
            stopAll("SIGTERM");
          }
          finish({ ok: false, label, reason, stderr: error.stack ?? error.message });
        });
        child.on("close", (code, signal) => {
          if (stdoutRemainder) {
            if (stdoutRemainder.startsWith(SHARD_RESULT_PREFIX)) {
              parsedResult = JSON.parse(stdoutRemainder.slice(SHARD_RESULT_PREFIX.length));
            } else {
              process.stdout.write(`${stdoutRemainder}\n`);
            }
          }
          const durationSec = ((Date.now() - shardStart) / 1000).toFixed(2);
          const stderr = Buffer.concat(stderrChunks).toString("utf8");
          if (code === 0 && parsedResult) {
            console.log(`[${label}] completed (${parsedResult.passed.length} checks in ${durationSec}s)`);
            finish({ ok: true, label, durationSec, passed: parsedResult.passed });
          } else {
            const reason =
              code === 0
                ? `${label} exited 0 without reporting shard results`
                : `${label} failed (code=${code}, signal=${signal ?? "none"}) after ${durationSec}s`;
            if (!firstFailure) {
              firstFailure = { label, reason, stderr };
              stopAll("SIGTERM");
            }
            finish({ ok: false, label, reason, stderr });
          }
        });
      });
      childExits.push(shardPromise);
      return shardPromise;
    });

    const results = await Promise.all(shardPromises);
    const failures = results.filter((item) => !item.ok);
    if (failures.length > 0) {
      for (const failure of failures) {
        console.error(`\n=== FAILED: ${failure.label}: ${failure.reason} ===`);
        if (failure.stderr.trim()) console.error(failure.stderr.trimEnd());
      }
      process.exitCode = 1;
      return;
    }

    const totalPassed = results.reduce((sum, item) => sum + item.passed.length, 0);
    const elapsedSec = ((Date.now() - started) / 1000).toFixed(2);
    console.log(`E2E ${totalPassed}/${totalPassed} passed (${shards.length} shards in ${elapsedSec}s)`);
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.list) {
    console.log("Available E2E browser suites:");
    for (const suite of BROWSER_SUITES) {
      const depsText = suite.deps.length ? ` (requires: ${suite.deps.join(", ")})` : "";
      console.log(`  - ${suite.name}${depsText}`);
    }
    return;
  }

  if (options.httpOnly) {
    await runSingleShard([], options);
    return;
  }

  const { suites, addedDeps } = resolveSelectedSuites(options.only);
  if (addedDeps.length > 0 && !options.shardEmitResult) {
    console.log(`Auto-included prerequisite suite(s): ${addedDeps.join(", ")}`);
  }

  const shards = partitionSuitesIntoShards(suites, options.concurrency);
  if (shards.length > 1) {
    await runSharded(shards);
  } else {
    await runSingleShard(shards[0], options);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.stack ?? error);
    process.exitCode = 1;
  });
}
