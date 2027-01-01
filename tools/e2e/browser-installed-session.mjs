import { assert, clientAuth, closeContext, closePage, tokens } from "./harness.mjs";

function embeddedHost(base, projectId, { longPreview = false, toolbar = false, copies = null } = {}) {
  const context = {
    connected: true,
    characterName: "E2E character",
    worldbooks: { primary: "E2E worldbook", additional: [], available: ["E2E worldbook"] },
    installationScan: {
      scope: { character: "E2E character", worldbooks: ["E2E worldbook"] },
      failures: [],
      ambiguous: longPreview
        ? [
            {
              location: "E2E worldbook",
              reason: "内容与中断前的记录一致",
              guidance: "保留现有内容，无需重装。",
              repair: {
                id: "recover",
                kind: "recover-record",
                label: "恢复安装记录",
                summary: "恢复原版本记录，不修改世界书或角色卡。",
              },
            },
            {
              location: "E2E worldbook",
              reason: "上次安装中途中断",
              guidance: "核对后再清理。",
              repair: {
                id: "cleanup",
                kind: "clear-pending",
                label: "预览并清理残留",
                summary: "清理中断记录及一条世界书残留。",
              },
            },
          ]
        : [],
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
    installWriteProtocol: clientAuth.writeProtocol,
    installCompatibility: { state: "compatible" },
  };
  if (copies) {
    context.characterName = "旅人";
    context.worldbooks = { primary: "战略地图", additional: [], available: ["战略地图", "远征笔记", "冒险备忘"] };
    context.installationScan.scope = { character: "旅人", worldbooks: context.worldbooks.available };
    context.installationScan.instances = copies;
  }
  const instance = context.installationScan.instances[0];
  const preview = {
    previewId: "e2e-uninstall-preview",
    instanceId: instance.instanceId,
    action: "uninstall",
    instance,
    target: instance.location,
    playerChanges: [],
    changes: Array.from({ length: 14 }, (_, index) => ({
      kind: "worldbook",
      key: `e2e-worldbook-entry-${index + 1}`,
      before: JSON.stringify({ comment: `待移除的测试条目 ${index + 1}` }),
      after: null,
    })),
  };
  return `<!doctype html>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body { margin: 0 } iframe { display: block; width: 100%; height: ${longPreview ? "100dvh" : "95vh"}; border: 0 }</style>
    <iframe title="E2E Workshop" src="/?embed=1&amp;hostOrigin=${encodeURIComponent(base)}${toolbar ? "&amp;hostToolbar=1" : ""}"></iframe>
    <script>
      const frame = document.querySelector("iframe");
      window.installRequests = [];
      window.toolbarSpaces = [];
      addEventListener("message", ({ source, origin, data }) => {
        if (source !== frame.contentWindow || origin !== location.origin) return;
        if (data?.type === "cw:toolbar-space") {
          window.toolbarSpaces.push(data.reserved);
          return;
        }
        if (["cw:ready", "cw:request-context"].includes(data?.type)) {
          source.postMessage({ type: "cw:context", requestId: data.requestId, ...${JSON.stringify(context)} }, origin);
          window.disconnectHost = () => source.postMessage({
            type: "cw:context", requestId: data.requestId, connected: false, duplicateHost: true, error: "测试酒馆断连"
          }, origin);
          return;
        }
        if (!${JSON.stringify(longPreview || Boolean(copies))} || typeof data?.requestId !== "string") return;
        window.installRequests.push(data.type);
        if (data.type === "cw:preview-install" && data.intent?.action === "update" && ${Boolean(copies)}) {
          const intent = data.intent, selected = ${JSON.stringify(copies)}.find((i) => i.instanceId === intent.instanceId);
          window.lastUpdate = { id: intent.instanceId, book: intent.targetWorldbook, files: Object.keys(intent.files) };
          const result = { instance: selected, instanceId: selected.instanceId, action: "update", previewId: "copy-check",
            target: { worldbook: intent.targetWorldbook || selected.location.worldbook, character: "旅人" }, playerChanges: [],
            changes: [
              { kind: "worldbook", key: "地图索引", before: null, after: "新图" },
              { kind: "regex", key: "地图标注", before: "旧标注", after: "新标注" }
            ] };
          source.postMessage({ type: "cw:preview-install-result", requestId: data.requestId, ok: true, result }, origin);
        } else if (data.type === "cw:preview-install" && data.intent?.action === "uninstall") {
          source.postMessage({ type: "cw:preview-install-result", requestId: data.requestId, ok: true, result: ${JSON.stringify(preview)} }, origin);
        } else if (data.type === "cw:cancel-install") {
          source.postMessage({ type: "cw:cancel-install-result", requestId: data.requestId, ok: true, result: { cancelled: true } }, origin);
        } else if (data.type === "cw:confirm-install") {
          window.rejectInstall = () => source.postMessage({
            type: "cw:confirm-install-result", requestId: data.requestId, ok: false,
            writeOutcome: "content_not_written", message: "测试世界书已变化"
          }, origin);
        }
      });
    </script>
    ${longPreview ? '<div aria-hidden="true" style="height: 200px"></div>' : ""}`;
}

export async function runInstalledSessionCheck({ api, base, browser, observePage, check }, projectId) {
  await check("browser installed projects load after sign-out in another tab", async () => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const release = Promise.withResolvers();
    try {
      const account = await context.newPage();
      await observePage(account);
      await account.goto(base);
      await account.evaluate((token) => localStorage.setItem("cw_session_token", token), tokens.memberLogout);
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

      // During initial session hydration the embedded tab can still show the login button.
      const header = workshop.getByRole("banner");
      await header.getByRole("button", { name: /账号菜单/ }).waitFor();
      await account.getByRole("button", { name: /账号菜单/ }).click();
      const [logout] = await Promise.all([
        account.waitForResponse(
          (response) =>
            response.url() === `${base}/api/v1/sessions/current` && response.request().method() === "DELETE",
        ),
        account.getByRole("button", { name: "退出登录", exact: true }).click(),
      ]);
      assert(logout.ok(), `sign-out failed with HTTP ${logout.status()}`);
      await header.getByRole("button", { name: /^(Discord )?登录$/ }).waitFor();
      const revoked = await api("/api/v1/me", {}, tokens.memberLogout);
      const intact = await api("/api/v1/me", {}, tokens.member);
      assert(revoked.response.status === 401, "real sign-out revokes its dedicated session");
      assert(intact.response.ok, "sign-out leaves the member session used by other scenarios active");
      release.resolve();

      await installed.getByText("E2E Project", { exact: true }).waitFor();
      await loading.waitFor({ state: "hidden" });
    } finally {
      await closeContext(context);
      release.resolve();
    }
  });
}

