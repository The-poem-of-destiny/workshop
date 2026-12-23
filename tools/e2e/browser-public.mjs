import { request } from "node:http";
import { checkCatalogueRefresh } from "./browser-catalogue-refresh.mjs";
import { checkCatalogueSubscriptions } from "./browser-catalogue-subscriptions.mjs";
import { checkCatalogueCompactMode } from "./browser-compact-mode.mjs";
import {
  checkDiscoveryEndorsementReturn,
  checkDiscoveryFirstDrawOnBrowseReturn,
} from "./browser-discovery-refresh.mjs";
import { checkLazyDialogSplitting } from "./browser-lazy-dialogs.mjs";
import { checkPrivateVersionNotes } from "./browser-version-notes.mjs";
import { assert, closeContext, closePage, sleep, tokens } from "./harness.mjs";

async function triggerLocalScheduled(base) {
  const scheduleTimeout = 60_000;
  const hour = 3_600_000;
  let scheduleNow = Date.now();
  const nextHour = (Math.floor(scheduleNow / hour) + 1) * hour;
  // Display windows end on UTC hours; reserve the full request deadline before any possible expiry.
  if (nextHour - scheduleNow <= scheduleTimeout) {
    await sleep(nextHour - scheduleNow);
    scheduleNow = Date.now();
    assert(
      scheduleNow >= nextHour && scheduleNow + scheduleTimeout < nextHour + hour,
      "Local scheduled clock did not enter the next hour with a full request deadline",
    );
  }
  // This local control tick may be slightly ahead of the clock; never replay a prior display window.
  const scheduleTime = new Date(scheduleNow);
  scheduleTime.setUTCMinutes(5, 0, 0);
  const scheduleQuery = new URLSearchParams({
    time: String(scheduleTime.getTime()),
    cron: "*/1 * * * *",
    format: "json",
  });
  // Miniflare's local scheduled-event control route requires a loopback Host header.
  const scheduled = await new Promise((resolve, reject) => {
    const dispatchNow = Date.now();
    const selectedHour = Math.floor(scheduleNow / hour) * hour;
    assert(
      dispatchNow >= selectedHour && dispatchNow + scheduleTimeout < selectedHour + hour,
      "Local scheduled clock moved outside the selected hour's request deadline",
    );
    const req = request(
      `${base}/cdn-cgi/local/scheduled?${scheduleQuery}`,
      { headers: { Host: "localhost" }, signal: AbortSignal.timeout(scheduleTimeout) },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          try {
            assert(res.statusCode === 200, `local scheduled event ${res.statusCode}: ${body}`);
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert(scheduled.outcome === "ok", `local scheduled event failed: ${scheduled.outcome}`);
}

async function checkDetailDates(detail, updatedDate, publishedDate) {
  const stats = detail.getByLabel("项目数据");
  for (const [label, date] of [
    ["更新", updatedDate],
    ["首发", publishedDate],
  ]) {
    const metric = stats.locator(":scope > div").filter({ has: stats.page().getByText(label, { exact: true }) });
    await metric.getByText(label, { exact: true }).waitFor();
    await metric
      .getByRole("definition")
      .and(metric.getByText(date, { exact: true }))
      .waitFor();
  }
}

async function checkDiscoveryActions({ browser, observePage, base, check }, fixture) {
  await check("browser discovery actions and local project dates with wrapped metadata", async () => {
    const page = await browser.newPage({
      viewport: { width: 1363, height: 936 },
      reducedMotion: "reduce",
      timezoneId: "America/Los_Angeles",
    });
    await observePage(page);
    const title = "长标题发现项目".repeat(10);
    // Supply the same title and dates on both reads. The detail is authoritative once loaded.
    const metadata = {
      title,
      // Same UTC day, opposite sides of midnight for this reader.
      publishedAt: "2026-12-15T06:30:00.000Z",
      updatedAt: "2026-12-15T08:26:32.890Z",
    };
    await page.route(`**/api/v1/projects/${fixture.id}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), ...metadata } });
    });
    await page.route("**/api/v1/home", async (route) => {
      const response = await route.fetch();
      const home = await response.json();
      home.discovery.data.items = [
        {
          ...fixture,
          ...metadata,
          tags: ["甲", "乙", "丙"].map((tag) => tag.repeat(100)),
          summary: null,
          description: "项目介绍".repeat(80),
        },
        { ...fixture, id: "other-discovery-project", updatedAt: "2026-12-14" },
      ];
      // A calendar date must not shift west of UTC; an impossible date must not roll forward.
      home.projects.data.items = [
        { ...fixture, id: "calendar-project", updatedAt: "2026-02-30", publishedAt: "2026-12-10" },
      ];
      await route.fulfill({ response, json: home });
    });
    await page.goto(base);
    await page
      .getByRole("article")
      .getByTitle(/日期未知.*2026-12-10/)
      .waitFor();
    await page.getByRole("tab").filter({ hasText: title }).click();
    const panel = page.getByRole("tabpanel");
    const footer = panel.locator("footer");
    // Check before clicking: Playwright can scroll even an overflow-hidden ancestor.
    const reachable = await footer.getByRole("button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { left, width, top, bottom } = button.getBoundingClientRect();
        return [top + 2, bottom - 2].every((y) => button.contains(document.elementFromPoint(left + width / 2, y)));
      }),
    );
    assert(reachable.length === 3 && reachable.every(Boolean), "discovery clips previous, next or detail controls");
    await footer.getByRole("button", { name: "下一个发现项目" }).click();
    await panel.getByRole("heading", { name: fixture.title, exact: true }).waitFor();
    await footer.getByText("2026-12-14", { exact: true }).waitFor();
    await footer.getByRole("button", { name: "上一个发现项目" }).click();
    await panel.getByRole("heading", { name: title }).waitFor();
    await footer.getByText("2026-12-15", { exact: true }).waitFor();
    await footer.getByRole("button", { name: /查看详情/ }).click();
    const detail = page.getByRole("dialog");
    await detail.getByRole("heading", { name: title, exact: true }).waitFor();
    await checkDetailDates(detail, "2026-12-15", "2026-12-14");
    await closePage(page);
  });
}

// A square image must be cropped inside the 16:9 frame. Checking object-position
// alone misses a grid track that grows to the image's intrinsic height.
async function checkPublishedCover(frame, surface) {
  await frame.scrollIntoViewIfNeeded();
  const cover = await frame.locator("img").evaluate(async (img) => {
    await img.decode();
    const box = img.parentElement;
    const style = getComputedStyle(img);
    return {
      frame: [box.clientWidth, box.clientHeight],
      image: [img.offsetWidth, img.offsetHeight],
      fit: style.objectFit,
      position: style.objectPosition,
      zoom: new DOMMatrixReadOnly(style.transform).a,
    };
  });
  assert(
    cover.image.every((size, i) => size > 0 && Math.abs(size - cover.frame[i]) <= 1) &&
      cover.fit === "cover" &&
      cover.position === "0% 100%" &&
      cover.zoom === 1.25,
    `${surface} must show the published cover crop: ${JSON.stringify(cover)}`,
  );
}

async function checkAnonymousSearchAndDetail(ctx, state) {
  const { base, browser, observePage, readHomeDiscovery, screenshot, check } = ctx;
  const { project } = state;

  await triggerLocalScheduled(base);
  const batch = await readHomeDiscovery();
  const fixture = batch.items.find((item) => item.id === project.project.id);
  assert(batch.batchId && fixture, "the real scheduled discovery batch includes the published fixture");
  await checkDiscoveryActions(ctx, fixture);
  await checkDiscoveryEndorsementReturn(ctx, fixture);
  await checkDiscoveryFirstDrawOnBrowseReturn(ctx, fixture);
  await check("browser anonymous search and detail", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page, { allowIntroSplash: true });
    await page.route(`**/api/v1/projects/${fixture.id}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), publishedAt: "2026-12-15", updatedAt: "2026-12-15" },
      });
    });
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const skipIntro = page.getByRole("button", { name: "跳过开场动画", exact: true });
    if (await skipIntro.isVisible()) {
      await skipIntro.click();
      await page.locator(".intro").waitFor({ state: "detached", timeout: 5_000 });
    }
    await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
    await page.locator(".discovery-directory-item").filter({ hasText: "E2E Project" }).click();
    const discoveryImage = page.locator('.discovery-main-image[aria-label="查看 E2E Project 详情"]');
    await discoveryImage.waitFor({ state: "visible" });
    await checkPublishedCover(discoveryImage.locator(".discovery-cover"), "discovery");
    await discoveryImage.click();
    await page.locator(".detail").waitFor({ state: "visible" });
    const detail = page.getByRole("dialog", { name: "E2E Project", exact: true });
    await detail.getByRole("heading", { name: "E2E Project", exact: true }).waitFor();
    await checkDetailDates(detail, "2026-12-15", "2026-12-15");
    await checkPublishedCover(detail.locator(".media-stage"), "project detail");
    const mediaTrigger = detail.locator(".media-stage").getByRole("button", { name: /^查看大图：/, disabled: false });
    await mediaTrigger.click();
    const lightbox = page.getByRole("dialog", { name: "封面", exact: true });
    await lightbox.waitFor({ state: "visible" });
    const lightboxImg = await lightbox
      .locator("img")
      .first()
      .evaluate(async (img) => {
        await img.decode();
        const style = getComputedStyle(img);
        return {
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          fit: style.objectFit,
          transform: style.transform,
        };
      });
    assert(
      lightboxImg.complete &&
        lightboxImg.naturalWidth > 0 &&
        lightboxImg.fit === "contain" &&
        lightboxImg.transform === "none",
      `lightbox must display the uncropped image: ${JSON.stringify(lightboxImg)}`,
    );
    await page.keyboard.press("Escape");
    await lightbox.waitFor({ state: "hidden" });
    assert(await detail.isVisible(), "closing lightbox with Escape keeps project detail open");
    await mediaTrigger.and(page.locator(":focus")).waitFor();
    async function resizeDetail(width) {
      await page.setViewportSize({ width, height: 900 });
      // Allow the new media queries to paint before measuring the sheet.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    for (const width of [767, 768, 769]) {
      await resizeDetail(width);
      const bounds = await detail.boundingBox();
      assert(
        bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= 900,
        `project detail must stay entirely on screen at ${width}px`,
      );
    }
    await resizeDetail(1280);
    await page.keyboard.press("Escape");
    await page.locator(".detail").waitFor({ state: "hidden" });
    await checkPublishedCover(page.locator(".card", { hasText: "E2E Project" }).first().locator(".cover"), "catalogue");
    await screenshot(page, "browse-desktop");
    const search = page.getByRole("searchbox", { name: "搜索" });
    // Only the first response predates publication. An unchanged search must pick up the real listing.
    await page.route(
      (url) => url.pathname === "/api/v1/projects" && url.searchParams.get("search") === "E2E Project",
      (route) => route.fulfill({ json: { items: [], nextCursor: null, total: 0 } }),
      { times: 1 },
    );
    await search.fill("E2E Project");
    await search.press("Enter");
    await page.getByRole("button", { name: "清除筛选", exact: true }).waitFor();
    await search.press("Enter");
    await page.locator(".card", { hasText: "E2E Project" }).first().waitFor({ state: "visible", timeout: 10_000 });
    await page.locator(".card", { hasText: "E2E Project" }).first().locator(".card-title").click();
    await page.locator(".detail").waitFor({ state: "visible" });
    await page.getByRole("dialog").getByRole("heading", { name: "E2E Project" }).waitFor();
    await screenshot(page, "detail-desktop");
    assert((await page.locator(".detail-tags .detail-tag").count()) === 20, "detail renders all twenty ordinary tags");
    assert(
      (await page.locator(".detail-included-types").textContent()).includes("玩法机制"),
      "detail labels contained types separately",
    );
    assert(
      (await page
        .locator(".detail")
        .getByRole("button", { name: /^(安装|更新|卸载|下载)$/ })
        .count()) === 0,
      "anonymous detail exposes no install or download action",
    );
    const selectedTags = [];
    for (const tag of ["人类", "温柔"]) {
      const results = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/v1/projects" && url.searchParams.getAll("tag").includes(tag);
      });
      await page
        .getByRole("dialog")
        .getByRole("button", { name: `#${tag}`, exact: true })
        .click();
      const response = await results;
      const params = new URL(response.url()).searchParams;
      selectedTags.push(tag);
      assert(
        response.ok() &&
          params.get("search") === "E2E Project" &&
          selectedTags.every((selected) => params.getAll("tag").includes(selected)),
        "detail tags refine the current search without dropping earlier tags",
      );
      await page.locator(".catalogue-grid").getByRole("button", { name: "E2E Project", exact: true }).click();
    }
    const authorResults = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/v1/projects" && url.searchParams.get("authorId") === "e2e-author";
    });
    await page.locator(".detail .author.link").click();
    const filteredResponse = await authorResults;
    assert(filteredResponse.ok(), "author filter request succeeds");
    const filtered = await filteredResponse.json();
    assert(
      filtered.items.some((item) => item.id === project.project.id),
      "author filter includes the published project",
    );
    assert(
      filtered.items.every((item) => item.author.id === "e2e-author"),
      "author filter excludes other authors",
    );
    await page.locator(".detail").waitFor({ state: "hidden" });
    await page.locator(".sidebar-author button").click();
    await page.locator(".sidebar-author").waitFor({ state: "hidden" });
    await closePage(page);
  });
}

