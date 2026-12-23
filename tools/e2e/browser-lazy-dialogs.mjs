import { assert, closeContext, closePage, tokens } from "./harness.mjs";

const LAZY_DIALOG_CHUNK_PATTERN = /\/assets\/WorkshopDeferredDialogs-[^/]+\.js$/;
const LAZY_DIALOG_CHUNK = "**/assets/WorkshopDeferredDialogs-*.js";
const CHUNK_REQUEST_TIMEOUT = 10_000;

export async function checkLazyDialogSplitting({ base, browser, observePage, check }) {
  await check("lazy dialogs stay off initial load, handle slow Escape, and hand off focus", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
    const requestedJs = [];
    page.on("request", (req) => {
      const pathname = new URL(req.url()).pathname;
      if (pathname.startsWith("/assets/") && pathname.endsWith(".js")) requestedJs.push(pathname);
    });
    const guideRelease = Promise.withResolvers();

    try {
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
      assert(
        requestedJs.length > 0 && requestedJs.every((path) => !LAZY_DIALOG_CHUNK_PATTERN.test(path)),
        `initial load must not request lazy dialog chunks: ${requestedJs.join(", ")}`,
      );

      let guideHandled = false;
      await page.route(LAZY_DIALOG_CHUNK, async (route) => {
        if (guideHandled) return route.continue();
        guideHandled = true;
        await guideRelease.promise;
        if (page.isClosed()) return;
        await route.continue();
      });

      const guideButton = page.getByRole("button", { name: "换站与 v4.3 兼容过渡指南", exact: true });
      const guideRequest = page.waitForRequest(LAZY_DIALOG_CHUNK, {
        timeout: CHUNK_REQUEST_TIMEOUT,
      });
      await guideButton.click();
      await guideRequest;
      const loadingDialog = page.getByRole("dialog", { name: "正在加载", exact: true });
      await loadingDialog.waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await loadingDialog.waitFor({ state: "hidden" });
      await guideButton.and(page.locator(":focus")).waitFor();

      guideRelease.resolve();
      await guideButton.click();
      const guideDialog = page.getByRole("dialog", { name: "换站与 v4.3 兼容过渡指南", exact: true });
      await guideDialog.waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await guideDialog.waitFor({ state: "hidden" });
      await guideButton.and(page.locator(":focus")).waitFor();

      const helpButton = page.getByRole("button", { name: /常见问题/ });
      await helpButton.click();
      const faqDialog = page.getByRole("dialog", { name: "帮助与更新日志", exact: true });
      await faqDialog.waitFor({ state: "visible" });
      await faqDialog.getByRole("tab", { name: "常见问题", exact: true }).and(page.locator(":focus")).waitFor();

      const lastQuestion = faqDialog.locator("details").last();
      if (!(await lastQuestion.evaluate((node) => node.open))) await lastQuestion.locator("summary").click();

      const policyLink = faqDialog.getByRole("button", { name: /政策.*全文/ });
      await policyLink.click();
      const policyDialog = page.getByRole("dialog", { name: "创意工坊使用政策与须知", exact: true });
      await policyDialog.waitFor({ state: "visible" });
      await page.setViewportSize({ width: 980, height: 360 });
      const title = policyDialog.getByRole("heading", { name: "创意工坊使用政策与须知", exact: true });
      const [footerClose, headerClose] = await policyDialog.getByRole("button", { name: "关闭", exact: true }).all();
      const lastClause = policyDialog.getByRole("heading", { level: 4 }).last();
      const originalTitle = await title.boundingBox();
      const originalFooter = await footerClose.boundingBox();
      const originalHeaderClose = await headerClose.boundingBox();
      assert(originalTitle && originalTitle.y >= 0, "policy title fits a short viewport");
      assert(originalFooter && originalFooter.y + originalFooter.height <= 360, "entire policy footer remains usable");
      assert(originalHeaderClose && originalHeaderClose.y >= 0, "header close is not clipped");
      const start = await lastClause.boundingBox();
      assert(start && start.y >= originalFooter.y, "the final policy clause starts below the reading area");
      await page.mouse.move(originalTitle.x + originalTitle.width / 2, (originalTitle.y + originalFooter.y) / 2);
      await page.mouse.wheel(0, 4000);
      await lastClause.evaluate(async (element) => {
        for (let attempt = 0; attempt < 60; attempt++) {
          const r = element.getBoundingClientRect();
          if (element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return;
          await new Promise((resolve) => setTimeout(resolve, 16));
        }
        throw new Error("wheel could not reach the final policy clause");
      });
      assert((await title.boundingBox())?.y === originalTitle.y, "policy title stays visible while reading");
      assert((await footerClose.boundingBox())?.y === originalFooter.y, "policy footer stays visible while reading");
      await footerClose.click({ trial: true });
      await headerClose.click({ trial: true });
      await page.keyboard.press("Escape");
      await policyDialog.waitFor({ state: "hidden" });
      await policyLink.and(page.locator(":focus")).waitFor();
      assert(
        await lastQuestion.evaluate((node) => node.open),
        "closing loaded policy dialog preserves FAQ state and restores policy link focus",
      );

      await page.keyboard.press("Escape");
      await faqDialog.waitFor({ state: "hidden" });
      await helpButton.and(page.locator(":focus")).waitFor();

      assert(
        requestedJs.filter((path) => LAZY_DIALOG_CHUNK_PATTERN.test(path)).length === 1,
        "migration, FAQ and policy share one on-demand request",
      );
    } finally {
      await closePage(page);
      guideRelease.resolve();
    }
  });

  await check(
    "slow-loaded policy dialog hands off focus to agree checkbox and keeps quiz progress on reopen",
    async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.unaccepted);
      const page = await context.newPage();
      await observePage(page);
      const policyRelease = Promise.withResolvers();

      try {
        let policyHandled = false;
        await page.route(LAZY_DIALOG_CHUNK, async (route) => {
          if (policyHandled) return route.continue();
          policyHandled = true;
          await policyRelease.promise;
          if (page.isClosed()) return;
          await route.continue();
        });

        const policyRequest = page.waitForRequest(LAZY_DIALOG_CHUNK, {
          timeout: CHUNK_REQUEST_TIMEOUT,
        });
        await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
        await policyRequest;
        const loadingDialog = page.getByRole("dialog", { name: "正在加载", exact: true });
        await loadingDialog.waitFor({ state: "visible" });
        policyRelease.resolve();

        const policyDialog = page.getByRole("dialog", { name: "创意工坊使用政策与须知", exact: true });
        await policyDialog.waitFor({ state: "visible" });
        const agreeCheckbox = policyDialog.locator('input[type="checkbox"]');
        await agreeCheckbox.and(page.locator(":focus")).waitFor();
        await page.keyboard.press("Space");
        assert(await agreeCheckbox.isChecked(), "Space toggles agree checkbox instead of closing dialog");
        assert(await policyDialog.isVisible(), "policy dialog stays open after pressing Space on focused checkbox");

        const firstAnswer = policyDialog.locator('input[name="policy-q-issue-handling"][value="contact-author"]');
        await firstAnswer.check();
        await page.keyboard.press("Escape");
        await policyDialog.waitFor({ state: "hidden" });

        await page.getByRole("button", { name: "立即完成确认", exact: true }).click();
        await policyDialog.waitFor({ state: "visible" });
        assert(await agreeCheckbox.isChecked(), "reopening policy dialog preserves agreed checkbox state");
        assert(await firstAnswer.isChecked(), "reopening policy dialog preserves selected quiz answers");
        await page.keyboard.press("Escape");
        await policyDialog.waitFor({ state: "hidden" });

        await page.getByRole("button", { name: "换站与 v4.3 兼容过渡指南", exact: true }).click();
        const guideDialog = page.getByRole("dialog", { name: "换站与 v4.3 兼容过渡指南", exact: true });
        await guideDialog.waitFor({ state: "visible" });
        await guideDialog.getByRole("tab", { name: "玩家指南", exact: true }).and(page.locator(":focus")).waitFor();
      } finally {
        await closeContext(context);
        policyRelease.resolve();
      }
    },
  );

  await check("failed lazy dialog chunk shows error dialog that closes cleanly", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    try {
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
      await page.route(LAZY_DIALOG_CHUNK, (route) => route.abort("failed"));

      const helpButton = page.getByRole("button", { name: /常见问题/ });
      await helpButton.click();
      const errorDialog = page.getByRole("dialog", { name: "帮助与更新日志暂时无法显示", exact: true });
      await errorDialog.waitFor({ state: "visible" });
      await errorDialog.getByRole("alert").waitFor({ state: "visible" });
      await errorDialog.getByRole("button", { name: "刷新页面", exact: true }).waitFor({ state: "visible" });
      await errorDialog.getByRole("button", { name: "关闭", exact: true }).first().click();
      await errorDialog.waitFor({ state: "hidden" });
      await helpButton.and(page.locator(":focus")).waitFor();
      assert(pageErrors.length === 0, `unexpected uncaught pageerror on chunk failure: ${pageErrors.join("; ")}`);
    } finally {
      await closePage(page);
    }
  });
}
