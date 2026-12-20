import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clientAuth, tokens } from "./harness.mjs";

export async function runTavernClientCheck({ browser, check, clientOutput, base, observePage }) {
  const client = new URL("../../apps/tavern-client/", import.meta.url);
  execFileSync(process.execPath, ["scripts/build.mjs", "--outdir", clientOutput], {
    cwd: client,
    env: { ...process.env, CW_CLIENT_BUILD_TOKEN: clientAuth.buildToken, CW_DEFAULT_ORIGIN: "https://site.test" },
  });
  const bundle = path.join(clientOutput, "index.js");
  await check("published book and rule retain their shared ownership after a cold Tavern scan", async () => {
    const page = await browser.newPage({ serviceWorkers: "block" });
    await observePage(page);
    await page.addInitScript((token) => {
      if (location.origin === "https://site.test") localStorage.setItem("cw_session_token", token);
    }, tokens.member);
    // Same-site, cross-origin frames allow browser storage. Proxy only the Workshop
    // origin to local workerd so the simulated host never needs local network access.
    await routeFixtures(page);
    const workshop = async (route) => {
      const { pathname, search } = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
    };
    await page.route("https://site.test/**", workshop);
    await loadClient(page, bundle);
    await page.evaluate(() => window.buttons.命定创意工坊());
    const site = page.frameLocator("iframe");
    await site.getByRole("button", { name: /账号菜单/ }).waitFor();
    await site.getByRole("region", { name: "作品目录" }).getByRole("button", { name: "E2E Sort", exact: true }).click();
    const [acquired] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/acquisitions")),
      site.getByRole("button", { name: /安装到角色卡/ }).click(),
    ]);
    assert.equal(acquired.status(), 201);
    const { project, release } = await acquired.json();
    assert.equal(release.regexKeys?.length, 1);
    await site.getByRole("button", { name: "安装", exact: true }).click();
    await site.getByRole("button", { name: "确认安装", exact: true }).click();
    await site.getByRole("button", { name: "完成", exact: true }).waitFor();
    const [rule] = await page.evaluate(() => JSON.parse(localStorage.regex));
    assert.match(rule.id, new RegExp(`^cw2_${project.id}_[a-f0-9]{32}_${release.regexKeys[0]}$`));
    // Keep the saved book and character rules, discard session state and scan
    // through the client protocol without loading the Workshop application.
    await page.unroute("https://site.test/**", workshop);
    await page.evaluate(() => {
      const { book, regex } = localStorage;
      localStorage.clear();
      Object.assign(localStorage, { book, regex });
    });
    const send = await openClient(page, bundle);
    const { ok, message, result } = await send("cw:scan", { worldbooks: ["Book"] });
    assert.equal(ok, true, message);
    assert.deepEqual(
      result.instances.map((i) => [i.projectId, i.version, i.entryCount, i.regexCount]),
      [[project.id, release.versionId, 1, 1]],
    );
    const removal = await send("cw:preview-install", {
      intent: { action: "uninstall", instanceId: result.instances[0].instanceId },
    });
    assert.equal(removal.ok, true, removal.message);
    await page.evaluate(() => (window.SillyTavern.getContext().characterId = null));
    const stopped = await send("cw:confirm-install", { previewId: removal.result.previewId });
    assert.equal(stopped.writeOutcome, "content_not_written");
    assert.equal(await page.evaluate(() => window.hostWrites), 0);
    await page.close();
  });
  await check("built Tavern client binds host actions and enforces frame write permissions", async () => {
    const page = await browser.newPage({ serviceWorkers: "block" });
    try {
      await routeFixtures(page);
      await checkScriptButtons(page, bundle);
      await checkAgreementStorage(page, bundle);
      await checkFramePermissions(page, bundle);
    } finally {
      await page.close();
    }
  });
}
async function routeFixtures(page) {
  await page.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname === "/api/v1/client/compatibility")
      return r.fulfill({
        json: { channel: url.searchParams.get("channel"), compatible: true, required: url.searchParams.get("version") },
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (r.request().resourceType() === "document")
      return r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Test</title><body></body>" });
    await r.abort();
  });
}

