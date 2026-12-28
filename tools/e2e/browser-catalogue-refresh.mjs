import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { closePage, tokens } from "./harness.mjs";

const INTERVAL = 30 * 60_000;
const projectsRoute = /\/api\/v1\/projects(?:\?.*)?$/;

async function checkCatalogueReturn({ base, browser, observePage, check }, initial, source) {
  await check("returning to the second page restores the same card, position and focus", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    try {
      await observePage(page);
      await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
      const rows = initial.with(12, source);
      let revision = 0;
      await page.route(projectsRoute, (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.has("projectType")) return route.fulfill({ json: { items: [source], total: 1, nextCursor: null } });
        const cursor = params.get("cursor");
        if (cursor) equal(cursor, "next-" + revision, "returning must use the new page cursor");
        const items = cursor ? rows.slice(9) : rows.slice(0, 9);
        return route.fulfill({ json: { items, total: rows.length, nextCursor: cursor ? null : "next-" + ++revision } });
      });
      const url = base + "/?q=E2E";
      await page.goto(url);
      await page.getByRole("button", { name: /^加载更多作品/ }).click();
      const nav = page.getByRole("navigation", { name: "个人导航" });
      const title = page.getByRole("button", { name: source.title, exact: true });
      const subscriptions = async (back) => {
        await nav.getByRole("button", { name: "我的订阅", exact: true }).click();
        await page.getByRole("heading", { name: "我的订阅", exact: true }).waitFor();
        await back();
      };
      const viaCategory = async () => {
        await title.click();
        const detail = page.getByRole("dialog", { name: source.title, exact: true });
        await detail.getByRole("region", { name: "项目分类" }).getByRole("button").first().click();
        await page.waitForURL((location) => location.searchParams.has("type"));
        await page.locator(".catalogue-grid .card").first().waitFor();
        await page.goBack();
        await detail.waitFor();
        await page.goBack();
      };
      for (const visit of [
        () => subscriptions(() => page.goBack()),
        () => subscriptions(() => nav.getByRole("button", { name: "浏览工坊", exact: true }).click()),
        viaCategory,
      ]) {
        await title.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await title.focus();
        const top = await title.evaluate((el) => el.getBoundingClientRect().top);
        await visit();
        await title.and(page.locator(":focus")).waitFor();
        equal(page.url(), url);
        ok(
          Math.abs((await title.evaluate((el) => el.getBoundingClientRect().top)) - top) < 4,
          "keeps the same reading position",
        );
      }
    } finally {
      await closePage(page);
    }
  });
}

