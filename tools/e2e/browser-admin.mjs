import { assert, closeContext, sleep, tokens } from "./harness.mjs";

async function checkOwnerAdminTools(ctx, otherProjectId) {
  const { base, browser, observePage, screenshot, check } = ctx;

  await check("browser owner admin tools", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.owner);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const releaseProjects = Promise.withResolvers();
    let projectReads = 0;
    await page.route("**/admin/projects?*", async (route) => {
      if (++projectReads > 1) return route.continue();
      await releaseProjects.promise;
      await route.fulfill({ status: 503, json: { error: { code: "internal", message: "Unavailable" } } });
    });
    const management = page.getByRole("navigation", { name: "管理任务" });
    try {
      await page.getByRole("button", { name: "管理", exact: true }).click();
      await management.getByRole("button", { name: /站点设置/ }).click();
      await page.getByRole("button", { name: "保存站点设置", exact: true }).waitFor({ timeout: 10_000 });
    } finally {
      releaseProjects.resolve();
    }
    await screenshot(page, "admin-tools");
    await page.getByRole("button", { name: "保存站点设置", exact: true }).click();
    const [save] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/v1/site" && response.request().method() === "PUT",
      ),
      page.getByRole("button", { name: "确认执行", exact: true }).click(),
    ]);
    assert(save.ok(), `site save ${save.status()}: ${await save.text()}`);
    await page.getByRole("button", { name: "← 工具索引", exact: true }).click();
    await management.getByRole("button", { name: /成员权限/ }).click();
    await page.getByRole("heading", { name: "成员权限", exact: true }).waitFor({ state: "visible" });
    await screenshot(page, "admin-members");
    await page.getByRole("button", { name: "← 工具索引", exact: true }).click();
    await management.getByRole("button", { name: /项目索引/ }).click();
    await page.getByText(/项目索引加载失败/).waitFor();
    await page.getByRole("button", { name: "重新加载", exact: true }).click();
    const indexedProject = page.locator(".project-list .member-row").filter({ hasText: "E2E Project" });
    await indexedProject.waitFor({ state: "visible" });
    const statusBadges = await indexedProject.locator(".status span").allTextContents();
    assert(
      statusBadges[0] === "角色" && statusBadges.includes("世界与事件") && statusBadges.includes("玩法机制"),
      "admin index separates primary and included types",
    );
    await screenshot(page, "admin-project-taxonomy");
    await checkSupersededDetail(page, indexedProject, otherProjectId);

    const search = page.getByRole("textbox", { name: "搜索" });
    await search.fill("  E2E Project  ");
    await page.getByRole("button", { name: "搜索项目", exact: true }).click();
    await page.getByRole("button", { name: "搜索项目", exact: true }).waitFor();
    await search.fill("   ");
    await page.getByRole("button", { name: "← 工具索引", exact: true }).click();
    await management.getByRole("button", { name: /站点设置/ }).click();
    const [refresh] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/v1/site" && response.request().method() === "GET",
      ),
      page.getByRole("button", { name: "刷新", exact: true }).click(),
    ]);
    await page.getByRole("button", { name: "保存站点设置" }).waitFor();
    assert(refresh.ok() && projectReads === 3, "site refresh leaves project results and draft untouched");
    await page.getByRole("button", { name: "← 工具索引", exact: true }).click();
    await management.getByRole("button", { name: /项目索引/ }).click();
    assert((await search.inputValue()) === "   ", "site refresh preserves the project draft");
    await indexedProject.waitFor();
    await checkProjectWriteRecovery(page, indexedProject, search);
    await page.getByRole("button", { name: "← 工具索引", exact: true }).click();
    await management.getByRole("button", { name: /审计日志/ }).click();
    await page.getByRole("heading", { name: "审计日志", exact: true }).first().waitFor({ state: "visible" });
    await screenshot(page, "admin-audit");
    await closeContext(context);
  });
}

