import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { checkTavernCompatibility } from "./browser-tavern-compat.mjs";
import { checkTavernStartup } from "./browser-tavern-startup.mjs";
import { clientAuth, closeContext, closePage, sleep, tokens } from "./harness.mjs";
import { installTavernHost, jqueryScriptPath } from "./tavern-host.mjs";

export async function runTavernClientCheck(
  { browser, check, clientOutput, base, observePage, screenshot, api },
  mixedProject,
) {
  const client = new URL("../../apps/tavern-client/", import.meta.url);
  execFileSync(process.execPath, ["scripts/build.mjs", "--outdir", clientOutput], {
    cwd: client,
    env: { ...process.env, CW_CLIENT_BUILD_TOKEN: clientAuth.buildToken, CW_DEFAULT_ORIGIN: "https://site.test" },
  });
  const bundle = path.join(clientOutput, "index.js");
  await checkMenuRecovery({ browser, check, observePage }, bundle);
  await checkTavernStartup({ browser, check, base, screenshot, observePage }, bundle);
  await checkScreenshotBuild({ browser, check, base, observePage }, bundle);
  await checkTavernCompatibility({ browser, check, base, observePage, screenshot }, bundle, mixedProject);
  await checkBatchUpdateAfterColdReload({ browser, check, base, observePage, api }, bundle);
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
    const acquisition = `/api/v1/projects/${mixedProject.id}/acquisitions`;
    const missingEntry = "原卡航线规则";
    await page.route("https://site.test/**", async (route) => {
      const { pathname, search } = new URL(route.request().url());
      const response = await route.fetch({ url: base + pathname + search });
      if (pathname !== acquisition) return route.fulfill({ response });
      // An unresolved override requires the user to acknowledge the conflict report.
      const json = await response.json();
      json.project.conflicts = [
        { mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: missingEntry } },
      ];
      await route.fulfill({ response, json });
    });
    await loadClient(page, bundle, failPostInstallContext);

    const site = page.frameLocator("iframe");
    await site.getByRole("button", { name: /账号菜单/ }).waitFor();
    await site
      .getByRole("region", { name: "作品目录" })
      .getByRole("button", { name: mixedProject.title, exact: true })
      .click();
    const [acquired] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === acquisition),
      site.getByRole("button", { name: /安装到角色卡/ }).click(),
    ]);
    const { project, release } = await acquired.json();
    await site.getByRole("button", { name: "安装", exact: true }).click();
    await site.getByRole("button", { name: "确认安装", exact: true }).click();
    const report = site.getByRole("dialog", { name: "安装完成" });
    await report.getByText(missingEntry, { exact: true }).waitFor();
    const writes = await page.evaluate(() => window.hostWrites);
    await report.getByRole("button", { name: /稍后核对/ }).click();
    await site.getByText(/安装完成.*手动核对/).waitFor();
    await site.getByTitle(/读取世界书清单失败/).waitFor();
    assert.deepEqual(await page.evaluate(() => [window.confirmations, window.hostWrites]), [1, writes]);
    const [rule] = await page.evaluate(() => JSON.parse(localStorage.regex));
    assert.match(rule.id, new RegExp(`^cw2_${project.id}_[a-f0-9]{32}_${release.regexKeys[0]}$`));
    // Reopen with just the host data. A stale registry must not mask a broken link.
    await page.evaluate(() => {
      const { book, regex } = localStorage;
      localStorage.clear();
      Object.assign(localStorage, { book, regex });
    });
    await loadClient(page, bundle, () => {
      window.getWorldbookNames = () => ["Book", "Archive"];
    });
    await site.getByRole("banner").getByRole("button", { name: "已安装", exact: true }).click();
    await site.getByRole("button", { name: "开始扫描" }).click();
    const row = site
      .getByRole("listitem")
      .filter({ has: site.getByRole("heading", { name: mixedProject.title, exact: true }) });
    await row.waitFor();
    assert.match(await row.innerText(), /\b1 条世界书.*\b(?:1\/)?1 条正则/);
    await checkWorldbookJump(page, site, row);
    await checkPendingWorldbookReconnect(page, site);
    assert.equal(await page.evaluate(() => window.hostWrites), 0);
    await closePage(page);
  });
  await check("Tavern embed preserves private and public drafts across both close controls", async () => {
    const subscribed = await api(`/api/v1/me/subscriptions/${mixedProject.id}`, { method: "PUT" }, tokens.member);
    assert.equal(subscribed.response.status, 204);
    try {
      for (const isMobile of [false, true]) {
        const page = await browser.newPage({
          serviceWorkers: "block",
          viewport: { width: isMobile ? 390 : 1280, height: 844 },
          isMobile,
          hasTouch: isMobile,
        });
        try {
          await observePage(page);
          await page.addInitScript((token) => {
            if (location.origin === "https://site.test") localStorage.setItem("cw_session_token", token);
          }, tokens.member);
          await page.route("https://host.site.test/", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: `<meta name="viewport" content="width=device-width, initial-scale=1">
                <style>
                  html { font-size: 26px !important; }
                  div { height: 100% !important; padding: 60px !important; }
                  button { width: 100% !important; min-height: 240px !important; font-size: 40px !important; margin: 40px !important; }
                  iframe { height: 100px !important; }
                </style>
                <body></body>`,
            }),
          );
          const writes = [];
          await page.route("https://site.test/**", async (route) => {
            const { pathname, search } = new URL(route.request().url());
            if (pathname.startsWith("/api/") && route.request().method() !== "GET") writes.push(pathname);
            await route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
          });
          await loadClient(page, bundle);
          const site = page.frameLocator("iframe");
          const detail = site.getByRole("dialog", { name: mixedProject.title, exact: true });
          const confirmExit = site.getByRole("dialog", { name: "放弃未保存的内容？", exact: true });
          const dismissDetail = async () => {
            if (!isMobile) {
              await detail.getByRole("button", { name: "关闭", exact: true }).click();
              return;
            }
            const handle = detail.getByRole("button", { name: "下滑退出", exact: true });
            const box = await handle.boundingBox();
            assert.ok(box, "mobile detail exposes the pull-to-dismiss handle");
            const startX = box.x + box.width / 2;
            const startY = box.y + box.height / 2;
            await page.mouse.move(startX, startY);
            await page.mouse.down();
            await page.mouse.move(startX, startY + 180, { steps: 10 });
            await page.mouse.up();
          };
          const closeHost = page.getByRole("button", { name: "关闭创意工坊", exact: true });
          const confirmHost = page.getByRole("dialog", { name: "关闭创意工坊？", exact: true });
          const frameBox = await page.locator("iframe").boundingBox();
          const closeBox = await closeHost.boundingBox();
          const viewport = page.viewportSize();
          assert.ok(frameBox && closeBox && viewport, "host toolbar and iframe have measurable bounds");
          assert.ok(
            closeBox.height >= 36 && closeBox.height <= 48,
            `host close button resists hostile host CSS (got ${closeBox.height}px)`,
          );
          assert.ok(
            closeBox.y + closeBox.height <= frameBox.y + 1,
            `host close bar stays above iframe without overlapping (${closeBox.y}+${closeBox.height} vs ${frameBox.y})`,
          );
          assert.ok(
            isMobile
              ? frameBox.width >= viewport.width - 1 && frameBox.y + frameBox.height >= viewport.height - 1
              : frameBox.width >= viewport.width - 30 && frameBox.y + frameBox.height >= viewport.height - 26,
            "iframe fills the remaining viewport below the host close bar",
          );
          // Clicking empty space on the close bar must not retarget to the backdrop and close the overlay.
          await page.mouse.click(frameBox.x + 12, closeBox.y + closeBox.height / 2);
          assert.equal(await page.locator("iframe").count(), 1, "clicking empty close bar space keeps Workshop open");
          const openDetail = () =>
            site
              .getByRole("region", { name: "作品目录" })
              .getByRole("button", { name: mixedProject.title, exact: true })
              .click();

          await openDetail();
          const note = detail.getByRole("textbox", { name: "本版体验文字", exact: true });
          const star = detail.getByRole("button", { name: "4 星", exact: true });
          const original = await note.inputValue();
          await star.click();
          await note.fill("未提交的测试游玩笔记");
          await dismissDetail();
          await confirmExit.waitFor();
          await screenshot(page, isMobile ? "detail-exit-mobile" : "detail-exit-desktop");
          await confirmExit.getByRole("button", { name: "取消", exact: true }).click();
          assert.equal(await note.inputValue(), "未提交的测试游玩笔记");
          assert.equal(await star.getAttribute("aria-pressed"), "true");
          if (isMobile) {
            const detailHandle = await detail.elementHandle();
            const detailFrame = await detailHandle?.ownerFrame();
            assert.ok(detailHandle && detailFrame, "mobile detail remains mounted after vetoed exit");
            await detailFrame.waitForFunction((el) => el.getBoundingClientRect().y <= 24, detailHandle, {
              timeout: 2_000,
            });
          }

          await closeHost.click();
          await confirmHost.waitFor();
          await confirmHost.getByText("还有修改未保存或文件未上传。", { exact: false }).waitFor();
          await screenshot(page, isMobile ? "host-detail-exit-mobile" : "host-detail-exit-desktop");
          await confirmHost.getByRole("button", { name: "留在工坊", exact: true }).click();
          assert.equal(await note.inputValue(), "未提交的测试游玩笔记");

          await dismissDetail();
          await confirmExit.getByRole("button", { name: "放弃并返回", exact: true }).click();
          await detail.waitFor({ state: "hidden" });
          await openDetail();
          assert.equal(await note.inputValue(), original);

          await detail.getByRole("button", { name: "写推荐语", exact: true }).click();
          const recommendation = detail.getByRole("textbox", { name: "推荐语（必填）", exact: true });
          await recommendation.fill("未提交的测试推荐语");
          await closeHost.click();
          await confirmHost.getByText("还有修改未保存或文件未上传。", { exact: false }).waitFor();
          await confirmHost.getByRole("button", { name: "留在工坊", exact: true }).click();
          assert.equal(await recommendation.inputValue(), "未提交的测试推荐语");
          await closeHost.click();
          await confirmHost.getByRole("button", { name: "放弃并关闭", exact: true }).click();
          await page.locator("iframe").waitFor({ state: "detached" });

          await page.evaluate(() => window.buttons.命定创意工坊());
          await openDetail();
          await detail.getByRole("button", { name: "写推荐语", exact: true }).click();
          assert.equal(await recommendation.inputValue(), "");
          await closeHost.click();
          await page.locator("iframe").waitFor({ state: "detached" });
          if (!isMobile) await checkSubscriptionCardChange(page, site);
          assert.equal(await page.evaluate(() => window.hostWrites), 0);
          assert.deepEqual(writes, [], "closing or abandoning a draft never writes to Workshop");
        } finally {
          await closePage(page);
        }
      }
    } finally {
      await api(`/api/v1/me/subscriptions/${mixedProject.id}`, { method: "DELETE" }, tokens.member);
    }
  });
  await check("Tavern embed protects a duration-only edit to a legacy editorial recommendation", async () => {
    const fixture = await api(`/api/v1/projects/${mixedProject.id}`);
    assert.equal(fixture.response.status, 200);
    const { publishedVersionId } = JSON.parse(fixture.body);
    assert.ok(publishedVersionId);
    const page = await browser.newPage({ serviceWorkers: "block" });
    try {
      await observePage(page);
      await page.addInitScript((token) => {
        if (location.origin === "https://site.test") localStorage.setItem("cw_session_token", token);
      }, tokens.owner);
      await page.route("https://host.site.test/", (route) =>
        route.fulfill({ contentType: "text/html", body: "<body></body>" }),
      );
      await page.route("https://site.test/**", async (route) => {
        const { pathname, search } = new URL(route.request().url());
        const response = await route.fetch({ url: base + pathname + search });
        if (pathname !== "/api/v1/me/state") {
          await route.fulfill({ response });
          return;
        }
        const state = await response.json();
        for (const item of state.items) {
          if (item.projectId !== mixedProject.id) continue;
          item.recommendation = { projectVersionId: publishedVersionId, comment: "已有的测试推荐", expiresAt: null };
        }
        await route.fulfill({ response, json: state });
      });
      await loadClient(page, bundle);
      const site = page.frameLocator("iframe");
      await site
        .getByRole("region", { name: "作品目录" })
        .getByRole("button", { name: mixedProject.title, exact: true })
        .click();
      const detail = site.getByRole("dialog", { name: mixedProject.title, exact: true });
      await detail.getByRole("button", { name: "编辑推荐语", exact: true }).click();
      const duration = detail.getByRole("combobox", { name: "有效期", exact: true });
      assert.equal(await duration.inputValue(), "30");
      const closeHost = page.getByRole("button", { name: "关闭创意工坊", exact: true });
      const confirmHost = page.getByRole("dialog", { name: "关闭创意工坊？", exact: true });
      await duration.selectOption("14");
      await detail.getByRole("button", { name: "关闭", exact: true }).click();
      await site
        .getByRole("dialog", { name: "放弃未保存的内容？", exact: true })
        .getByRole("button", { name: "取消", exact: true })
        .click();
      assert.equal(await duration.inputValue(), "14");
      assert.equal(await detail.getByRole("textbox", { name: "推荐语（必填）" }).inputValue(), "已有的测试推荐");

      await closeHost.click();
      await confirmHost.getByText("还有修改未保存或文件未上传。", { exact: false }).waitFor();
      await confirmHost.getByRole("button", { name: "留在工坊", exact: true }).click();
      assert.equal(await duration.inputValue(), "14");

      await duration.selectOption("30");
      await closeHost.click();
      await page.locator("iframe").waitFor({ state: "detached" });
    } finally {
      await closePage(page);
    }
  });
}