export async function checkCatalogueRefresh({ api, base, browser, check, observePage, screenshot }) {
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
  const routeHome = (page, items = initial) =>
    page.route("**/api/v1/home", async (route) => {
      const reply = await route.fetch();
      const home = await reply.json();
      // Keep Discovery's independent hourly layout changes out of the scroll assertions.
      home.discovery = { ok: true, data: { batchId: null, scheduledAt: null, items: [] } };
      home.projects = { ok: true, data: { items, total: Math.max(24, items.length), nextCursor: "initial-cursor" } };
      await route.fulfill({ response: reply, json: home });
    });

  await checkCatalogueReturn({ base, browser, observePage, check }, initial, source);

  await check("catalogue refresh respects the reading position and switches pagination only on request", async () => {
    const deferred = [work(19), ...automatic.slice(0, -1)];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    try {
      await observePage(page);
      await page.clock.install({ time: new Date() });
      await routeHome(page);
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

      await notice.focus();
      first = { items: automatic, total: 25, nextCursor: "current-cursor" };
      await tick();
      await catalogue.getByRole("status").filter({ hasText: "当前没有待查看的更新" }).waitFor();
      ok(await notice.evaluate((button) => button === document.activeElement), "withdrawal retains keyboard focus");
      equal(await notice.getAttribute("aria-disabled"), "true");
      await page.keyboard.press("Enter");
      await card(21).waitFor();
      await page.keyboard.press("Tab");
      await notice.waitFor({ state: "detached" });

      first = { items: deferred, total: 26, nextCursor: "next-cursor" };
      await tick();
      await notice.click();
      await card(19).waitFor();
      await notice.waitFor({ state: "detached" });
      await card(21).waitFor({ state: "detached" });
      ok(await catalogue.locator(":focus").count(), "the disappearing button leaves focus in the catalogue");
      await more.click();
      await card(22).waitFor();
      equal(await card(19).count(), 1, "the new cursor cannot append a duplicate first-page project");
      deepStrictEqual(reads, [null, null, "current-cursor", null, null, null, "next-cursor"]);
    } finally {
      await closePage(page);
    }
  });
  await check("keyboard refresh keeps a surviving compact result and the next Tab in the catalogue", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    try {
      await observePage(page);
      await page.clock.install({ time: new Date() });
      const rows = Array.from({ length: 30 }, (_, index) => work(index));
      await routeHome(page, rows);
      await page.route(projectsRoute, (route) =>
        route.fulfill({ json: { items: [work(30), ...rows.slice(0, -1)], total: 30, nextCursor: null } }),
      );
      await page.goto(base);
      const catalogue = page.getByRole("region", { name: "作品目录", exact: true });
      const heading = (index) => catalogue.getByRole("heading", { name: `目录测试作品 ${index}`, exact: true });
      await heading(12).waitFor();
      await catalogue.getByRole("button", { name: "简约模式", exact: true }).click();
      await catalogue.getByRole("button", { name: "列表式", exact: true }).click();
      await page.evaluate(() => document.fonts.ready);
      await heading(12).evaluate((heading) => {
        const header = document.querySelector(".site-header").getBoundingClientRect();
        window.scrollBy({
          top: heading.closest("article").getBoundingClientRect().top - header.bottom + 10,
          behavior: "instant",
        });
      });
      const position = () =>
        heading(12).evaluate((heading) => {
          const { top, bottom } = heading.closest("article").getBoundingClientRect();
          const headerBottom = document.querySelector(".site-header").getBoundingClientRect().bottom;
          return { top, bottom, headerBottom };
        });
      const initialPosition = await position();
      ok(
        initialPosition.top < initialPosition.headerBottom && initialPosition.bottom > initialPosition.headerBottom,
        "the sticky header partially covers the starting result",
      );
      const refreshed = page.waitForResponse(projectsRoute);
      await page.clock.fastForward(INTERVAL + 1000);
      await (await refreshed).finished();
      const notice = catalogue.getByRole("button", { name: "查看更新", exact: true });
      await notice.focus();
      const before = await position();
      await page.keyboard.press("Enter");
      await heading(30).waitFor();
      await notice.waitFor({ state: "detached" });
      const after = await position();
      // Reflow can shift a few pixels. The same row must remain readable at the sticky header, not back at the toolbar.
      ok(
        after.top <= after.headerBottom + 12 && after.bottom >= after.headerBottom + 24,
        `surviving compact result stays at the reading edge (${JSON.stringify(before)} → ${JSON.stringify(after)})`,
      );
      ok(await catalogue.getByRole("article").locator(":focus").count(), "focus lands on a catalogue result");
      await page.keyboard.press("Tab");
      ok(
        await catalogue.getByRole("article").locator(":focus").count(),
        "next Tab continues through the result controls",
      );
      ok(Math.abs((await position()).top - after.top) < 80, "next Tab does not jump back to the toolbar");
    } finally {
      await closePage(page);
    }
  });
  await check(
    "Tavern mobile sticky header protects the reading position and does not cover fallback focus",
    async () => {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: "reduce",
      });
      const host = `${base}/e2e-catalogue-refresh-host`;
      const url = `/?embed=1&amp;hostOrigin=${encodeURIComponent(base)}&amp;hostToolbar=1`;
      try {
        await observePage(page);
        await page.clock.install({ time: new Date() });
        await routeHome(page);
        await page.route(host, (route) =>
          route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
            <style>body { margin: 0 } iframe { display: block; width: 100%; height: 100dvh; border: 0 }</style>
            <iframe title="Tavern Workshop" src="${url}"></iframe>`,
          }),
        );
        await page.route(projectsRoute, (route) =>
          route.fulfill({ json: { items: initial.map((_, i) => work(i + 30)), total: 18, nextCursor: null } }),
        );
        await page.goto(host);
        const catalogue = page.frameLocator("iframe").getByRole("region", { name: "作品目录", exact: true });
        const heading = catalogue.getByRole("heading", { name: "全部作品", exact: true });
        const oldCard = catalogue.getByRole("heading", { name: "目录测试作品 0", exact: true });
        const updatedCard = catalogue.getByRole("heading", { name: "目录测试作品 30", exact: true });
        const notice = catalogue.getByRole("button", { name: "查看更新", exact: true });
        await oldCard.waitFor();
        const getPosition = () =>
          heading.evaluate((heading) => {
            const header = document.querySelector(".site-header").getBoundingClientRect();
            return {
              headerTop: header.top,
              headerBottom: header.bottom,
              headingTop: heading.getBoundingClientRect().top,
            };
          });
        await heading.evaluate((heading) => {
          const header = document.querySelector(".site-header").getBoundingClientRect();
          window.scrollBy({ top: heading.getBoundingClientRect().top - header.bottom + 24, behavior: "instant" });
        });
        const before = await getPosition();
        equal(
          Math.round(before.headerTop),
          0,
          "mobile Tavern sticky header sits at the top of the iframe without an extra reserved band",
        );
        ok(before.headerBottom > before.headerTop, "mobile Tavern sticky header occupies the top edge");
        ok(before.headingTop < before.headerBottom, "the reader has scrolled the directory heading under the header");

        const refreshed = page.waitForResponse(projectsRoute);
        await page.clock.fastForward(INTERVAL + 1000);
        await (await refreshed).finished();
        await Promise.race([notice.waitFor(), updatedCard.waitFor()]);
        equal(await notice.count(), 1, "a covered heading prevents quiet replacement even on page one");
        await oldCard.waitFor();
        deepStrictEqual(await getPosition(), before, "the prompt does not move the covered heading");
        await notice.click();
        await updatedCard.waitFor();
        const after = await getPosition();
        ok(after.headingTop >= after.headerBottom, "fallback brings the heading into view above the list");
        ok(await heading.evaluate((node) => node === document.activeElement), "fallback focuses the visible heading");
      } finally {
        await closePage(page);
      }
    },
  );
}
