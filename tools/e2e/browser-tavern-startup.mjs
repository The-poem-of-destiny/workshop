import assert from "node:assert/strict";
import { closePage } from "./harness.mjs";
import { loadTavernScript } from "./tavern-host.mjs";

export async function checkTavernStartup({ browser, check, base, screenshot, observePage }, bundle) {
  for (const mobile of [false, true]) {
    const device = mobile ? "mobile" : "desktop";
    await check(`Tavern startup, recovery and script-owned diagnostics on ${device}`, async () => {
      const page = await browser.newPage({
        serviceWorkers: "block",
        viewport: { width: mobile ? 390 : 1280, height: 844 },
        isMobile: mobile,
        hasTouch: mobile,
      });
      try {
        await observePage(page);
        await page.clock.install();
        let fault;
        await page.route("https://site.test/**", async (route) => {
          const req = route.request();
          if (fault === "no-js" && req.resourceType() === "script") return route.abort("blockedbyclient");
          const { pathname, search } = new URL(req.url());
          const response = await route.fetch({ url: base + pathname + search });
          if (fault === "boot" && req.isNavigationRequest()) {
            return route.fulfill({ response, body: (await response.text()).replace('id="root"', 'id="missing"') });
          }
          await route.fulfill({ response });
        });
        await page.addInitScript(() => {
          if (window === window.parent) {
            window.addEventListener("message", (event) => {
              if (
                window.delay &&
                event.source !== window.oldSource &&
                (event.data?.type === "cw:ready" || event.data?.type === "cw:request-context")
              ) {
                window.delayed = event;
                event.stopImmediatePropagation();
              }
            });
          }
          if (location.origin === "https://site.test") {
            window.addEventListener("message", ({ data }) => {
              if (data?.type === "cw:context" && data.connected) window.connected = true;
            });
          }
        });
        const script = await loadTavernScript(page, bundle);
        const open = () => script.evaluate(() => window.buttons.命定创意工坊());
        const accept = () => page.getByRole("button", { name: "同意并继续" }).click();
        const frame = page.locator("iframe.cw-frame");
        const close = page.getByRole("button", { name: "关闭创意工坊" });
        const logs = () => script.evaluate(() => window.logs.filter((entry) => entry.text.includes("命定创意工坊")));
        const accepted = () => page.evaluate(() => localStorage.getItem("cw_agreement_accepted"));
        await page.evaluate((mobile) => {
          if (mobile) {
            // Drop unsupported declarations before the browser lays out the real shadow stylesheet.
            const append = ShadowRoot.prototype.append;
            ShadowRoot.prototype.append = function (...nodes) {
              for (const node of nodes) {
                if (node instanceof HTMLStyleElement)
                  node.textContent = node.textContent.replace(/\binset\s*:[^;}]+/g, "");
              }
              return append.apply(this, nodes);
            };
            Object.defineProperty(CSSStyleDeclaration.prototype, "inset", { set() {} });
          } else {
            delete Element.prototype.replaceChildren;
          }
          const attach = Element.prototype.attachShadow;
          Element.prototype.attachShadow = function (options) {
            if (window.failure === "throw") throw new TypeError("private-sentinel https://private.test/?key=xyz");
            const shadow = attach.call(this, options);
            if (window.failure === "zero") {
              const style = document.createElement("style");
              style.textContent = ".cw-frame {display:none!important}";
              shadow.append(style);
            }
            return shadow;
          };
        }, mobile);
        if (!mobile)
          await script.evaluate(() => {
            delete Element.prototype.replaceChildren;
          });
        await open();
        await page.getByRole("button", { name: "取消" }).click();
        assert.equal(await accepted(), null);
        assert.equal(await frame.count(), 0);
        assert.deepEqual(await logs(), []);

        await page.evaluate(
          (mode) => {
            window.failure = mode;
          },
          mobile ? "zero" : "throw",
        );
        await open();
        await accept();
        const notice = page.getByRole("alert").filter({ hasText: "日志查看器" });
        await notice.waitFor();
        assert.equal(await accepted(), null, "unusable window cannot commit agreement");
        assert.equal(await frame.count(), 0);
        assert.match((await logs())[0].text, mobile ? /检查窗口尺寸/ : /TypeError/);
        await page.evaluate(() => {
          window.failure = null;
        });
        await page.clock.fastForward(16_000);

        fault = "no-js";
        await open();
        await accept();
        await page.frameLocator("iframe.cw-frame").locator("#root").waitFor({ state: "attached" });
        const workshop = await (await frame.elementHandle()).contentFrame();
        await workshop.waitForLoadState();
        assert.equal(await accepted(), "true");
        const box = await frame.boundingBox();
        assert.ok(box.width >= page.viewportSize().width - 30 && box.height >= 760, JSON.stringify(box));
        await page.clock.fastForward(16_000);
        const failure = page.getByRole("alert").filter({ hasText: "重试" });
        await failure.waitFor();
        await screenshot(page, `tt-timeout-${device}`);
        await failure.getByRole("button", { name: "隐藏提示" }).waitFor();
        const details = failure.locator("details.cw-diag");
        await details.waitFor();
        assert.equal(await details.evaluate((el) => el.open), false, "diagnostic details start collapsed");
        await failure.getByRole("button", { name: "查看日志" }).click();
        await page
          .getByText(/日志查看器/)
          .first()
          .waitFor();
        assert.match((await logs()).at(-1).text, /CW-START-TIMEOUT[\s\S]*未收到就绪消息/);

        // No close-state response is possible. Retry still needs explicit permission.
        await page.evaluate(() => {
          window.delay = true;
          window.oldSource = document.getElementById("cw-overlay").shadowRoot.querySelector("iframe").contentWindow;
        });
        fault = null;
        await failure.getByRole("button", { name: "重试" }).click();
        await page.clock.fastForward(2000);
        await page.getByRole("button", { name: "仍要关闭" }).click();
        await page.waitForFunction(() => !!window.delayed);
        await page.getByText(/^网页 [a-f0-9]{8} · 脚本 /).waitFor();
        await page.evaluate(() => {
          window.dispatchEvent(
            new MessageEvent("message", {
              source: window.oldSource,
              origin: window.delayed.origin,
              data: window.delayed.data,
            }),
          );
        });
        await page.clock.fastForward(16_000);
        await failure.waitFor();
        assert.equal(
          (await logs()).filter((entry) => entry.text.includes("CW-START-TIMEOUT")).length,
          2,
          "load, version stamp and late messages from the previous window cannot satisfy readiness",
        );
        const site = await (await frame.elementHandle()).contentFrame();
        const probe = await page.evaluate(() => {
          window.delay = false;
          return window.delayed.data;
        });
        await site.evaluate((data) => window.parent.postMessage(data, "https://host.site.test"), probe);
        await failure.waitFor({ state: "hidden" });
        await site.waitForFunction(() => window.connected);
        await open();
        assert.equal(await frame.count(), 1);
        assert.equal(site.isDetached(), false, "opening again retains the current document");
        assert.ok(
          await frame.evaluate((element) => element.getRootNode().activeElement === element),
          "existing frame receives focus",
        );
        await page.clock.fastForward(16_000);
        if (!mobile) await checkWebErrors(page, script, site, logs);
        await close.click();
        await frame.waitFor({ state: "detached" });
        fault = "boot";
        await open();
        await script.waitForFunction(() => window.logs.some(({ text }) => text.includes("CW-WEB-STARTUP")));
        await close.click();
        await page.clock.fastForward(2000);
        await page.getByRole("button", { name: "仍要关闭" }).click();
        await frame.waitFor({ state: "detached" });
        const entries = await logs();
        await page.clock.fastForward(16_000);
        assert.deepEqual(await logs(), entries, "closing cancels outstanding startup timers");
        // Auxiliary rendering and even a broken logger must leave the main view usable.
        fault = null;
        await page.evaluate(() => {
          const append = Element.prototype.append;
          Element.prototype.append = function (...nodes) {
            if (this.classList.contains("cw-build-stamp")) throw new TypeError("private-sentinel");
            return append.apply(this, nodes);
          };
        });
        if (mobile) {
          await script.evaluate(() => {
            console.warn = () => {
              throw new Error("logger unavailable");
            };
          });
        }
        await open();
        await page.frameLocator("iframe.cw-frame").getByRole("banner").waitFor();
        const degraded = await (await frame.elementHandle()).contentFrame();
        await degraded.waitForFunction(() => window.connected);
        await close.click();
        await frame.waitFor({ state: "detached" });
        const final = await script.evaluate(() => window.logs);
        if (mobile) assert.deepEqual(final, entries);
        else {
          assert.equal(final.at(-1).level, "warn");
          assert.match(final.at(-1).text, /CW-BUILD/);
        }
        for (const { text, argc } of final) {
          assert.equal(argc, 1);
          assert.match(text, /^\[命定创意工坊\] CW-/);
          assert.doesNotMatch(text, /key=xyz|\[object Object\]|e2e_client_build_token/);
        }
        // Discard unsupported capability probe rules before layout, as an older WebView/Safari would.
        await page.evaluate((stripInner) => {
          const append = Element.prototype.append;
          Element.prototype.append = function (...nodes) {
            append.apply(this, nodes);
            for (const node of nodes) {
              const sheet = node.shadowRoot?.querySelector("style")?.sheet;
              if (!sheet) continue;
              for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
                const rule = sheet.cssRules[i];
                if (!(rule instanceof CSSLayerBlockRule)) continue;
                if (!stripInner) {
                  sheet.deleteRule(i);
                  continue;
                }
                for (let j = rule.cssRules.length - 1; j >= 0; j--) {
                  if (rule.cssRules[j] instanceof CSSMediaRule || rule.cssRules[j] instanceof CSSSupportsRule) {
                    rule.deleteRule(j);
                  }
                }
              }
            }
          };
        }, mobile);
        await open();
        await failure.getByText(/WebView 111/).waitFor();
        assert.equal(await failure.getByRole("button", { name: "隐藏提示" }).count(), 0);
        assert.equal(await frame.getAttribute("src"), null);
        const unsupportedFrame = await frame.elementHandle();
        await screenshot(page, `tt-unsupported-${device}`);
        await failure.getByRole("button", { name: "重试" }).click();
        await page.clock.fastForward(16_000);
        await failure.getByText(/WebView 111/).waitFor();
        const layoutLogs = (await logs()).slice(entries.length).filter(({ level }) => level === "error");
        assert.equal(await unsupportedFrame.evaluate((node) => node.isConnected), false);
        assert.equal(layoutLogs.length, 1, "immediate retry deduplicates layout failures and cancels the timeout");
        for (const entry of layoutLogs) assert.match(entry.text, /CW-LAYOUT/);
        await close.click();
        await frame.waitFor({ state: "detached" });
        assert.equal(await script.evaluate(() => window.hostWrites), 0);
      } finally {
        await closePage(page);
      }
    });
  }
}