function failPostInstallContext() {
  window.confirmations = 0;
  window.addEventListener("message", ({ data }) => {
    if (data?.type === "cw:confirm-install") window.confirmations++;
    if (data?.type === "cw:request-context" && window.confirmations) {
      window.getWorldbookNames = () => {
        throw new Error("读取世界书清单失败");
      };
    }
  });
}

async function checkWorldbookJump(page, site, row) {
  const manager = site.getByRole("tabpanel", { name: "世界书条目" });
  const entry = manager.getByRole("checkbox", { name: /^(开启|关闭)条目/ });
  await site.getByRole("tab", { name: "世界书条目" }).click();
  await manager.getByRole("checkbox", { name: /^Book/ }).uncheck();
  await manager.getByRole("checkbox", { name: /^Archive/ }).check();
  // The manager sees only an older copy of the same project while Book is unavailable.
  await page.evaluate(() => {
    window.getCharWorldbookNames = () => ({ primary: "Archive", additional: [] });
    window.getWorldbookNames = () => ["Archive"];
  });
  await manager.getByRole("button", { name: "加载所选世界书", exact: true }).click();
  await manager.getByRole("button", { name: "全部展开" }).click();
  assert.ok(await entry.isEnabled(), "the older copy starts editable");

  await page.evaluate(() => {
    window.bookRequests = [];
    window.addEventListener("message", ({ data }) => {
      if (data?.type === "cw:wb-snapshot") window.bookRequests.push(data.worldbooks);
    });
    window.getWorldbookNames = () => {
      window.getWorldbookNames = () => ["Archive", "Book"];
      throw new Error("暂时无法列出世界书");
    };
  });
  const openEntries = async () => {
    await site.getByRole("tab", { name: "工坊模组" }).click();
    await row.getByRole("button", { name: "查看条目" }).click();
  };
  await openEntries();
  await manager.getByRole("alert").waitFor();
  assert.deepEqual(await page.evaluate(() => window.bookRequests), [["Book"]]);
  assert.equal(await entry.count(), 0, "a failed jump must not leave the older copy editable");
  await openEntries();
  await manager.getByRole("listitem").getByRole("button").click();
  await manager.getByRole("complementary").getByText("世界书：Book", { exact: true }).waitFor();
}