async function checkTaxonomyFilters(ctx) {
  const { base, browser, observePage, screenshot, check } = ctx;

  await check("browser taxonomy filters compose and never request thirteen tags", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
    const catalogueRequests = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.pathname === "/api/v1/projects") catalogueRequests.push(url);
    });
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
    const sidebar = page.getByRole("complementary", { name: "工坊导航与筛选" });
    const input = sidebar.getByRole("textbox", { name: "标签", exact: true });
    const sameValues = (actual, expected) =>
      JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
    async function expectFilters(action, { projectTypes = [], includeContained = false, tags = [], count, label }) {
      const [response] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            url.pathname === "/api/v1/projects" &&
            sameValues(url.searchParams.getAll("projectType"), projectTypes) &&
            (url.searchParams.get("includeContained") === "true") === includeContained &&
            sameValues(url.searchParams.getAll("tag"), tags)
          );
        }),
        action(),
      ]);
      assert(response.ok(), `${label}: ${response.status()}`);
      assert((await response.json()).items.length === count, label);
      await page.waitForFunction((expected) => document.querySelectorAll(".card").length === expected, count);
    }
    await expectFilters(() => sidebar.getByRole("button", { name: "世界与事件", exact: true }).click(), {
      projectTypes: ["世界与事件"],
      count: 0,
      label: "primary filter is not an implicit containment filter",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "美化与优化", exact: true }).click(), {
      projectTypes: ["美化与优化"],
      count: 1,
      label: "default primary category buttons behave as single-select",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "世界与事件", exact: true }).click(), {
      projectTypes: ["世界与事件"],
      count: 0,
      label: "switching single-select primary category replaces previous selection",
    });
    await expectFilters(() => sidebar.getByRole("checkbox", { name: "多选主要分类" }).check(), {
      projectTypes: ["世界与事件"],
      includeContained: true,
      count: 1,
      label: "multi-category mode includes projects containing the category",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "玩法机制", exact: true }).click(), {
      projectTypes: ["世界与事件", "玩法机制"],
      includeContained: true,
      count: 1,
      label: "multi-category mode allows selecting multiple categories with AND logic",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "美化与优化", exact: true }).click(), {
      projectTypes: ["世界与事件", "玩法机制", "美化与优化"],
      includeContained: true,
      count: 0,
      label: "multi-category AND excludes projects missing any selected category",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "重置", exact: true }).click(), {
      count: 2,
      label: "reset clears taxonomy filters",
    });
    const race = sidebar.locator("details").filter({ has: page.locator("summary", { hasText: /^种族/ }) });
    assert((await race.count()) === 0, "dedicated category preset groups stay hidden until their category is active");
    await expectFilters(() => sidebar.getByRole("button", { name: "角色", exact: true }).click(), {
      projectTypes: ["角色"],
      count: 1,
      label: "activating 角色 reveals its dedicated preset tag groups",
    });
    await race.locator("summary").focus();
    await page.keyboard.press("Enter");
    assert((await race.getAttribute("open")) !== null, "preset group opens from the keyboard");
    await expectFilters(() => race.getByRole("button", { name: "人类", exact: true }).click(), {
      projectTypes: ["角色"],
      tags: ["人类"],
      count: 1,
      label: "preset tag click filters real cards",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "全部分类", exact: true }).click(), {
      tags: ["人类"],
      count: 1,
      label: "clearing primary category keeps dedicated group visible while its tag is selected",
    });
    await expectFilters(() => race.getByRole("button", { name: "兽族", exact: true }).click(), {
      tags: ["人类", "兽族"],
      count: 2,
      label: "same-group presets use OR in the UI",
    });
    const org = sidebar.locator("details").filter({ has: page.locator("summary", { hasText: /^组织/ }) });
    await org.locator("summary").click();
    await expectFilters(() => org.getByRole("button", { name: "冒险者公会", exact: true }).click(), {
      tags: ["人类", "兽族", "冒险者公会"],
      count: 2,
      label: "another group composes with the race OR group",
    });
    await input.fill("温柔");
    await expectFilters(() => input.press("Enter"), {
      tags: ["人类", "兽族", "冒险者公会", "温柔"],
      count: 1,
      label: "typed presets retain their preset-group AND semantics",
    });
    assert(
      (await sidebar.getByRole("button", { name: "移除筛选标签 温柔", exact: true }).getAttribute("title")) ===
        "预设 · 个性",
      "typed preset is classified by the shared vocabulary",
    );
    await input.fill("e2e-a,e2e-b");
    await expectFilters(() => input.press("Enter"), {
      tags: ["人类", "兽族", "冒险者公会", "温柔", "e2e-a", "e2e-b"],
      count: 1,
      label: "multiple custom chips each use AND",
    });
    await expectFilters(() => sidebar.getByRole("button", { name: "重置", exact: true }).click(), {
      count: 2,
      label: "reset clears grouped and custom tags together",
    });
    await screenshot(page, "taxonomy-filters");
    await closePage(page);
  });
}

