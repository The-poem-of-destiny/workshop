import assert from "node:assert/strict";
import { tokens } from "./harness.mjs";
import { loadTavernScript } from "./tavern-host.mjs";

const siteOrigin = "https://site.test";
const flows = "/api/v1/auth/flows";
const flowId = "tavern-compat";
const flowPath = `${flows}/${flowId}`;
const providerPath = "/fixture-provider";

function removeOptionalCapabilities() {
  // Model missing capabilities in each realm before either production bundle boots.
  // Preserve the actual browser's DOM, layout, storage and cross-origin messaging.
  Object.defineProperty(window, "Worker", { value: undefined });
  Object.defineProperty(window, "structuredClone", { value: undefined });
  Object.defineProperty(Element.prototype, "replaceChildren", { value: undefined });
  Object.defineProperty(AbortSignal, "timeout", { value: undefined });
  Object.defineProperty(crypto, "randomUUID", { value: undefined });
  Object.defineProperty(navigator, "locks", { value: undefined });
}

async function mockDeviceAuthorization(context, base) {
  let created = false;
  let redeemed = false;
  const authorized = Promise.withResolvers();
  await context.route(siteOrigin + "/**", async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (pathname === flows && request.method() === "POST") {
      assert.equal(created, false, "start a single device flow");
      created = true;
      return route.fulfill({
        status: 201,
        headers: { "x-oauth-binding": "fixture-binding" },
        json: {
          id: flowId,
          mode: "device",
          state: "fixture-state",
          deviceCode: "fixture-device",
          url: siteOrigin + providerPath,
          expiresAt: new Date(Date.now() + 120_000).toISOString(),
        },
      });
    }
    if (pathname === providerPath) {
      assert.equal(created, true);
      return route.fulfill({ contentType: "text/plain", body: "Fixture provider authorized" });
    }
    if (pathname === flowPath || pathname === flowPath + "/redeem") {
      assert.equal(request.headers()["x-oauth-binding"], "fixture-binding");
      if (pathname === flowPath) {
        assert.equal(request.method(), "GET");
        assert.equal(request.headers()["x-device-secret"], "fixture-device");
        await authorized.promise;
        return route.fulfill({ json: { status: redeemed ? "redeemed" : "authorized" } });
      }
      assert.equal(request.method(), "POST");
      assert.deepEqual(request.postDataJSON(), { deviceCode: "fixture-device" });
      assert.equal(redeemed, false);
      redeemed = true;
      return route.fulfill({ json: { token: tokens.member } });
    }
    return route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
  });
  return authorized.resolve;
}

export async function checkTavernCompatibility({ browser, base, check, observePage, screenshot }, bundle, project) {
  for (const isMobile of [false, true]) {
    for (const limited of [false, true]) {
      const profile = `${isMobile ? "mobile" : "desktop"}-${limited ? "limited" : "default"}`;
      await check(`Tavern catalogue, detail, device login and installation (${profile})`, async () => {
        const context = await browser.newContext({
          viewport: { width: isMobile ? 390 : 1280, height: 844 },
          isMobile,
          hasTouch: isMobile,
          serviceWorkers: "block",
        });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        let authorizeProvider;
        try {
          await observePage(page);
          if (limited) await context.addInitScript(removeOptionalCapabilities);
          authorizeProvider = await mockDeviceAuthorization(context, base);
          const helper = await loadTavernScript(page, bundle);
          await helper.evaluate(() => {
            localStorage.setItem("cw_agreement_accepted", "true");
            window.buttons.命定创意工坊();
          });
          const frameElement = page.locator("iframe.cw-frame");
          const site = frameElement.contentFrame();
          const catalogue = site.getByRole("region", { name: "作品目录" });
          await catalogue.getByRole("button", { name: project.title, exact: true }).click();
          assert.equal(new URL(await frameElement.getAttribute("src")).origin, siteOrigin);
          assert.notEqual(siteOrigin, new URL(page.url()).origin);
          const detail = site.getByRole("dialog", { name: project.title, exact: true });
          const popupReady = context.waitForEvent("page");
          await detail.getByRole("button", { name: "使用 Discord 登录后安装" }).click();
          const popup = await popupReady;
          await popup.getByText("Fixture provider authorized").waitFor();
          await popup.close();
          await page.bringToFront();
          authorizeProvider();
          await detail.getByRole("button", { name: /安装到角色卡/ }).waitFor();

          await detail.getByRole("button", { name: "打开内容预览窗口" }).click();
          const preview = site.getByRole("dialog", { name: /条目预览/ });
          await preview.getByRole("tab", { name: /外部链接/ }).click();
          if (limited) {
            await preview.getByRole("alert").filter({ hasText: "不支持本地检查线程" }).waitFor();
          } else {
            await preview.getByText("在已检查的内容中未检测到外部链接。").waitFor();
          }
          await preview.getByRole("button", { name: "关闭", exact: true }).click();

          const acquisition = page.waitForResponse(
            (response) => new URL(response.url()).pathname === `/api/v1/projects/${project.id}/acquisitions`,
          );
          await detail.getByRole("button", { name: /安装到角色卡/ }).click();
          assert.equal((await acquisition).status(), 201);
          await site.getByRole("button", { name: "安装", exact: true }).click();
          assert.equal(await helper.evaluate(() => window.hostWrites), 0, "preview leaves host records untouched");
          await site.getByRole("button", { name: "确认安装", exact: true }).click();
          await site.getByRole("button", { name: "完成", exact: true }).waitFor();

          const saved = await helper.evaluate(() => ({
            book: JSON.parse(localStorage.getItem("book")),
            regex: JSON.parse(localStorage.getItem("regex")),
          }));
          assert.equal(saved.book.filter((entry) => entry.content.includes("sort body")).length, 1);
          assert.equal(saved.regex.length, 1);
          assert.equal(saved.regex[0].find_regex, "sort");
          assert.deepEqual(pageErrors, [], "optional capability loss must not throw an uncaught page error");
          await screenshot(page, `tavern-install-${profile}`);
        } catch (error) {
          await screenshot(page, `tavern-failure-${profile}`);
          throw error;
        } finally {
          authorizeProvider?.();
          await context.unrouteAll({ behavior: "wait" });
          await context.close();
        }
      });
    }
  }
}