async function checkPendingWorldbookReconnect(page, site) {
  const save = site.getByRole("button", { name: "确认保存" });
  await site.getByRole("checkbox", { name: /^关闭条目/ }).uncheck();
  await save.waitFor();
  await site.getByRole("tab", { name: "工坊模组" }).click();
  await page.evaluate(switchHostCard);
  await pauseScan(page, site, "重新扫描");
  await page.evaluate(() => {
    // The scan has the book list. Only the subsequent context refresh fails.
    const names = window.getWorldbookNames;
    window.getWorldbookNames = () => {
      window.getWorldbookNames = names;
      throw new Error("换卡后读取目录失败");
    };
    window.resumeScan();
  });
  await site.getByTitle(/换卡后读取目录失败/).waitFor();
  await site.getByRole("tab", { name: "世界书条目" }).click();
  await page.getByRole("button", { name: "关闭创意工坊" }).click();
  await page.getByRole("button", { name: "留在工坊" }).click();
  assert.ok(await save.isDisabled(), "disconnected changes cannot be written");

  await page.evaluate(() => {
    window.getWorldbookNames = () => ["Book", "Archive", "Other"];
    window.getCharWorldbookNames = () => ({ primary: "Other", additional: [] });
  });
  await site.getByRole("button", { name: "重新连接" }).click();
  await site.getByRole("banner").getByText("已连接", { exact: true }).waitFor();
  await site.getByRole("checkbox", { name: /^开启条目/, checked: false }).waitFor();
  assert.ok(await save.isEnabled(), "the original edit is ready for manual confirmation");

  const scope = site.getByRole("region", { name: "世界书选择范围" });
  const current = scope.getByRole("button", { name: /当前生效世界书/ });
  if (!(await current.isVisible())) await scope.locator("summary").click();
  await current.click();
  assert.ok(await scope.getByRole("checkbox", { name: /^Other/, checked: true }).isVisible(), "use the new binding");
  const pending = site.getByRole("region", { name: "待保存的世界书改动" });
  assert.match(await pending.innerText(), /\bBook\b/, "the unsubmitted edit still targets the loaded book");
  await scope.getByRole("button", { name: "刷新所选世界书" }).click();
  await site.getByRole("button", { name: "放弃改动并加载" }).click();
  await pending.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.bookRequests.at(-1)), ["Other"]);
}