async function loadClient(page, bundle, buttons = []) {
  await page.goto("https://host.site.test/");
  await page.addScriptTag({ path: fileURLToPath(import.meta.resolve("jquery")) });
  await page.evaluate((buttons) => {
    const read = (key, fallback) => JSON.parse(localStorage.getItem(key) ?? JSON.stringify(fallback));
    const write = (key, v) => {
      window.hostWrites++;
      localStorage.setItem(key, JSON.stringify(v));
    };
    const context = {
      characterId: 0,
      characters: [{ name: "A", avatar: "a.png", data: { system_prompt: "", post_history_instructions: "" } }],
      loadWorldInfo: async () => ({ entries: {} }),
      saveWorldInfo: async () => {
        window.hostWrites++;
      },
    };
    localStorage.setItem("cw_agreement_accepted", "true");
    Object.assign(window, {
      hostWrites: 0,
      buttons: {},
      eventOn: (name, fn) => (window.buttons[name] = fn),
      getButtonEvent: (n) => n,
      getScriptButtons: () => buttons,
      replaceScriptButtons: () => {
        window.hostWrites++;
      },
      SillyTavern: { getContext: () => context },
      getScriptId: () => "isolated",
      getWorldbookNames: () => ["Book"],
      getCharWorldbookNames: () => ({ primary: "Book", additional: [] }),
      getWorldbook: async () => read("book", []),
      updateWorldbookWith: async (_name, updater) => write("book", await updater(read("book", []))),
      getTavernRegexes: ({ type }) => (type === "global" ? [] : read("regex", [])),
      updateTavernRegexesWith: async (updater) => write("regex", await updater(read("regex", []))),
      getVariables: () => ({}),
      updateVariablesWith: () => {
        window.hostWrites++;
      },
      getTavernHelperVersion: () => "4.13.1",
    });
  }, buttons);
  await page.addScriptTag({ path: bundle });
  await page.waitForFunction(() => !!window.buttons.命定创意工坊);
  assert.equal(
    await page.evaluate(() => window.hostWrites),
    0,
    "loading Workshop must never modify script buttons or save a card",
  );
}

async function openClient(page, bundle) {
  await loadClient(page, bundle);
  await page.evaluate(() => window.buttons.命定创意工坊());
  await page.locator("iframe").waitFor();
  const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
  await frame.waitForURL("https://site.test/**");
  await frame.evaluate(() => {
    window.request = (type, payload) =>
      new Promise((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => reject(Error("timeout " + type)), 8000);
        const receive = ({ data }) => {
          if (data.requestId !== requestId) return;
          clearTimeout(timer);
          removeEventListener("message", receive);
          if (data.type === "cw:context")
            resolve({
              avatar: data.characterAvatar,
              protocol: data.installWriteProtocol,
              status: data.installCompatibility?.state,
            });
          else resolve(data);
        };
        addEventListener("message", receive);
        parent.postMessage(
          { type, requestId, installWriteProtocol: "workshop-release-v1", ...payload },
          "https://host.site.test",
        );
      });
  });
  const send = (type, payload) => frame.evaluate(([t, p]) => window.request(t, p), [type, payload]);
  assert.deepEqual(await send("cw:ready"), { avatar: "a.png", protocol: "workshop-release-v1", status: "compatible" });
  return send;
}

async function openSecondScript(page, bundle) {
  const iframe = await page.evaluateHandle(() => {
    const script = document.createElement("iframe");
    script.hidden = true;
    document.body.append(script);
    Object.assign(script.contentWindow, {
      getTavernRegexes: window.getTavernRegexes,
      updateTavernRegexesWith: window.updateTavernRegexesWith,
      getVariables: window.getVariables,
      getButtonEvent: window.getButtonEvent,
      eventOn: () => (script.contentWindow.bound = true),
    });
    return script;
  });
  const other = await iframe.contentFrame();
  await other.addScriptTag({ path: bundle });
  await other.waitForFunction(() => window.bound);
  return iframe;
}

