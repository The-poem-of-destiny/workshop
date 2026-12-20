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
    await page.close();
  });
  await check(
    "built Tavern Client installs, scans without the site, reloads, rejects stale cards, updates and uninstalls",
    async () => {
      const page = await browser.newPage({ serviceWorkers: "block" });
      try {
        await routeFixtures(page);
        await exerciseClient(page, bundle);
      } finally {
        await page.close();
      }
    },
  );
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
      characters: [
        { name: "A", avatar: "a.png", data: { system_prompt: "", post_history_instructions: "" } },
        { name: "B", avatar: "b.png" },
      ],
      loadWorldInfo: async () => ({ entries: {} }),
      saveWorldInfo: async () => {
        window.flushed++;
      },
    };
    const scope = (options) => "mock-" + options.type;
    localStorage.setItem("cw_agreement_accepted", "true");
    Object.assign(window, {
      context,
      flushed: 0,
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
      updateTavernRegexesWith: async (updater) => {
        await window.pendingRegex;
        write("regex", await updater(read("regex", [])));
      },
      getVariables: (options) => read(scope(options), { cw_worker_origin: "https://site.test" }),
      updateVariablesWith: async (updater, options) =>
        write(scope(options), await updater(read(scope(options), { cw_worker_origin: "https://site.test" }))),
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

async function checkLocalManager(page, bundle, uninstallRule = false) {
  const requests = [];
  const blockSite = (route) => {
    requests.push(route.request().url());
    return route.abort();
  };
  await page.route("https://site.test/**", blockSite);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 640 });
  await loadClient(page, bundle);
  await page.evaluate(() => {
    const menu = document.createElement("div");
    menu.id = "extensionsMenu";
    document.body.append(menu);
  });
  const snapshot = () => page.evaluate(() => [JSON.stringify(localStorage), window.flushed]);
  const before = await snapshot();
  const open = page.getByRole("button", { name: "工坊本地管理" });
  await open.click();
  const panel = page.getByRole("dialog", { name: "工坊本地管理" });
  const item = panel.getByRole("article");
  await item.waitFor();
  if (uninstallRule) await removeLocalRule(page, panel);
  else {
    await checkLocalCancellation(page, bundle, open, panel, item);
    assert.deepEqual(await snapshot(), before);
    assert.equal(await page.evaluate(() => window.hostWrites), 0);
  }
  assert.equal(await page.locator("iframe").count(), 0);
  assert.deepEqual(requests, []);
  await page.unroute("https://site.test/**", blockSite);
  if (viewport) await page.setViewportSize(viewport);
}