async function checkMenuRecovery({ browser, check, observePage }, bundle) {
  await check(
    "Tavern fallback action survives delayed and rebuilt menus without replacing native actions",
    async () => {
      const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
      try {
        await observePage(page);
        await page.route("https://host.site.test/", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: '<body><div id="menu-wrapper"></div><iframe id="script-frame" hidden></iframe></body>',
          }),
        );
        await page.route("https://site.test/**", (route) =>
          route.fulfill({ contentType: "text/html", body: "<p>Workshop iframe</p>" }),
        );
        await page.goto("https://host.site.test/");
        await page.addScriptTag({ path: jqueryScriptPath });
        const script = await page.locator("#script-frame").elementHandle();
        const scriptFrame = await script.contentFrame();
        await scriptFrame.evaluate(() => {
          localStorage.setItem("cw_agreement_accepted", "true");
          const unexpectedWrite = () => {
            window.hostWrites++;
            throw new Error("Menu mounting must not write host data");
          };
          Object.assign(window, {
            hostWrites: 0,
            boundActions: new Map(),
            eventOn: (name, run) => window.boundActions.set(name, run),
            getButtonEvent: (name) => name,
            getScriptButtons: () => [{ name: "工坊设置" }],
            replaceScriptButtons: unexpectedWrite,
            getTavernRegexes: () => [],
            updateTavernRegexesWith: unexpectedWrite,
            getVariables: () => ({}),
            updateVariablesWith: unexpectedWrite,
            getScriptId: () => "menu-fixture",
          });
        });
        await scriptFrame.addScriptTag({ path: bundle });
        await scriptFrame.waitForFunction(() => window.boundActions.size === 2);
        const entry = page.getByRole("button", { name: "命定创意工坊", exact: true });
        const native = page.getByRole("button", { name: "工坊设置", exact: true });
        await page.evaluate(() => {
          document.querySelector("#menu-wrapper").innerHTML =
            '<div id="extensionsMenu"><button>工坊设置</button></div>';
        });
        await entry.waitFor();
        assert.equal(await native.count(), 1, "native action must not be duplicated");
        await page.evaluate(() => {
          const wrapper = document.createElement("div");
          wrapper.id = "menu-wrapper";
          wrapper.innerHTML = '<div id="extensions_menu"><button>工坊设置</button></div>';
          document.querySelector("#menu-wrapper").replaceWith(wrapper);
        });
        await entry.waitFor();
        assert.equal(await entry.count(), 1, "menu reconstruction restores exactly one action");
        assert.equal(await native.count(), 1);
        await entry.click();
        await page.frameLocator("iframe.cw-frame").getByText("Workshop iframe").waitFor();
        // The script lifecycle, not the menu's, owns the temporary action.
        await scriptFrame.evaluate(() => window.dispatchEvent(new Event("pagehide")));
        await entry.waitFor({ state: "detached" });
        await page.evaluate(() => {
          document.querySelector("#menu-wrapper").innerHTML =
            '<div id="extensionsMenu"><button>工坊设置</button></div>';
        });
        await native.waitFor();
        assert.equal(await entry.count(), 0, "teardown disconnects menu recovery");
        assert.equal(await scriptFrame.evaluate(() => window.hostWrites), 0);
      } finally {
        await closePage(page);
      }
    },
  );
}

