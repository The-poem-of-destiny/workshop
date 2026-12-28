import { assert, closePage } from "./harness.mjs";

export async function checkTaxonomyFilters(ctx) {
  const { base, browser, observePage, screenshot, check } = ctx;

  await check("browser taxonomy filters combine project types, grouped tags and custom tags", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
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
