import { deepStrictEqual, equal, ok } from "node:assert/strict";

const INTERVAL = 30 * 60_000;
const projectsRoute = /\/api\/v1\/projects(?:\?.*)?$/;

export async function checkCatalogueRefresh({ api, base, browser, check, observePage, screenshot }) {
  await check("catalogue refresh respects the reading position and switches pagination only on request", async () => {
    const response = await api("/api/v1/projects");
    const source = JSON.parse(response.body).items[0];
    ok(source, "public project fixture is available");
    const work = (index) => ({
      ...source,
      id: `catalogue-refresh-${index}`,
      title: `目录测试作品 ${index}`,
      publishedVersionId: `fixture-version-${index}`,
      coverUrl: null,
      gallery: [],
      author: { ...source.author, avatarUrl: null },
    });
    const initial = Array.from({ length: 18 }, (_, index) => work(index));
    const automatic = [work(18), ...initial.slice(0, -1)];
    const deferred = [work(19), ...automatic.slice(0, -1)];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    try {
      await observePage(page);
      await page.clock.install({ time: new Date() });
      await page.route("**/api/v1/home", async (route) => {
        const reply = await route.fetch();
        const home = await reply.json();
        // Keep Discovery's independent hourly layout changes out of this scroll assertion.
        home.discovery = { ok: true, data: { batchId: null, scheduledAt: null, items: [] } };
        home.projects = { ok: true, data: { items: initial, total: 24, nextCursor: "initial-cursor" } };
        await route.fulfill({ response: reply, json: home });
      });
      const reads = [];
      let first = { items: initial, total: 24, nextCursor: "uninvolved-cursor" };
      await page.route(projectsRoute, async (route) => {
        const cursor = new URL(route.request().url()).searchParams.get("cursor");
        reads.push(cursor);
        const data =
          cursor === "current-cursor"
            ? { items: [work(17), work(21)], total: 25, nextCursor: "current-tail" }
            : cursor === "next-cursor"
              ? { items: [work(19), work(22)], total: 26, nextCursor: null }
              : first;
        await route.fulfill({ json: data });
      });
      const waitForFirstPage = () =>
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return url.pathname === "/api/v1/projects" && !url.searchParams.has("cursor");
        });
      const tick = async () => {
        const result = waitForFirstPage();
        await page.clock.fastForward(INTERVAL + 1000);
        await page.evaluate(() => {
          window.dispatchEvent(new Event("focus"));
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await (await result).finished();
      };
      await page.goto(base);
      const catalogue = page.getByRole("region", { name: "作品目录", exact: true });
      const card = (index) => catalogue.getByRole("heading", { name: `目录测试作品 ${index}`, exact: true });
      const notice = catalogue.getByRole("button", { name: "查看更新", exact: true });
      const more = catalogue.getByRole("button", { name: /^加载更多作品/ });
      await card(0).waitFor();
      deepStrictEqual(reads, [], "uses initial home page and does not fetch twice");
      await page.clock.fastForward(60_000);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      deepStrictEqual(reads, [], "re-focusing early does not turn this into a short poll");

      first = {
        items: initial.map((item) => ({ ...item, counts: { ...item.counts, likes: item.counts.likes + 1 } })),
        total: 24,
        nextCursor: "different-cache-cursor",
      };
      await tick();
      await card(0).waitFor();
      equal(await notice.count(), 0, "counter and cursor changes are not a list update");

      first = { items: automatic, total: 25, nextCursor: "current-cursor" };
      await tick();
      await card(18).waitFor();
      equal(await notice.count(), 0, "first page updates silently while at the top");
      await more.click();
      await card(21).waitFor();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const oldScroll = await page.evaluate(() => window.scrollY);
      await screenshot(page, "catalogue-refresh-before");

      first = { items: deferred, total: 26, nextCursor: "next-cursor" };
      await tick();
      await notice.waitFor();
      await card(21).waitFor();
      equal(await card(19).count(), 0, "new first page is not substituted while reading loaded pages");
      equal(await page.evaluate(() => window.scrollY), oldScroll, "the waiting notice does not scroll");
      await screenshot(page, "catalogue-refresh-after");
      await notice.click();
      await card(19).waitFor();
      await notice.waitFor({ state: "detached" });
      await card(21).waitFor({ state: "detached" });
      ok(
        await catalogue
          .getByRole("heading", { name: "全部作品", exact: true })
          .evaluate((node) => document.activeElement === node),
        "the disappearing button moves focus to the stable list heading",
      );
      await more.click();
      await card(22).waitFor();
      equal(await card(19).count(), 1, "the new cursor cannot append a duplicate first-page project");
      deepStrictEqual(reads, [null, null, "current-cursor", null, "next-cursor"]);
    } finally {
      await page.close();
    }
  });
}