async function checkFaqPolicyReturn(page) {
  const help = page.getByRole("button", { name: /常见问题/ });
  await help.click();
  const faq = page.getByRole("dialog", { name: /帮助与更新日志/ });
  const question = faq.locator("details").last();
  if (!(await question.evaluate((item) => item.open))) await question.locator("summary").click();
  const policyLink = faq.getByRole("button", { name: /政策.*全文/ });
  const policy = page.getByRole("dialog", { name: /使用政策/ });
  await policyLink.click();
  await policy.getByRole("button", { name: "返回", exact: true }).click();
  await policyLink.and(page.locator(":focus")).waitFor();
  assert(await question.evaluate((item) => item.open), "returning from the policy preserves the expanded FAQ");
  await policyLink.press("Enter");
  await policy.waitFor();
  await page.keyboard.press("Escape");
  await policyLink.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await help.and(page.locator(":focus")).waitFor();
}

async function checkMobileTitleSearch(page) {
  const search = page.getByRole("searchbox", { name: "搜索" });
  const cards = page.locator(".catalogue-grid .card-title");
  const initialTitles = await cards.allTextContents();
  // A transient alert can disappear before the next Playwright assertion but still be announced.
  const alerts = await page.getByRole("region", { name: "作品目录" }).evaluateHandle((catalogue) => {
    const messages = [];
    const observer = new MutationObserver(() => {
      const alert = catalogue.querySelector('[role="alert"]');
      if (alert) messages.push(alert.textContent);
    });
    observer.observe(catalogue, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      return messages;
    };
  });
  const term = "群岛纪行与灯塔日志".repeat(10);
  await search.fill(term);
  await search.press("Enter");
  await page.getByRole("button", { name: "清除筛选", exact: true }).waitFor();
  const chip = page.getByRole("button", { name: term });
  assert(
    await chip.evaluate((button) => {
      const root = document.documentElement;
      return root.scrollWidth <= root.clientWidth && button.scrollWidth <= button.clientWidth;
    }),
    "a full-title search fits the mobile viewport without clipping its removal control",
  );
  await search.fill(term.repeat(3));
  await search.press("Enter");
  const warning = page.locator("form").filter({ has: search }).getByRole("alert");
  await warning.waitFor();
  const description = await search.getAttribute("aria-describedby");
  assert(description && description === (await warning.getAttribute("id")), "search describes the overlong draft");
  const [response] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/v1/projects" && !url.searchParams.has("search");
    }),
    chip.click(),
  ]);
  assert(response.ok(), `cleared search returned ${response.status()}`);
  const titles = (await response.json()).items.map((item) => item.title);
  assert(JSON.stringify(titles) === JSON.stringify(initialTitles), "clearing search restores the initial catalogue");
  await warning.waitFor({ state: "detached" });
  assert(
    (await search.inputValue()) === "" && !(await search.getAttribute("aria-describedby")),
    "clearing the applied search discards the overlong draft and its warning",
  );
  await cards.first().waitFor();
  assert(JSON.stringify(await cards.allTextContents()) === JSON.stringify(titles), "all cleared search results render");
  const messages = await alerts.evaluate((stop) => stop());
  await alerts.dispose();
  assert(messages.length === 0, `unexpected catalogue alerts: ${messages.join("; ")}`);
}