async function checkSupersededDetail(page, current, otherProjectId) {
  const path = `**/api/v1/projects/${otherProjectId}`;
  const release = Promise.withResolvers();
  await page.route(
    path,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    const open = (row) => row.getByRole("button", { name: "查看详情", exact: true }).click();
    await Promise.all([
      page.waitForRequest(path),
      open(page.locator(".project-list .member-row").filter({ hasText: "E2E Sort" })),
    ]);
    await open(current);
    const dialog = page.getByRole("dialog", { name: "E2E Project", exact: true });
    const note = dialog.getByRole("textbox", { name: "本版体验文字" });
    await note.fill("正在编辑第二件作品");
    const response = page.waitForResponse(path);
    release.resolve();
    const stale = await response;
    await stale.finished();
    await page.evaluate(() => new Promise((paint) => requestAnimationFrame(() => requestAnimationFrame(paint))));
    assert(
      stale.ok() && (await dialog.isVisible()) && (await note.inputValue()) === "正在编辑第二件作品",
      "a late successful lookup cannot discard the next project's note",
    );
    await note.fill("");
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  } finally {
    release.resolve();
  }
}

async function checkProjectWriteRecovery(page, row, search) {
  const list = "**/admin/projects?*";
  const searchButton = page.getByRole("button", { name: "搜索项目", exact: true });
  const action = (name) => row.getByRole("button", { name, exact: true });
  const confirm = (name) => page.getByRole("button", { name, exact: true }).click();
  await search.fill("  E2E Project  ");
  const [snapshot] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === "/api/v1/admin/projects"),
    page.getByRole("checkbox", { name: "显示已删除项目" }).check(),
  ]);
  await searchButton.waitFor();
  const data = await snapshot.json();
  const project = data.items.find((item) => item.title === "E2E Project");
  const path = `**/api/v1/projects/${project.id}`;
  // Simulate writes locally so later journeys can keep using this published fixture.
  const version = project.rowVersion + 3;
  const newer = { ...project, rowVersion: version - 1, author: { ...project.author, name: "Newer author" } };
  const writes = [];
  const releaseArchive = Promise.withResolvers();
  await page.route(`${path}/archive`, async (route) => {
    const req = route.request();
    writes.push([req.headers()["if-match"], req.postDataJSON().archived]);
    if (writes.length > 2) return route.abort();
    const first = writes.length === 1;
    if (first) await releaseArchive.promise;
    await route.fulfill({ json: { rowVersion: first ? version - 2 : version, archivedAt: new Date().toISOString() } });
  });
  // Let the newer search render before the older archive receipt.
  const searchOnce = async () => {
    const held = Promise.withResolvers();
    await page.route(list, (route) => held.resolve(route), { times: 1 });
    await Promise.all([page.waitForRequest(list), searchButton.click()]);
    return held.promise;
  };
  const newerAuthor = row.locator("small").filter({ hasText: newer.author.name });
  const early = await searchOnce();
  try {
    await action("归档").click();
    await Promise.all([page.waitForRequest(`${path}/archive`), confirm("确认执行")]);
    await early.fulfill({ json: { items: [newer] } });
    await newerAuthor.waitFor();
  } finally {
    releaseArchive.resolve();
  }
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert(
    (await action("归档").isVisible()) && (await newerAuthor.isVisible()),
    "older archive receipt cannot overwrite the newer search",
  );
  // The reverse order must still discard a search that predates the write.
  const late = await searchOnce();
  try {
    await action("归档").click();
    await confirm("确认执行");
    await action("取消归档").waitFor();
  } finally {
    await late.fulfill({ json: data });
  }
  await (await late.request().response()).finished();
  assert(
    writes.length === 2 &&
      writes.every(([match, archived], i) => match === String(project.rowVersion + 2 * i) && archived === true),
    "each archive uses the latest displayed row version exactly once",
  );
  const draft = "x".repeat(81);
  await search.fill(draft);
  let deletes = 0;
  let deletedVersion;
  await page.route(path, (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    deletes++;
    deletedVersion = route.request().headers()["if-match"];
    return route.fulfill({ status: 204 });
  });
  const reads = [];
  await page.route(list, (route) => {
    reads.push(new URL(route.request().url()).searchParams);
    if (reads.length === 1)
      return route.fulfill({ status: 503, json: { error: { code: "internal", message: "Unavailable" } } });
    return route.fulfill({
      json: { items: [{ ...project, rowVersion: version + 1, deletedAt: new Date().toISOString() }] },
    });
  });
  await action("删除").click();
  await page.getByPlaceholder(project.title, { exact: true }).fill(project.title);
  await confirm("确认删除");
  const retry = page.getByRole("button", { name: "重新加载项目列表" });
  await retry.waitFor();
  assert(deletedVersion === String(version), "late search cannot roll back the confirmed archive version");
  assert(!(await action("删除").isVisible()), "a completed delete cannot be submitted again");
  await retry.click();
  await action("恢复项目").waitFor();
  assert(
    deletes === 1 &&
      reads.length === 2 &&
      reads.every((q) => q.get("search") === project.title && q.get("includeDeleted") === "true"),
    "retry only reads the applied project filter",
  );
  assert((await search.inputValue()) === draft, "delete recovery preserves unsubmitted search text");
}

