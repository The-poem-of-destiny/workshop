import { assert, closePage, tokens } from "./harness.mjs";

async function pullDownSheet(cdp, dialog, distance = 190) {
  const handle = dialog.getByRole("button", { name: "下滑退出", exact: true }).getByText("下滑退出");
  await handle.click({ trial: true });
  const box = await handle.boundingBox();
  assert(box, "dismissible sheet handle has measurable bounds");
  const hx = box.x + box.width / 2;
  const hy = box.y + box.height / 2;
  await dispatchTouchDrag(cdp, hx, hy, hx, hy + distance);
}

async function dispatchTouchDrag(cdp, startX, startY, endX, endY, steps = 8) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: startX, y: startY, id: 1 }],
  });
  for (let step = 1; step <= steps; step++) {
    const x = startX + ((endX - startX) * step) / steps;
    const y = startY + ((endY - startY) * step) / steps;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y, id: 1 }],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

export async function checkMobileDiscoveryAndDetailSheet(ctx, fixture) {
  const { base, browser, observePage, check } = ctx;
  await check("mobile discovery swipe navigation, sidebar drawer and dismissible sheets", async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    try {
      await observePage(page);
      await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
      const secondTitle = "次项发现作品";
      await page.route("**/api/v1/home?sort=updated", async (route) => {
        const response = await route.fetch();
        const home = await response.json();
        home.discovery.data.items = [
          {
            ...fixture,
            summary: "第一项摘要，轻点可进入详情。",
            description: "作者补充的探索机制介绍。",
          },
          { ...fixture, id: "second-mobile-discovery", title: secondTitle, summary: "第二项摘要，用于验证左滑切换。" },
        ];
        await route.fulfill({ response, json: home });
      });
      await page.goto(base, { waitUntil: "networkidle" });

      // 1. Mobile sidebar: left-swipe close + sticky bottom confirm action.
      await page.getByRole("button", { name: "打开导航与筛选", exact: true }).click();
      const sidebar = page.getByRole("dialog", { name: "工坊导航与筛选", exact: true });
      // Visibility flips before the drawer's slide-in ends. Wait for a stable, hittable box.
      await sidebar.click({ trial: true });
      const sidebarBox = await sidebar.boundingBox();
      assert(sidebarBox, "mobile sidebar has measurable bounds");
      const sy = sidebarBox.y + sidebarBox.height * 0.5;
      await dispatchTouchDrag(
        cdp,
        sidebarBox.x + sidebarBox.width * 0.8,
        sy,
        sidebarBox.x + sidebarBox.width * 0.1,
        sy,
      );
      await sidebar.waitFor({ state: "hidden" });

      await page.getByRole("button", { name: "打开导航与筛选", exact: true }).click();
      await sidebar.waitFor({ state: "visible" });
      await sidebar.getByRole("button", { name: /查看全部作品|完成/ }).click();
      await sidebar.waitFor({ state: "hidden" });

      // 2. Mobile Inbox: dismissible bottom sheet without mobile back button.
      await page.getByRole("button", { name: /^账号菜单/ }).click();
      await page.getByRole("button", { name: /^收件箱/ }).click();
      const inbox = page.getByRole("dialog", { name: /收件箱/ });
      await inbox.waitFor({ state: "visible" });
      assert((await inbox.getByRole("button", { name: "返回", exact: true }).count()) === 0, "inbox hides back button");
      await pullDownSheet(cdp, inbox);
      await inbox.waitFor({ state: "hidden" });

      // 3. Mobile Discovery: visually hides thumbnail strip & nav chrome, supports swipe + keyboard + card tap.
      const discovery = page.getByRole("region", { name: "发现" });
      await discovery.waitFor({ state: "visible" });
      assert((await discovery.getByRole("tab").count()) === 0, "mobile hides thumbnail tablist");
      const visibleChromeButtons = await discovery.getByRole("button", { name: /上一个|下一个|查看详情/ }).evaluateAll(
        (nodes) =>
          nodes.filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 2 && rect.height > 2;
          }).length,
      );
      assert(visibleChromeButtons === 0, "mobile visually hides prev/next/detail buttons and cover nav arrows");

      const surface = discovery.locator(".discovery-swipe-surface");
      const firstHeading = await surface.locator("h3").textContent();
      assert(firstHeading, "mobile discovery renders an initial item");
      const box = await surface.boundingBox();
      assert(box, "mobile discovery swipe surface has measurable bounds");
      const midY = box.y + box.height * 0.45;
      await dispatchTouchDrag(cdp, box.x + box.width * 0.8, midY, box.x + box.width * 0.2, midY);
      await discovery.getByText("2 / 2", { exact: true }).waitFor();
      const secondHeading = await surface.locator("h3").textContent();
      assert(secondHeading && secondHeading !== firstHeading, "left swipe advances to the second discovery item");
      await dispatchTouchDrag(cdp, box.x + box.width * 0.2, midY, box.x + box.width * 0.8, midY);
      await discovery.getByText("1 / 2", { exact: true }).waitFor();

      // Keyboard ArrowRight still works in compact mode (WCAG 2.5.1).
      await surface.getByRole("button", { name: /^查看 .* 详情$/ }).focus();
      await page.keyboard.press("ArrowRight");
      await discovery.getByText("2 / 2", { exact: true }).waitFor();
      await page.keyboard.press("ArrowLeft");
      await discovery.getByText("1 / 2", { exact: true }).waitFor();

      if ((await surface.locator("h3").textContent())?.trim() !== fixture.title) {
        await page.keyboard.press("ArrowRight");
        await surface.getByRole("heading", { name: fixture.title, exact: true }).waitFor();
      }
      assert(
        !(await surface.getByText("作者补充的探索机制介绍。", { exact: true }).isVisible()),
        "compact discovery shows only the summary when one is present",
      );
      await surface.getByText("第一项摘要，轻点可进入详情。").click();
      const detail = page.getByRole("dialog", { name: fixture.title, exact: true });
      await detail.waitFor({ state: "visible" });
      assert((await detail.getByRole("button", { name: "返回", exact: true }).count()) === 0, "no back button");

      // 4. Mobile Source Preview: right-swipe back from reading pane + pull-down dismiss.
      await detail.getByRole("button", { name: "打开内容预览窗口" }).click();
      const preview = page.getByRole("dialog", { name: /条目预览/ });
      await preview.waitFor({ state: "visible" });
      const firstEntry = preview.getByRole("listbox", { name: "条目列表" }).getByRole("option").first();
      await firstEntry.waitFor({ state: "visible" });
      await firstEntry.click();
      const backToList = preview.getByRole("button", { name: "返回条目列表", exact: true });
      await backToList.waitFor({ state: "visible" });
      const readingArticle = preview.locator("article");
      const readBox = await readingArticle.boundingBox();
      assert(readBox, "preview reading pane has measurable bounds");
      const ry = readBox.y + readBox.height * 0.5;
      await dispatchTouchDrag(cdp, readBox.x + readBox.width * 0.15, ry, readBox.x + readBox.width * 0.85, ry);
      await backToList.waitFor({ state: "hidden" });
      await pullDownSheet(cdp, preview);
      await preview.waitFor({ state: "hidden" });
      assert(await detail.isVisible(), "closing mobile preview keeps project detail open");

      // 5. Mobile Detail Sheet: short handle pull snaps back; real touch pull on scrollBody
      // yields when scrolled down and dismisses once at scrollTop === 0, restoring focus to cover button.
      await pullDownSheet(cdp, detail, 28);
      assert(await detail.isVisible(), "short pull below threshold keeps mobile detail open");
      const scrollBody = detail.locator("div.overflow-y-auto").first();
      const bodyBox = await scrollBody.boundingBox();
      assert(bodyBox, "detail scroll body has measurable bounds");
      const bodyX = bodyBox.x + bodyBox.width * 0.5;
      await scrollBody.evaluate((el) => {
        el.scrollTop = 180;
      });
      await dispatchTouchDrag(cdp, bodyX, bodyBox.y + 80, bodyX, bodyBox.y + 280);
      assert(await detail.isVisible(), "touch pull while scrolled down does not dismiss sheet");
      await scrollBody.evaluate((el) => {
        el.scrollTop = 0;
      });
      await dispatchTouchDrag(cdp, bodyX, bodyBox.y + 80, bodyX, bodyBox.y + 290);
      await detail.waitFor({ state: "hidden" });
      const coverFocused = await discovery
        .getByRole("button", { name: `查看 ${fixture.title} 详情`, exact: true })
        .evaluate((el) => el === document.activeElement);
      assert(coverFocused, "closing detail opened via compact card tap restores focus to cover button");
    } finally {
      await closePage(page);
      await context.close();
    }
  });
}