async function checkMobileBrowseAndDetail(ctx) {
  const { base, browser, observePage, screenshot, check } = ctx;

  await check("browser mobile browse and detail", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    await observePage(page);
    await page.route(/\/api\/v1\/projects\/[^/?]+$/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), publishedAt: null, updatedAt: "2026-12-15" },
      });
    });
    const previous = `${base}/api/v1/health`;
    await page.goto(previous);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
    await screenshot(page, "browse-mobile");
    await checkFaqPolicyReturn(page);
    await checkMobileTitleSearch(page);
    const opener = page.locator(".card").first().locator(".card-title");
    await opener.click();
    await checkDetailDates(page.getByRole("dialog"), "2026-12-15", "日期未知");
    await screenshot(page, "detail-mobile");
    assert(page.url() === `${base}/`, "detail preserves the catalogue URL");
    await page.goBack();
    await opener.and(page.locator(":focus")).waitFor();
    await page.goForward();
    await page.locator(".detail").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator(".detail").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "打开导航与筛选", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "工坊导航与筛选" });
    await drawer.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "关闭导航与筛选");
    const primary = drawer.getByRole("button", { name: "角色", exact: true });
    await primary.focus();
    const [primaryResponse] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          response.request().method() === "GET" &&
          url.pathname === "/api/v1/projects" &&
          JSON.stringify(url.searchParams.getAll("projectType")) === JSON.stringify(["角色"]) &&
          url.searchParams.getAll("tag").length === 0 &&
          url.searchParams.get("includeContained") !== "true"
        );
      }),
      page.keyboard.press("Space"),
    ]);
    assert(primaryResponse.ok(), `mobile primary catalogue response ${primaryResponse.status()}`);
    await page.waitForFunction(
      () => document.querySelector('#workshop-sidebar button[aria-pressed="true"]')?.textContent?.trim() === "角色",
    );
    assert((await primary.getAttribute("aria-pressed")) === "true", "mobile primary selection works by keyboard");
    assert(await drawer.isVisible(), "multi-select keeps the mobile drawer open");
    const summary = drawer.locator("summary").filter({ hasText: /^种族/ });
    await summary.focus();
    await page.keyboard.press("Enter");
    await drawer.getByRole("button", { name: "人类", exact: true }).waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    assert(
      await page
        .getByRole("button", { name: "打开导航与筛选", exact: true })
        .evaluate((element) => element === document.activeElement),
      "mobile drawer restores keyboard focus",
    );
    await page.goBack();
    assert(page.url() === previous, "Escape consumes the detail entry without leaving an extra Back step");
    await page.goForward();
    await opener.click();
    await page.locator(".detail").waitFor({ state: "visible" });
    await page.reload({ waitUntil: "networkidle" });
    await opener.waitFor({ state: "visible" });
    assert(!(await page.locator(".detail").isVisible()), "reload returns to the catalogue");
    await page.goBack();
    assert(page.url() === previous, "reload leaves no invisible detail step before the previous page");
    await closePage(page);
  });
}