async function checkReviewRecheckSelection({ base, browser, observePage, check }) {
  await check("browser recheck only updates evidence for the selected submission", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.owner);
    const page = await context.newPage();
    await observePage(page);
    // Hold the recheck response without modifying submissions used by the later decision checks.
    const path = "**/api/v1/admin/submissions/*/recheck";
    let release = Promise.withResolvers();
    await page.route(path, async (route) => {
      await release.promise;
      await route.fulfill({ json: { ok: true, status: "queued" } });
    });
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "审核台", exact: true }).click();
    const queueAside = page.getByRole("complementary", { name: "待审核队列", exact: true });
    const queue = queueAside.getByRole("button");
    const first = queue.filter({ hasText: "E2E Pending" });
    await first.click();
    await Promise.all([
      page.waitForRequest(path),
      page
        .getByRole("dialog", { name: /^审核 · E2E Pending ·/ })
        .getByRole("button", { name: "重新检查" })
        .click(),
    ]);
    await queue.filter({ hasText: "E2E Approve" }).click();
    const task = page.getByRole("dialog", { name: /^审核 · E2E Approve ·/ });
    const approveButton = task.getByRole("button", { name: /^(人工)?批准$/ });
    const rejectButton = task.getByRole("button", { name: "拒绝", exact: true });
    const baseline = task.locator(".review-baseline");
    const original = await baseline.textContent();
    const counts = queueAside.getByText(/^已加载 \d+ \/ 待审 /);
    const beforeRecheck = await counts.textContent();
    release.resolve();
    await first.getByText(/排队中/).waitFor();
    assert(await approveButton.isEnabled(), "a different submission remains reviewable");
    assert((await baseline.textContent()) === original, "a different submission retains its comparison");

    const recheck = task.getByRole("button", { name: "重新检查" });
    // Reopen the same submission before its recheck is accepted. Its older evidence
    // request must not cover the new report with an error while allowing a decision.
    await page.clock.install();
    release = Promise.withResolvers();
    const [posted] = await Promise.all([page.waitForRequest(path), recheck.click()]);
    const detailUrl = posted.url().replace(/\/recheck$/, "");
    const evidence = Promise.withResolvers();
    const older = page.waitForResponse(detailUrl);
    await page.route(detailUrl, async (route) => {
      await evidence.promise;
      await route.continue();
    });
    await first.click();
    await page.getByRole("dialog", { name: /^审核 · E2E Pending ·/ }).waitFor();
    const second = queue.filter({ hasText: "E2E Approve" });
    await second.click();
    await page.getByRole("dialog", { name: "审核任务", exact: true }).waitFor();
    release.resolve();
    await second.getByText(/排队中/).waitFor();
    evidence.resolve();
    await (await older).finished();
    assert((await task.locator(".review-facts").count()) === 1, "the requeued submission retains frozen evidence");
    const comparison = Promise.withResolvers();
    const diffPath = "**/api/v1/admin/submissions/*/diff";
    let diffHandled = false;
    await page.route(diffPath, async (route) => {
      if (diffHandled) return route.continue();
      diffHandled = true;
      await comparison.promise;
      if (page.isClosed()) return;
      await route.continue();
    });
    // The selected item's latest server result passes, but its local precheck is still missing.
    let detailHandled = false;
    await page.route("**/api/v1/admin/submissions/*", async (route) => {
      if (detailHandled) return route.continue();
      detailHandled = true;
      const response = await route.fetch();
      if (page.isClosed()) return;
      const detail = await response.json();
      detail.submission.routeGate = "pass";
      await route.fulfill({ response, json: detail });
    });
    await baseline.waitFor({ state: "hidden" });
    assert(await approveButton.isDisabled(), "the selected recheck blocks approval");
    assert(await rejectButton.isDisabled(), "the selected recheck blocks rejection");
    assert((await counts.textContent()) === beforeRecheck, "rechecks do not remove pending submissions");

    // A late comparison must not settle a newer recheck on the same submission.
    await Promise.all([page.waitForRequest(diffPath), page.clock.fastForward(10_100)]);
    await queue
      .filter({ hasText: "E2E Approve" })
      .getByText(/排队中/)
      .waitFor({ state: "hidden" });
    assert(await recheck.isDisabled(), "a second recheck waits for the first comparison");
    assert(await rejectButton.isDisabled(), "no decision with a partial result");
    comparison.resolve();
    await baseline.waitFor();
    assert(await recheck.isEnabled(), "recheck available after the comparison settles");
    assert(await approveButton.isEnabled(), "review available after the comparison settles");
    assert((await counts.textContent()) === beforeRecheck, "poll completion does not add another pending submission");
    await approveButton.click();
    const manual = page.getByRole("dialog", { name: "确认人工批准？", exact: true });
    await manual.getByText("本地预检：缺少检查", { exact: true }).waitFor();
    await manual.getByText("服务端门禁：通过", { exact: true }).waitFor();
    assert(
      await manual.getByRole("button", { name: "确认人工批准", exact: true }).isDisabled(),
      "a passing server result does not waive the rationale required for missing local precheck",
    );
    await closeContext(context);
  });
}

