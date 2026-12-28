import { assert, closePage, tokens } from "./harness.mjs";

export async function checkAccountMenu({ browser, base, observePage, check }) {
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

export async function checkTokenClipboard({ browser, base, observePage, check }) {
  await check("a rejected clipboard write cannot copy a token after its dialog closes", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    try {
      await observePage(page);
      await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
      await page.goto(base);
      const dialog = page.getByRole("dialog", { name: "作者投稿令牌", exact: true });
      const open = async () => {
        await page.getByRole("button", { name: /^账号菜单/ }).click();
        await page.getByRole("button", { name: "投稿令牌", exact: true }).click();
      };
      await open();
      await dialog.getByRole("button", { name: "生成投稿令牌", exact: true }).click();
      const revealed = dialog.getByText(/新令牌已生成/);
      await revealed.waitFor();
      await page.evaluate(() => {
        window.pendingCopy = Promise.withResolvers();
        window.fallbackCopies = 0;
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: () => {
              window.copyStarted = true;
              return window.pendingCopy.promise;
            },
          },
        });
        document.execCommand = (command) => {
          if (command === "copy") window.fallbackCopies++;
          return false;
        };
      });
      await dialog.getByRole("button", { name: "复制", exact: true }).first().click();
      await page.waitForFunction(() => window.copyStarted);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page.evaluate(() => window.pendingCopy.reject(new Error("clipboard denied")));
      await open();
      await dialog.getByRole("button", { name: "吊销令牌", exact: true }).waitFor();
      assert(!(await revealed.isVisible()), "the plaintext is only shown once");
      assert((await page.evaluate(() => window.fallbackCopies)) === 0, "no fallback copy after close");
      await dialog.getByRole("button", { name: "吊销令牌", exact: true }).click();
      await dialog.getByRole("button", { name: "确认吊销", exact: true }).click();
      await dialog.getByRole("button", { name: "生成投稿令牌", exact: true }).waitFor();
    } finally {
      await closePage(page);
    }
  });
}

export async function checkInboxReceipts({ browser, base, observePage, check }) {
  await check("read-all receipt preserves the unread count of a newer message", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const receipt = Promise.withResolvers();
    try {
      await observePage(page);
      await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.member);
      const previous = {
        id: "old",
        projectId: null,
        readAt: null,
        createdAt: "2026-02-01T00:00:00Z",
        kind: "member_unbanned",
        payload: {},
      };
      const incoming = {
        ...previous,
        id: "new",
        createdAt: "2026-02-02T00:00:00Z",
        kind: "member_role_changed",
        payload: { fromRole: "reviewer", toRole: "member" },
      };
      let writes = 0;
      const totals = (item) => ({ unreadCount: 1, unreadByKind: { [item.kind]: 1 } });
      const inbox = "**/api/v1/me/notifications";
      await page.route(`${inbox}?*`, (route) => {
        const item = writes ? incoming : previous;
        return route.fulfill({ json: { items: [item], nextCursor: null, ...totals(item) } });
      });
      await page.route(`${inbox}/unread`, (route) => route.fulfill({ json: totals(incoming) }));
      await page.route(`${inbox}/read`, async (route) => {
        writes++;
        await receipt.promise;
        await route.fulfill({ json: { updated: 1, unreadCount: 0, unreadByKind: {} } });
      });
      await page.goto(base);
      await page.getByRole("button", { name: /^账号菜单/ }).click();
      await page.getByRole("button", { name: /^收件箱/ }).click();
      const dialog = page.getByRole("dialog", { name: /收件箱/ });
      await dialog.getByText("账号封禁已解除").waitFor();
      const markAll = dialog.getByRole("button", { name: "全部已读", exact: true });
      const submitted = page.waitForRequest(`${inbox}/read`);
      await markAll.click();
      assert((await submitted).postDataJSON().before === previous.createdAt, "read only through the old message");
      await dialog.getByRole("button", { name: "刷新消息" }).click();
      await dialog.getByText(/账号身份已变更/).waitFor();
      receipt.resolve();
      await markAll.and(page.locator(":enabled")).waitFor({ timeout: 5000 });
      assert(writes === 1, "checking the new count does not repeat the read-all write");
    } finally {
      receipt.resolve();
      await closePage(page);
    }
  });
}
