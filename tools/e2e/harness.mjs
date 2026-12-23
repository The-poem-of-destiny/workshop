import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workerDir = path.join(root, "apps/worker");

export const tokens = {
  author: "e2e-author-token",
  owner: "e2e-owner-token",
  member: "e2e-member-token",
  memberLogout: "e2e-member-logout-test-token",
  unaccepted: "e2e-unaccepted-token",
};

export const clientAuth = {
  writeProtocol: "workshop-release-v1",
  version: JSON.parse(readFileSync(path.join(root, "apps/tavern-client/package.json"), "utf8")).version,
  channel: "stable",
  buildToken: "e2e_client_build_token_123456",
};

export function acquisitionHeaders() {
  return {
    "Idempotency-Key": randomUUID(),
    "x-client-version": clientAuth.version,
    "x-client-channel": clientAuth.channel,
    "x-client-build-token": clientAuth.buildToken,
  };
}

const policyVersion = /CURRENT_POLICY_VERSION = "([^"]+)"/.exec(
  readFileSync(path.join(root, "packages/domain/src/policy.ts"), "utf8"),
)?.[1];
if (!policyVersion) throw new Error("Missing CURRENT_POLICY_VERSION in packages/domain/src/policy.ts");

export const taxonomyTags = [
  "人类",
  "冒险者",
  "温柔",
  "合集",
  "工具脚本",
  "e2e-a",
  "e2e-b",
  "地区与城市",
  "战斗",
  "单次事件",
  "冒险者公会",
  "帝国",
  "白发红瞳",
  "cbz",
  "hnh",
  "1011",
  "轻型",
  "中型",
  "大型",
  "e2e-tail",
];

export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function closePage(page) {
  if (!page || page.isClosed()) return;
  try {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
  } finally {
    if (!page.isClosed()) await page.close();
  }
}

export async function closeContext(context) {
  if (!context) return;
  try {
    await Promise.all(
      context
        .pages()
        .filter((page) => !page.isClosed())
        .map((page) => page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {})),
    );
    await context.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
  } finally {
    await context.close();
  }
}