async function checkSortTabs(ctx, state) {
  const { base, browser, observePage, check } = ctx;
  const { project } = state;

  await check("browser sort tabs reorder actual cards", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const sortRequest = (value) =>
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/v1/projects" && (url.searchParams.get("sort") ?? "published") === value;
      });
    const sortButton = (label) => page.locator(".sorts").getByRole("button", { name: label, exact: true });
    for (const [sort, label, metric] of [
      ["published", "发布时间", (item) => Date.parse(item.publishedAt)],
      ["updated", "最近更新", (item) => Date.parse(item.updatedAt)],
      ["downloads", "下载", (item) => item.counts.downloads],
      ["likes", "点赞", (item) => item.counts.likes],
    ]) {
      const apply = async () => {
        if (sort === "published") {
          const box = page.getByRole("searchbox", { name: "搜索" });
          await box.fill("E2E");
          await box.press("Enter");
          return;
        }
        await sortButton(label).click();
      };
      const [response] = await Promise.all([sortRequest(sort), apply()]);
      assert(response.ok(), `${sort} sort ${response.status()}`);
      const result = await response.json();
      assert(result.items.length === 2, `${sort} keeps both matching public projects`);
      for (let index = 1; index < result.items.length; index += 1) {
        assert(
          metric(result.items[index - 1]) >= metric(result.items[index]),
          `${sort} API is ordered by actual release metric`,
        );
      }
      const expected = result.items.map((item) => item.title);
      await page.waitForFunction(
        (titles) =>
          JSON.stringify([...document.querySelectorAll(".card h3")].map((node) => node.textContent.trim())) ===
          JSON.stringify(titles),
        expected,
        { timeout: 10_000 },
      );
      assert(
        JSON.stringify(await page.locator(".card h3").allTextContents()) === JSON.stringify(expected),
        `${sort} cards match complete API order`,
      );
      if (sort === "downloads") assert(result.items[0].id === project.project.id, "downloaded release ranks first");
    }
    await closePage(page);
  });
}

