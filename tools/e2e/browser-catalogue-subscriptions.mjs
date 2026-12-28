import { assert, closePage, tokens } from "./harness.mjs";

export async function checkCatalogueSubscriptions({ base, browser, observePage, check }, state) {
  const projectId = state.project.project.id;
  await check("catalogue subscription keeps a confirmed detail write over an older list", async () => {
    const page = await browser.newPage();
    await observePage(page);
    await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.member);
    const snapshot = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route("**/api/v1/me/subscriptions", async (route) => {
      const response = await route.fetch();
      snapshot.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    const writes = [];
    page.on("request", (request) => {
      if (request.url().endsWith(`/me/subscriptions/${projectId}`)) writes.push(request.method());
    });
    try {
      await page.goto(base, { waitUntil: "domcontentloaded" });
      await snapshot.promise;
      const card = page.locator(".card", { hasText: "E2E Project" }).first();
      await card.locator("summary").click();
      assert(await card.getByRole("button", { name: /正在读取订阅/ }).isDisabled(), "unknown status cannot mutate");
      await card.locator("summary").click();
      await card.locator(".card-title").click();
      const detail = page.getByRole("dialog", { name: "E2E Project", exact: true });
      await detail.getByRole("button", { name: "订阅", exact: true }).click();
      await detail.getByRole("button", { name: "已订阅", exact: true }).waitFor();
      release.resolve();
      await detail.getByRole("button", { name: "关闭", exact: true }).click();
      await card.locator("summary").click();
      await card.getByRole("button", { name: "取消订阅", exact: true }).click();
      await card.getByTitle("已订阅", { exact: true }).waitFor({ state: "detached" });
      assert(writes.join(",") === "PUT,DELETE", "catalogue removes the confirmed detail subscription exactly once");
    } finally {
      await closePage(page);
      release.resolve();
    }
  });
  await check("catalogue retries failed subscription reads without writing", async () => {
    const page = await browser.newPage();
    await observePage(page);
    await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    let reads = 0;
    const writes = [];
    page.on("request", (request) => {
      if (request.url().endsWith(`/me/subscriptions/${projectId}`)) writes.push(request.method());
    });
    await page.route("**/api/v1/me/subscriptions", (route) =>
      ++reads === 1 ? route.fulfill({ status: 503, json: {} }) : route.continue(),
    );
    try {
      await page.goto(base);
      const card = page.locator(".card", { hasText: "E2E Project" }).first();
      await card.locator("summary").click();
      await card.getByRole("button", { name: "重试读取订阅状态" }).click();
      await card.getByTitle("已订阅", { exact: true }).waitFor();
      await card.locator("summary").click();
      await card.getByRole("button", { name: "取消订阅", exact: true }).waitFor();
      assert(reads === 2 && !writes.length, "retry performs exactly one further GET and no writes");
    } finally {
      await closePage(page);
    }
  });
  await check("a subscription confirmed after opening the list appears first in recent subscriptions", async () => {
    const page = await browser.newPage();
    const release = Promise.withResolvers();
    try {
      await observePage(page);
      await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
      const url = `${base}/api/v1/me/subscriptions/${state.mixedProject.id}`;
      await page.route(
        url,
        async (route) => {
          await release.promise;
          await route.continue();
        },
        { times: 1 },
      );
      await page.goto(base);
      const card = page.locator(".card", { hasText: "E2E Sort" }).first();
      await card.locator(".card-title").click();
      const detail = page.getByRole("dialog", { name: "E2E Sort", exact: true });
      await Promise.all([page.waitForRequest(url), detail.getByRole("button", { name: "订阅", exact: true }).click()]);
      await detail.getByRole("button", { name: "关闭", exact: true }).click();
      await page.getByRole("button", { name: "我的订阅", exact: true }).click();
      const rows = page.getByRole("article");
      await rows.filter({ hasText: "E2E Project" }).waitFor();
      await page.getByRole("combobox", { name: "排序方式" }).selectOption({ label: "最近订阅" });
      release.resolve();
      const added = rows.filter({ hasText: "E2E Sort" });
      await added.waitFor();
      assert((await rows.first().textContent()).includes("E2E Sort"), "new subscription precedes the existing one");
      await Promise.all([page.waitForResponse(url), added.getByRole("button", { name: "取消订阅" }).click()]);
    } finally {
      release.resolve();
      await closePage(page);
    }
  });
}