async function canPointAt(locator) {
  return locator.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
}

async function swipePreview(page, locator, { reverse = false } = {}) {
  const box = await locator.boundingBox();
  assert(box && box.height > 40, "the dialog offers usable touch reading space");
  const client = await page.context().newCDPSession(page);
  const x = Math.round(box.x + box.width / 2);
  const y = (index) => Math.round(box.y + box.height * (0.85 - (0.7 * (reverse ? 6 - index : index)) / 6));
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y(0) }] });
    for (let index = 1; index <= 6; index += 1) {
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y(index) }] });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await client.detach();
  }
}

// Sample after native focus/viewport changes settle, not during full-page screenshots.
async function settledViewportScroll(dialog) {
  return dialog.evaluate(async () => {
    const take = () => ({
      hostTop: parent.scrollY,
      hostMax: parent.document.documentElement.scrollHeight - parent.innerHeight,
      frameTop: scrollY,
      frameMax: document.documentElement.scrollHeight - innerHeight,
    });
    const deadline = performance.now() + 5000;
    let previous = "";
    let stable = 0;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const state = take();
      const signature = JSON.stringify(state);
      stable = signature === previous ? stable + 1 : 0;
      if (stable >= 5) return state;
      previous = signature;
    }
    throw new Error("host and Workshop scroll positions did not settle");
  });
}

