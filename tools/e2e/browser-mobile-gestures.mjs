import { assert, closePage } from "./harness.mjs";

export async function checkMobileDiscoveryAndDetailSheet(ctx, fixture) {
  const { base, browser, observePage, check } = ctx;
  await check("mobile discovery swipe navigation and dismissible detail sheet", async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    try {
      await observePage(page);
      const secondTitle = "次项发现作品";
      await page.route("**/api/v1/home", async (route) => {
        const response = await route.fetch();
        const home = await response.json();
        home.discovery.data.items = [
          { ...fixture, summary: "第一项摘要，轻点可进入详情。" },
          { ...fixture, id: "second-mobile-discovery", title: secondTitle, summary: "第二项摘要，用于验证左滑切换。" },
        ];
        await route.fulfill({ response, json: home });
      });
      await page.goto(base, { waitUntil: "networkidle" });
      const discovery = page.getByRole("region", { name: "发现" });
      await discovery.waitFor({ state: "visible" });
      assert((await discovery.locator(".discovery-directory-item").count()) === 0, "mobile hides thumbnail strip");
      assert(
        (await discovery.getByRole("button", { name: /上一个|下一个|查看详情/ }).count()) === 0,
        "mobile hides prev/next/detail buttons and cover nav arrows",
      );
      const surface = discovery.locator(".discovery-swipe-surface");
      const firstHeading = await surface.locator("h3").textContent();
      assert(firstHeading, "mobile discovery renders an initial item");
      const box = await surface.boundingBox();
      assert(box, "mobile discovery swipe surface has measurable bounds");
      const midY = box.y + box.height * 0.45;
      // Swipe left to advance to the next item.
      await page.mouse.move(box.x + box.width * 0.8, midY);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.2, midY, { steps: 8 });
      await page.mouse.up();
      await discovery.getByText("2 / 2", { exact: true }).waitFor();
      const secondHeading = await surface.locator("h3").textContent();
      assert(secondHeading && secondHeading !== firstHeading, "left swipe advances to the second discovery item");
      // Swipe right to return to the first item.
      await page.mouse.move(box.x + box.width * 0.2, midY);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.8, midY, { steps: 8 });
      await page.mouse.up();
      await discovery.getByText("1 / 2", { exact: true }).waitFor();

      // Ensure we open the real fixture so detail API resolves.
      if ((await surface.locator("h3").textContent())?.trim() !== fixture.title) {
        await page.mouse.move(box.x + box.width * 0.8, midY);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.2, midY, { steps: 8 });
        await page.mouse.up();
        await surface.getByRole("heading", { name: fixture.title, exact: true }).waitFor();
      }
      // Tap the non-button summary copy to open detail.
      await surface.getByText("第一项摘要，轻点可进入详情。").click();
      const detail = page.getByRole("dialog", { name: fixture.title, exact: true });
      await detail.waitFor({ state: "visible" });
      const handle = detail.getByRole("button", { name: "下滑退出", exact: true });
      await handle.waitFor({ state: "visible" });
      assert((await detail.getByRole("button", { name: "返回", exact: true }).count()) === 0, "no back button");
      const handleBox = await handle.boundingBox();
      assert(handleBox, "detail sheet handle has measurable bounds");
      const hx = handleBox.x + handleBox.width / 2;
      const hy = handleBox.y + handleBox.height / 2;
      // Short downward pull below threshold must snap back and stay open.
      await page.mouse.move(hx, hy);
      await page.mouse.down();
      await page.mouse.move(hx, hy + 28, { steps: 6 });
      await page.mouse.up();
      assert(await detail.isVisible(), "short pull below threshold keeps mobile detail open");
      // Full downward pull dismisses the sheet.
      await page.mouse.move(hx, hy);
      await page.mouse.down();
      await page.mouse.move(hx, hy + 190, { steps: 10 });
      await page.mouse.up();
      await detail.waitFor({ state: "hidden" });
    } finally {
      await closePage(page);
      await context.close();
    }
  });
}