async function checkScriptButtons(page, bundle) {
  for (const preset of [
    [],
    [
      { name: "命定创意工坊", visible: true },
      { name: "工坊设置", visible: false },
    ],
  ]) {
    await loadClient(page, bundle, preset);
    await page.evaluate(() => {
      const menu = document.createElement("div");
      menu.id = "extensionsMenu";
      document.body.append(menu);
    });
    if (!preset.length) await page.getByRole("button", { name: "工坊设置" }).waitFor();
    for (const name of ["命定创意工坊", "工坊设置"])
      assert.equal(await page.getByRole("button", { name }).count(), preset.length ? 0 : 1);
    if (preset.length) {
      await page.evaluate(() => window.buttons.工坊设置());
      await page.getByRole("textbox").fill("https://alternate.test");
    } else await page.getByRole("button", { name: "工坊设置" }).click();
    await page.getByRole("button", { name: "保存" }).click();
    await page.locator("#cw-origin-settings").waitFor({ state: "detached" });
    assert.equal(
      await page.evaluate(() => window.hostWrites),
      0,
      "saving settings must not trigger a full character save",
    );
  }
}

async function checkAgreementStorage(page, bundle) {
  for (const denied of [true, false]) {
    await loadClient(page, bundle);
    await page.evaluate((denied) => {
      localStorage.removeItem("cw_agreement_accepted");
      if (denied)
        Object.defineProperty(window, "localStorage", {
          get() {
            throw new DOMException("disabled", "SecurityError");
          },
        });
      else
        Storage.prototype.setItem = () => {
          throw new DOMException("full", "QuotaExceededError");
        };
      const menu = document.createElement("div");
      menu.id = "extensionsMenu";
      document.body.append(menu);
    }, denied);
    await page.getByRole("button", { name: "命定创意工坊" }).click({ timeout: 3000 });
    await page.getByRole("button", { name: "取消" }).click({ timeout: 3000 });
    assert.equal(await page.locator("iframe").count(), 0);
    await page.evaluate(() => window.buttons.命定创意工坊());
    await page.getByRole("button", { name: "同意并继续" }).click();
    await page.locator("iframe").waitFor({ timeout: 3000 });
    assert.equal(await page.evaluate(() => window.hostWrites), 0);
  }
}

async function checkFramePermissions(page, bundle) {
  const send = await openClient(page, bundle);
  const story = {
    action: "install",
    targetWorldbook: "Book",
    project: { id: "p", version: "1", entries: { worldbook: 1, regex: 0, start: 0 } },
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "Story", content: "Story" }] }) },
  };
  const preview = async (spec) => {
    const r = await send("cw:preview-install", { intent: spec });
    assert.equal(r.ok, true, r.message);
    return r.result;
  };
  const confirm = async (p) => {
    const r = await send("cw:confirm-install", { previewId: p.previewId });
    assert.equal(r.ok, true, r.message);
    return r.result;
  };
  for (const type of ["cw:preview-install", "cw:confirm-install", "cw:repair-ambiguous", "cw:convert-legacy"]) {
    const refused = await send(type, { installWriteProtocol: undefined, intent: story });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /写入协议/);
    if (type === "cw:confirm-install") assert.equal(refused.writeOutcome, "not_started");
  }
  assert.ok((await send("cw:scan", { installWriteProtocol: undefined })).ok);
  const uncounted = { ...story, project: { id: "p", version: "1" } };
  assert.match((await send("cw:preview-install", { intent: uncounted })).message, /条目数量/);
  const first = await preview(story);
  const other = await openSecondScript(page, bundle);
  const conflict = await send("cw:confirm-install", { previewId: first.previewId });
  assert.equal(conflict.writeOutcome, "not_started");
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  await other.evaluate((frame) => frame.remove());
  const { instanceId } = await confirm(first);

  // An offline frame cannot pass an update off as an uninstall.
  const update = {
    ...story,
    action: "update",
    instanceId,
    project: { ...story.project, version: "2" },
  };
  const pending = await preview(update);
  const before = await page.evaluate(() => window.hostWrites);
  let probes = 0;
  const denyProbe = (route) => {
    probes++;
    return route.abort();
  };
  const compatibilityUrl = "https://site.test/api/v1/client/compatibility**";
  await page.route(compatibilityUrl, denyProbe);
  const offline = await send("cw:confirm-install", { previewId: pending.previewId, intent: { action: "uninstall" } });
  assert.equal(offline.writeOutcome, "not_started");
  assert.equal((await send("cw:preview-install", { intent: update })).ok, false);
  assert.equal(await page.evaluate(() => window.hostWrites), before);
  assert.ok(probes > 0);
  probes = 0;
  const removed = await confirm(await preview({ action: "uninstall", instanceId }));
  assert.deepEqual(removed.scan.instances, []);
  assert.equal(probes, 0, "confirmed local maintenance must not require another site request");
}