export function chromiumExecutable() {
  const configured = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (configured) return configured;
  const cache = path.join(os.homedir(), ".cache", "ms-playwright");
  if (!existsSync(cache)) return null;
  for (const name of readdirSync(cache)
    .filter((value) => value.startsWith("chromium-"))
    .sort()
    .reverse()) {
    for (const candidate of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
      const full = path.join(cache, name, candidate);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

function buildSeedSql() {
  return `
    DELETE FROM download_daily_stats WHERE user_id IN ('e2e-author','e2e-owner','e2e-member');
    DELETE FROM manual_reviews WHERE submission_id IN (SELECT id FROM submissions WHERE submitted_by IN ('e2e-author','e2e-owner'));
    DELETE FROM automated_reviews WHERE submission_id IN (SELECT id FROM submissions WHERE submitted_by IN ('e2e-author','e2e-owner'));
    DELETE FROM submissions WHERE submitted_by IN ('e2e-author','e2e-owner');
    DELETE FROM project_experience_notes WHERE project_id IN (SELECT id FROM projects WHERE author_id = 'e2e-author');
    DELETE FROM collection_projects WHERE collection_id IN (SELECT id FROM collections WHERE author_id IN ('e2e-author','e2e-owner','e2e-member'));
    DELETE FROM collections WHERE author_id IN ('e2e-author','e2e-owner','e2e-member');
    DELETE FROM assets WHERE project_id IN (SELECT id FROM projects WHERE author_id = 'e2e-author');
    DELETE FROM project_versions WHERE project_id IN (SELECT id FROM projects WHERE author_id = 'e2e-author');
    DELETE FROM projects WHERE author_id = 'e2e-author';
    DELETE FROM sessions WHERE user_id IN ('e2e-author','e2e-owner','e2e-member','e2e-unaccepted');
    DELETE FROM audit_events WHERE actor_id IN ('e2e-author','e2e-owner','e2e-member','e2e-unaccepted');
    DELETE FROM users WHERE id IN ('e2e-author','e2e-owner','e2e-member','e2e-unaccepted');
    DELETE FROM site_settings WHERE key = 'client_channels';
    INSERT INTO site_settings (key, value, updated_at) VALUES ('client_channels', '{"stable":{"revision":"e2e-r1","version":"${clientAuth.version}","buildTokenHash":"${hash(clientAuth.buildToken)}"}}', '2026-11-18T00:00:00.000Z');
    INSERT INTO users (id, username, global_name, role, in_home_guild, policy_accepted_version, policy_accepted_at) VALUES ('e2e-author','e2e-author','E2E Author','member',1,'${policyVersion}','2026-11-18T00:00:00.000Z');
    INSERT INTO users (id, username, global_name, role, in_home_guild, policy_accepted_version, policy_accepted_at) VALUES ('e2e-owner','e2e-owner','E2E Owner','owner',1,'${policyVersion}','2026-11-18T00:00:00.000Z');
    INSERT INTO users (id, username, global_name, role, in_home_guild, policy_accepted_version, policy_accepted_at) VALUES ('e2e-member','e2e-member','E2E Member','member',1,'${policyVersion}','2026-11-18T00:00:00.000Z');
    INSERT INTO users (id, username, global_name, role, in_home_guild, policy_accepted_version, policy_accepted_at) VALUES ('e2e-unaccepted','e2e-unaccepted','E2E Unaccepted','member',0,NULL,NULL);
    INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('${hash(tokens.author)}','e2e-author','2099-01-01T00:00:00.000Z');
    INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('${hash(tokens.owner)}','e2e-owner','2099-01-01T00:00:00.000Z');
    INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('${hash(tokens.member)}','e2e-member','2099-01-01T00:00:00.000Z');
    INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('${hash(tokens.memberLogout)}','e2e-member','2099-01-01T00:00:00.000Z');
    INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('${hash(tokens.unaccepted)}','e2e-unaccepted','2099-01-01T00:00:00.000Z');
  `;
}

export function createHarness(options = {}) {
  const port = Number(options.port ?? process.env.E2E_PORT ?? 8812);
  const inspectorPort = Number(options.inspectorPort ?? process.env.E2E_INSPECTOR_PORT ?? 0);
  const host = options.host ?? process.env.E2E_HOST ?? "127.0.0.1";
  const shardLabel = options.shardLabel ?? process.env.E2E_SHARD_LABEL ?? "";
  const base = `http://${host}:${port}`;
  const tmp = mkdtempSync(path.join(os.tmpdir(), "workshop-e2e-"));
  // Keep D1/R2/DO state out of the default .wrangler directory so preview servers keep their own data.
  const stateDir =
    options.stateDir ?? process.env.E2E_STATE_DIR ?? mkdtempSync(path.join(os.tmpdir(), "workshop-e2e-state-"));
  const ownsStateDir = !options.stateDir && !process.env.E2E_STATE_DIR;
  const screenshotDir = process.env.E2E_SCREENSHOT_DIR ?? "";
  const logFile = path.join(tmp, "wrangler.log");
  const passed = [];
  let server;
  let activeBrowser = null;
  let stopped = false;
  let serverExited = Promise.resolve();

  function wrangler(args, input) {
    const result = spawnSync("pnpm", ["--filter", "@workshop/worker", "exec", "wrangler", ...args], {
      cwd: root,
      encoding: "utf8",
      input,
      env: { ...process.env, CI: "1" },
    });
    if (result.status !== 0) {
      throw new Error(`wrangler ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`);
    }
    return result;
  }

  async function api(pathname, init = {}, token) {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    const response = await fetch(`${base}${pathname}`, { ...init, headers });
    return { response, body: await response.text() };
  }

  async function readHomeDiscovery() {
    const { response, body } = await api("/api/v1/home");
    assert(response.status === 200, `home ${response.status}: ${body}`);
    const { discovery } = JSON.parse(body);
    if (discovery?.ok !== true) throw new Error(`Home discovery section failed: ${JSON.stringify(discovery)}`);
    return discovery.data;
  }

  async function screenshot(page, name) {
    if (!screenshotDir) return;
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage: true });
  }

  async function waitForWorker() {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(3_000) });
        if (response.ok) return;
      } catch {
        // not listening yet
      }
      await sleep(500);
    }
    throw new Error("worker did not become ready");
  }

  async function start() {
    wrangler(["d1", "migrations", "apply", "DB", "--local", "--persist-to", stateDir, "--config", "wrangler.jsonc"]);
    const log = createWriteStream(logFile);
    server = spawn(
      process.execPath,
      [
        path.join(workerDir, "node_modules/wrangler/bin/wrangler.js"),
        "dev",
        "--local",
        "--test-scheduled",
        "--ip",
        host,
        "--config",
        "wrangler.jsonc",
        "--env",
        "staging",
        // Local R2 objects are not available through the hosted asset domain.
        "--var",
        "PUBLIC_ASSETS_BASE_URL:",
        // Short public cache TTL keeps real cache-hit + TTL-expiry checks fast in E2E.
        "--var",
        "CACHE_TTL_PUBLIC_SECONDS:3",
        "--port",
        String(port),
        ...(inspectorPort > 0 ? ["--inspector-port", String(inspectorPort)] : []),
        "--persist-to",
        stateDir,
        "--log-level",
        process.env.E2E_DEBUG ? "info" : "error",
      ],
      {
        cwd: workerDir,
        env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );
    server.stdout.pipe(log);
    server.stderr.pipe(log);
    serverExited = new Promise((resolve) => {
      server.once("exit", resolve);
      server.once("error", resolve);
    });
    await waitForWorker();
    wrangler(["d1", "execute", "DB", "--local", "--persist-to", stateDir, "--command", buildSeedSql()]);
  }

  function signalServer(sig = "SIGTERM") {
    if (server?.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, sig);
      } catch {
        /* already exited */
      }
    }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    signalServer("SIGTERM");
    if (process.env.E2E_DEBUG) {
      try {
        console.error(readFileSync(logFile, "utf8"));
      } catch {
        /* no log */
      }
    }
    rmSync(tmp, { recursive: true, force: true });
    if (ownsStateDir) rmSync(stateDir, { recursive: true, force: true });
  }

  async function close(timeoutMs = 3_000) {
    if (activeBrowser) {
      const browser = activeBrowser;
      activeBrowser = null;
      await Promise.race([browser.close().catch(() => {}), sleep(timeoutMs)]);
    }
    signalServer("SIGTERM");
    await Promise.race([serverExited, sleep(Math.min(1_500, timeoutMs))]);
    stop();
  }

  async function check(name, fn) {
    await fn();
    passed.push(name);
    const prefix = shardLabel ? `[${shardLabel}] ` : "";
    console.log(`${prefix}ok ${passed.length} - ${name}`);
  }

  async function runWithBrowser(executablePath, fn) {
    const browser = await chromium.launch({ headless: true, executablePath });
    activeBrowser = browser;
    const browserDiagnostics = [];
    const shardTag = shardLabel ? `${shardLabel.replace(/[^a-zA-Z0-9_-]+/g, "-")}-` : "";
    async function observePage(page, { allowIntroSplash = false } = {}) {
      if (!allowIntroSplash) {
        await page.addInitScript(() => {
          window.sessionStorage.setItem("workshop:intro-splash-seen:v2", "1");
        });
      }
      page.on("pageerror", (error) => browserDiagnostics.push(`pageerror ${page.url()}: ${error.stack ?? error}`));
      page.on("response", (response) => {
        if (response.status() >= 400) browserDiagnostics.push(`HTTP ${response.status()} ${response.url()}`);
      });
      page.on("requestfailed", (req) =>
        browserDiagnostics.push(`requestfailed ${req.url()}: ${req.failure()?.errorText}`),
      );
    }
    try {
      await fn({ ...harness, browser, observePage, clientOutput: path.join(tmp, "client") });
    } catch (error) {
      console.error(browserDiagnostics.join("\n"));
      for (const context of browser.contexts()) {
        for (const [index, page] of context.pages().entries()) {
          console.error(
            `Browser failure DOM ${page.url()}: ${((await page.locator("body").textContent()) ?? "").slice(0, 12_000)}`,
          );
          await screenshot(page, `${shardTag}failure-${index}`);
        }
      }
      throw error;
    } finally {
      for (const context of browser.contexts()) {
        await Promise.all(
          context
            .pages()
            .filter((page) => !page.isClosed())
            .map((page) => page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {})),
        );
        await context.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      }
      activeBrowser = null;
      await browser.close().catch(() => {});
    }
  }

  const harness = {
    base,
    stateDir,
    passed,
    wrangler,
    api,
    readHomeDiscovery,
    screenshot,
    check,
    start,
    stop,
    close,
    runWithBrowser,
  };

  return harness;
}