async function checkAccountMenu({ browser, base, observePage, check }) {
  await check("account menu keeps the narrow header readable and logout deliberate", async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: "reduce" });
    await observePage(page);
    await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const trigger = page.getByRole("button", { name: /^账号菜单/ });
    const inbox = page.getByRole("button", { name: /^收件箱/ });
    const submissionToken = page.getByRole("button", { name: "投稿令牌" });
    const logout = page.getByRole("button", { name: "退出登录" });
    await trigger.waitFor();
    assert(
      await page.locator(".site-header h1").evaluate((title) => {
        const brand = title.closest(".header-brand");
        return (
          title.scrollWidth <= title.clientWidth &&
          title.getBoundingClientRect().right <= brand.getBoundingClientRect().right
        );
      }),
      "full Workshop title fits in the brand area",
    );
    assert(!(await logout.isVisible()), "logout is not a top-level action");
    await trigger.press("Enter");
    await page.keyboard.press("Tab");
    await inbox.waitFor();
    assert(await inbox.evaluate((el) => el === document.activeElement), "first Tab reaches inbox");
    await page.keyboard.press("Tab");
    await submissionToken.waitFor();
    assert(
      await submissionToken.evaluate((el) => el === document.activeElement),
      "second Tab reaches submission token",
    );
    await page.keyboard.press("Tab");
    await logout.waitFor();
    assert(await logout.evaluate((el) => el === document.activeElement), "third Tab reaches logout");
    await page.keyboard.press("Escape");
    assert(await trigger.evaluate((el) => el === document.activeElement), "Escape restores avatar focus");
    await trigger.click();
    await logout.waitFor();
    await page.locator(".header-brand").click();
    await logout.waitFor({ state: "hidden" });
    await closePage(page);
  });
}

async function checkSubscriptionDiscard(page, row, detail) {
  const open = row.getByRole("button", { name: "打开详情", exact: true });
  const comment = detail.getByRole("textbox", { name: "本版体验文字", exact: true });
  const star = detail.getByRole("button", { name: "4 星", exact: true });
  const confirmExit = page.getByRole("dialog", { name: "放弃未保存的内容？", exact: true });
  await open.click();
  const original = await comment.inputValue();
  await star.click();
  await comment.fill("Unsaved subscription note");

  let nativeDialogs = 0;
  const onDialog = (dialog) => {
    nativeDialogs += 1;
    return dialog.dismiss();
  };
  page.on("dialog", onDialog);
  try {
    await page.keyboard.press("Escape");
    await confirmExit.getByRole("button", { name: "取消", exact: true }).click();
    await confirmExit.waitFor({ state: "hidden" });
    assert(
      (await comment.inputValue()) === "Unsaved subscription note" &&
        (await star.getAttribute("aria-pressed")) === "true",
      "cancelling a subscription detail exit keeps the rating and comment",
    );
    await detail.getByRole("button", { name: "关闭", exact: true }).click();
    await confirmExit.getByRole("button", { name: "放弃并返回", exact: true }).click();
    await detail.waitFor({ state: "hidden" });
    await open.click();
    assert((await comment.inputValue()) === original, "confirmed discard never saves the draft");
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    assert((await confirmExit.count()) === 0 && nativeDialogs === 0, "clean close uses no prompt or native confirm()");
  } finally {
    page.off("dialog", onDialog);
  }
}

