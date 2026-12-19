import { clientAuth, tokens } from "./harness.mjs";

function embeddedHost(base, projectId) {
  const context = {
    connected: true,
    characterName: "E2E character",
    worldbooks: { primary: "E2E worldbook", additional: [], available: ["E2E worldbook"] },
    installationScan: {
      scope: { character: "E2E character", worldbooks: ["E2E worldbook"] },
      failures: [],
      ambiguous: [],
      instances: [
        {
          instanceId: "e2e-install-session",
          projectId,
          version: "1",
          location: { worldbook: "E2E worldbook", character: "E2E character" },
          source: "native",
          state: "clean",
          entryCount: 1,
          regexCount: 0,
        },
      ],
    },
    clientVersion: clientAuth.version,
    clientChannel: clientAuth.channel,
    clientBuildToken: clientAuth.buildToken,
    installCompatibility: { state: "compatible" },
  };
  return `<!doctype html>
    <iframe title="E2E Workshop" src="/?embed=1&amp;hostOrigin=${encodeURIComponent(base)}"
      style="width:100%;height:95vh;border:0"></iframe>
    <script>
      const frame = document.querySelector("iframe");
      addEventListener("message", ({ source, origin, data }) => {
        if (source !== frame.contentWindow || origin !== location.origin ||
            !["cw:ready", "cw:request-context"].includes(data?.type)) return;
        source.postMessage({ type: "cw:context", requestId: data.requestId, ...${JSON.stringify(context)} }, origin);
      });
    </script>`;
}

export async function runInstalledSessionCheck({ base, browser, observePage, check }, projectId) {
  await check("browser installed projects load after sign-out in another tab", async () => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const release = Promise.withResolvers();
    try {
      const account = await context.newPage();
      await observePage(account);
      await account.goto(base);
      await account.evaluate((token) => localStorage.setItem("cw_session_token", token), tokens.member);
      await account.reload();
      await account.getByRole("button", { name: /账号菜单/ }).waitFor();

      const page = await context.newPage();
      await observePage(page);
      await page.route(`${base}/e2e-installed-host`, (route) =>
        route.fulfill({ contentType: "text/html; charset=utf-8", body: embeddedHost(base, projectId) }),
      );
      const isBatch = (url) => url.pathname === "/api/v1/projects/batch";
      let first = true;
      await page.route(isBatch, async (route) => {
        if (first) {
          first = false;
          await release.promise;
        }
        await route.continue();
      });

      await page.goto(`${base}/e2e-installed-host`);
      const workshop = page.frameLocator('iframe[title="E2E Workshop"]');
      await Promise.all([
        page.waitForRequest((request) => isBatch(new URL(request.url())), { timeout: 10_000 }),
        workshop.getByRole("banner").getByRole("button", { name: "已安装", exact: true }).click(),
      ]);
      const installed = workshop.getByRole("region", { name: "已安装模组" });
      const loading = installed.getByRole("status").filter({ hasText: /正在读取/ });
      await loading.waitFor();

      await account.getByRole("button", { name: /账号菜单/ }).click();
      await account.getByRole("button", { name: "退出登录", exact: true }).click();
      await workshop.getByRole("button", { name: /登录/ }).waitFor();
      release.resolve();

      await installed.getByText("E2E Project", { exact: true }).waitFor();
      await loading.waitFor({ state: "hidden" });
    } finally {
      release.resolve();
      await context.close();
    }
  });
}