async function checkAdminApproves(ctx, state) {
  const { base, browser, observePage, api, screenshot, check } = ctx;
  const { approveProjectId } = state;

  await check("browser admin approves with reason", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.owner);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "审核台", exact: true }).click();
    const queue = page.getByRole("complementary", { name: "待审核队列", exact: true }).getByRole("button");
    const actionReject = page.getByRole("button", { name: "拒绝", exact: true });
    await queue.filter({ hasText: "E2E Pending" }).click();
    await actionReject.waitFor();
    await page.getByRole("searchbox", { name: "搜索当前队列", exact: true }).fill("E2E Approve");
    await actionReject.waitFor({ state: "hidden" });
    const item = queue.filter({ hasText: "E2E Approve" }).first();
    await item.waitFor({ state: "visible", timeout: 15_000 });
    await item.focus();
    const opener = await item.elementHandle();
    await item.press("Enter");
    const task = page.getByRole("dialog", { name: /^审核 · E2E Approve ·/ });
    await task.getByRole("button", { name: "返回队列", exact: true }).waitFor({ state: "visible" });
    await task.getByRole("button", { name: "返回队列", exact: true }).click();
    await task.waitFor({ state: "hidden" });
    await page.waitForFunction((element) => element.isConnected && document.activeElement === element, opener);
    await item.press("Enter");
    await task.getByRole("button", { name: "返回队列", exact: true }).waitFor({ state: "visible" });
    const taxonomyFacts = (await task.locator(".review-facts").textContent()).replace(/\s+/g, "");
    assert(taxonomyFacts.includes("主要分类世界与事件"), "review displays the frozen primary classification");
    assert(taxonomyFacts.includes("包含类型角色、玩法机制"), "review displays frozen included types");
    assert(
      taxonomyFacts.includes("普通标签单次事件、人类、cbz"),
      "review retains full ordinary tags and stored abbreviations",
    );
    await screenshot(page, "review-detail");
    await task.getByRole("button", { name: /^(人工)?批准$/ }).click();
    const confirmation = page.getByRole("dialog", { name: /确认.*批准/ });
    await confirmation.getByText(/E2E Approve.*第 1 版/).waitFor();
    await page.locator(".review-reason textarea").fill("e2e approval reason");
    const [review] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          /\/api\/v1\/admin\/submissions\/[^/]+\/review$/.test(url.pathname) && response.request().method() === "POST"
        );
      }),
      page.getByRole("button", { name: /^确认(人工)?批准$/ }).click(),
    ]);
    assert(review.ok(), `approve ${review.status()}: ${await review.text()}`);
    await queue.filter({ hasText: "E2E Approve" }).waitFor({ state: "hidden", timeout: 10_000 });
    await task.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.id === "review-queue-search");
    let detail;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      detail = await api(`/api/v1/projects/${approveProjectId}`);
      if (detail.response.status === 200) break;
      await sleep(250);
    }
    assert(detail?.response.status === 200, `approved project public: ${detail?.response.status}`);
    await closeContext(context);
  });
}

