import { checkImageReplacement } from "./browser-author-cover.mjs";
import { checkMixedTokenEstimate, mixedTokenWorldbook } from "./browser-token-estimates.mjs";
import {
  checkMarkdownToolbarAndUndo,
  checkSubmissionTokenJump,
  checkUnfinishedDependencyLocate,
} from "./browser-workbench-ux.mjs";
import { assert, closeContext, sleep, tokens } from "./harness.mjs";

async function createClassifiedDraft(page) {
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  await page.locator(".workspace-projects").getByRole("button", { name: "新建项目", exact: true }).click();
  const create = page.getByRole("region", { name: "新建项目", exact: true });
  await create.waitFor({ state: "visible" });
  await create.getByRole("textbox", { name: "标题", exact: true }).fill("E2E Taxonomy Draft");
  assert(
    await create.getByRole("button", { name: "创建草稿", exact: true }).isDisabled(),
    "primary classification is mandatory",
  );
  const primary = create.getByRole("combobox", { name: "主要分类（必选）", exact: true });
  await create.getByRole("button", { name: "请选择主要分类", exact: true }).click();
  assert(
    await primary.evaluate((el) => document.activeElement === el),
    "clicking the missing primary classification prompt focuses the primary select",
  );
  await primary.selectOption("美化与优化");
  const included = create.getByRole("group", { name: "包含的其他类型（可选）", exact: true });
  await included.getByRole("checkbox", { name: "世界与事件", exact: true }).check();
  await included.getByRole("checkbox", { name: "玩法机制", exact: true }).check();
  const race = create.locator(".tag-group").filter({ has: page.getByRole("heading", { name: "种族", exact: true }) });
  await race.getByRole("button", { name: "人类", exact: true }).click();
  const input = create.getByRole("textbox", { name: "添加项目标签", exact: true });
  await input.fill("cbz,中型");
  await input.press("Enter");
  const [createdResponse] = await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/v1/projects" && response.request().method() === "POST",
    ),
    create.getByRole("button", { name: "创建草稿", exact: true }).click(),
  ]);
  assert(
    createdResponse.status() === 201,
    `browser draft create ${createdResponse.status()}: ${await createdResponse.text()}`,
  );
  const created = await createdResponse.json();
  const submitted = createdResponse.request().postDataJSON();
  assert(submitted.projectType === "美化与优化", "creation submits one primary value");
  assert(submitted.includedTypes.join("、") === "世界与事件、玩法机制", "creation submits selected included types");
  assert(
    JSON.stringify(submitted.tags) === JSON.stringify(["人类", "cbz", "中型"]),
    "creation submits preset and custom tags",
  );
  return created.project.id;
}

async function openEditorTab(editor, label) {
  await editor
    .getByRole("tab", { name: new RegExp(`^${label}`) })
    .first()
    .click();
}