function assertNoScrollLeak(before, after, direction) {
  assert(
    after.hostTop === before.hostTop &&
      after.frameTop === before.frameTop &&
      after.hostMax === before.hostMax &&
      after.frameMax === before.frameMax,
    `${direction} gesture changed the host or Workshop background scroll: ${JSON.stringify({ before, after })}`,
  );
}

async function waitUntilShown(locator) {
  await locator.evaluate(async (element) => {
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      const { x, y, width, height } = element.getBoundingClientRect();
      if (element.contains(document.elementFromPoint(x + width / 2, y + height / 2))) return;
      await new Promise(requestAnimationFrame);
    }
    throw new Error(`Preview entry not reachable by scrolling: ${element.textContent}`);
  });
}

export async function runInstalledDialogScrollCheck({ api, base, browser, observePage, check, screenshot }, projectId) {
  const member = await api("/api/v1/me", {}, tokens.member);
  assert(member.response.ok, "the Tavern preview scenario starts with an active member session");
  for (const mobile of [false, true]) {
    await check(
      `browser overflow stays reachable in the ${mobile ? "touch" : "short desktop"} Tavern preview`,
      async () => {
        const viewport = mobile ? { width: 390, height: 480 } : { width: 980, height: 510 };
        const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile });
        try {
          await observePage(page);
          await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.member);
          const url = `${base}/e2e-installed-preview-host`;
          await page.route(url, (route) =>
            route.fulfill({
              contentType: "text/html; charset=utf-8",
              body: embeddedHost(base, projectId, { longPreview: true, toolbar: mobile }),
            }),
          );
          await page.goto(url);
          const workshop = page.frameLocator('iframe[title="E2E Workshop"]');
          if (mobile) {
            await workshop.getByRole("button", { name: "打开导航与筛选", exact: true }).click();
            const drawer = workshop.getByRole("dialog", { name: "工坊导航与筛选" });
            await drawer.getByRole("button", { name: "已安装", exact: true }).click();
            await workshop.getByRole("button", { name: "一键预览并修复（1）" }).click();
            const cleanup = workshop.getByRole("dialog", { name: "确认勾选并修复异常项" });
            await cleanup.waitFor();
            assert((await cleanup.getByRole("checkbox").count()) === 1, "recovery is separate");
            assert(!(await cleanup.getByRole("checkbox").isChecked()), "deletion is not preselected");
            assert(
              await cleanup.getByRole("button", { name: /确认执行/ }).isDisabled(),
              "cleanup requires an explicit choice",
            );
            await cleanup.getByRole("button", { name: "取消" }).click();
            await workshop.getByRole("button", { name: "恢复安装记录" }).click();
            const recovery = workshop.getByRole("dialog", { name: "确认修复工坊索引与本地记录" });
            await recovery.waitFor();
            assert((await recovery.getByRole("checkbox").count()) === 1, "recovery is a single action");
            await recovery.getByRole("button", { name: "取消" }).click();
            assert(
              !(await page.evaluate(() => window.installRequests.includes("cw:repair-ambiguous"))),
              "cancel cannot change records",
            );
          } else {
            await workshop.getByRole("banner").getByRole("button", { name: "已安装", exact: true }).click();
          }
          const openPreview = workshop.getByRole("button", { name: "卸载", exact: true });
          if (mobile) await openPreview.click();
          else await openPreview.press("Enter");
          const dialog = workshop.getByRole("dialog", { name: /卸载/ });
          const first = dialog.getByText("待移除的测试条目 1", { exact: true });
          const last = dialog.getByText("待移除的测试条目 14", { exact: true });
          const confirm = dialog.getByRole("button", { name: "确认卸载", exact: true });
          const heading = dialog.getByRole("heading", { name: /卸载「/ });
          await first.waitFor();
          assert(await canPointAt(confirm), "confirm stays visible before the user scrolls the preview");
          assert(!(await canPointAt(last)), "test data makes the last entry initially out of view");
          if (mobile) {
            const toolbarSpaces = await page.evaluate(() => window.toolbarSpaces);
            assert(
              toolbarSpaces.length > 0 && toolbarSpaces.every((reserved) => reserved === false),
              "embedded page tells older hosts to keep the toolbar in normal flow above the iframe",
            );
            const bounds = await dialog.boundingBox();
            assert(
              bounds && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height + 1,
              "mobile dialog stays within the iframe viewport without clipping",
            );
          }
          await screenshot(page, `install-preview-${mobile ? "touch" : "short-desktop"}-initial`);

          const body = dialog.getByRole("region", { name: "操作详情" });
          if (!mobile) {
            const bounds = await body.boundingBox();
            assert(bounds, "preview body is available to the wheel");
            await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
          }
          const before = await settledViewportScroll(dialog);
          assert(before.frameTop > 0, "the Workshop background can scroll toward its top");
          assert(before.hostTop < before.hostMax, "the host background can scroll toward its bottom");
          assert(await body.evaluate((node) => node.scrollTop === 0), "the preview starts at its top boundary");

          // An upward input at the preview boundary could leak into the Workshop
          // document, which has real upward scroll room in this synthetic host.
          if (mobile) await swipePreview(page, body, { reverse: true });
          else await page.mouse.wheel(0, -5000);
          assertNoScrollLeak(before, await settledViewportScroll(dialog), "upward");

          const atBottom = () => body.evaluate((node) => node.scrollTop + node.clientHeight >= node.scrollHeight - 1);
          if (mobile) {
            for (let index = 0; index < 12 && !(await atBottom()); index += 1) {
              await swipePreview(page, body);
            }
          } else {
            await page.mouse.wheel(0, 5000);
          }
          await waitUntilShown(last);
          const bottom = await settledViewportScroll(dialog);
          assert(await atBottom(), "a real input reaches the preview’s bottom boundary");
          assertNoScrollLeak(before, bottom, "downward");
          assert(bottom.hostTop < bottom.hostMax, "the host still has downward scroll room at the preview bottom");
          if (mobile) await swipePreview(page, body);
          else await page.mouse.wheel(0, 5000);
          assertNoScrollLeak(bottom, await settledViewportScroll(dialog), "outward at bottom");
          assert(await canPointAt(heading), "dialog title remains visible while reading the last entry");
          assert(await canPointAt(confirm), "the footer does not scroll away with preview data");
          await screenshot(page, `install-preview-${mobile ? "touch" : "short-desktop"}-scrolled`);

          if (!mobile) {
            const onDisclosure = () =>
              body.evaluate(
                (node) => node.contains(document.activeElement) && document.activeElement?.tagName === "SUMMARY",
              );
            for (let index = 0; index < 8 && !(await onDisclosure()); index += 1) {
              await page.keyboard.press("Tab");
            }
            assert(await onDisclosure(), "Tab reaches a preview disclosure from the keyboard-opened dialog");
            const disclosureOpen = await body.evaluate(() => document.activeElement?.closest("details")?.open);
            await page.keyboard.press("Enter");
            assert(
              (await body.evaluate(() => document.activeElement?.closest("details")?.open)) !== disclosureOpen,
              "Enter expands a disclosure instead of confirming uninstall",
            );
            await page.keyboard.press("Enter");
            await page.keyboard.press("Home");
            await waitUntilShown(first);
            await page.keyboard.press("End");
            await waitUntilShown(last);
          }
          if (!mobile) {
            for (const width of [767, 768, 769]) {
              await page.setViewportSize({ width, height: viewport.height });
              await waitUntilShown(confirm);
              assert(await canPointAt(heading), `the title remains visible at ${width}px`);
            }
          }
          await confirm.click({ trial: true });
          if (mobile) await dialog.getByRole("button", { name: "取消", exact: true }).click();
          else await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
          const messages = await page.evaluate(() => window.installRequests);
          assert(messages.filter((message) => message === "cw:cancel-install").length === 1, "cancel releases preview");
          assert(!messages.includes("cw:confirm-install"), "no uninstall write occurs during preview or cancel");

          await openPreview.click();
          await first.waitFor();
          const readingPosition = await body.evaluate((node) => {
            node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
            return node.scrollTop;
          });
          assert(readingPosition > 0, "the reader has scrolled into the preview");
          const currentPosition = () => body.evaluate((node) => node.scrollTop);
          await confirm.click();
          await page.waitForFunction(() => typeof window.rejectInstall === "function");
          const progress = dialog.getByRole("status", { name: "操作进度" });
          assert(await canPointAt(progress), "pending feedback stays visible with a long preview");
          assert((await currentPosition()) === readingPosition, "confirmation keeps the reader in place");
          await page.evaluate(() => window.rejectInstall());
          assert(await canPointAt(dialog.getByRole("alert")), "failure is visible without scrolling");
          assert((await currentPosition()) === readingPosition, "failure keeps the reader in place");
          const details = dialog.getByRole("button", { name: "查看详情" });
          assert(await canPointAt(details), "the failure offers a reachable link to its cause");
          await details.click();
          await waitUntilShown(dialog.getByText(/测试世界书已变化/));
        } finally {
          await closePage(page);
        }
      },
    );
  }
}

