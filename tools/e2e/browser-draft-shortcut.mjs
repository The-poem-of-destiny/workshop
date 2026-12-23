import { assert, closeContext, tokens } from "./harness.mjs";

export async function runDraftShortcutCheck(ctx, options = {}) {
  const { base, browser, observePage, api, check, screenshot } = ctx;
  const profiles = options.desktop
    ? [
        { name: "desktop", viewport: { width: 1366, height: 860 } },
        { name: "touch", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
      ]
    : [{ name: "touch", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }];
  for (const { name, ...device } of profiles) {
    await check(`author removes only a pure draft from the project list on ${name}`, async () => {
      const title = `潮汐旁的旧灯塔 · ${name}`;
      const draft = await api(
        "/api/v1/projects",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title, projectType: "角色" }),
        },
        tokens.author,
      );
      assert(draft.response.status === 201, `shortcut fixture creation ${draft.response.status}`);
      const { project } = JSON.parse(draft.body);
      const context = await browser.newContext(device);
      try {
        await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
        const page = await context.newPage();
        await observePage(page);
        await page.goto(base, { waitUntil: "domcontentloaded" });
        if (device.hasTouch) await page.getByRole("button", { name: "打开导航与筛选", exact: true }).tap();
        await page.getByRole("button", { name: "我的项目", exact: true }).click();
        const row = page.locator(".workspace-project-row").filter({ hasText: title });
        const more = page.getByRole("button", { name: `「${title}」的更多操作` });
        await row.waitFor();
        if (options.baseline) {
          assert((await more.count()) === 0, "baseline list cannot delete the draft directly");
          await screenshot(page, `draft-shortcut-${name}-before`);
          return;
        }
        await (device.hasTouch ? more.tap() : more.click());
        await screenshot(page, `draft-shortcut-${name}-menu`);
        await page.getByRole("button", { name: "删除草稿", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "删除草稿？" });
        assert(
          (await dialog.getByRole("textbox").count()) === 0,
          "pure draft deletion does not ask to retype the title",
        );
        await dialog.getByText(title, { exact: false }).waitFor();
        await screenshot(page, `draft-shortcut-${name}-confirm`);
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        await row.waitFor();
        await page.waitForFunction(
          (label) => document.activeElement?.getAttribute("aria-label") === label,
          `「${title}」的更多操作`,
        );
        await more.click();
        await page.getByRole("button", { name: "删除草稿", exact: true }).click();
        let deleteRequests = 0;
        if (device.hasTouch) {
          // The real Worker commits the deletion, but the client loses the receipt.
          await page.route(`**/projects/${project.id}/drafts/*`, async (route) => {
            deleteRequests += 1;
            const committed = await route.fetch();
            assert(committed.status() === 204, `shortcut committed ${committed.status()}`);
            await route.fulfill({ status: 504, body: "synthetic timeout" });
          });
        }
        const [response] = await Promise.all([
          page.waitForResponse(
            (value) => value.url().includes(`/projects/${project.id}/drafts/`) && value.request().method() === "DELETE",
          ),
          dialog.getByRole("button", { name: "删除草稿", exact: true }).click(),
        ]);
        assert(response.status() === (device.hasTouch ? 504 : 204), `shortcut response ${response.status()}`);
        if (device.hasTouch) {
          let reads = 0;
          await page.route("**/api/v1/me/projects", (route) => {
            reads += 1;
            return reads === 1 ? route.fulfill({ status: 503, body: "synthetic read failure" }) : route.continue();
          });
          const recovery = page.getByRole("dialog", { name: "核对草稿状态" });
          await recovery.getByRole("alert").waitFor();
          await recovery.getByRole("button", { name: "重新核对" }).click();
          await recovery.getByRole("alert").filter({ hasText: "无法读取项目列表" }).waitFor();
          await row.waitFor();
          await recovery.getByRole("button", { name: "重新核对" }).click();
          assert(deleteRequests === 1, "reconciliation does not send another delete");
        }
        await row.waitFor({ state: "detached" });
        await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "我的项目");
        const list = await api("/api/v1/me/projects", {}, tokens.author);
        assert(
          !JSON.parse(list.body).items.some((item) => item.project.id === project.id),
          "draft remains absent on server readback",
        );
      } finally {
        await closeContext(context);
      }
    });
  }
}