async function checkScreenshotBuild({ browser, check, base, observePage }, bundle) {
  await check("Workshop screenshots identify the loaded Web build and the actual Tavern script", async () => {
    const page = await browser.newPage({
      viewport: { width: 320, height: 780 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: "block",
    });
    let releaseImage;
    const imageHold = new Promise((resolve) => {
      releaseImage = resolve;
    });
    try {
      await observePage(page);
      await page.route("https://host.site.test/", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<meta name="viewport" content="width=device-width, initial-scale=1"><body></body>',
        }),
      );
      await page.route("https://site.test/**", async (route) => {
        const { pathname, search } = new URL(route.request().url());
        if (pathname === "/legacy.html") {
          return route.fulfill({ contentType: "text/html", body: '<p>legacy Web</p><img src="/held.png">' });
        }
        if (pathname === "/held.png") {
          await imageHold;
          return route.fulfill({ status: 204 });
        }
        const response = await route.fetch({ url: base + pathname + search });
        if (pathname === "/" && new URLSearchParams(search).has("holdLoad")) {
          return route.fulfill({ response, body: (await response.text()) + '<img src="/held.png">' });
        }
        await route.fulfill({ response });
      });

      await page.goto("https://site.test/");
      const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim().slice(0, 8);
      const text = `网页 ${revision}`;
      await page.getByRole("banner").getByText(text, { exact: true }).waitFor();
      await page.goto("https://site.test/?embed=1&hostToolbar=1&hostBuildStamp=1");
      await page.getByRole("banner").getByText(text, { exact: true }).waitFor();
      await loadClient(page, bundle);
      const frame = page.frameLocator("iframe");
      const toolbarVersion = page.getByText(new RegExp(`^${text} · 脚本 .* #[a-z0-9]+$`));
      await toolbarVersion.waitFor();
      await frame.getByRole("banner").waitFor();
      assert.equal(await frame.getByText(text, { exact: true }).count(), 0, "no duplicate iframe badge");
      const [stamp, close] = await Promise.all([
        toolbarVersion.boundingBox(),
        page.getByRole("button", { name: "关闭创意工坊", exact: true }).boundingBox(),
      ]);
      assert(stamp && close && stamp.x + stamp.width <= close.x, "both fit on one row at 320px");
      assert.equal(close.height, 40);
      assert(
        await toolbarVersion.evaluate((element) => element.scrollWidth <= element.clientWidth),
        "build label is not truncated",
      );
      assert(
        await toolbarVersion.evaluate((element) => {
          const label = element.firstChild;
          const code = element.lastElementChild;
          if (!(label instanceof Text) || !code) return false;
          const actualLabel = label.data;
          const actualCode = code.textContent;
          const actualFont = element.style.fontFamily;
          label.data = "网页 88888888 · 脚本 0.3.0 稳定";
          code.textContent = " #mmmmmm";
          const fitsSystem = element.scrollWidth <= element.clientWidth;
          element.style.fontFamily = "DejaVu Sans, sans-serif";
          const fitsFallback = element.scrollWidth <= element.clientWidth;
          element.style.fontFamily = actualFont;
          label.data = actualLabel;
          code.textContent = actualCode;
          return fitsSystem && fitsFallback;
        }),
        "wide but valid build identifiers also fit the 320px toolbar",
      );
      assert.match((await toolbarVersion.getAttribute("title")) ?? "", /\d{4}-\d{2}-\d{2}T/);

      const iframe = page.locator("iframe");
      const source = await iframe.getAttribute("src");
      assert(source);
      await Promise.all([
        page.waitForRequest("https://site.test/held.png"),
        iframe.evaluate((element, url) => {
          element.src = url + "&holdLoad=1";
        }, source),
      ]);
      await frame.getByRole("banner").waitFor();
      await toolbarVersion.waitFor();
      assert.notEqual(
        await frame.locator("body").evaluate((element) => element.ownerDocument.readyState),
        "complete",
        "report the new document before its iframe load event, even with an unfinished image",
      );
      await iframe.evaluate((element) => {
        element.src = "https://site.test/legacy.html";
      });
      await frame.getByText("legacy Web").waitFor();
      await page.getByText(/^网页 未知 · 脚本 /).waitFor();
      assert.equal(await toolbarVersion.count(), 0, "never reuse the previous frame's version");
      assert.notEqual(
        await frame.locator("body").evaluate((element) => element.ownerDocument.readyState),
        "complete",
        "hide the old Web version even when the next document paints before its iframe load event",
      );
    } finally {
      await closePage(page);
      releaseImage();
    }
  });
}

