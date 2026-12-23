// With pnpm preview:debug running on loopback, run: node tools/e2e/collection-search.mjs
// The directory is currently reachable through the development preview, not the production menu.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromiumExecutable, closePage } from "./harness.mjs";

const browser = await chromium.launch({ executablePath: chromiumExecutable() ?? undefined });
let page;
try {
  page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => sessionStorage.setItem("workshop:intro-splash-seen:v2", "1"));
  const calls = [];
  let held;
  let firstFailed = false;
  let moreFailed = false;
  const list = (title, nextCursor) => ({
    items: [
      {
        id: title,
        title,
        description: "系列作品",
        author: { id: "author", name: "示例作者", avatarUrl: null },
        projectCount: 2,
        updatedAt: "2026-12-01",
      },
    ],
    nextCursor,
  });
  await page.route(/\/api\/v1\/collections(?:\?|$)/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const key = [params.get("search"), params.get("cursor")].join("/");
    calls.push(key);
    if (key === "/") return route.fulfill({ json: list("山间故事", "mountain") });
    if (key === "/mountain") {
      held = route;
      return;
    }
    if (key === "海岸/") return route.fulfill({ json: list("海岸故事", "coast") });
    if (key === "海岸/coast" && moreFailed) return route.fulfill({ json: list("海岸续集", null) });
    if (key === "海岸/coast") moreFailed = true;
    else if (key === "群岛/" && firstFailed) return route.fulfill({ json: list("群岛游记", null) });
    else if (key === "群岛/") firstFailed = true;
    else throw new Error(`Unexpected collection request: ${key}`);
    return route.fulfill({ status: 503, json: { error: { message: "请稍后重试" } } });
  });
  await page.goto("http://127.0.0.1:8801/?debug-view=collections", { waitUntil: "networkidle" });
  const dir = page.getByRole("region", { name: "作品合集目录" });
  const button = (name) => dir.getByRole("button", { name, exact: true });
  const search = async (term) => {
    await dir.getByRole("searchbox").fill(term);
    await button("执行合集搜索").click();
  };
  await Promise.all([
    page.waitForRequest((r) => new URL(r.url()).searchParams.get("cursor") === "mountain"),
    button("加载更多合集").click(),
  ]);
  await search("海岸");
  await button("海岸故事").waitFor();
  await Promise.all([
    page.waitForEvent("requestfinished", (r) => new URL(r.url()).searchParams.get("cursor") === "mountain"),
    held.fulfill({ json: list("过期的山间续集", null) }),
  ]);
  assert.equal(await button("过期的山间续集").count(), 0);
  await button("加载更多合集").click();
  await button("重试加载更多").click();
  await button("海岸续集").waitFor();
  await button("海岸故事").waitFor();
  await search("群岛");
  await button("重新加载").waitFor();
  assert.equal(await button("海岸故事").count(), 0);
  await button("重新加载").click();
  await button("群岛游记").waitFor();
  assert.deepEqual(calls.slice(calls.indexOf("/mountain")), [
    "/mountain",
    "海岸/",
    "海岸/coast",
    "海岸/coast",
    "群岛/",
    "群岛/",
  ]);
  console.log("Collection search: stale page ignored, current cursor retry and first-page retry passed.");
} finally {
  await closePage(page);
  await browser.close();
}