async function checkLocalCancellation(page, bundle, open, panel, item) {
  assert.match(await item.innerText(), /\bp\b/);
  assert.match(await item.innerText(), /Book/);
  assert.match(await item.innerText(), /无法比对/);
  assert.match(await panel.innerText(), /a\.png/);
  const preview = item.getByRole("button", { name: "预览卸载" });
  await preview.click();
  const choice = panel.getByRole("radio");
  await choice.first().waitFor();
  assert.equal(await choice.count(), 2);
  assert.equal(await panel.getByRole("radio", { checked: true }).count(), 0);
  assert.ok(await panel.getByRole("button", { name: "确认选择" }).isDisabled());
  assert.match(await panel.innerText(), /无法比对/);
  await panel.getByRole("radio", { name: "保留内容" }).check();
  await panel.getByRole("button", { name: "保留并返回" }).click();
  await preview.click();
  await panel.getByRole("radio", { name: "删除内容" }).check();
  await page.evaluate(() => (window.context.characterId = 1));
  await panel.getByRole("button", { name: "确认删除" }).click();
  await panel.getByText(/角色卡已改变/).waitFor();
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  await page.evaluate(() => (window.context.characterId = 0));
  await panel.getByRole("button", { name: "重新扫描" }).click();
  await preview.click();
  await panel.getByRole("radio", { name: "删除内容" }).check();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await open.click();
  await preview.click();
  await panel.getByRole("radio", { name: "删除内容" }).check();
  const other = await openSecondScript(page, bundle);
  await panel.getByRole("button", { name: "确认删除" }).click();
  await panel.getByText(/多个创意工坊/).waitFor();
  await other.evaluate((frame) => frame.remove());
  await page.evaluate(() => {
    window.getWorldbook = async () => [
      { uid: 3, name: "[工坊]创意工坊项目注册表", content: "<%#\nworkshop_index: [broken\n%>" },
    ];
  });
  await panel.getByRole("button", { name: "重新扫描" }).click();
  await panel.getByText(/待核对/).waitFor();
  assert.equal(await panel.getByRole("button", { name: "预览卸载" }).count(), 0);
  const unreadable = "<img src=x>很长的世界书".repeat(12);
  await page.evaluate((name) => {
    window.context.characterId = 1;
    window.getWorldbookNames = () => [name];
    window.getWorldbook = async () => {
      throw Error("读取被拒绝");
    };
  }, unreadable);
  await panel.getByRole("button", { name: "重新扫描" }).click();
  await panel.getByText(/读取被拒绝/).waitFor();
  assert.ok((await panel.innerText()).includes(unreadable));
  assert.match(await panel.innerText(), /b\.png/);
  assert.equal(await item.count(), 0);
  assert.equal(await panel.locator("img").count(), 0);
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.evaluate(() => {
    window.context.characterId = null;
    window.getWorldbookNames = () => [];
  });
  await open.click();
  await panel.getByText(/未选择角色卡/).waitFor();
  assert.equal(await item.count(), 0);
  await panel.getByRole("button", { name: "关闭" }).click();
  await panel.waitFor({ state: "hidden" });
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

async function removeLocalRule(page, panel) {
  await page.evaluate(() => (window.context.characters[0].data.post_history_instructions = "private"));
  await panel.getByRole("button", { name: "预览卸载" }).click();
  await panel.getByRole("radio", { name: "删除内容" }).check();
  assert.match(await panel.innerText(), /1 条正则/);
  assert.match(await panel.innerText(), /a\.png/);
  assert.match(await panel.innerText(), /系统提示词/);
  const remove = panel.getByRole("button", { name: "确认删除" });
  await remove.click();
  await panel.getByText(/作品内容尚未写入.*系统提示词/).waitFor();
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  await page.evaluate(() => (window.context.characters[0].data.post_history_instructions = ""));
  await panel.getByRole("button", { name: "重新扫描" }).click();
  await panel.getByRole("button", { name: "预览卸载" }).click();
  await panel.getByRole("radio", { name: "删除内容" }).check();
  await page.evaluate(() => {
    window.pendingRegex = new Promise((resolve) => {
      window.resumeWrite = resolve;
    });
  });
  await remove.click();
  await panel.getByText(/正在核对并卸载/).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await panel.isVisible());
  assert.ok(await panel.getByRole("button", { name: "关闭" }).isDisabled());
  assert.ok(await panel.getByRole("button", { name: "重新扫描" }).isDisabled());
  assert.equal(await remove.count(), 0);
  await page.evaluate(() => window.resumeWrite());
  await panel.getByText(/没有发现工坊作品/).waitFor();
  assert.match(await panel.innerText(), /已卸载/);
  assert.equal(await panel.getByRole("article").count(), 0);
  assert.equal(await page.evaluate(() => window.hostWrites), 1);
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
    await page.getByRole("button", { name: "工坊本地管理" }).waitFor();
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

async function checkLocalRecovery(page, bundle, instanceId) {
  const key = "cw_install_instances_v1:isolated";
  const before = await page.evaluate(
    ({ key, instanceId }) => {
      const table = JSON.parse(localStorage.getItem(key));
      table.records[instanceId].pending = true;
      table.records[instanceId].instance.state = "baselineUnknown";
      localStorage.setItem(key, JSON.stringify(table));
      return [localStorage.book, localStorage.regex];
    },
    { key, instanceId },
  );
  const siteRequests = [];
  const offline = (route) => {
    siteRequests.push(route.request().url());
    return route.abort();
  };
  await page.route("https://site.test/**", offline);
  await loadClient(page, bundle);
  const disk = (route) =>
    route.fulfill({ json: { entries: Object.fromEntries(JSON.parse(before[0]).map((row) => [row.uid, row])) } });
  await page.route("https://host.site.test/api/worldinfo/get", disk);
  await page.evaluate(() => {
    window.context.loadWorldInfo = async () => ({
      entries: Object.fromEntries(JSON.parse(localStorage.book).map((row) => [row.uid, row])),
    });
    window.context.getRequestHeaders = () => ({});
    const menu = document.createElement("div");
    menu.id = "extensionsMenu";
    document.body.append(menu);
  });
  const panel = page.getByRole("dialog", { name: "工坊本地管理" });
  await page.getByRole("button", { name: "工坊本地管理" }).click();
  const recovery = panel.getByRole("button", { name: "恢复安装记录" });
  await recovery.waitFor({ timeout: 5000 });
  assert.equal(await recovery.count(), 1);
  await page.evaluate(() => (window.context.characterId = 1));
  await recovery.click();
  await panel.getByText(/角色卡已改变/).waitFor({ timeout: 5000 });
  await page.evaluate(() => (window.context.characterId = 0));
  await panel.getByRole("button", { name: "重新扫描" }).click();
  await recovery.click();
  await panel.getByRole("button", { name: "预览卸载" }).waitFor();
  assert.equal(await recovery.count(), 0);
  assert.deepEqual(await page.evaluate(() => [localStorage.book, localStorage.regex]), before);
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  assert.deepEqual(siteRequests, []);
  await panel.getByRole("button", { name: "关闭" }).click();
  await page.unroute("https://site.test/**", offline);
  await page.unroute("https://host.site.test/api/worldinfo/get", disk);
}

async function exerciseClient(page, bundle) {
  await checkScriptButtons(page, bundle);
  await checkAgreementStorage(page, bundle);
  let send = await openClient(page, bundle);
  const intent = (version) => ({
    action: "install",
    targetWorldbook: "Book",
    project: { id: "p", version, entries: { worldbook: 1, regex: 1, start: 0 } },
    files: {
      worldbook: JSON.stringify({
        entries: [
          {
            uid: 1,
            name: "Story",
            content: `<%# poem-workshop-meta:v1-start\n{"cw_project_id":"old"} %>Story ${version}`,
          },
        ],
      }),
      regex: JSON.stringify([{ scriptName: "R", findRegex: "a", replaceString: version }]),
    },
  });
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
  // A read-only opening adapter must not let the book or rules be written first.
  const mixed = intent("1");
  mixed.project.entries.start = 1;
  mixed.files.start = JSON.stringify({
    format: "destiny-start-content",
    schemaVersion: 1,
    id: "pack",
    name: "示例",
    officialContentVersion: "1.0.0",
    contents: [],
    openings: [
      {
        id: "opening",
        character: { race: { value: "人类", mode: "recommended" } },
        name: "雪夜",
        text: { value: "寒风掠过。", mode: "required" },
        selections: [],
      },
    ],
  });
  for (const type of ["cw:preview-install", "cw:confirm-install", "cw:repair-ambiguous", "cw:convert-legacy"]) {
    const refused = await send(type, { installWriteProtocol: undefined, intent: mixed });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /写入协议/);
    if (type === "cw:confirm-install") assert.equal(refused.writeOutcome, "not_started");
  }
  assert.ok((await send("cw:scan", { installWriteProtocol: undefined })).ok);
  const uncounted = intent("1");
  delete uncounted.project.entries;
  assert.match((await send("cw:preview-install", { intent: uncounted })).message, /条目数量/);
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  const denied = await send("cw:preview-install", { intent: mixed });
  assert.equal(denied.ok, false);
  assert.match(denied.message, /开局设定.*酒馆助手/);
  await page.evaluate(() => (window.context.characters[0].data.system_prompt = "preserve"));
  const legacy = await preview(intent("1"));
  const aborted = await send("cw:confirm-install", { previewId: legacy.previewId });
  assert.equal(aborted.writeOutcome, "content_not_written");
  assert.match(aborted.message, /提示词/);
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  await page.evaluate(() => (window.context.characters[0].data.system_prompt = ""));
  const story = intent("1");
  delete story.files.regex;
  story.project.entries.regex = 0;
  const standalone = await confirm(await preview(story));
  assert.equal(standalone.scan.instances[0].instanceId, standalone.instanceId);
  assert.deepEqual(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith("cw_install_instances") || k.startsWith("mock-")),
    ),
    [],
  );
  await checkLocalManager(page, bundle);
  send = await openClient(page, bundle);
  const fresh = await send("cw:scan", { worldbooks: ["Book"] });
  assert.equal(fresh.result.instances[0].instanceId, standalone.instanceId);
  let probes = 0;
  const denyProbe = (route) => {
    probes++;
    return route.abort();
  };
  const compatibilityUrl = "https://site.test/api/v1/client/compatibility**";
  await page.route(compatibilityUrl, denyProbe);
  await confirm(await preview({ action: "uninstall", instanceId: standalone.instanceId }));
  assert.equal(probes, 0, "confirmed local maintenance must not require another site request");
  await page.unroute(compatibilityUrl, denyProbe);
  const initial = await preview(intent("1"));
  const { instanceId } = await confirm(initial);
  await checkLocalRecovery(page, bundle, instanceId);
  send = await openClient(page, bundle);
  const scan = async () => {
    const r = await send("cw:scan", { worldbooks: ["Book"] });
    assert.ok(r.ok, r.message);
    return r.result.instances;
  };
  assert.equal((await scan())[0].instanceId, instanceId);
  const update = { ...intent("2"), action: "update", instanceId };
  const snapshot = () =>
    page.evaluate(() => [localStorage.getItem("book"), localStorage.getItem("regex"), window.flushed]);
  const original = await snapshot();
  assert.ok(original[0].includes("Story 1"));
  const stale = await preview(update);
  await page.evaluate(() => (window.context.characterId = 1));
  const stopped = await send("cw:confirm-install", { previewId: stale.previewId });
  assert.equal(stopped.writeOutcome, "content_not_written");
  assert.deepEqual(await snapshot(), original);
  await page.evaluate(() => (window.context.characterId = 0));
  await confirm(await preview(update));
  assert.equal((await scan())[0].version, "2");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("regex"))[0].replace_string), "2");
  assert.equal(await page.evaluate(() => window.flushed), 1);
  await confirm(await preview({ action: "uninstall", instanceId }));
  assert.deepEqual(await scan(), []);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("regex"))), []);

  const playerRule = { ...JSON.parse(original[1])[0], id: "player", script_name: "玩家自用" };
  await page.evaluate((rule) => localStorage.setItem("regex", JSON.stringify([rule])), playerRule);
  const ruleOnly = await preview({
    action: "install",
    project: { id: "story", version: "1", regexKeys: ["a".repeat(32)], entries: { worldbook: 0, regex: 1, start: 0 } },
    files: { regex: intent("1").files.regex },
  });
  await confirm(ruleOnly);
  send = await openClient(page, bundle);
  assert.deepEqual(
    (await scan()).map((item) => [item.projectId, item.instanceId, item.version]),
    [["story", ruleOnly.instanceId, "unknown"]],
  );
  const pending = await preview(story);
  await page.route("https://site.test/api/v1/client/compatibility**", (route) => route.abort());
  const offline = await send("cw:confirm-install", { previewId: pending.previewId, intent: { action: "uninstall" } });
  assert.equal(offline.writeOutcome, "not_started");
  assert.equal((await send("cw:preview-install", { intent: story })).ok, false);
  assert.equal(await page.evaluate(() => window.hostWrites), 0);
  await checkLocalManager(page, bundle, true);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("regex"))), [playerRule]);
}