async function uploadBatchBook(api, projectId, versionId, rowVersion, title, bodyText) {
  const worldbook = JSON.stringify({ entries: [{ uid: 1, comment: title, key: [title], content: bodyText }] });
  const upload = await api(
    `/api/v1/projects/${projectId}/versions/${versionId}/files/worldbook`,
    {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": String(rowVersion) },
      body: worldbook,
    },
    tokens.author,
  );
  assert.equal(upload.response.status, 200, `upload ${title}: ${upload.body}`);
  return JSON.parse(upload.body).rowVersion;
}

async function submitBatchBook(api, projectId, versionId, rowVersion, title) {
  const submit = await api(
    `/api/v1/projects/${projectId}/versions/${versionId}/submit`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(rowVersion) },
      body: JSON.stringify({ gate: "pass" }),
    },
    tokens.author,
  );
  assert.equal(submit.response.status, 201, `submit ${title}: ${submit.body}`);
}

async function publishBatchFixtureProject(api, title, bodyText) {
  const created = await api(
    "/api/v1/projects",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title,
        description: "batch update e2e fixture",
        projectType: "世界与事件",
        includedTypes: [],
        tags: ["人类", "单次事件", "e2e-batch"],
      }),
    },
    tokens.author,
  );
  assert.equal(created.response.status, 201, `create ${title}: ${created.body}`);
  const project = JSON.parse(created.body);
  const rowVersion = await uploadBatchBook(
    api,
    project.project.id,
    project.workingVersionId,
    project.rowVersion,
    title,
    bodyText,
  );
  const visibility = await api(
    `/api/v1/projects/${project.project.id}/visibility`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(rowVersion) },
      body: JSON.stringify({ visibility: "public" }),
    },
    tokens.author,
  );
  assert.equal(visibility.response.status, 200, `visibility ${title}: ${visibility.body}`);
  await submitBatchBook(
    api,
    project.project.id,
    project.workingVersionId,
    JSON.parse(visibility.body).rowVersion,
    title,
  );
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const detail = await api(`/api/v1/projects/${project.project.id}`);
    if (detail.response.status === 200) {
      return { id: project.project.id, title, versionId: JSON.parse(detail.body).publishedVersionId };
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${title} publication`);
}

async function publishNextBatchVersion(api, projectId, title, bodyText) {
  const draft = await api(`/api/v1/projects/${projectId}/draft`, {}, tokens.author);
  assert.equal(draft.response.status, 200, `draft ${title}: ${draft.body}`);
  const rowVersion = JSON.parse(draft.body).rowVersion;
  const revision = await api(
    `/api/v1/projects/${projectId}/versions`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(rowVersion) },
      body: JSON.stringify({ title }),
    },
    tokens.author,
  );
  assert.equal(revision.response.status, 201, `revision ${title}: ${revision.body}`);
  const next = JSON.parse(revision.body);
  const uploaded = await uploadBatchBook(api, projectId, next.versionId, next.rowVersion, title, bodyText);
  await submitBatchBook(api, projectId, next.versionId, uploaded, title);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const mine = await api("/api/v1/me/projects", {}, tokens.author);
    assert.equal(mine.response.status, 200);
    const entry = JSON.parse(mine.body).items.find((item) => item.project.id === projectId);
    if (entry?.project.publishedVersionId === next.versionId) return next.versionId;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${title} successor publication`);
}

async function waitForPublicHomeProjects(api, ids) {
  const expected = new Set(ids);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const res = await api("/api/v1/home");
    if (res.response.status === 200) {
      const items = JSON.parse(res.body)?.projects?.data?.items ?? [];
      if (items.filter((item) => expected.has(item.id)).length === expected.size) return;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for public /api/v1/home cache to include ${ids.join(", ")}`);
}

async function waitForBatchVersions(api, expectedById) {
  const ids = Object.keys(expectedById).sort();
  const query = new URLSearchParams({ ids: ids.join(",") }).toString();
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const res = await api(`/api/v1/projects/batch?${query}`);
    if (res.response.status === 200) {
      const items = JSON.parse(res.body)?.items ?? [];
      const byId = new Map(items.map((item) => [item.id, item.publishedVersionId]));
      if (ids.every((id) => byId.get(id) === expectedById[id])) return;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for /api/v1/projects/batch cache to reflect ${ids.join(", ")}`);
}

function switchHostCard() {
  const host = window.SillyTavern.getContext();
  const original = host.characterId;
  host.characters.push({ ...host.characters[original], avatar: "other.png" });
  host.characterId = host.characters.length - 1;
}