async function checkAdminRejects(ctx, state) {
  const { base, browser, observePage, api, check } = ctx;
  const { pendingId } = state;

  await check("browser rejection requires a reason and recovers after a conflict", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.owner);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "审核台", exact: true }).click();
    const queue = page
      .getByRole("complementary", { name: "待审核队列", exact: true, includeHidden: true })
      .getByRole("button", { includeHidden: true });
    const item = queue.filter({ hasText: "E2E Pending" }).first();
    await item.waitFor({ state: "visible", timeout: 15_000 });
    await item.click();
    const task = page.getByRole("dialog", { name: /^审核 · E2E Pending ·/ });
    const rejectButton = task.getByRole("button", { name: "拒绝", exact: true });
    await rejectButton.click();
    const rejectConfirm = page.getByRole("button", { name: /^确认拒绝$/ });
    await rejectConfirm.waitFor({ state: "visible", timeout: 10_000 });
    assert(
      (await rejectConfirm.isDisabled()) && (await queue.filter({ hasText: "E2E Pending" }).count()) > 0,
      "reject without a reason keeps the submission queued",
    );
    const reason = page.getByRole("textbox", { name: /拒绝理由/ });
    await reason.fill("e2e rejection reason");
    assert(await rejectConfirm.isEnabled(), "reject reason enables confirmation");
    const confirmDiscard = page.getByRole("dialog", { name: "放弃未提交的审核理由？", exact: true });
    await reason.press("Escape");
    await confirmDiscard.getByRole("button", { name: "取消", exact: true }).click();
    await confirmDiscard.waitFor({ state: "hidden" });
    assert(
      (await reason.inputValue()) === "e2e rejection reason",
      "declining to discard keeps the rejection reason and decision open",
    );
    const decisionDialog = page.getByRole("dialog", { name: "确认拒绝这条提交？", exact: true });
    await decisionDialog.getByRole("button", { name: "取消", exact: true }).click();
    await confirmDiscard.getByRole("button", { name: "放弃并关闭", exact: true }).click();
    await confirmDiscard.waitFor({ state: "hidden" });
    await rejectConfirm.waitFor({ state: "hidden" });
    await rejectButton.click();
    assert((await reason.inputValue()) === "" && (await rejectConfirm.isDisabled()), "discard clears the reason");
    await reason.fill("e2e rejection reason");

    // Lose the first evidence reload after a conflict. A retry must not silently resubmit.
    await page.route(
      "**/api/v1/admin/submissions/*/review",
      (route) => route.fulfill({ status: 409, json: { error: { code: "conflict" } } }),
      { times: 1 },
    );
    await page.route(
      "**/api/v1/admin/submissions/*",
      (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable" } } }),
      { times: 1 },
    );
    await rejectConfirm.click();
    await page.locator(".review-detail-pane").getByRole("alert").filter({ hasText: "提交状态或版本已变化" }).waitFor();
    const retry = page.getByRole("button", { name: "重试", exact: true });
    await retry.waitFor();
    assert(
      !(await page.getByRole("button", { name: "拒绝", exact: true }).isVisible()),
      "stale evidence cannot be decided",
    );
    await retry.click();
    await rejectButton.click();
    assert(
      (await page.locator(".review-reason textarea").inputValue()) === "e2e rejection reason",
      "the same submission and decision recover the draft reason",
    );

    const [review] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          /\/api\/v1\/admin\/submissions\/[^/]+\/review$/.test(url.pathname) && response.request().method() === "POST"
        );
      }),
      rejectConfirm.click(),
    ]);
    assert(review.ok(), `reject ${review.status()}: ${await review.text()}`);
    await queue.filter({ hasText: "E2E Pending" }).waitFor({ state: "hidden", timeout: 10_000 });
    let entry;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const mine = await api("/api/v1/me/projects", {}, tokens.author);
      assert(mine.response.status === 200, `my projects ${mine.response.status}`);
      entry = JSON.parse(mine.body).items.find((item) => item.project.id === pendingId);
      if (entry?.latestSubmission?.status === "rejected") break;
      await sleep(250);
    }
    assert(entry?.latestSubmission?.status === "rejected", `rejected: ${JSON.stringify(entry?.latestSubmission)}`);
    assert((entry?.latestSubmission?.reason ?? "").includes("e2e rejection reason"), "rejection reason persisted");
    await closeContext(context);
  });
}

