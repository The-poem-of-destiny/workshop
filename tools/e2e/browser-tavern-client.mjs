import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clientAuth, tokens } from "./harness.mjs";

export async function runTavernClientCheck({ browser, check, clientOutput, base, observePage }, mixedProject) {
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
    await page.route("https://host.site.test/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<body></body>" }),
    );
    await page.route("https://site.test/**", async (route) => {
      const { pathname, search } = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
    });
    await loadClient(page, bundle);

    const site = page.frameLocator("iframe");
    await site.getByRole("button", { name: /账号菜单/ }).waitFor();
    await site
      .getByRole("region", { name: "作品目录" })
      .getByRole("button", { name: mixedProject.title, exact: true })
      .click();
    const [acquired] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/projects/${mixedProject.id}/acquisitions`),
      site.getByRole("button", { name: /安装到角色卡/ }).click(),
    ]);
    const { project, release } = await acquired.json();
    await site.getByRole("button", { name: "安装", exact: true }).click();
    await site.getByRole("button", { name: "确认安装", exact: true }).click();
    await site.getByRole("button", { name: "完成", exact: true }).waitFor();
    const [rule] = await page.evaluate(() => JSON.parse(localStorage.regex));
    assert.match(rule.id, new RegExp(`^cw2_${project.id}_[a-f0-9]{32}_${release.regexKeys[0]}$`));
    // Reopen with just the host data. A stale registry must not mask a broken link.
    await page.evaluate(() => {
      const { book, regex } = localStorage;
      localStorage.clear();
      Object.assign(localStorage, { book, regex });
    });
    await loadClient(page, bundle);
    await site.getByRole("banner").getByRole("button", { name: "已安装", exact: true }).click();
    await site.getByRole("button", { name: "开始扫描" }).click();
    const row = site
      .getByRole("listitem")
      .filter({ has: site.getByRole("heading", { name: mixedProject.title, exact: true }) });
    await row.waitFor();
    assert.match(await row.innerText(), /\b1 条世界书.*\b(?:1\/)?1 条正则/);
    assert.equal(await page.evaluate(() => window.hostWrites), 0);
    await page.close();
  });
}

async function loadClient(page, bundle) {
  await page.goto("https://host.site.test/");
  await page.addScriptTag({ path: fileURLToPath(import.meta.resolve("jquery")) });
  await page.evaluate(() => {
    const read = (key) => JSON.parse(localStorage.getItem(key) ?? "[]");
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
      getScriptButtons: () => [],
      replaceScriptButtons: () => {
        window.hostWrites++;
      },
      SillyTavern: { getContext: () => context },
      getScriptId: () => "isolated",
      getWorldbookNames: () => ["Book"],
      getCharWorldbookNames: () => ({ primary: "Book", additional: [] }),
      getWorldbook: async () => read("book"),
      updateWorldbookWith: async (_name, updater) => write("book", await updater(read("book"))),
      getTavernRegexes: ({ type }) => (type === "global" ? [] : read("regex")),
      updateTavernRegexesWith: async (updater) => write("regex", await updater(read("regex"))),
      getVariables: () => ({}),
      updateVariablesWith: () => {
        window.hostWrites++;
      },
      getTavernHelperVersion: () => "4.13.1",
    });
  });
  await page.addScriptTag({ path: bundle });
  await page.waitForFunction(() => !!window.buttons.命定创意工坊);
  await page.evaluate(() => window.buttons.命定创意工坊());
}