async function checkWebErrors(page, script, site, logs) {
  const before = await logs();
  await page.evaluate(() => {
    const source = document.getElementById("cw-overlay").shadowRoot.querySelector("iframe").contentWindow;
    const origin = "https://site.test";
    const data = {
      type: "cw:diagnostic",
      kind: "error",
      name: "Error",
      message: "probe",
      source: "/assets/index.js",
      line: 1,
      column: 1,
      stack: "",
    };
    const send = (overrides) =>
      window.dispatchEvent(new MessageEvent("message", { source, origin, data, ...overrides }));
    send({ origin: "https://foreign.test" });
    send({ source: window.oldSource });
    send({ data: { ...data, previewId: "unexpected-field" } });
    send({ data: { ...data, name: "x".repeat(4096) } });
    send({ data: { ...data, message: "y".repeat(4096) } });
    send({ data: { ...data, line: -1 } });
  });
  assert.deepEqual(await logs(), before, "reject forged or malformed diagnostics");
  await site.evaluate(() => {
    for (let i = 0; i < 2; i++) {
      queueMicrotask(() => {
        throw new TypeError("detail-boom https://user:secret@private.test/api/check?key=xyz#frag");
      });
    }
    void Promise.reject(new RangeError("async-boom"));
  });
  await script.waitForFunction(() => window.logs.some(({ text }) => text.includes("CW-WEB-REJECTION")));
  const reports = (await logs()).slice(before.length);
  assert.equal(reports.length, 2, "same failure is reported once");
  assert.match(
    reports[0].text,
    /CW-WEB-ERROR[\s\S]*网页运行[\s\S]*TypeError: detail-boom https:\/\/private\.test\/api\/check/,
  );
  assert.doesNotMatch(reports[0].text, /user:secret|key=xyz|#frag/);
  assert.match(reports[1].text, /CW-WEB-REJECTION[\s\S]*RangeError: async-boom/);
  await page.evaluate(() => {
    const source = document.getElementById("cw-overlay").shadowRoot.querySelector("iframe").contentWindow;
    for (let line = 1; line <= 30; line++) {
      const data = {
        type: "cw:diagnostic",
        kind: "error",
        name: "Error",
        message: "burst",
        source: "/assets/index.js",
        line,
        column: 1,
        stack: "",
      };
      window.dispatchEvent(new MessageEvent("message", { source, origin: "https://site.test", data }));
    }
  });
  const total = (await logs()).length - before.length;
  assert.ok(total > 2 && total <= 8, "different failures are bounded within one minute");
}