async function checkDetailInteractions(ctx, state) {
  const { base, browser, observePage, api, check } = ctx;
  const { project } = state;

  await check("browser detail interactions", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const card = page.locator(".card", { hasText: "E2E Project" }).first();
    const opener = card.locator(".card-title");
    await opener.press("Enter");
    const detail = page.getByRole("dialog", { name: "E2E Project", exact: true });
    await detail.locator(":focus").waitFor();
    for (const key of ["Shift+Tab", "Tab"]) {
      await page.keyboard.press(key);
      assert(await detail.locator(":focus").isVisible(), `project detail keeps focus on ${key}`);
    }
    const subscribe = detail.getByRole("button", { name: /订阅/ });
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll(".detail button")].find((element) =>
        element.textContent?.includes("订阅"),
      );
      return button && !button.disabled;
    });
    if ((await subscribe.textContent())?.trim() === "订阅") {
      await subscribe.click();
      await page.locator(".detail").getByRole("button", { name: "已订阅", exact: true }).waitFor();
    }
    const likes = detail.locator("dl > div").filter({ has: page.getByText("点赞", { exact: true }) });
    const beforeLikes = Number(await likes.locator("dd").textContent());
    const like = page.locator(".detail").getByRole("button", { name: "点赞", exact: true, pressed: false });
    await like.click();
    await page.locator(".detail").getByRole("button", { name: "已点赞", exact: true, pressed: true }).waitFor();
    await likes.getByText(String(beforeLikes + 1), { exact: true }).waitFor();
    await card.getByTitle(`点赞 ${beforeLikes + 1}`, { exact: true }).waitFor({ state: "attached" });
    await page.locator(".detail").getByRole("button", { name: "已点赞", exact: true, pressed: true }).click();
    await like.waitFor();
    await likes.getByText(String(beforeLikes), { exact: true }).waitFor();
    const previewOpener = detail.getByRole("button", { name: "打开内容预览窗口" });
    const previews = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith(`/api/v1/projects/${project.project.id}/preview/`))
        previews.push(req.url());
    });
    await previewOpener.click();
    const previewModal = page.locator(".preview-modal");
    await previewModal.waitFor({ state: "visible" });
    await previewModal.getByText("按插入位置与顺序排列", { exact: true }).waitFor();
    await previewModal.getByRole("tab", { name: "外部链接" }).click();
    await previewModal.getByText(/\d+ 个域名 · \d+ 条链接/).waitFor();
    assert(previews.length === 1 && previews[0].endsWith("/worldbook"), "links reuse the only published preview");
    await previewModal.getByRole("tab", { name: /^正则/ }).click();
    await previewModal.getByRole("listbox").getByText("暂无条目。", { exact: true }).waitFor();
    await previewModal.getByRole("tab", { name: /^世界书/ }).click();
    await previewModal.getByRole("listbox").getByRole("option").first().waitFor();
    for (const [width, height] of [
      [769, 640],
      [844, 390],
      [900, 640],
      [901, 640],
    ]) {
      await page.setViewportSize({ width, height });
      await previewModal.getByRole("button", { name: "关闭", exact: true }).click({ trial: true });
      const box = await previewModal.boundingBox();
      assert(
        box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,
        `content preview must stay on screen at ${width}×${height}`,
      );
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.keyboard.press("Escape");
    await previewModal.waitFor({ state: "hidden" });
    await previewOpener.and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await opener.and(page.locator(":focus")).waitFor();
    const bookmark = card.getByTitle("已订阅", { exact: true });
    await bookmark.waitFor({ state: "visible" });
    const nav = page.getByRole("navigation", { name: "个人导航" });
    await nav.getByRole("button", { name: "我的订阅", exact: true }).click();
    const row = page.locator(".subscription-row", { hasText: "E2E Project" });
    await checkPublishedCover(row.locator(".subscription-cover"), "subscription");
    await checkSubscriptionDiscard(page, row, detail);
    const [unsubscribe] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/v1/me/subscriptions/${project.project.id}`) &&
          response.request().method() === "DELETE",
      ),
      row.getByRole("button", { name: "取消订阅", exact: true }).click(),
    ]);
    assert(unsubscribe.status() === 204, "unsubscribe from My Subscriptions succeeds");
    await nav.getByRole("button", { name: "浏览工坊", exact: true }).click();
    await card.waitFor({ state: "visible" });
    assert((await bookmark.count()) === 0, "catalogue card drops the bookmark without reloading");
    // Later author-workspace coverage starts with this same reading-list fixture.
    const restored = await api(`/api/v1/me/subscriptions/${project.project.id}`, { method: "PUT" }, tokens.author);
    assert(restored.response.status === 204, "restore the author's subscription fixture");
    await closeContext(context);
  });
}

async function checkRecommendations(ctx, state) {
  const { base, browser, observePage, api, readHomeDiscovery, screenshot, check } = ctx;
  const { project } = state;

  await check(
    "browser current subscriber can recommend, loses edit eligibility on unsubscribe and can retract",
    async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.member);
      const page = await context.newPage();
      await observePage(page);
      const openDetail = async (title = "E2E Project") => {
        await page.goto(`${base}/`, { waitUntil: "networkidle" });
        await page.locator(".card", { hasText: title }).first().locator(".card-title").click();
        await page.getByRole("dialog", { name: "E2E Project", exact: true }).waitFor();
      };
      // Only the first catalogue predates the successor. Read detail and write the recommendation on the real Worker.
      const oldTitle = "E2E Previous edition";
      await page.route(
        "**/api/v1/home",
        async (route) => {
          const response = await route.fetch();
          const home = await response.json();
          const card = home.projects.data.items.find((item) => item.id === project.project.id);
          card.title = oldTitle;
          card.publishedVersionId = project.workingVersionId;
          card.entries.worldbook = 2;
          await route.fulfill({ response, json: home });
        },
        { times: 1 },
      );
      await openDetail(oldTitle);
      const worldbook = page.locator(".detail dl > div").filter({ has: page.getByText("世界书", { exact: true }) });
      assert((await worldbook.locator("dd").textContent()) === "1 条", "detail shows the published entry count");
      const form = page.getByRole("region", { name: "版本推荐", exact: true });
      const ineligible = "订阅作品后即可推荐当前版本。";
      if (!(await form.isVisible())) {
        await page.locator(".detail").getByRole("button", { name: "写推荐语", exact: true }).click();
      }
      await form.getByText(ineligible, { exact: true }).waitFor();
      assert(
        await form.getByRole("button", { name: "推荐当前版本", exact: true }).isDisabled(),
        "unsubscribed UI explains and blocks an ineligible write",
      );
      const subscriptionsCount = page
        .locator(".detail dl > div")
        .filter({ has: page.getByText("订阅", { exact: true }) });
      const beforeSubscriptions = Number(await subscriptionsCount.locator("dd").textContent());
      await page.locator(".detail").getByRole("button", { name: "订阅", exact: true }).click();
      await page.locator(".detail").getByRole("button", { name: "已订阅", exact: true }).waitFor();
      await subscriptionsCount.getByText(String(beforeSubscriptions + 1), { exact: true }).waitFor();
      const commentBox = form.getByRole("textbox", { name: "推荐语（必填）" });
      assert(
        (await commentBox.isEnabled()) &&
          (await form.getByRole("button", { name: "推荐当前版本", exact: true }).isDisabled()),
        "successful subscribe enables comment input while keeping empty recommendation blocked",
      );
      await commentBox.fill("member explicit current version recommendation");
      assert(
        await form.getByRole("button", { name: "推荐当前版本", exact: true }).isEnabled(),
        "filling a recommendation comment enables submission",
      );
      await form.getByRole("button", { name: "推荐当前版本", exact: true }).click();
      await form.getByRole("status").filter({ hasText: "当前版本推荐已保存。" }).waitFor();
      const before = await api(`/api/v1/me/state?ids=${project.project.id}`, {}, tokens.member);
      const initial = JSON.parse(before.body).items[0];
      assert(
        initial.subscribed &&
          initial.recommendationEligible &&
          initial.recommendation.projectVersionId === state.experienceVersionId &&
          initial.recommendation.comment === "member explicit current version recommendation",
        "real Worker stores the recommendation for the published successor, not the stale card",
      );
      await page.locator(".detail").getByRole("button", { name: "已订阅", exact: true }).click();
      await page.locator(".detail").getByRole("button", { name: "订阅", exact: true }).waitFor();
      await subscriptionsCount.getByText(String(beforeSubscriptions), { exact: true }).waitFor();
      assert(
        (await form.getByRole("button", { name: "更新当前版本推荐", exact: true }).isDisabled()) &&
          (await commentBox.isDisabled()) &&
          (await form.getByRole("button", { name: "撤回当前版本推荐", exact: true }).isEnabled()),
        "unsubscribe immediately disables create/edit while preserving own retraction",
      );
      await openDetail();
      await page.locator(".detail").getByRole("button", { name: "编辑推荐语", exact: true }).click();
      await form.getByText(ineligible, { exact: true }).waitFor();
      assert(
        (await form.getByRole("button", { name: "更新当前版本推荐", exact: true }).isDisabled()) &&
          (await commentBox.isDisabled()) &&
          (await form.getByRole("button", { name: "撤回当前版本推荐", exact: true }).isEnabled()),
        "reloaded authoritative state still forbids edits and permits own retraction",
      );
      assert(
        (await commentBox.inputValue()) === initial.recommendation.comment,
        "reloaded backend state restores the own current-version recommendation",
      );
      await page.locator(".detail").getByRole("button", { name: "订阅", exact: true }).click();
      await page.locator(".detail").getByRole("button", { name: "已订阅", exact: true }).waitFor();
      assert(
        await form.getByRole("button", { name: "更新当前版本推荐", exact: true }).isEnabled(),
        "resubscribe restores edits immediately",
      );
      await commentBox.fill("member edited after resubscribe");
      await form.getByRole("button", { name: "更新当前版本推荐", exact: true }).click();
      await form.getByRole("status").filter({ hasText: "当前版本推荐已保存。" }).waitFor();
      await page.locator(".detail").getByRole("button", { name: "已订阅", exact: true }).click();
      await page.locator(".detail").getByRole("button", { name: "订阅", exact: true }).waitFor();
      const stateRes = await api(`/api/v1/me/state?ids=${project.project.id}`, {}, tokens.member);
      const persisted = JSON.parse(stateRes.body).items[0];
      assert(
        !persisted.subscribed &&
          !persisted.recommendationEligible &&
          persisted.recommendation.comment === "member edited after resubscribe",
        "unsubscribe removes current eligibility without deleting the edited recommendation",
      );
      const subscriptions = await api("/api/v1/me/subscriptions", {}, tokens.member);
      assert(
        !JSON.parse(subscriptions.body).items.some((item) => item.id === project.project.id),
        "unsubscribed project is absent from the current subscriptions list",
      );
      const deadline = Date.now() + 15_000;
      let projected;
      while (Date.now() < deadline) {
        const discovery = await readHomeDiscovery();
        const projectItem = discovery.items.find((item) => item.id === project.project.id);
        projected = projectItem?.recommendations.find((item) => item.curator.id === "e2e-member");
        if (projected?.comment === "member edited after resubscribe") break;
        await sleep(500);
      }
      assert(
        projected?.comment === "member edited after resubscribe" &&
          projected.projectVersionId === persisted.recommendation.projectVersionId,
        "discovery retains the existing recommendation after unsubscribe within its unchanged cache boundary",
      );
      await screenshot(page, "recommendation-unsubscribed");
      await form.getByRole("button", { name: "撤回当前版本推荐", exact: true }).click();
      await form.getByRole("status").filter({ hasText: "当前版本推荐已撤回。" }).waitFor();
      const cleaned = await api(`/api/v1/me/state?ids=${project.project.id}`, {}, tokens.member);
      const final = JSON.parse(cleaned.body).items[0];
      assert(
        !final.subscribed && !final.recommendationEligible && final.recommendation === null,
        "own retraction succeeds without restoring subscription or eligibility",
      );
      await openDetail();
      await page.locator(".detail").getByRole("button", { name: "写推荐语", exact: true }).click();
      await form.getByText(ineligible, { exact: true }).waitFor();
      assert(
        (await commentBox.inputValue()) === "" &&
          (await form.getByRole("button", { name: "撤回当前版本推荐", exact: true }).count()) === 0 &&
          (await form.getByRole("button", { name: "推荐当前版本", exact: true }).isDisabled()),
        "reopening after own retraction restores an empty ineligible editor without stale retract controls",
      );
      await closeContext(context);
    },
  );
}

export async function runBrowserPublicChecks(ctx, state) {
  await checkAnonymousSearchAndDetail(ctx, state);
  await checkTaxonomyFilters(ctx);
  await checkMobileBrowseAndDetail(ctx);
  await checkLazyDialogSplitting(ctx);
  await checkAccountMenu(ctx);
  await checkSortTabs(ctx, state);
  await checkCatalogueSubscriptions(ctx, state);
  await checkCatalogueRefresh(ctx);
  await checkCatalogueCompactMode(ctx, checkPublishedCover);
  await checkDetailInteractions(ctx, state);
  await checkRecommendations(ctx, state);
  await checkPrivateVersionNotes(ctx, state);
}
