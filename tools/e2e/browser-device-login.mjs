import assert from "node:assert/strict";
import { closeContext, tokens } from "./harness.mjs";

// The OAuth provider is external; control the moment of authorization and the one-time receipt.
// The page, storage partition, nested browsing context, and final /me verification are real.
export async function runDeviceLoginCheck({ browser, base, observePage, check, screenshot }) {
  for (const state of ["resumed", "lost", "expired", "signedOut"]) {
    const lost = state === "lost";
    await check(
      {
        resumed: "fresh and reopened embed login succeeds with a device clock ahead of the server",
        lost: "embed reports a lost login receipt without replay",
        expired: "server-expired login clears its history and a fresh login succeeds",
        signedOut: "another tab signing out cancels recovery during session verification",
      }[state],
      async () => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        });
        const page = await context.newPage();
        const release = Promise.withResolvers();
        const resumeHome = Promise.withResolvers();
        let holdHome = false;
        try {
          await observePage(page);
          let creates = 0,
            redeems = 0,
            status = "pending";
          if (state === "resumed") await page.clock.install({ time: new Date(Date.now() + 5 * 60_000) });
          const siteOrigin = "https://shop.test";
          const host = "https://tavern.test";
          await page.route(host + "/", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: `<meta name="viewport" content="width=device-width, initial-scale=1"><style>*{margin:0}iframe{border:0;width:100%;height:95vh}</style>
            <iframe src="${siteOrigin}/?embed=1&amp;hostOrigin=${encodeURIComponent(host)}"></iframe>`,
            }),
          );
          await page.route(siteOrigin + "/**", async (route) => {
            const { pathname, search } = new URL(route.request().url());
            if (state === "signedOut" && pathname === "/api/v1/me") {
              const response = await route.fetch({ url: base + pathname + search });
              assert.equal(response.status(), 200);
              await release.promise;
              return route.fulfill({ response });
            }
            if (holdHome && pathname === "/api/v1/home") await resumeHome.promise;
            if (pathname === "/api/v1/auth/flows") {
              creates++;
              if (creates > 1) status = "pending";
              return route.fulfill({
                status: 201,
                headers: { "content-type": "application/json", "x-oauth-binding": "test-binding" },
                body: JSON.stringify({
                  id: `fixture-${creates}`,
                  mode: "device",
                  state: "test-state",
                  deviceCode: "test-device",
                  url: siteOrigin + "/test-provider",
                  expiresAt: new Date(Date.now() + 120000).toISOString(),
                }),
              });
            }
            if (pathname === `/api/v1/auth/flows/fixture-${creates}`) {
              assert.equal(search, "");
              assert.equal(route.request().headers()["x-device-secret"], "test-device");
              assert.equal(route.request().headers()["x-oauth-binding"], "test-binding");
              return route.fulfill({ json: { status } });
            }
            if (pathname.endsWith(`/fixture-${creates}/redeem`)) {
              redeems++;
              status = "redeemed";
              if (lost) await release.promise;
              return route.fulfill({ json: { token: tokens.member } }).catch(() => {});
            }
            if (pathname === "/test-provider") return route.fulfill({ body: "Test provider" });
            return route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
          });
          await page.goto(host);
          const frame = page.frameLocator("iframe");
          const login = frame.getByRole("banner").getByRole("button", { name: /^(Discord )?登录$/ });
          await login.click();
          await frame.getByRole("link", { name: "打开 Discord 登录页" }).waitFor();
          await login.press("Enter");
          assert.equal(creates, 1);
          await screenshot(page, `device-login-${state}-pending-mobile`);
          if (state === "signedOut") {
            const iframe = page.locator("iframe");
            const src = await iframe.getAttribute("src");
            await iframe.evaluate((el) => el.remove());
            // A different tab under the same top-level site writes/removes a real shared
            // session. No synthetic StorageEvent or access to the recovery record.
            const other = await context.newPage();
            await other.route(host + "/peer", (route) =>
              route.fulfill({ contentType: "text/html", body: `<iframe src="${siteOrigin}/peer"></iframe>` }),
            );
            await other.route(siteOrigin + "/peer", (route) =>
              route.fulfill({ contentType: "text/html", body: "<body>Peer</body>" }),
            );
            await other.goto(host + "/peer");
            const peer = other.frameLocator("iframe").locator("body");
            await peer.evaluate((_, token) => localStorage.setItem("cw_session_token", token), tokens.member);
            const checkingSession = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/v1/me");
            await page.evaluate((src) => {
              const next = document.createElement("iframe");
              next.src = src;
              document.body.append(next);
            }, src);
            await checkingSession;
            status = "authorized"; // Without cancellation the old receipt can now sign the user back in.
            await frame.locator("body").evaluate((el) =>
              window.addEventListener("storage", (e) => {
                if (e.key === "cw_session_token" && e.newValue === null) el.dataset.peerSignedOut = "true";
              }),
            );
            await peer.evaluate(() => localStorage.removeItem("cw_session_token"));
            await frame.locator("body[data-peer-signed-out]").waitFor({ state: "attached" });
            const checked = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/me");
            release.resolve();
            await (await checked).finished();
            // Retrying must start a NEW flow, not adopt the now-authorized old one.
            await login.click();
            await frame.getByRole("link", { name: "打开 Discord 登录页" }).waitFor();
            assert.equal(creates, 2);
            assert.equal(redeems, 0);
            return;
          }
          if (state === "expired") {
            const src = await page.locator("iframe").getAttribute("src");
            await Promise.all([
              page.waitForEvent("framedetached"),
              page.locator("iframe").evaluate((el) => el.remove()),
            ]);
            holdHome = true;
            // Only the server declares expiry, even when the device clock runs behind.
            status = "expired";
            await page.clock.install({ time: new Date(Date.now() - 5 * 60_000) });
            await page.evaluate((url) => {
              const iframe = document.createElement("iframe");
              iframe.src = url;
              document.body.append(iframe);
            }, src);
            const expired = frame.getByRole("alert").filter({ hasText: "已过期" });
            const catalogueReady = frame
              .locator("[data-project-id]")
              .or(frame.getByText("暂无项目", { exact: true }))
              .first();
            await expired.waitFor();
            // The catalogue's own successful first load must not dismiss session feedback.
            const homeReady = page.waitForResponse(
              (response) => new URL(response.url()).pathname === "/api/v1/home" && response.ok(),
            );
            resumeHome.resolve();
            await homeReady;
            await catalogueReady.waitFor({ state: "attached" });
            assert.equal(await expired.isVisible(), true);
            await screenshot(page, "device-login-server-expired-mobile");
            await expired.getByRole("button", { name: "关闭提示" }).click();
            await expired.waitFor({ state: "detached" });
            await Promise.all([
              page.waitForEvent("framedetached"),
              page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/home" && response.ok()),
              page.locator("iframe").evaluate((el) => el.replaceWith(el.cloneNode())),
            ]);
            await catalogueReady.waitFor({ state: "attached" });
            assert.equal(await frame.getByRole("alert").filter({ hasText: "已过期" }).count(), 0);
            assert.equal(creates, 1);
            assert.equal(redeems, 0);
            // The player has returned to the Tavern, rather than leaving Discord in the foreground.
            await page.bringToFront();
            await Promise.all([
              page.waitForResponse(
                (response) => new URL(response.url()).pathname === "/api/v1/auth/flows" && response.status() === 201,
              ),
              login.click(),
            ]);
            await frame.getByRole("link", { name: "打开 Discord 登录页" }).waitFor();
            assert.equal(creates, 2);
            status = "authorized";
            await frame.locator("body").evaluate(() => window.dispatchEvent(new Event("focus")));
            await frame.getByRole("button", { name: /账号菜单/ }).waitFor();
            assert.equal(redeems, 1);
            await screenshot(page, "device-login-retry-success-mobile");
            return;
          }
          status = "authorized";
          if (lost) {
            await Promise.all([
              page.waitForRequest((request) => new URL(request.url()).pathname.endsWith(`/fixture-${creates}/redeem`)),
              frame.locator("body").evaluate(() => window.dispatchEvent(new Event("focus"))),
            ]);
          }
          await page.locator("iframe").evaluate((iframe) => iframe.replaceWith(iframe.cloneNode()));
          release.resolve();
          if (lost) {
            await frame.getByRole("alert").filter({ hasText: "没有收到登录结果" }).waitFor();
            await login.waitFor();
          } else {
            await frame.getByRole("button", { name: /账号菜单/ }).waitFor();
            await page.locator("iframe").evaluate((iframe) => iframe.replaceWith(iframe.cloneNode()));
            await frame.getByRole("button", { name: /账号菜单/ }).waitFor();
            await screenshot(page, "device-login-clock-offset-success-mobile");
          }
          assert.equal(creates, 1);
          assert.equal(redeems, 1);
        } finally {
          await closeContext(context);
          resumeHome.resolve();
          release.resolve();
        }
      },
    );
  }
}
