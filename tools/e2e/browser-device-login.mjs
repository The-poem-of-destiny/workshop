import assert from "node:assert/strict";
import { tokens } from "./harness.mjs";

// The OAuth provider is external; control the moment of authorization and the one-time receipt.
// The page, storage partition, nested browsing context, and final /me verification are real.
export async function runDeviceLoginCheck({ browser, base, observePage, check, screenshot }) {
  for (const lost of [false, true]) {
    await check(
      lost ? "embed reports a lost login receipt without replay" : "reopened embed resumes the same login",
      async () => {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const release = Promise.withResolvers();
        try {
          await observePage(page);
          let creates = 0,
            redeems = 0,
            status = "pending";
          const siteOrigin = "https://shop.test";
          const host = "https://tavern.shop.test";
          await page.route(host + "/", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: `<meta name="viewport" content="width=device-width, initial-scale=1"><style>*{margin:0}iframe{border:0;width:100%;height:95vh}</style>
            <iframe src="${siteOrigin}/?embed=1&amp;hostOrigin=${encodeURIComponent(host)}"></iframe>`,
            }),
          );
          await page.route(siteOrigin + "/**", async (route) => {
            const { pathname, search } = new URL(route.request().url());
            if (pathname === "/api/v1/auth/flows") {
              creates++;
              return route.fulfill({
                status: 201,
                headers: { "content-type": "application/json", "x-oauth-binding": "test-binding" },
                body: JSON.stringify({
                  id: "fixture",
                  mode: "device",
                  state: "test-state",
                  deviceCode: "test-device",
                  url: siteOrigin + "/test-provider",
                  expiresAt: new Date(Date.now() + 120000).toISOString(),
                }),
              });
            }
            if (pathname === "/api/v1/auth/flows/fixture") {
              assert.equal(search, "");
              assert.equal(route.request().headers()["x-device-secret"], "test-device");
              assert.equal(route.request().headers()["x-oauth-binding"], "test-binding");
              return route.fulfill({ json: { status } });
            }
            if (pathname.endsWith("/fixture/redeem")) {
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
          await screenshot(page, "device-login-pending-mobile");
          status = "authorized";
          if (lost) {
            await Promise.all([
              page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/fixture/redeem")),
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
          }
          assert.equal(creates, 1);
          assert.equal(redeems, 1);
        } finally {
          release.resolve();
          await page.close();
        }
      },
    );
  }
}