async function editDraftAndSyncWorldbook(page, projectId, screenshot) {
  let editor = page.getByRole("region", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await editor.waitFor({ state: "visible", timeout: 10_000 });
  assert(
    (await editor
      .getByRole("tab", { name: /^分类与标签/ })
      .first()
      .getAttribute("aria-selected")) === "true",
    "newly created draft continues through the classification step",
  );
  await checkUnfinishedDependencyLocate(editor, openEditorTab);
  await openEditorTab(editor, "分类与标签");
  await editor
    .getByRole("group", { name: "主要分类（必选）", exact: true })
    .getByRole("radio", { name: "玩法机制", exact: true })
    .check();
  const editIncluded = editor.getByRole("group", { name: "包含的其他类型（可选）", exact: true });
  assert(
    (await editIncluded.getByRole("checkbox", { name: "玩法机制", exact: true }).count()) === 0,
    "editor also excludes the selected primary",
  );
  await editIncluded.getByRole("checkbox", { name: "角色", exact: true }).check();
  await editor.getByRole("button", { name: "移除标签 中型", exact: true }).click();
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/v1/projects/${projectId}` && response.request().method() === "PATCH",
    ),
    editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
  ]);
  assert(saved.ok(), `browser taxonomy save ${saved.status()}: ${await saved.text()}`);
  const patch = saved.request().postDataJSON();
  assert(
    patch.projectType === "玩法机制" &&
      !patch.includedTypes.includes("玩法机制") &&
      patch.includedTypes.includes("角色"),
    "edit payload maintains primary/included invariants",
  );
  assert(
    patch.tags.length === 2 && patch.tags.includes("cbz") && !patch.tags.includes("中型"),
    "edit preserves stored custom abbreviations while removing a chosen tag",
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "保存草稿" && !button.disabled,
    ),
  );
  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  await page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" }).click();
  editor = page.getByRole("region", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await editor.waitFor({ state: "visible" });
  await openEditorTab(editor, "分类与标签");
  assert(
    await editor
      .getByRole("group", { name: "主要分类（必选）", exact: true })
      .getByRole("radio", { name: "玩法机制", exact: true })
      .isChecked(),
    "saved primary survives a full reload",
  );
  assert(
    await editor.getByRole("checkbox", { name: "角色", exact: true }).isChecked(),
    "saved included type survives a full reload",
  );
  assert((await editor.locator(".tag-chip").count()) === 2, "saved ordinary tags survive a full reload");

  const review = editor.getByRole("button", { name: "核对送审", exact: true });
  await openEditorTab(editor, "基本资料");
  await checkMarkdownToolbarAndUndo(page, editor);
  await checkSubmissionTokenJump(page, editor, openEditorTab, review);
  await review.click();
  const emptyChecklist = page.getByRole("dialog", { name: "核对发版清单并送审", exact: true });
  await emptyChecklist.waitFor({ state: "visible" });
  await emptyChecklist.getByText(/还没有内容文件/).waitFor();
  assert(
    await emptyChecklist.getByRole("button", { name: "请先处理上述未完成项", exact: true }).isDisabled(),
    "an empty draft cannot start submission",
  );
  await emptyChecklist.getByRole("button", { name: "取消", exact: true }).click();
  await emptyChecklist.waitFor({ state: "hidden" });
  const savedZoom = await checkImageReplacement(page, editor);
  await openEditorTab(editor, "世界书");
  await editor.locator("#worldbook-file").setInputFiles({
    name: "e2e-book.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(mixedTokenWorldbook)),
  });
  await editor
    .getByText("[工坊][DLC][玩法机制][E2E Taxonomy Draft]测试世界书条目", { exact: true })
    .first()
    .waitFor({ state: "visible" });
  await editor.getByRole("checkbox", { name: "角色页：对照条目" }).check();
  await editor.getByText("[工坊][DLC][玩法机制][E2E Taxonomy Draft][角色页]对照条目", { exact: true }).waitFor();
  const [uploadWbRes] = await Promise.all([
    page.waitForResponse((res) => res.url().endsWith("/files/worldbook") && res.request().method() === "PUT"),
    editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
  ]);
  assert(uploadWbRes.ok(), `e2e worldbook upload ${uploadWbRes.status()}`);
  await editor
    .getByRole("region", { name: "世界书" })
    .getByText("[工坊][DLC][玩法机制][E2E Taxonomy Draft]测试世界书条目", { exact: true })
    .waitFor({ state: "visible" });

  await review.waitFor();
  await checkMixedTokenEstimate(editor);
  await openEditorTab(editor, "变量与 Token");
  const systemEstimate = (region) =>
    region.getByRole("tabpanel", { name: /^变量与 Token/ }).getByText(/系统估算.*常态\s*约\s*\d+/);
  await systemEstimate(editor).waitFor();
  const wholeNormal = (region) => region.getByRole("textbox", { name: "常态占用下限或单值", exact: true });
  await wholeNormal(editor).fill("321");
  await editor.getByText("要改为逐条微调，请先清空整包实测值。", { exact: true }).waitFor();
  assert(
    (await editor.getByRole("button", { name: "查看逐条 Token 标注", exact: true }).count()) === 0,
    "do not offer a trip to entry editing while the whole-work mode is active",
  );
  await openEditorTab(editor, "基本资料");
  await editor.getByRole("textbox", { name: "标题", exact: true }).fill("E2E 联动[新]");
  await openEditorTab(editor, "分类与标签");
  await editor
    .getByRole("group", { name: "主要分类（必选）", exact: true })
    .getByRole("radio", { name: "世界与事件", exact: true })
    .check();
  await openEditorTab(editor, "世界书");
  await editor
    .getByText("[工坊][DLC][世界与事件][E2E 联动【新】]测试世界书条目", { exact: true })
    .first()
    .waitFor({ state: "visible" });
  const [syncSaveRes] = await Promise.all([
    page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/api/v1/projects/${projectId}` && res.request().method() === "PATCH",
    ),
    editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
  ]);
  assert(
    syncSaveRes.request().postDataJSON().coverZoom === savedZoom,
    "a later title save cannot persist a cancelled crop",
  );
  assert(syncSaveRes.ok(), `e2e worldbook sync save ${syncSaveRes.status()}`);
  const wholeEstimate = syncSaveRes.request().postDataJSON().authorTokenEstimate;
  assert(
    wholeEstimate?.constant?.min === 321 && wholeEstimate.constant.max === 321 && !wholeEstimate.entries,
    "a parsed worldbook can be saved with a project-wide estimate and no entry overrides",
  );
  editor = page.getByRole("region", { name: "E2E 联动[新] · 编辑项目", exact: true });
  await editor
    .getByRole("region", { name: "世界书" })
    .getByText("[工坊][DLC][世界与事件][E2E 联动【新】]测试世界书条目", { exact: true })
    .waitFor({ state: "visible" });

  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await page.locator(".workspace-project-row").filter({ hasText: "E2E 联动[新]" }).click();
  await openEditorTab(editor, "世界书");
  assert(
    await editor.getByRole("checkbox", { name: /角色页：.*对照条目/ }).isChecked(),
    "saved character-page marker survives reopening the draft",
  );
  await openEditorTab(editor, "变量与 Token");
  await systemEstimate(editor).waitFor();
  assert((await wholeNormal(editor).inputValue()) === "321", "the whole estimate survives reopening");
  await wholeNormal(editor).fill("");
  await openEditorTab(editor, "基本资料");
  await editor.getByRole("textbox", { name: "标题", exact: true }).fill("E2E Taxonomy Draft");
  const [restoreSaveRes] = await Promise.all([
    page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/api/v1/projects/${projectId}` && res.request().method() === "PATCH",
    ),
    editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
  ]);
  assert(restoreSaveRes.ok(), `e2e worldbook restore save ${restoreSaveRes.status()}`);
  editor = page.getByRole("region", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await openEditorTab(editor, "世界书");
  await editor
    .getByRole("region", { name: "世界书" })
    .getByText("[工坊][DLC][世界与事件][E2E Taxonomy Draft]测试世界书条目", { exact: true })
    .waitFor({ state: "visible" });

  await screenshot(page, "taxonomy-authoring");

  // A staged file can reuse an existing UID, but metadata saves still target the saved book.
  await openEditorTab(editor, "变量与 Token");
  const tokenDetails = editor.locator("details").filter({ hasText: "按单个世界书条目微调" });
  if (!(await tokenDetails.evaluate((el) => el.open))) {
    await tokenDetails.locator("summary").click();
  }
  const normal = editor.getByRole("textbox", { name: /测试世界书条目 常态下限或单值$/ });
  await normal.fill("23");
  await openEditorTab(editor, "世界书");
  const buffer = Buffer.from(JSON.stringify({ entries: [{ uid: 1, comment: "替换条目", content: "另一段正文" }] }));
  await editor.locator("#worldbook-file").setInputFiles({ name: "other.json", mimeType: "application/json", buffer });
  const cancel = editor.getByRole("button", { name: "撤销 other.json" });
  await cancel.waitFor();
  await openEditorTab(editor, "变量与 Token");
  assert(
    (await editor.getByRole("textbox", { name: /常态下限或单值/ }).count()) === 0,
    "no editable estimates for an unuploaded book",
  );
  await openEditorTab(editor, "世界书");
  await cancel.click();
  await openEditorTab(editor, "变量与 Token");
  assert((await normal.inputValue()) === "23", "cancelling replacement preserves the draft annotation");
  await normal.fill("");

  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "我的订阅", exact: true }).click();
  await page.getByText("E2E Project", { exact: true }).first().waitFor({ state: "visible", timeout: 10_000 });
}

export async function runAuthoringDraftCheck(ctx) {
  const { base, browser, observePage, screenshot, check } = ctx;

  await check("browser creates and edits a classified draft", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const projectId = await createClassifiedDraft(page);
    await editDraftAndSyncWorldbook(page, projectId, screenshot);
    await closeContext(context);
  });
}

// Replay a delayed checker result without changing the approved project used by later checks.
async function checkReviewRefreshRace(page, entry) {
  const path = "**/api/v1/me/projects";
  const pending = {
    ...entry,
    project: { ...entry.project, publishedVersionId: null },
    latestSubmission: { ...entry.latestSubmission, status: "checking", checkStatus: "running" },
  };
  const checking = { json: { items: [pending] } };
  await page.reload({ waitUntil: "networkidle" });
  await page.route(path, (route) => route.fulfill(checking));
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  const row = page.locator(".workspace-project-row").filter({ hasText: "E2E Pending" });
  await row.getByText("审核中", { exact: true }).click();
  const editor = page.getByRole("region", { name: "E2E Pending · 编辑项目", exact: true });
  await editor.waitFor();
  await page.unroute(path);

  // Hold the automatic read while a newer manual refresh also returns "checking".
  // The next automatic read must still fetch the real approval.
  const release = Promise.withResolvers();
  let reads = 0;
  await page.route(path, async (route) => {
    const n = ++reads;
    if (n > 2) return route.continue();
    if (n === 1) await release.promise;
    await route.fulfill(checking);
  });
  await Promise.all([page.waitForRequest(path), editor.getByRole("button", { name: "返回我的项目" }).click()]);
  const refresh = page.getByRole("button", { name: "刷新", exact: true });
  await Promise.all([page.waitForResponse(path), refresh.click()]);
  await refresh.waitFor();
  release.resolve();
  await row.getByText("已通过", { exact: true }).waitFor();
}

export async function runAuthorReviseRejectedCheck(ctx, state) {
  const { base, browser, observePage, api, check } = ctx;
  const { pendingId } = state;

  await check("browser author revises rejected project and resubmits", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.getByText("E2E Pending", { exact: true }).first().click();
    const statusBanner = page.locator(".workspace-banner.is-danger");
    await statusBanner.waitFor({ state: "visible", timeout: 10_000 });
    const bannerText = (await statusBanner.textContent()) ?? "";
    assert(
      bannerText.includes("已被退回") && bannerText.includes("退回原因"),
      `rejected submission rendered: ${bannerText}`,
    );
    const pendingEditor = page.getByRole("region", { name: "E2E Pending · 编辑项目", exact: true });
    await openEditorTab(pendingEditor, "世界书");
    const fileInputReady = () =>
      page.waitForFunction(() => {
        const input = document.querySelector('input[type="file"][accept*=".json"]');
        return input instanceof HTMLInputElement && !input.disabled;
      });
    await fileInputReady();
    const [revisionResponse, uploadResponse] = await Promise.all([
      page.waitForResponse(
        (response) => response.url().endsWith("/versions") && response.request().method() === "POST",
      ),
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return /\/files\/worldbook$/.test(url.pathname) && response.request().method() === "PUT";
      }),
      page
        .locator('input[type="file"][accept*=".json"]')
        .first()
        .setInputFiles({
          name: "worldbook.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify({ entries: [{ uid: 2, key: ["revised"], content: "revised pending" }] })),
        })
        .then(() => page.getByRole("button", { name: "保存草稿", exact: true }).click()),
    ]);
    assert(
      revisionResponse.status() === 201,
      `successor response ${revisionResponse.status()}: ${await revisionResponse.text()}`,
    );
    assert(uploadResponse.ok(), `revision upload ${uploadResponse.status()}: ${await uploadResponse.text()}`);
    await fileInputReady();
    await page.getByRole("button", { name: "核对送审", exact: true }).click();
    const [submitResponse] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return /\/submit$/.test(url.pathname) && response.request().method() === "POST";
      }),
      page
        .getByRole("dialog", { name: "核对发版清单并送审", exact: true })
        .getByRole("button", { name: "提交审核", exact: true })
        .click(),
    ]);
    assert(submitResponse.status() === 201, `resubmit ${submitResponse.status()}: ${await submitResponse.text()}`);
    let entry;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const mine = await api("/api/v1/me/projects", {}, tokens.author);
      assert(mine.response.status === 200, `my projects ${mine.response.status}`);
      entry = JSON.parse(mine.body).items.find((item) => item.project.id === pendingId);
      if (entry?.latestSubmission?.status === "approved" && entry.latestSubmission.checkStatus === "done") break;
      await sleep(250);
    }
    assert(
      entry?.latestSubmission?.status === "approved",
      `resubmit auto-published: ${JSON.stringify(entry?.latestSubmission)}`,
    );
    assert(entry?.latestSubmission?.checkStatus === "done", "resubmit checker completed");
    await checkReviewRefreshRace(page, entry);
    await closeContext(context);
  });
}

async function checkPendingMembership(page, collectionId, deletedId, api) {
  const row = page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" });
  await row.click();
  const editor = page.getByRole("region", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await openEditorTab(editor, "合集、记录与管理");
  const membership = editor.getByRole("checkbox", { name: /E2E 系列合集/ });
  await membership.check();
  const obsolete = editor.getByRole("checkbox", { name: /E2E 临时合集/ });
  await obsolete.check();
  // Simulate the author deleting the second selection in another tab.
  const removed = await api(`/api/v1/collections/${deletedId}`, { method: "DELETE" }, tokens.author);
  assert(removed.response.ok, "second tab deleted the temporary collection");
  await openEditorTab(editor, "基本资料");
  await editor.getByRole("textbox", { name: /卡片简介/ }).fill("资料与合集分开保存");
  const [refreshed] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/me/projects")),
    editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
  ]);
  const saved = (await refreshed.json()).items.find((item) => item.project.title === "E2E Taxonomy Draft");
  assert(saved.project.summary === "资料与合集分开保存", "metadata persisted");
  assert(!saved.collectionIds.includes(collectionId), "metadata save does not write membership");
  await openEditorTab(editor, "合集、记录与管理");
  const saveMembership = editor.getByRole("button", { name: "保存合集归属", disabled: false });
  await saveMembership.waitFor();
  await obsolete.waitFor({ state: "detached" });
  await editor.getByText(/有勾选的合集已不可用/).waitFor();
  const back = editor.getByRole("button", { name: "返回我的项目" });
  const confirmLeave = page.getByRole("dialog", { name: "放弃未保存的修改？", exact: true });
  await back.click();
  await confirmLeave.getByRole("button", { name: "取消", exact: true }).click();
  await confirmLeave.waitFor({ state: "hidden" });
  assert(await membership.isChecked(), "pending membership survives refresh and stay");
  let writes = 0;
  const countWrites = (req) => {
    if (req.method() === "PUT" && req.url().endsWith("/collections")) writes++;
  };
  page.on("request", countWrites);
  await page.route("**/api/v1/me/projects", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }), {
    times: 1,
  });
  const [updated] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/collections") && r.request().method() === "PUT"),
    page.waitForResponse((r) => r.url().endsWith("/me/projects") && r.status() === 503),
    saveMembership.click(),
  ]);
  assert(updated.ok(), "membership can be saved separately");
  const submitted = updated.request().postDataJSON().collectionIds;
  assert(submitted.includes(collectionId) && !submitted.includes(deletedId), "only viable choices submitted");
  await editor.getByRole("button", { name: "保存草稿", disabled: false }).waitFor();
  assert(
    await editor.getByRole("button", { name: "保存合集归属" }).isDisabled(),
    "a confirmed membership is no longer dirty",
  );
  await back.click();
  await editor.waitFor({ state: "hidden" });
  const retry = page.getByRole("button", { name: "重新读取合集" });
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/me/collections") && r.ok()), retry.click()]);
  await retry.waitFor({ state: "hidden" });
  page.off("request", countWrites);
  assert(writes === 1, "retry reads memberships without repeating the PUT");
}

async function checkStaleCollectionSave(page, id, api) {
  const path = `/api/v1/collections/${id}`;
  const card = page.locator(".author-collection-card").filter({ hasText: "E2E 系列合集" });
  await card.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑作品合集", exact: true });
  const title = editor.getByRole("textbox", { name: /合集名称/ });
  await title.fill("E2E 本地改名");
  const winner = await api(
    path,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ description: "在另一设备修改了简介" }),
    },
    tokens.author,
  );
  assert(winner.response.ok, "another device updated the collection");
  const save = editor.getByRole("button", { name: "保存合集", exact: true });
  const [stale] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "PATCH"),
    save.click(),
  ]);
  assert(stale.status() === 412, "the stale collection edit was rejected");
  await editor.getByRole("alert").waitFor();
  const reload = editor.getByRole("button", { name: "载入最新版" });
  await reload.waitFor();
  assert(
    !(await save.count()) && (await title.inputValue()) === "E2E 本地改名",
    "conflict keeps the draft without offering a stale retry",
  );
  const confirmReload = page.getByRole("dialog", { name: "载入最新版并放弃当前修改？", exact: true });
  await reload.click();
  await confirmReload.getByRole("button", { name: "取消", exact: true }).click();
  await confirmReload.waitFor({ state: "hidden" });
  assert((await title.inputValue()) === "E2E 本地改名", "cancelled reload keeps the draft");
  await reload.click();
  await confirmReload.getByRole("button", { name: "载入最新版", exact: true }).click();
  await confirmReload.waitFor({ state: "hidden" });
  await save.waitFor();
  assert(
    (await title.inputValue()) === "E2E 系列合集" &&
      (await editor.getByRole("textbox", { name: /合集简介/ }).inputValue()) === "在另一设备修改了简介",
    "explicit discard loads the winning snapshot",
  );
  const list = "**/api/v1/me/collections";
  const release = Promise.withResolvers();
  let listHandled = false;
  await page.route(list, async (route) => {
    if (listHandled) return route.continue();
    listHandled = true;
    await release.promise;
    if (page.isClosed()) return;
    await route.continue();
  });
  try {
    const [updated] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "PATCH"),
      page.waitForRequest(list),
      save.click(),
    ]);
    assert(updated.ok(), "the refreshed collection can be saved");
    await editor.waitFor({ state: "hidden" });
    for (const name of ["编辑", "删除"]) {
      assert(await card.getByRole("button", { name, exact: true }).isDisabled(), "cannot reopen a stale collection");
    }
    // A pending list refresh must not trigger the unsaved changes prompt.
    await page.getByRole("button", { name: /命定之诗与黄昏之歌/ }).click();
    await page.getByRole("searchbox", { name: "搜索" }).waitFor();
  } finally {
    release.resolve();
  }
}

async function checkStaleCollectionOrder(ctx) {
  const { api, browser, observePage, base, check } = ctx;
  await check("collection recovery confirms order-only drafts on desktop and mobile", async () => {
    const projects = await api("/api/v1/me/projects", {}, tokens.author);
    assert(projects.response.ok, "list of author projects available");
    const members = JSON.parse(projects.body)
      .items.slice(0, 4)
      .map(({ project }) => project);
    assert(members.length === 4, "four projects for the order-only collection draft");
    const projectIds = [members[2].id, members[0].id, members[1].id, members[3].id];
    const request = (method, data) => ({
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    for (const mobile of [false, true]) {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 800 },
        isMobile: mobile,
        hasTouch: mobile,
      });
      try {
        await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
        const page = await context.newPage();
        await observePage(page);
        // Use separate collections for each path so no previous write changes the baseline.
        for (const changedOrder of [true, false]) {
          const title = `E2E 合集顺序 ${mobile ? "手机" : "桌面"} ${changedOrder ? "修改" : "未改"}`;
          const original = { title, description: "", projectIds };
          const created = await api("/api/v1/collections", request("POST", original), tokens.author);
          assert(created.response.status === 201, "collection for order fixture created");
          const path = `/api/v1/collections/${JSON.parse(created.body).id}`;
          await page.goto(`${base}/`, { waitUntil: "networkidle" });
          if (mobile) await page.getByRole("button", { name: "打开导航与筛选", exact: true }).click();
          await page.getByRole("button", { name: "我的项目", exact: true }).click();
          const card = page.locator(".author-collection-card").filter({ hasText: title });
          await card.getByRole("button", { name: "编辑", exact: true }).click();
          const editor = page.getByRole("dialog", { name: "编辑作品合集", exact: true });
          if (changedOrder) {
            const firstMember = editor
              .locator("label.collection-check-row")
              .filter({ has: page.getByText(members[2].title, { exact: true }) })
              .getByRole("checkbox");
            await firstMember.uncheck();
            await firstMember.check();
          }
          const latest = { ...original, description: "在另一设备更新的简介" };
          assert(
            (await api(path, request("PATCH", { description: latest.description }), tokens.author)).response.ok,
            "the other device saved its description",
          );
          const save = editor.getByRole("button", { name: "保存合集", exact: true });
          const submit = async () => {
            const [response] = await Promise.all([
              page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "PATCH"),
              save.click(),
            ]);
            return response;
          };
          const stale = await submit();
          const rejected = stale.request().postDataJSON();
          const draftOrder = changedOrder ? [...projectIds.slice(1), projectIds[0]] : projectIds;
          assert(
            stale.status() === 412 && JSON.stringify(rejected.projectIds) === JSON.stringify(draftOrder),
            "the stale request has the expected member order and cannot overwrite the other device",
          );
          const reload = editor.getByRole("button", { name: "载入最新版" });
          const description = editor.getByRole("textbox", { name: /合集简介/ });
          const confirmReload = page.getByRole("dialog", { name: "载入最新版并放弃当前修改？", exact: true });
          let nativeDialogs = 0;
          const onDialog = async (dialog) => {
            nativeDialogs += 1;
            await dialog.dismiss();
          };
          page.on("dialog", onDialog);
          try {
            await reload.click();
            if (changedOrder) {
              await confirmReload.waitFor();
              await confirmReload.getByText("放弃当前未保存的修改", { exact: false }).waitFor();
              await confirmReload.getByRole("button", { name: "取消", exact: true }).click();
              await confirmReload.waitFor({ state: "hidden" });
              assert((await description.inputValue()) === "", "stay keeps the order-only draft and the stale editor");
              await reload.click();
              await confirmReload.waitFor();
              await confirmReload.getByRole("button", { name: "载入最新版", exact: true }).click();
              await confirmReload.waitFor({ state: "hidden" });
            } else {
              assert((await confirmReload.count()) === 0, "untouched order recovers without a discard prompt");
            }
            assert(nativeDialogs === 0, "collection reload never triggers native browser confirm()");
            await save.waitFor();
            assert((await description.inputValue()) === latest.description, "latest description loaded explicitly");
            const current = await submit();
            const refreshed = current.request().postDataJSON();
            assert(
              current.ok() &&
                JSON.stringify(refreshed.projectIds) === JSON.stringify(projectIds) &&
                refreshed.expected.description === latest.description,
              "reload restores authoritative order before saving",
            );
            await editor.waitFor({ state: "hidden" });
          } finally {
            page.off("dialog", onDialog);
          }
        }
      } finally {
        await closeContext(context);
      }
    }
  });
}

export async function runAuthorCollectionCheck(ctx) {
  const { base, browser, observePage, check, api } = ctx;

  await check("browser author creates collection and filters catalogue via detail badge", async () => {
    const temp = await api(
      "/api/v1/collections",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "E2E 临时合集" }),
      },
      tokens.author,
    );
    assert(temp.response.status === 201, "temporary collection created");
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.getByRole("button", { name: "新建合集", exact: true }).click();
    const collectionEditor = page.getByRole("dialog", { name: "新建作品合集", exact: true });
    await collectionEditor.waitFor({ state: "visible" });
    await collectionEditor.getByRole("textbox", { name: "合集名称（必填）", exact: true }).fill("E2E 系列合集");
    await collectionEditor.getByRole("checkbox", { name: /E2E Pending/ }).check();
    await collectionEditor.getByRole("checkbox", { name: /E2E Project/ }).check();
    const confirmDismiss = page.getByRole("dialog", { name: "放弃合集修改？", exact: true });
    await page.keyboard.press("Escape");
    await confirmDismiss.getByRole("button", { name: "取消", exact: true }).click();
    await confirmDismiss.waitFor({ state: "hidden" });
    assert(await collectionEditor.isVisible(), "Escape preserves collection on stay");
    // The POST commits, but the follow-up read fails. Recovery must never replay the write.
    let creates = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/collections") creates++;
    });
    await page.route(
      "**/api/v1/me/collections",
      (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }),
      { times: 1 },
    );
    const [createdCollectionRes] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/v1/collections" && response.request().method() === "POST",
      ),
      collectionEditor.getByRole("button", { name: "保存合集", exact: true }).click(),
    ]);
    assert(createdCollectionRes.status() === 201, `create collection ${createdCollectionRes.status()}`);
    const createdCollection = await createdCollectionRes.json();
    await collectionEditor.waitFor({ state: "hidden" });
    const warning = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "重新读取合集" }) });
    await warning.waitFor();
    assert(
      await page.getByRole("button", { name: "新建合集", exact: true }).isDisabled(),
      "cannot write from a stale list",
    );
    await warning.getByRole("button").click();
    await page.locator(".author-collection-card").filter({ hasText: "E2E 系列合集" }).waitFor();
    assert(creates === 1 && !(await warning.count()), "retry refreshes the list without creating a duplicate");
    await checkPendingMembership(page, createdCollection.id, JSON.parse(temp.body).id, api);
    await checkStaleCollectionSave(page, createdCollection.id, api);

    await page.getByRole("searchbox", { name: "搜索" }).fill("E2E Pending");
    await page.getByRole("searchbox", { name: "搜索" }).press("Enter");
    await page.locator(".card", { hasText: "E2E Pending" }).first().locator(".card-title").click();
    const detail = page.getByRole("dialog", { name: "E2E Pending", exact: true });
    await detail.waitFor({ state: "visible" });
    const collectionBadge = detail
      .getByRole("region", { name: "所属合集", exact: true })
      .getByRole("button", { name: /E2E 系列合集/ });
    await collectionBadge.waitFor({ state: "visible" });
    const [collectionCatalogueRes] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/v1/projects" && url.searchParams.get("collectionId") === createdCollection.id;
      }),
      collectionBadge.click(),
    ]);
    assert(collectionCatalogueRes.ok(), "collection filter query succeeds");
    await page.getByRole("region", { name: "作品合集展示", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("searchbox", { name: "搜索" }).fill("");
    await page.waitForFunction(() => document.querySelectorAll(".card").length === 2);
    await page.getByRole("button", { name: "返回全部作品", exact: true }).click();
    await page.getByRole("region", { name: "作品合集展示", exact: true }).waitFor({ state: "hidden" });
    await closeContext(context);
  });
  await checkStaleCollectionOrder(ctx);
}

async function checkWithdrawalWithExistingDraft(page, editor) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  // Saved draft assets now run local check automatically; wait for the blocking finding to surface
  // so submitting routes to manual review instead of auto-publishing.
  await openEditorTab(editor, "核对送审");
  await editor.getByRole("button", { name: /^预计转人工 / }).waitFor();
  await button("核对送审").click();
  await button("忽略阻断，提交人工审核").click();
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/versions") && r.request().method() === "POST"),
    button("新建版本").click(),
  ]);
  const { versionId } = await created.json();
  const reuse = button("撤回并继续编辑现有草稿");
  await reuse.waitFor();
  await openEditorTab(editor, "合集、记录与管理");
  const pending = editor.locator(".submission-item").first();
  const submittedAt = await pending.getByText(/^提交于 /).textContent();
  await openEditorTab(editor, "核对送审");
  await editor.getByRole("button", { name: /^预计转人工 / }).waitFor();
  await button("核对送审").click();
  const replace = page.getByRole("dialog").filter({ has: button("忽略阻断并替换送审") });
  await replace.waitFor();
  assert(
    (await replace.textContent()).includes(submittedAt.replace(/^提交于 /, "")),
    "replacement confirmation identifies the pending submission shown in history",
  );
  await button("取消").click();
  await replace.waitFor({ state: "hidden" });
  await openEditorTab(editor, "基本资料");
  const summary = editor.getByRole("textbox", { name: /卡片简介/ });
  await summary.fill("下一版未保存的简介");
  await openEditorTab(editor, "世界书");
  await editor.locator("#worldbook-file").setInputFiles({
    name: "next-draft.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        entries: [
          { uid: 2, comment: "草稿条目", content: "正文" },
          { uid: 3, comment: "保留条目", content: "正文" },
          { uid: 4, comment: "备用条目", content: "正文" },
        ],
      }),
    ),
  });
  await editor
    .getByText(/next-draft\.json/)
    .first()
    .waitFor();
  await reuse.click();
  const [withdrawal, refreshed] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/withdraw")),
    page.waitForResponse((r) => r.url().endsWith("/me/projects")),
    button("确认撤回并修改").click(),
  ]);
  assert(withdrawal.ok() && refreshed.ok(), "previous submission withdrawn");
  await openEditorTab(editor, "合集、记录与管理");
  await editor.locator(".submission-item").first().getByText("已撤回", { exact: true }).waitFor();
  await openEditorTab(editor, "基本资料");
  assert((await summary.inputValue()) === "下一版未保存的简介", "existing draft edits survive withdrawal");
  const [savedSummary, replacement] = await Promise.all([
    page.waitForResponse(
      (r) => /\/api\/v1\/projects\/[^/]+$/.test(new URL(r.url()).pathname) && r.request().method() === "PATCH",
    ),
    page.waitForResponse((r) => r.url().endsWith("/files/worldbook") && r.request().method() === "PUT"),
    button("保存草稿").click(),
  ]);
  assert(savedSummary.ok() && replacement.ok(), "saving draft persists both metadata and pending files");
  assert(
    savedSummary.request().postDataJSON().summary === "下一版未保存的简介",
    "saving draft sends the modified summary together with pending files",
  );
  assert(replacement.url().endsWith(`/versions/${versionId}/files/worldbook`), "upload targets the existing draft");
  await openEditorTab(editor, "世界书");
  await editor.getByRole("button", { name: /^管理已保存世界书/ }).click();
  const inventory = editor.getByRole("region", { name: "当前版本已保存条目" });
  await inventory.getByRole("button", { name: /草稿条目/ }).click();
  await button("确认删除条目").click();
  const next = inventory.getByRole("button", { name: /保留条目/ }).and(page.locator(":focus"));
  await next.waitFor();
  // The page may relayout after the inventory refresh; focus must remain on the next deletion action.
  assert(
    await next.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }),
    "deleting a saved draft entry keeps the next action visible and focused",
  );
}

export async function runWithdrawAndDeleteCheck(ctx) {
  const { base, browser, observePage, api, check } = ctx;

  await check("browser withdraw-and-revise unlocks editor and danger zone requires exact title match", async () => {
    const mineRes = await api("/api/v1/me/projects", {}, tokens.author);
    const draftEntry = JSON.parse(mineRes.body).items.find((item) => item.project.title === "E2E Taxonomy Draft");
    assert(draftEntry, "E2E Taxonomy Draft exists");
    const wbBody = JSON.stringify({
      entries: [{ uid: 1, key: ["withdraw-test"], content: "<%_ var withdrawTestHold = 1; _%>" }],
    });
    const wbRes = await api(
      `/api/v1/projects/${draftEntry.project.id}/versions/${draftEntry.workingVersionId}/files/worldbook`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(wbBody)),
          "if-match": String(draftEntry.rowVersion),
        },
        body: wbBody,
      },
      tokens.author,
    );
    assert(wbRes.response.status === 200, `draft worldbook upload ${wbRes.response.status}`);
    const nextRow = JSON.parse(wbRes.body).rowVersion;
    const subRes = await api(
      `/api/v1/projects/${draftEntry.project.id}/versions/${draftEntry.workingVersionId}/submit`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": String(nextRow) },
        body: JSON.stringify({ gate: "missing", acknowledged: true }),
      },
      tokens.author,
    );
    assert(subRes.response.status === 201, `draft manual submit ${subRes.response.status}`);

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" }).click();
    const editor = page.getByRole("region", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
    const titleBox = editor.getByRole("textbox", { name: "标题", exact: true });
    await editor.waitFor({ state: "visible" });
    assert(await titleBox.isDisabled(), "editor is frozen while submission is pending review");
    await editor.getByRole("button", { name: "撤回审核并继续修改", exact: true }).click();
    const [withdrawRes, versionRes] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/withdraw")),
      page.waitForResponse(
        (response) => response.url().endsWith("/versions") && response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "确认撤回并修改", exact: true }).click(),
    ]);
    assert(withdrawRes.ok() && versionRes.status() === 201, "withdraw-and-revise withdraws and opens successor");
    const titleHandle = await titleBox.elementHandle();
    await page.waitForFunction((el) => el instanceof HTMLInputElement && !el.disabled, titleHandle);
    await checkWithdrawalWithExistingDraft(page, editor);

    await openEditorTab(editor, "合集、记录与管理");
    await editor.locator("summary", { hasText: "项目可见性与危险操作" }).click();
    await editor.getByRole("button", { name: "删除项目…", exact: true }).click();
    const confirmDeleteBtn = page.getByRole("button", { name: "确认永久删除", exact: true });
    await confirmDeleteBtn.waitFor({ state: "visible" });
    assert(await confirmDeleteBtn.isDisabled(), "delete button disabled before typing project title");
    const confirmInput = page.getByRole("textbox", { name: /请输入 E2E Taxonomy Draft 以确认删除/ });
    await confirmInput.fill("wrong title");
    assert(await confirmDeleteBtn.isDisabled(), "delete button stays disabled on wrong title");
    await confirmInput.fill("E2E Taxonomy Draft");
    assert(await confirmDeleteBtn.isEnabled(), "exact title match enables permanent delete");
    const [deleteRes] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api/v1/projects/${draftEntry.project.id}` &&
          response.request().method() === "DELETE",
      ),
      confirmDeleteBtn.click(),
    ]);
    assert(deleteRes.status() === 204, `delete project ${deleteRes.status()}`);
    await editor.waitFor({ state: "hidden" });
    assert(
      (await page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" }).count()) === 0,
      "deleted project removed from author workspace",
    );
    await closeContext(context);
  });
}
