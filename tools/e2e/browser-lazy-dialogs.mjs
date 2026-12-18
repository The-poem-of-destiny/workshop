import { assert } from "./harness.mjs";

const LAZY_DIALOG_CHUNK_PATTERN =
  /\/assets\/(?:PolicyGateDialog|WorkshopFaqDialog|WorkshopMigrationGuideDialog|InstallDialog)-[^/]+\.js/;

export async function checkLazyDialogSplitting({ base, browser, observePage, check }) {
  await check("lazy dialogs stay off initial load, handle slow Escape, and recover focus", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
    const requestedJs = [];
    page.on("request", (req) => {
      const pathname = new URL(req.url()).pathname;
      if (pathname.startsWith("/assets/") && pathname.endsWith(".js")) requestedJs.push(pathname);
    });
    const guideRequested = Promise.withResolvers();
    const guideRelease = Promise.withResolvers();
    const policyRequested = Promise.withResolvers();
    const policyRelease = Promise.withResolvers();

    try {
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
      assert(
        requestedJs.length > 0 && requestedJs.every((path) => !LAZY_DIALOG_CHUNK_PATTERN.test(path)),
        `initial load must not request lazy dialog chunks: ${requestedJs.join(", ")}`,
      );

      await page.route(
        "**/assets/WorkshopMigrationGuideDialog-*.js",
        async (route) => {
          guideRequested.resolve();
          await guideRelease.promise;
          await route.continue();
        },
        { times: 1 },
      );

      const guideButton = page.getByRole("button", { name: "换站与 v4.3 兼容过渡指南", exact: true });
      await guideButton.click();
      await guideRequested.promise;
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
      const lastQuestion = faqDialog.locator("details").last();
      if (!(await lastQuestion.evaluate((node) => node.open))) await lastQuestion.locator("summary").click();

      await page.route(
        "**/assets/PolicyGateDialog-*.js",
        async (route) => {
          policyRequested.resolve();
          await policyRelease.promise;
          await route.continue();
        },
        { times: 1 },
      );

      const policyLink = faqDialog.getByRole("button", { name: /政策.*全文/ });
      await policyLink.click();
      await policyRequested.promise;
      await loadingDialog.waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await loadingDialog.waitFor({ state: "hidden" });
      await policyLink.and(page.locator(":focus")).waitFor();
      assert(
        await lastQuestion.evaluate((node) => node.open),
        "cancelling slow policy load with Escape preserves expanded FAQ state",
      );

      policyRelease.resolve();
      await policyLink.press("Enter");
      const policyDialog = page.getByRole("dialog", { name: "创意工坊使用政策与须知", exact: true });
      await policyDialog.waitFor({ state: "visible" });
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

      for (const prefix of ["WorkshopMigrationGuideDialog-", "WorkshopFaqDialog-", "PolicyGateDialog-"]) {
        assert(
          requestedJs.some((path) => path.includes(prefix)),
          `expected on-demand request for ${prefix} chunk`,
        );
      }
    } finally {
      guideRelease.resolve();
      policyRelease.resolve();
      await page.close();
    }
  });

  await check("failed lazy dialog chunk shows error dialog that closes cleanly", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await observePage(page);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    try {
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator(".card").first().waitFor({ state: "visible", timeout: 10_000 });
      await page.route("**/assets/WorkshopFaqDialog-*.js", (route) => route.abort("failed"));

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
      await page.close();
    }
  });
}
