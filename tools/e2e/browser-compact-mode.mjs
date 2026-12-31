import { assert, closePage } from "./harness.mjs";

async function measureGrid(page) {
  return page.locator(".catalogue-grid").evaluate((el) => {
    const style = getComputedStyle(el);
    const cols = style.gridTemplateColumns ? style.gridTemplateColumns.trim().split(/\s+/).length : 0;
    return {
      display: style.display,
      flexDirection: style.flexDirection,
      cols,
      gap: style.gap,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

async function assertNoOverflowAndVisibleControls(page, viewportWidth, label) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert(
    overflow.scrollWidth <= overflow.clientWidth,
    `${label} must not overflow horizontally at ${viewportWidth}px: ${JSON.stringify(overflow)}`,
  );
  const card = page.locator(".card", { hasText: "E2E Project" }).first();
  const cardBox = await card.boundingBox();
  const titleBox = await card.locator(".card-title").boundingBox();
  const menuBox = await card.locator(".card-more summary").boundingBox();
  assert(
    cardBox &&
      titleBox &&
      menuBox &&
      titleBox.width >= Math.min(120, cardBox.width * 0.5) &&
      titleBox.x >= 0 &&
      titleBox.x + titleBox.width <= viewportWidth + 1 &&
      menuBox.width > 0 &&
      menuBox.x >= 0 &&
      menuBox.x + menuBox.width <= viewportWidth + 1,
    `${label} controls must remain readable inside viewport at ${viewportWidth}px: card=${JSON.stringify(cardBox)} title=${JSON.stringify(titleBox)} menu=${JSON.stringify(menuBox)}`,
  );
  const stats = card.locator("[title^='订阅 ']").first();
  if ((await stats.count()) > 0 && (await stats.isVisible())) {
    const statsBox = await stats.boundingBox();
    assert(
      statsBox && statsBox.x + statsBox.width <= cardBox.x + cardBox.width + 0.5,
      `${label} stats must not clip past card edge at ${viewportWidth}px: stats=${JSON.stringify(statsBox)} card=${JSON.stringify(cardBox)}`,
    );
  }
}

export async function checkCatalogueCompactMode({ base, browser, observePage, check }, checkPublishedCover) {
  await check("catalogue compact mode persists and supports card/list views with install hints", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await observePage(page);
    await page.route("**/api/v1/home?sort=updated", async (route) => {
      const response = await route.fetch();
      const home = await response.json();
      home.projects.data.items = home.projects.data.items.map((project) =>
        project.title === "E2E Project" ? { ...project, publishedAt: null, updatedAt: "2026-12-15" } : project,
      );
      await route.fulfill({ response, json: home });
    });
    try {
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });

      const compactToggle = page.getByRole("button", { name: "简约模式", exact: true });
      const cardsBtn = page.getByRole("button", { name: "卡片式", exact: true });
      const listBtn = page.getByRole("button", { name: "列表式", exact: true });

      assert((await compactToggle.getAttribute("aria-pressed")) === "false", "compact mode defaults to off");
      assert((await page.locator(".project-card--cards .card-note").count()) > 0, "standard cards keep excerpts");
      const standardGrid = await measureGrid(page);
      assert(
        standardGrid.display === "grid" && standardGrid.cols >= 2,
        `standard grid active: ${JSON.stringify(standardGrid)}`,
      );

      // Enable compact Card mode and verify persistence across reload.
      await compactToggle.click();
      assert((await compactToggle.getAttribute("aria-pressed")) === "true", "compact toggle reflects active state");
      assert(
        (await page.evaluate(() => localStorage.getItem("cw_catalogue_compact"))) === "1",
        "compact mode persists in localStorage",
      );

      await page.reload({ waitUntil: "networkidle" });
      await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
      assert((await compactToggle.getAttribute("aria-pressed")) === "true", "compact mode survives page reload");

      const compactCardGrid = await measureGrid(page);
      assert(
        compactCardGrid.display === "grid" && compactCardGrid.cols > standardGrid.cols && !compactCardGrid.overflowX,
        `compact card grid increases density without overflow: standard=${JSON.stringify(standardGrid)} compact=${JSON.stringify(compactCardGrid)}`,
      );

      const compactCard = page.locator(".card", { hasText: "E2E Project" }).first();
      await checkPublishedCover(compactCard.locator(".cover"), "compact card");
      assert(
        (await compactCard.locator(".card-title").isVisible()) &&
          (await compactCard.locator(".project-type-tag").isVisible()) &&
          (await compactCard.locator(".card-note").count()) === 0 &&
          (await compactCard.locator(".tags").count()) === 0 &&
          (await compactCard.locator(".card-content-counts").count()) === 0 &&
          (await compactCard.locator(".card-editorial-badge").count()) === 0 &&
          (await compactCard.locator(".card-tint").count()) === 0,
        "compact card renders cover, title, and primary category while omitting excerpt and secondary metadata",
      );

      // Install guidance must still appear and receive focus in compact Card mode.
      await compactCard.locator(".card-more summary").click();
      await compactCard.getByRole("button", { name: "安装", exact: true }).click();
      const cardHint = compactCard.locator(".card-install-guidance");
      await cardHint.waitFor({ state: "visible" });
      await cardHint.and(page.locator(":focus")).waitFor();

      // Switch to compact List mode: previous hint clears, pure-text row renders cleanly.
      await listBtn.click();
      assert(
        (await page.locator(".card-install-guidance").count()) === 0,
        "switching layout clears stale install hint",
      );
      const compactListGrid = await measureGrid(page);
      assert(
        compactListGrid.display === "flex" && compactListGrid.flexDirection === "column" && !compactListGrid.overflowX,
        `compact list uses vertical flex without overflow: ${JSON.stringify(compactListGrid)}`,
      );

      const compactRow = page.locator(".card", { hasText: "E2E Project" }).first();
      const rowBox = await compactRow.boundingBox();
      assert(
        (await compactRow.locator("time").getAttribute("title")) === "最近更新：2026-12-15 · 首次上传：日期未知",
        "compact list must not show the latest update as an unknown first-publication date",
      );
      assert(
        rowBox &&
          rowBox.height > 0 &&
          rowBox.height < 80 &&
          (await compactRow.locator(".cover").count()) === 0 &&
          (await compactRow.locator(".card-note").count()) === 0 &&
          (await compactRow.locator(".card-title").isVisible()) &&
          (await compactRow.locator(".project-type-tag").isVisible()) &&
          (await compactRow.locator(".byline").isVisible()) &&
          (await compactRow.locator("time").isVisible()) &&
          (await compactRow.locator(".card-more summary").isVisible()),
        `compact list renders a dense pure-text row: box=${JSON.stringify(rowBox)}`,
      );

      // Install guidance must appear and receive focus in compact List mode too.
      await compactRow.locator(".card-more summary").click();
      await compactRow.getByRole("button", { name: "安装", exact: true }).click();
      const listHint = compactRow.locator(".card-install-guidance");
      await listHint.waitFor({ state: "visible" });
      await listHint.and(page.locator(":focus")).waitFor();

      // Verify responsive medium and mobile viewports for both compact List and compact Card.
      for (const width of [640, 720, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await assertNoOverflowAndVisibleControls(page, width, "compact list");
        await cardsBtn.click();
        await assertNoOverflowAndVisibleControls(page, width, "compact card");
        await listBtn.click();
      }

      // Turning compact mode off restores standard list view and updates localStorage.
      await page.setViewportSize({ width: 1280, height: 900 });
      await compactToggle.click();
      assert((await compactToggle.getAttribute("aria-pressed")) === "false", "compact toggle turns off");
      assert(
        (await page.evaluate(() => localStorage.getItem("cw_catalogue_compact"))) === "0",
        "turning compact mode off updates localStorage",
      );
      await page.locator(".project-card--list").first().waitFor({ state: "visible" });
    } finally {
      await closePage(page);
    }
  });
}
