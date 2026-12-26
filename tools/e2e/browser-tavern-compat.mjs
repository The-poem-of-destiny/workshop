import assert from "node:assert/strict";
import { closeContext, tokens } from "./harness.mjs";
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

async function assertReadableText(control, label) {
  await control.waitFor();
  const { ratio, colors } = await control.evaluate((element) => {
    // Let the browser convert CSS colors to sRGB and composite translucent backgrounds.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const pixel = canvas.getContext("2d", { willReadFrequently: true });
    const backgrounds = [];
    for (let node = element; node; node = node.parentElement) {
      backgrounds.push(getComputedStyle(node).backgroundColor);
    }
    const paint = (color) => {
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
    };
    const luminance = () =>
      Array.from(pixel.getImageData(0, 0, 1, 1).data, (value) => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722, 0][i], 0);
    paint(getComputedStyle(document.documentElement).colorScheme.includes("dark") ? "#000" : "#fff");
    for (const background of backgrounds.reverse()) paint(background);
    const bg = luminance();
    const textColor = getComputedStyle(element).color;
    paint(textColor);
    const fg = luminance();
    return {
      ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
      colors: [textColor, pixel.fillStyle, ...backgrounds],
    };
  });
  assert.ok(
    ratio >= 4.5,
    `${label} text contrast is ${ratio.toFixed(2)}:1, expected at least 4.5:1 (${colors.join(" / ")})`,
  );
}

async function checkCatalogueLayout(site, card, isMobile, projectType) {
  await card.waitFor();
  const cardFits = await card.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    return left >= 0 && right <= document.documentElement.clientWidth + 1;
  });
  assert.ok(cardFits, "published work fits the catalogue without horizontal scrolling");
  if (isMobile) await site.getByRole("button", { name: "打开导航与筛选" }).click();
  const sidebar = site.getByRole(isMobile ? "dialog" : "complementary", { name: "工坊导航与筛选" });
  await sidebar.waitFor();
  if (!isMobile) {
    const sidebarBox = await sidebar.boundingBox();
    const cardBox = await card.boundingBox();
    assert.ok(
      sidebarBox && cardBox && sidebarBox.x + sidebarBox.width <= cardBox.x + 1,
      "filters and catalogue sit side by side",
    );
  }
  await assertReadableText(sidebar.getByRole("button", { name: projectType, exact: true }), "inactive category");
  await assertReadableText(sidebar.getByRole("button", { name: "全部分类", exact: true }), "active category");
  if (isMobile) await sidebar.getByRole("button", { name: "关闭导航与筛选" }).click();
}

async function checkDetailLayout(detail, login, isMobile) {
  await login.waitFor();
  const layout = await detail.evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom, width: document.documentElement.clientWidth, height: innerHeight };
  });
  const { left, top, right, bottom, width, height } = layout;
  assert.ok(left >= -1 && top >= -1 && right <= width + 1 && bottom <= height + 1, "detail stays inside the iframe");
  if (isMobile) {
    assert.ok(
      left <= 1 && top >= 8 && top <= 24 && right >= width - 1 && bottom >= height - 1,
      `mobile detail renders as a bottom sheet anchored to the bottom (${top.toFixed(1)}px top inset)`,
    );
    await detail.getByRole("button", { name: "下滑退出", exact: true }).waitFor();
    assert.equal(await detail.getByRole("button", { name: "返回", exact: true }).count(), 0);
  } else {
    // A reserved scrollbar gutter can offset the dialog's visual midpoint.
    assert.ok(
      left > 0 && right < width && top > 0 && Math.abs(left + right - width) <= 24,
      `desktop detail is centered with gutters (${left.toFixed(1)}px and ${(width - right).toFixed(1)}px)`,
    );
    await detail.getByRole("button", { name: "关闭", exact: true }).waitFor();
  }
  await assertReadableText(login, "detail login action");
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
          const card = catalogue.getByRole("button", { name: project.title, exact: true });
          if (!limited) await checkCatalogueLayout(site, card, isMobile, project.projectType);
          await card.click();
          assert.equal(new URL(await frameElement.getAttribute("src")).origin, siteOrigin);
          assert.notEqual(siteOrigin, new URL(page.url()).origin);
          const detail = site.getByRole("dialog", { name: project.title, exact: true });
          const login = detail.getByRole("button", { name: "使用 Discord 登录后安装" });
          if (!limited) await checkDetailLayout(detail, login, isMobile);
          const popupReady = context.waitForEvent("page");
          await login.click();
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
          if (isMobile) {
            const previewHandle = preview.getByRole("button", { name: "下滑退出", exact: true });
            const handleBox = await previewHandle.boundingBox();
            assert.ok(handleBox, "mobile preview renders pull-to-dismiss handle");
            const px = handleBox.x + handleBox.width / 2;
            const py = handleBox.y + handleBox.height / 2;
            await page.mouse.move(px, py);
            await page.mouse.down();
            await page.mouse.move(px, py + 190, { steps: 10 });
            await page.mouse.up();
            await preview.waitFor({ state: "hidden" });
          } else {
            await preview.getByRole("button", { name: "关闭", exact: true }).click();
          }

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
          await closeContext(context);
          authorizeProvider?.();
        }
      });
    }
  }
}
