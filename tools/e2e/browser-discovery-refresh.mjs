import { assert, closePage } from "./harness.mjs";

export async function checkDiscoveryEndorsementReturn({ browser, observePage, base, check }, fixture) {
  await check("returning to Discovery refreshes revoked editorial badges without moving focused cards", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await observePage(page);
    const start = new Date();
    await page.clock.install({ time: start });
    let reads = 0;
    await page.route("**/api/v1/home?sort=updated", async (route) => {
      const response = await route.fetch();
      const home = await response.json();
      reads += 1;
      const editorial = {
        ...fixture,
        editorialRecommended: true,
        pool: "recommended",
        recommendations:
          reads === 1
            ? [
                {
                  id: "fixture-editorial",
                  curator: { id: "fixture-curator", name: "Editor", avatarUrl: null },
                  comment: "Editor comment",
                  projectVersionId: fixture.publishedVersionId,
                  tier: "editorial",
                  expiresAt: new Date(start.getTime() + 600_000).toISOString(),
                },
              ]
            : [],
      };
      if (reads >= 3) {
        home.discovery.data.batchId = "batch-next-hour";
        home.discovery.data.items = [
          {
            ...fixture,
            id: "next-batch-work",
            title: "Next Batch Discovery Work",
            pool: "new",
            recommendations: [],
          },
        ];
      } else {
        home.discovery.data.items = [editorial, { ...fixture, id: "other-discovery-editorial", title: "Other work" }];
      }
      await route.fulfill({
        response,
        headers: { ...response.headers(), "cache-control": "public, max-age=60" },
        json: home,
      });
    });
    await page.goto(base);
    const tab = page.getByRole("tab").filter({ hasText: fixture.title });
    const panel = page.getByRole("tabpanel");
    await tab.click();
    await panel.getByText("编辑推荐", { exact: true }).first().waitFor();
    assert((await tab.getAttribute("data-editorial")) === "true", "live editorial tab should be highlighted");
    const before = await tab.evaluate((element) => {
      element.focus();
      return Array.from(element.parentElement.children, (child) => child.id);
    });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert(reads === 1, "return while cache is fresh must not read home again");
    await page.clock.fastForward(62_000);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await panel.getByText("编辑推荐", { exact: true }).first().waitFor({ state: "hidden" });
    assert(reads === 2, "focus and visibilitychange should share one refresh");
    assert((await tab.getAttribute("data-editorial")) === null, "revoked editorial tab should lose its highlight");
    const after = await tab.evaluate((element) => ({
      focus: document.activeElement === element,
      selected: element.getAttribute("aria-selected"),
      order: Array.from(element.parentElement.children, (child) => child.id),
    }));
    assert(after.focus && after.selected === "true", "refresh should leave the same card focused and selected");
    assert(JSON.stringify(after.order) === JSON.stringify(before), "refresh should leave the open directory in place");

    await page.clock.fastForward(3_600_000);
    await panel.getByRole("button", { name: "Next Batch Discovery Work", exact: true }).waitFor();
    assert(reads === 3, "staying on a visible Browse tab for an hour should trigger one discovery refresh");
    await closePage(page);
  });
}

export async function checkDiscoveryFirstDrawOnBrowseReturn({ browser, observePage, base, check }, fixture) {
  await check("new Browse visit waits for fresh editorial eligibility before the first draw", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await observePage(page);
    const start = new Date();
    await page.clock.install({ time: start });
    await page.addInitScript(() => {
      // Unweighted shuffle with this draw keeps the last item last; an editorial promotion would put it second.
      Math.random = () => 0.99;
    });
    let reads = 0;
    let releaseRefresh;
    const refreshMayFinish = new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    try {
      await page.route("**/api/v1/home?sort=updated", async (route) => {
        const read = ++reads;
        if (read === 3) {
          await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "fixture error" } } });
          return;
        }
        const response = await route.fetch();
        const home = await response.json();
        const editorial = {
          ...fixture,
          pool: "recommended",
          recommendations:
            read === 1
              ? [
                  {
                    id: "first-draw-editorial",
                    curator: { id: "first-draw-curator", name: "Editor", avatarUrl: null },
                    comment: "Editorial at initial load",
                    projectVersionId: fixture.publishedVersionId,
                    tier: "editorial",
                    expiresAt: new Date(start.getTime() + 600_000).toISOString(),
                  },
                ]
              : [],
        };
        home.discovery.data.items = [
          { ...fixture, id: "first-draw-ordinary-a", title: "Ordinary A", pool: "new", recommendations: [] },
          { ...fixture, id: "first-draw-ordinary-b", title: "Ordinary B", pool: "new", recommendations: [] },
          editorial,
        ];
        if (read > 1) await refreshMayFinish;
        await route.fulfill({
          response,
          headers: { ...response.headers(), "cache-control": "public, max-age=60" },
          json: home,
        });
      });
      await page.goto(base);
      const discovery = page.locator(".discovery-stage");
      const tabs = discovery.getByRole("tab");
      const editorial = tabs.filter({ hasText: fixture.title });
      const nav = page.getByRole("navigation", { name: "浏览范围" });
      const tool = nav.getByRole("button", { name: "官方工具", exact: true });
      // Desktop tool views unmount the sidebar; the persistent header returns to Browse.
      const reopen = page.getByTitle("返回创意工坊首页", { exact: true });
      await editorial.waitFor();
      assert((await tabs.nth(1).textContent()).includes(fixture.title), "initial live recommendation is promoted");
      await tool.click();
      await editorial.waitFor({ state: "detached" });
      await reopen.click();
      await editorial.waitFor();
      assert(reads === 1, "returning before TTL must reuse the fresh snapshot");

      await tool.click();
      await editorial.waitFor({ state: "detached" });
      await page.clock.fastForward(62_000);
      await reopen.click();
      await discovery.locator('[aria-busy="true"]').waitFor();
      assert((await tabs.count()) === 0, "stale data must not mount and draw while refresh is pending");
      releaseRefresh();
      await editorial.waitFor();
      assert(reads === 2, "returning after TTL must issue exactly one refresh");
      assert((await editorial.getAttribute("data-editorial")) === null, "fresh data no longer grants editorial");
      assert((await tabs.nth(2).textContent()).includes(fixture.title), "first draw was not biased by stale editorial");

      await tool.click();
      await editorial.waitFor({ state: "detached" });
      await page.clock.fastForward(62_000);
      await reopen.click();
      await editorial.waitFor();
      assert(reads === 3, "a failed refresh should unlock the unpromoted cached discovery list");
      assert((await editorial.getAttribute("data-editorial")) === null, "failure must not restore a stale highlight");
    } finally {
      await closePage(page);
      releaseRefresh();
    }
  });
}