async function pauseScan(page, site, name = "开始扫描") {
  await page.evaluate(() => {
    const read = window.getWorldbook;
    window.getWorldbook = async (name) => {
      window.getWorldbook = read;
      const snapshot = await read(name);
      await new Promise((resolve) => {
        window.resumeScan = resolve;
      });
      return snapshot;
    };
  });
  await site.getByRole("button", { name }).click();
  await page.waitForFunction(() => !!window.resumeScan);
}

async function checkSubscriptionCardChange(page, site) {
  await page.evaluate(() => window.buttons.命定创意工坊());
  const banner = site.getByRole("banner");
  await banner.getByText("已连接", { exact: true }).waitFor();
  await banner.getByRole("button", { name: "已安装", exact: true }).click();
  // The host has a different card with the same name. The Web still sees the old card until the scan returns.
  await page.evaluate(switchHostCard);
  await pauseScan(page, site);
  await banner.getByRole("button", { name: "我的订阅", exact: true }).click();
  const open = site.getByRole("button", { name: "一键批量安装", exact: true });
  const dialog = site.getByRole("dialog", { name: "一键批量安装订阅项目" });
  const consent = dialog.getByRole("checkbox", { name: /清理旧内容并覆盖安装/ });
  await open.click();
  await consent.check();
  await page.evaluate(() => window.resumeScan());
  await dialog.waitFor({ state: "hidden" });
  await open.click();
  assert.equal(await consent.isChecked(), false, "another card must not inherit overwrite consent");
}