export async function runInstalledCopyCheck({ base, browser, observePage, check, screenshot }, project) {
  await check(
    "a failed challenge script can be reloaded inside the mobile host without reopening the workshop",
    async () => {
      const page = await browser.newPage({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
      try {
        await observePage(page);
        await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.member);
        await page.route(`${base}/verification-recovery`, (route) =>
          route.fulfill({ contentType: "text/html; charset=utf-8", body: embeddedHost(base, "other") }),
        );
        await page.route("**/api/v1/turnstile/config", (route) =>
          route.fulfill({ json: { enabled: true, siteKey: "local-fixture" } }),
        );
        let connected = false;
        await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", (route) =>
          connected
            ? route.fulfill({
                contentType: "application/javascript",
                body: `window.turnstile = {
                ready: document.currentScript.async || document.currentScript.defer
                  ? () => { throw new Error("Turnstile 3857: ready() requires a synchronous script"); }
                  : (callback) => callback(),
                render(container, options) {
                  const button = document.createElement("button");
                  button.textContent = "模拟安全验证";
                  button.dataset.fixture = "";
                  button.onclick = () => options.callback("local-fixture-token");
                  container.replaceChildren(button);
                  return "test-widget";
                },
                remove() { document.querySelector("button[data-fixture]")?.remove(); }
              };`,
              })
            : route.abort("failed"),
        );
        let accepted = false;
        await page.route(`**/api/v1/projects/${project.id}/preview/**`, (route) => {
          if (route.request().headers()["x-turnstile-token"] === "local-fixture-token") accepted = true;
          return accepted
            ? route.continue()
            : route.fulfill({ status: 403, json: { error: { code: "turnstile_required", message: "验证" } } });
        });
        await page.goto(`${base}/verification-recovery`);
        const site = page.frameLocator("iframe");
        await site.getByRole("button", { name: /账号菜单/ }).waitFor();
        await site
          .getByRole("region", { name: "作品目录" })
          .getByRole("button", { name: project.title, exact: true })
          .click();
        await site.getByRole("button", { name: "打开内容预览窗口" }).click();
        const challenge = site.getByRole("dialog", { name: "安全验证" });
        const retry = challenge.getByRole("button", { name: "重试", exact: true });
        await retry.waitFor();
        await screenshot(page, "turnstile-recovery-mobile");
        connected = true;
        await retry.click();
        await challenge.getByRole("button", { name: "模拟安全验证" }).click();
        await challenge.waitFor({ state: "detached" });
        await site.locator(".preview-modal").getByRole("listbox").getByRole("option").first().waitFor();
        assert(accepted, "the original preview completed through a fresh validation");
      } finally {
        await closePage(page);
      }
    },
  );

  await check("disconnecting the host dismisses the active installation challenge", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await observePage(page);
      await page.addInitScript((token) => {
        localStorage.setItem("cw_session_token", token);
        window.turnstile = { render: () => "pending", remove() {} };
      }, tokens.member);
      await page.route(`${base}/disconnect-check`, (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: embeddedHost(base, "other", { longPreview: true }),
        }),
      );
      await page.route("**/api/v1/turnstile/config", (route) =>
        route.fulfill({ json: { enabled: true, siteKey: "test" } }),
      );
      let requests = 0;
      await page.route(
        (url) => url.pathname.endsWith(`/projects/${project.id}/acquisitions`),
        (route) => {
          requests++;
          return route.fulfill({ status: 403, json: { error: { code: "turnstile_required", message: "验证" } } });
        },
      );
      await page.goto(`${base}/disconnect-check`);
      const site = page.frameLocator("iframe");
      await site.getByRole("button", { name: /账号菜单/ }).waitFor();
      await site
        .getByRole("region", { name: "作品目录" })
        .getByRole("button", { name: project.title, exact: true })
        .click();
      await site.getByRole("button", { name: /安装到角色卡/ }).click();
      const challenge = site.getByRole("dialog", { name: "安全验证" });
      await challenge.waitFor();
      const download = site.getByText("准备安装", { exact: true });
      await download.waitFor({ state: "attached" });
      await page.evaluate(() => window.disconnectHost());
      await download.waitFor({ state: "detached" });
      await challenge.waitFor({ state: "detached" });
      await screenshot(page, "install-disconnected");
      assert(requests === 1, "no new acquisition after disconnect");
      assert(!(await page.evaluate(() => window.installRequests.includes("cw:confirm-install"))), "no install write");
    } finally {
      await closePage(page);
    }
  });

  await check("updating a card-only copy requires an explicit book before previewing the whole release", async () => {
    const bookCopy = (book) => ({
      instanceId: book,
      projectId: project.id,
      version: "older",
      source: "native",
      state: "clean",
      location: { worldbook: book, character: "旅人" },
      entryCount: 2,
      regexCount: 0,
      startCount: 0,
    });
    const card = { ...bookCopy(null), instanceId: "card-copy", version: "unknown", entryCount: 0, regexCount: 1 };
    const viewport = { width: 390, height: 844 };
    const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
    try {
      await observePage(page);
      await page.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.member);
      const copies = [bookCopy("战略地图"), bookCopy("远征笔记"), card];
      await page.route(`${base}/copy-check`, (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: embeddedHost(base, project.id, { copies }),
        }),
      );
      await page.clock.install();
      await page.goto(`${base}/copy-check`);
      const site = page.frameLocator("iframe");
      await site.getByRole("button", { name: /账号菜单/ }).waitFor();
      await site
        .getByRole("region", { name: "作品目录" })
        .getByRole("button", { name: project.title, exact: true })
        .click();
      const detail = site.getByRole("dialog", { name: project.title, exact: true });
      await detail.getByRole("button", { name: "更新", exact: true }).click();
      const dialog = site.getByRole("dialog").last();
      for (const name of ["战略地图", "远征笔记"]) {
        const copy = dialog.getByRole("button", { name: new RegExp(name) });
        assert(!(await copy.innerText()).includes("旅人"), "a pure book does not offer a card destination");
      }
      await screenshot(page, "installed-copies-touch");
      const firstDownload = Promise.withResolvers();
      const acquisitionKeys = [];
      const isAcquisition = (url) => url.pathname.endsWith(`/projects/${project.id}/acquisitions`);
      await page.route(
        isAcquisition,
        async (route) => {
          acquisitionKeys.push(route.request().headers()["idempotency-key"]);
          await firstDownload.promise;
          await route.continue();
        },
        { times: 2 },
      );
      await page.route(
        "**/api/v1/downloads/**",
        (route) => route.fulfill({ status: 404, json: { error: { code: "not_found", message: "文件暂不可用" } } }),
        { times: 1 },
      );
      await dialog.getByRole("button", { name: /旅人.*正则/ }).click();
      try {
        assert(await canPointAt(dialog.getByRole("status")), "the download is visible before the manifest arrives");
      } finally {
        firstDownload.resolve();
      }
      assert(await canPointAt(dialog.getByRole("alert")), "download failure is visible without scrolling");
      assert(!(await page.evaluate(() => window.installRequests.includes("cw:preview-install"))), "no partial preview");
      await dialog.getByRole("button", { name: "重新下载" }).click();
      const book = dialog.getByRole("combobox", { name: "目标世界书" });
      assert((await book.inputValue()) === "", "no book chosen on behalf of the player");
      assert(acquisitionKeys[0] && acquisitionKeys[0] === acquisitionKeys[1], "retry reuses the acquisition key");
      assert(
        await dialog.getByRole("button", { name: "更新", exact: true }).isDisabled(),
        "explicit destination required",
      );
      await book.selectOption("冒险备忘");
      await dialog.getByRole("button", { name: "更新", exact: true }).click();
      await dialog.getByRole("region", { name: "变更预览" }).waitFor();
      const sent = await page.evaluate(() => window.lastUpdate);
      assert(sent.id === card.instanceId && sent.book === "冒险备忘", "preview addresses selected copy and book");
      assert(
        sent.files.includes("worldbook") && sent.files.includes("regex"),
        "preview still uses whole published release",
      );
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      assert(
        !(await page.evaluate(() => window.installRequests.includes("cw:confirm-install"))),
        "cancel performs no writes",
      );
      await detail.getByRole("button", { name: "下滑退出", exact: true }).click();
      await detail.waitFor({ state: "hidden" });
      await page.route(isAcquisition, async (route) => {
        acquisitionKeys.push(route.request().headers()["idempotency-key"]);
        await route.fulfill({
          status: 404,
          json: { error: { code: "not_found", message: "作品已下架", details: { publicCacheSeconds: 240 } } },
        });
      });
      await site.getByLabel(`${project.title}：更多`, { exact: true }).click();
      await site.getByRole("button", { name: "更新", exact: true }).click();
      await dialog.getByRole("button", { name: /旅人.*正则/ }).click();
      await dialog.getByRole("alert").waitFor();
      assert(acquisitionKeys[2] && acquisitionKeys[2] !== acquisitionKeys[0], "a new action gets a fresh key");
      assert(!(await dialog.getByRole("button", { name: "重新下载" }).count()), "stale versions cannot be retried");
      await dialog.getByRole("button", { name: "刷新作品信息" }).click();
      const stale = site.getByText("作品信息尚未更新，请稍后重试。", { exact: true });
      await stale.waitFor();
      await page.clock.fastForward(181_000);
      await Promise.all([
        page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/projects/${project.id}`)),
        site.getByRole("button", { name: "重新加载", exact: true }).click(),
      ]);
      await stale.waitFor();
      assert(!(await dialog.getByRole("button", { name: "更新", exact: true }).count()), "no stale update");
      assert(acquisitionKeys.length === 3, "refresh does not automatically download a different version");
    } finally {
      await closePage(page);
    }
  });
}