export async function runAdminReviewChecks(ctx, state) {
  await checkOwnerAdminTools(ctx, state.mixedProject.id);
  await checkReviewRecheckSelection(ctx);
  await checkAdminApproves(ctx, state);
  await checkAdminRejects(ctx, state);
}

export async function runPolicyGateCheck(ctx) {
  const { base, browser, observePage, check } = ctx;

  await check("browser policy gate enforces guest mode until 3-question quiz passes", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.unaccepted);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const policyDialog = page.getByRole("dialog", { name: "创意工坊使用政策与须知", exact: true });
    await policyDialog.waitFor({ state: "visible", timeout: 10_000 });
    assert(
      (await page.getByRole("button", { name: "我的项目", exact: true }).count()) === 0,
      "unaccepted user has no authenticated workspace nav",
    );
    await policyDialog.getByRole("button", { name: "暂以游客身份浏览", exact: true }).click();
    await policyDialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "立即完成确认", exact: true }).click();
    await policyDialog.waitFor({ state: "visible" });
    await policyDialog.locator('input[type="checkbox"]').check();
    await policyDialog.locator('input[name="policy-q-issue-handling"][value="contact-author"]').check();
    await policyDialog.locator('input[name="policy-q-content-liability"][value="author-responsible"]').check();
    await policyDialog.locator('input[name="policy-q-install-behavior"][value="append-and-backup"]').check();
    const [acceptedAttempt] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/me/policy-acceptance"),
      policyDialog.getByRole("button", { name: "提交并启用账号", exact: true }).click(),
    ]);
    assert(acceptedAttempt.ok(), `valid quiz accepted ${acceptedAttempt.status()}`);
    await policyDialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "我的项目", exact: true }).waitFor({ state: "visible" });
    await closeContext(context);
  });
}