async function checkBatchUpdateAfterColdReload({ browser, check, base, observePage, api }, bundle) {
  await check(
    "batch update updates journalFree installs cleanly after cold reload and supports baselineUnknown opt-in",
    async () => {
      const first = await publishBatchFixtureProject(api, "E2E Batch Alpha", "alpha-v1");
      const second = await publishBatchFixtureProject(api, "E2E Batch Beta", "beta-v1");
      const legacy = await publishBatchFixtureProject(api, "E2E Batch Legacy", "legacy-v1");
      await waitForPublicHomeProjects(api, [first.id, second.id, legacy.id]);
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      try {
        await observePage(page);
        await page.addInitScript((token) => {
          if (location.origin === "https://site.test") localStorage.setItem("cw_session_token", token);
        }, tokens.member);
        await page.route("https://host.site.test/", (route) =>
          route.fulfill({ contentType: "text/html", body: "<body></body>" }),
        );
        await page.route("https://site.test/**", async (route) => {
          const { pathname, search } = new URL(route.request().url());
          await route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
        });
        const site = page.frameLocator("iframe");
        const loadAuthenticatedClient = async () => {
          await loadClient(page, bundle);
          await site.getByRole("button", { name: /账号菜单/ }).waitFor();
        };
        await loadAuthenticatedClient();

        const installFromBrowse = async (proj) => {
          await site
            .getByRole("region", { name: "作品目录" })
            .getByRole("button", { name: proj.title, exact: true })
            .click();
          await site.getByRole("button", { name: /安装到角色卡/ }).click();
          await site.getByRole("button", { name: "安装", exact: true }).click();
          await site.getByRole("button", { name: "确认安装", exact: true }).click();
          // Activate the success action before auto-close, without waiting for pointer stability.
          const done = site.getByRole("button", { name: "完成", exact: true });
          await done.waitFor();
          await done.press("Enter");
          await done.waitFor({ state: "hidden" });
          await site
            .getByRole("dialog", { name: proj.title, exact: true })
            .getByRole("button", { name: "关闭", exact: true })
            .click();
        };

        // Install two projects (v1) cleanly via real UI.
        for (const proj of [first, second]) {
          await installFromBrowse(proj);
        }
        // Verify persistent comparison cache exists and ownership journal was NOT written.
        const storageKeys = await page.evaluate(() => Object.keys(localStorage));
        assert.ok(
          storageKeys.some((key) => key.startsWith("cw_install_baselines_v1")),
          `expected persistent comparison cache key in ${storageKeys.join(",")}`,
        );
        assert.ok(
          !storageKeys.some((key) => key.startsWith("cw_install_instances_v1")),
          "journalFree installs must not write cw_install_instances_v1",
        );

        // Publish v2 for both projects and wait for public batch cache to reflect both versions.
        const firstV2 = await publishNextBatchVersion(api, first.id, first.title, "alpha-v2");
        const secondV2 = await publishNextBatchVersion(api, second.id, second.title, "beta-v2");
        await waitForBatchVersions(api, { [first.id]: firstV2, [second.id]: secondV2 });

        // Reopen host page completely (cold reload keeping localStorage) and batch update cleanly.
        await loadAuthenticatedClient();
        await site.getByRole("banner").getByRole("button", { name: "已安装", exact: true }).click();
        await site.getByRole("button", { name: "开始扫描" }).click();
        await site.getByRole("button", { name: "一键更新全部（2）", exact: true }).click();
        const batchDialog = site.getByRole("dialog", { name: "一键更新全部", exact: true });
        await batchDialog.waitFor();
        await batchDialog.getByRole("button", { name: "开始更新（2）", exact: true }).click();
        await batchDialog.getByRole("status").filter({ hasText: "成功 2 项" }).waitFor();
        await batchDialog.getByRole("button", { name: "关闭", exact: true }).first().click();
        const bookAfterV2 = await page.evaluate(() => localStorage.getItem("book") ?? "");
        assert.ok(bookAfterV2.includes("alpha-v2") && bookAfterV2.includes("beta-v2"), "both projects updated to v2");

        // Hold just the initial scan's book snapshot across the third install.
        await loadAuthenticatedClient();
        const installed = site.getByRole("banner").getByRole("button", { name: "已安装", exact: true });
        await installed.click();
        await pauseScan(page, site);
        await site.getByRole("banner").getByRole("button", { name: "浏览工坊", exact: true }).click();
        await installFromBrowse(legacy);

        // Observe the actual late reply before checking the final installed list.
        const workshop = page.frame({ url: /^https:\/\/site\.test\// });
        await workshop.evaluate(() => {
          window.addEventListener("message", ({ data }) => {
            if (data?.type === "cw:scan-result") window.lateScan = data;
          });
        });
        await page.evaluate(() => window.resumeScan());
        await workshop.waitForFunction(() => !!window.lateScan);
        assert.equal(await workshop.evaluate(() => window.lateScan.result.instances.length), 2);
        await installed.click();
        await site.getByRole("heading", { name: first.title, exact: true }).waitFor();
        const confirmed = site.getByRole("heading", { name: legacy.title, exact: true });
        assert.ok(await confirmed.isVisible(), "a late scan must not hide a confirmed install");

        // Clear comparison storage and publish v2 to verify the explicit baselineUnknown opt-in path.
        await page.evaluate(() => {
          for (const key of Object.keys(localStorage)) {
            if (key.startsWith("cw_install_baselines_v1")) localStorage.removeItem(key);
          }
        });
        const legacyV2 = await publishNextBatchVersion(api, legacy.id, legacy.title, "legacy-v2");
        await waitForBatchVersions(api, { [first.id]: firstV2, [second.id]: secondV2, [legacy.id]: legacyV2 });

        await loadAuthenticatedClient();
        await site.getByRole("banner").getByRole("button", { name: "已安装", exact: true }).click();
        await site.getByRole("button", { name: "开始扫描" }).click();
        const openBatch = site.getByRole("button", { name: "一键更新全部（1）", exact: true });
        await openBatch.click();
        const optInDialog = site.getByRole("dialog", { name: "一键更新全部", exact: true });
        await optInDialog.waitFor();
        const startDisabled = optInDialog.getByRole("button", { name: "开始更新（0）", exact: true });
        await startDisabled.waitFor();
        assert.equal(await startDisabled.isDisabled(), true, "baselineUnknown items must not run until opted in");
        const overwrite = optInDialog.getByRole("checkbox");
        await overwrite.check();

        // Switch accounts in another Workshop tab before starting the update.
        const other = await context.newPage();
        await other.route("https://site.test/", (route) => route.fulfill({ body: "Other tab" }));
        await other.goto("https://site.test/");
        await other.evaluate((token) => localStorage.setItem("cw_session_token", token), tokens.author);
        await site
          .getByRole("button", { name: /^账号菜单：E2E Author/, includeHidden: true })
          .waitFor({ state: "attached" });
        if (!(await optInDialog.isVisible())) await openBatch.click();
        assert.equal(await overwrite.isChecked(), false, "another account must not inherit overwrite consent");
        assert.equal(await startDisabled.isDisabled(), true, "the new account must opt in before updating");
        await overwrite.check();
        await optInDialog.getByRole("button", { name: "开始更新（1）", exact: true }).click();
        await optInDialog.getByRole("status").filter({ hasText: "成功 1 项" }).waitFor();
        await optInDialog.getByRole("button", { name: "关闭", exact: true }).first().click();
        const bookAfterOptIn = await page.evaluate(() => localStorage.getItem("book") ?? "");
        assert.ok(bookAfterOptIn.includes("legacy-v2"), "opt-in updated baselineUnknown project to v2");
      } finally {
        await closeContext(context);
        for (const proj of [first, second, legacy]) {
          const draft = await api(`/api/v1/projects/${proj.id}/draft`, {}, tokens.author);
          if (draft.response.status === 200) {
            const { rowVersion } = JSON.parse(draft.body);
            await api(
              `/api/v1/projects/${proj.id}/visibility`,
              {
                method: "PATCH",
                headers: { "content-type": "application/json", "if-match": String(rowVersion) },
                body: JSON.stringify({ visibility: "unlisted" }),
              },
              tokens.author,
            );
          }
        }
      }
    },
  );
}

async function loadClient(page, bundle, setupHost) {
  await page.goto("https://host.site.test/");
  await page.addScriptTag({ path: jqueryScriptPath });
  await page.evaluate(installTavernHost);
  if (setupHost) await page.evaluate(setupHost);
  await page.evaluate(() => localStorage.setItem("cw_agreement_accepted", "true"));
  await page.addScriptTag({ path: bundle });
  await page.waitForFunction(() => !!window.buttons.命定创意工坊);
  await page.evaluate(() => window.buttons.命定创意工坊());
}
