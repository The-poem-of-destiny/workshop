import { randomUUID } from "node:crypto";
import { assert, sleep, taxonomyTags, tokens } from "./harness.mjs";

async function createClassifiedDraft(page) {
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  await page.locator(".workspace-projects").getByRole("button", { name: "新建项目", exact: true }).click();
  const create = page.locator(".workspace-create");
  await create.waitFor({ state: "visible" });
  await create.getByRole("textbox", { name: "标题", exact: true }).fill("E2E Taxonomy Draft");
  assert(
    await create.getByRole("button", { name: "创建草稿", exact: true }).isDisabled(),
    "primary classification is mandatory",
  );
  const primary = create.getByRole("combobox", { name: "主要分类（必选）", exact: true });
  assert(
    JSON.stringify(
      await primary.locator("option").evaluateAll((options) => options.map((option) => option.value).filter(Boolean)),
    ) === JSON.stringify(["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"]),
    "creation offers exactly the six approved primary types",
  );
  await primary.selectOption("开局设定");
  const tags = create.getByText("作品标签", { exact: true });
  await tags.click();
  assert(
    (await create.locator(".tag-group summary").first().textContent()).startsWith("开局要素"),
    "开局设定 primary surfaces 开局要素 tag group first",
  );
  await primary.selectOption("角色");
  await create
    .locator("summary")
    .filter({ hasText: /^包含的其他类型/ })
    .click();
  const included = create.getByRole("group", { name: "包含的其他类型（可选）", exact: true });
  assert(
    (await included.getByRole("checkbox", { name: "系统核心", exact: true }).count()) === 0,
    "core is never an included type",
  );
  assert(
    (await included.getByRole("checkbox", { name: "角色", exact: true }).count()) === 0,
    "primary is not offered as an included type",
  );
  await included.getByRole("checkbox", { name: "玩法机制", exact: true }).check();
  await included.getByRole("checkbox", { name: "世界与事件", exact: true }).check();
  await primary.selectOption("玩法机制");
  assert(
    (await included.getByRole("checkbox", { name: "玩法机制", exact: true }).count()) === 0,
    "changing primary removes its duplicate inclusion",
  );
  await primary.selectOption("美化与优化");
  assert(
    !(await included.getByRole("checkbox", { name: "玩法机制", exact: true }).isChecked()),
    "cleaned inclusion does not return after another primary change",
  );
  assert(
    await included.getByRole("checkbox", { name: "世界与事件", exact: true }).isChecked(),
    "unrelated included choices survive primary changes",
  );
  await included.getByRole("checkbox", { name: "玩法机制", exact: true }).check();
  assert(
    (await create.locator(".tag-group summary").first().textContent()).startsWith("优化方向"),
    "chosen primary's tag groups are first",
  );
  assert(
    (await create.locator(".tag-group summary").allTextContents()).some((label) => label.startsWith("核心风格")),
    "other primary groups remain reachable",
  );
  for (const obsolete of ["cbz", "hnh", "1011", "轻型", "中型", "大型"]) {
    assert(
      (await create.locator(".tag-options").getByRole("button", { name: obsolete, exact: true }).count()) === 0,
      `${obsolete} is not a preset shortcut`,
    );
  }
  const race = create.locator(".tag-group").filter({ has: page.locator("summary", { hasText: /^种族/ }) });
  await race.locator("summary").focus();
  await page.keyboard.press("Enter");
  await race.getByRole("button", { name: "人类", exact: true }).click();
  const input = create.getByRole("textbox", { name: "添加项目标签", exact: true });
  await input.fill([...taxonomyTags, "e2e-overflow"].join(","));
  await input.press("Enter");
  assert((await create.locator(".tag-chip").count()) === 20, "preset and custom tags share a twenty-tag form budget");
  await create.getByRole("alert").filter({ hasText: "标签最多 20 个" }).waitFor();
  await tags.click();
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
  assert(
    submitted.includedTypes.join("、") === "世界与事件、玩法机制",
    "creation submits separate included types after cleanup",
  );
  assert(
    JSON.stringify(submitted.tags) === JSON.stringify(taxonomyTags),
    "creation preserves twenty tags including manually entered legacy abbreviations",
  );
  assert(
    !("extensionType" in submitted) && !("displayTags" in submitted) && !("facets" in submitted),
    "creation sends no obsolete taxonomy semantics",
  );
  return created.project.id;
}

async function checkImageReplacement(page, editor) {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8ywACLGCSAQANEQED1LYyQAAAAABJRU5ErkJggg==",
    "base64",
  );
  for (const [id, upload] of [
    ["cover-file", "上传封面"],
    ["gallery-file-0", "上传展示图 1"],
  ]) {
    const input = editor.locator(`#${id}`);
    const picker = editor.locator(".image-picker").filter({ has: page.locator(`#${id}`) });
    const button = picker.getByRole("button", { name: upload, exact: true });
    await input.setInputFiles({ name: "first.png", mimeType: "image/png", buffer: png });
    await picker.getByText(/first\.png/).waitFor();
    assert(await button.isEnabled(), `${id}: a valid image can be uploaded`);
    await input.setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
    await picker.getByRole("alert").waitFor();
    assert(await button.isDisabled(), `${id}: rejected replacement must not leave the previous image uploadable`);
    assert((await picker.getByText(/first\.png/).count()) === 0, `${id}: stale preview was removed`);
  }
}

async function editDraftAndSyncWorldbook(page, projectId, screenshot) {
  let editor = page.getByRole("dialog", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await editor.waitFor({ state: "visible", timeout: 10_000 });
  await editor.getByRole("combobox", { name: "主要分类（必选）", exact: true }).selectOption("玩法机制");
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
    editor.getByRole("button", { name: "保存草稿资料", exact: true }).click(),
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
    patch.tags.length === 19 && patch.tags.includes("cbz") && !patch.tags.includes("中型"),
    "edit preserves stored custom abbreviations while removing a chosen tag",
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "保存草稿资料" && !button.disabled,
    ),
  );
  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  await page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" }).click();
  editor = page.getByRole("dialog", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await editor.waitFor({ state: "visible" });
  assert(
    (await editor.getByRole("combobox", { name: "主要分类（必选）", exact: true }).inputValue()) === "玩法机制",
    "saved primary survives a full reload",
  );
  assert(
    await editor.getByRole("checkbox", { name: "角色", exact: true }).isChecked(),
    "saved included type survives a full reload",
  );
  assert((await editor.locator(".tag-chip").count()) === 19, "saved ordinary tags survive a full reload");

  const review = editor.getByRole("button", { name: "核对送审", exact: true });
  await editor.getByRole("button", { name: "选择内容文件", exact: true }).waitFor();
  assert((await review.count()) === 0, "an empty draft cannot start submission");
  await checkImageReplacement(page, editor);
  await editor.locator("#worldbook-file").setInputFiles({
    name: "e2e-book.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ entries: [{ uid: 1, comment: "测试世界书条目", content: "正文" }] }), "utf8"),
  });
  await editor
    .getByText("[工坊][DLC][玩法机制][E2E Taxonomy Draft]测试世界书条目")
    .first()
    .waitFor({ state: "visible" });
  assert((await review.count()) === 0, "a selected local file is not saved content");
  const [uploadWbRes] = await Promise.all([
    page.waitForResponse((res) => res.url().endsWith("/files/worldbook") && res.request().method() === "PUT"),
    editor.getByRole("button", { name: "上传世界书", exact: true }).click(),
  ]);
  assert(uploadWbRes.ok(), `e2e worldbook upload ${uploadWbRes.status()}`);
  await editor
    .locator(".saved-entries-panel")
    .getByText("[工坊][DLC][玩法机制][E2E Taxonomy Draft]测试世界书条目")
    .waitFor({ state: "visible" });

  await review.waitFor();

  await editor.getByRole("textbox", { name: "标题", exact: true }).fill("E2E 联动[新]");
  await editor.getByRole("combobox", { name: "主要分类（必选）", exact: true }).selectOption("世界与事件");
  await editor.getByText("[工坊][DLC][世界与事件][E2E 联动【新】]测试世界书条目").first().waitFor({ state: "visible" });
  const [syncSaveRes] = await Promise.all([
    page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/api/v1/projects/${projectId}` && res.request().method() === "PATCH",
    ),
    editor.getByRole("button", { name: "保存草稿资料", exact: true }).click(),
  ]);
  assert(syncSaveRes.ok(), `e2e worldbook sync save ${syncSaveRes.status()}`);
  editor = page.getByRole("dialog", { name: "E2E 联动[新] · 编辑项目", exact: true });
  await editor
    .locator(".saved-entries-panel")
    .getByText("[工坊][DLC][世界与事件][E2E 联动【新】]测试世界书条目")
    .waitFor({ state: "visible" });

  await editor.getByRole("textbox", { name: "标题", exact: true }).fill("E2E Taxonomy Draft");
  const [restoreSaveRes] = await Promise.all([
    page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/api/v1/projects/${projectId}` && res.request().method() === "PATCH",
    ),
    editor.getByRole("button", { name: "保存草稿资料", exact: true }).click(),
  ]);
  assert(restoreSaveRes.ok(), `e2e worldbook restore save ${restoreSaveRes.status()}`);
  editor = page.getByRole("dialog", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  await editor
    .locator(".saved-entries-panel")
    .getByText("[工坊][DLC][世界与事件][E2E Taxonomy Draft]测试世界书条目")
    .waitFor({ state: "visible" });

  await screenshot(page, "taxonomy-authoring");

  // A staged file can reuse an existing UID, but metadata saves still target the saved book.
  const normal = editor.getByRole("textbox", { name: /常态下限或单值/ });
  await normal.fill("23");
  const buffer = Buffer.from(JSON.stringify({ entries: [{ uid: 1, comment: "替换条目", content: "另一段正文" }] }));
  await editor.locator("#worldbook-file").setInputFiles({ name: "other.json", mimeType: "application/json", buffer });
  const cancel = editor.getByRole("button", { name: "清除 other.json" });
  await cancel.waitFor();
  assert((await normal.count()) === 0, "a staged book must not accept annotations against the saved book");
  await cancel.click();
  assert((await normal.inputValue()) === "23", "cancelling replacement preserves the draft annotation");
  await normal.fill("");

  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "我的订阅", exact: true }).click();
  await page.getByText("E2E Project", { exact: true }).first().waitFor({ state: "visible", timeout: 10_000 });
}

export async function runAuthoringDraftCheck(ctx) {
  const { base, browser, observePage, screenshot, check } = ctx;

  await check("browser creates and edits a fully classified twenty-tag draft", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const projectId = await createClassifiedDraft(page);
    await editDraftAndSyncWorldbook(page, projectId, screenshot);
    await context.close();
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
  const row = page.getByRole("button", { name: /E2E Pending/ });
  await row.getByText("审核中", { exact: true }).click();
  const editor = page.getByRole("dialog", { name: "E2E Pending · 编辑项目", exact: true });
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
    await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.author);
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
    const [revisionResponse] = await Promise.all([
      page.waitForResponse(
        (response) => response.url().endsWith("/versions") && response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "新建版本" }).click(),
    ]);
    assert(
      revisionResponse.status() === 201,
      `successor response ${revisionResponse.status()}: ${await revisionResponse.text()}`,
    );
    const fileInputReady = () =>
      page.waitForFunction(() => {
        const input = document.querySelector('input[type="file"][accept*=".json"]');
        return input instanceof HTMLInputElement && !input.disabled;
      });
    await fileInputReady();
    const [uploadResponse] = await Promise.all([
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
        .then(() => page.getByRole("button", { name: "上传世界书", exact: true }).click()),
    ]);
    assert(uploadResponse.ok(), `revision upload ${uploadResponse.status()}: ${await uploadResponse.text()}`);
    await fileInputReady();
    await page.getByRole("button", { name: "核对送审", exact: true }).click();
    const [submitResponse] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return /\/submit$/.test(url.pathname) && response.request().method() === "POST";
      }),
      page
        .getByRole("dialog", { name: "确认提交审核", exact: true })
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
    await context.close();
  });
}

async function checkPendingMembership(page, collectionId, deletedId, api) {
  const row = page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" });
  await row.click();
  const editor = page.getByRole("dialog", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
  const membership = editor.getByRole("checkbox", { name: /E2E 系列合集/ });
  await membership.check();
  const obsolete = editor.getByRole("checkbox", { name: /E2E 临时合集/ });
  await obsolete.check();
  // Simulate the author deleting the second selection in another tab.
  const removed = await api(`/api/v1/collections/${deletedId}`, { method: "DELETE" }, tokens.author);
  assert(removed.response.ok, "second tab deleted the temporary collection");
  await editor.getByRole("textbox", { name: /卡片简介/ }).fill("资料与合集分开保存");
  const [refreshed] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/me/projects")),
    editor.getByRole("button", { name: "保存草稿资料", exact: true }).click(),
  ]);
  const saved = (await refreshed.json()).items.find((item) => item.project.title === "E2E Taxonomy Draft");
  assert(saved.project.summary === "资料与合集分开保存", "metadata persisted");
  assert(!saved.collectionIds.includes(collectionId), "metadata save does not write membership");
  const saveMembership = editor.getByRole("button", { name: "保存合集归属", disabled: false });
  await saveMembership.waitFor();
  await obsolete.waitFor({ state: "detached" });
  await editor.getByText(/有勾选的合集已不可用/).waitFor();
  const back = editor.getByRole("button", { name: "返回我的项目" });
  const [dialog] = await Promise.all([
    page.waitForEvent("dialog").then(async (prompt) => {
      await prompt.dismiss();
      return prompt;
    }),
    back.click(),
  ]);
  assert(dialog.type() === "confirm" && (await membership.isChecked()), "pending membership survives refresh and stay");
  const [updated] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/collections") && r.request().method() === "PUT"),
    saveMembership.click(),
  ]);
  assert(updated.ok(), "membership can be saved separately");
  const submitted = updated.request().postDataJSON().collectionIds;
  assert(submitted.includes(collectionId) && !submitted.includes(deletedId), "only viable choices submitted");
  await editor.getByRole("button", { name: "保存草稿资料", disabled: false }).waitFor();
  await back.click();
  await editor.waitFor({ state: "hidden" });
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
  await Promise.all([page.waitForEvent("dialog").then((d) => d.dismiss()), reload.click()]);
  assert((await title.inputValue()) === "E2E 本地改名", "cancelled reload keeps the draft");
  await Promise.all([page.waitForEvent("dialog").then((d) => d.accept()), reload.click()]);
  await save.waitFor();
  assert(
    (await title.inputValue()) === "E2E 系列合集" &&
      (await editor.getByRole("textbox", { name: /合集简介/ }).inputValue()) === "在另一设备修改了简介",
    "explicit discard loads the winning snapshot",
  );
  const [updated] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "PATCH"),
    save.click(),
  ]);
  assert(updated.ok(), "the refreshed collection can be saved");
  await editor.waitFor({ state: "hidden" });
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
        await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.author);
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
          const prompts = [];
          let accept = false;
          const onDialog = async (dialog) => {
            prompts.push(dialog.message());
            if (accept) await dialog.accept();
            else await dialog.dismiss();
          };
          page.on("dialog", onDialog);
          try {
            await reload.click();
            if (changedOrder) {
              assert(
                prompts.length === 1 &&
                  prompts[0].includes("放弃当前未保存的修改") &&
                  (await description.inputValue()) === "",
                "stay keeps the order-only draft and the stale editor",
              );
              accept = true;
              await reload.click();
              assert(prompts.length === 2, "unchanged form fields do not mask a preserved order-only draft");
            } else {
              assert(prompts.length === 0, "untouched order recovers without a discard prompt");
            }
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
        await context.close();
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
    await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.author);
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
    const [dismissal] = await Promise.all([
      page.waitForEvent("dialog").then(async (prompt) => {
        await prompt.dismiss();
        return prompt;
      }),
      page.keyboard.press("Escape"),
    ]);
    assert(
      dismissal.type() === "confirm" && (await collectionEditor.isVisible()),
      "Escape preserves collection on stay",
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
    await page.locator(".author-collection-card").filter({ hasText: "E2E 系列合集" }).waitFor();
    await checkPendingMembership(page, createdCollection.id, JSON.parse(temp.body).id, api);
    await checkStaleCollectionSave(page, createdCollection.id, api);

    await page.getByRole("button", { name: /命定之诗与黄昏之歌/ }).click();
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
    await context.close();
  });
  await checkStaleCollectionOrder(ctx);
}

async function checkWithdrawalWithExistingDraft(page, editor) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  // Submit the saved successor without a new local check so it remains in manual review.
  await button("核对送审").click();
  await button("提交审核").click();
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/versions") && r.request().method() === "POST"),
    button("新建版本").click(),
  ]);
  const { versionId } = await created.json();
  const reuse = button("撤回并继续编辑现有草稿");
  await reuse.waitFor();
  const pending = editor.locator(".submission-item").first();
  const submittedAt = await pending.getByText(/^提交于 /).textContent();
  await button("核对送审").click();
  const replace = page.getByRole("dialog").filter({ has: button("替换并送审") });
  await replace.waitFor();
  assert(
    (await replace.textContent()).includes(submittedAt.replace(/^提交于 /, "")),
    "replacement confirmation identifies the pending submission shown in history",
  );
  await button("取消").click();
  await replace.waitFor({ state: "hidden" });
  const summary = editor.getByRole("textbox", { name: /卡片简介/ });
  await summary.fill("下一版未保存的简介");
  await editor.locator("#worldbook-file").setInputFiles({
    name: "next-draft.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        entries: [
          { uid: 2, comment: "草稿条目", content: "正文" },
          { uid: 3, comment: "保留条目", content: "正文" },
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
  await editor.locator(".submission-item").first().getByText("已撤回", { exact: true }).waitFor();
  assert((await summary.inputValue()) === "下一版未保存的简介", "existing draft edits survive withdrawal");
  await button("保存草稿资料").click();
  const [replacement] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/files/worldbook") && r.request().method() === "PUT"),
    button("上传世界书").click(),
  ]);
  assert(replacement.ok(), "the pending file can still be uploaded without reselecting it");
  assert(replacement.url().endsWith(`/versions/${versionId}/files/worldbook`), "upload targets the existing draft");
  const inventory = editor.getByRole("region", { name: "当前版本已保存条目" });
  await inventory.getByRole("button", { name: /草稿条目/ }).click();
  await button("确认删除条目").click();
  const next = inventory.getByRole("button", { name: /保留条目/ });
  await next.and(page.locator(":focus")).waitFor();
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
    const wbBody = JSON.stringify({ entries: [{ uid: 1, key: ["withdraw-test"], content: "withdraw" }] });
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
    await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" }).click();
    const editor = page.getByRole("dialog", { name: "E2E Taxonomy Draft · 编辑项目", exact: true });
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
    await context.close();
  });
}

export async function runStartPackCheck(ctx) {
  const { base, browser, observePage, api, check } = ctx;

  await check("browser authors, previews, auto-publishes, and acquires a start-pack 开局设定 project", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.author);
    const page = await context.newPage();
    await observePage(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.locator(".workspace-projects").getByRole("button", { name: "新建项目", exact: true }).click();
    const create = page.locator(".workspace-create");
    await create.waitFor({ state: "visible" });
    await create.getByRole("textbox", { name: "标题", exact: true }).fill("E2E 开局骑士团");
    await create.getByRole("combobox", { name: "主要分类（必选）", exact: true }).selectOption("开局设定");
    await create.getByText("作品标签", { exact: true }).click();
    const startTagGroup = create
      .locator(".tag-group")
      .filter({ has: page.locator("summary", { hasText: /^开局要素/ }) });
    await startTagGroup.locator("summary").click();
    await startTagGroup.getByRole("button", { name: "开局剧本", exact: true }).click();
    await startTagGroup.getByRole("button", { name: "初始装备与道具", exact: true }).click();
    const [createRes] = await Promise.all([
      page.waitForResponse(
        (res) => new URL(res.url()).pathname === "/api/v1/projects" && res.request().method() === "POST",
      ),
      create.getByRole("button", { name: "创建草稿", exact: true }).click(),
    ]);
    assert(createRes.status() === 201, `start project create ${createRes.status()}`);
    const createdStart = await createRes.json();
    const startProjId = createdStart.project.id;

    const editor = page.getByRole("dialog", { name: "E2E 开局骑士团 · 编辑项目", exact: true });
    await editor.waitFor({ state: "visible" });

    const rawStartJson = JSON.stringify({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "raw-author-pack",
      name: "边境骑士团",
      officialContentVersion: "1.0.0",
      contents: [
        {
          id: "eq-1",
          category: "武装",
          content: {
            source: "inline",
            kind: "equipment",
            data: {
              name: "制式长剑",
              type: "单手剑",
              tag: ["金属"],
              rarity: "uncommon",
              effect: { 锋利: "造成稳定挥砍伤害" },
              description: "边境巡逻队标配长剑。",
              position: "主手",
            },
          },
        },
      ],
      openings: [
        {
          id: "op-1",
          name: "雪夜哨站",
          text: { value: "寒风掠过北境哨站。", mode: "required" },
          character: { race: { value: "人类", mode: "recommended" } },
          selections: [],
        },
      ],
    });

    await editor.locator("#start-file").setInputFiles({
      name: "start-pack.json",
      mimeType: "application/json",
      buffer: Buffer.from(rawStartJson, "utf8"),
    });

    await editor.getByText("[工坊] 边境骑士团 · 开局：雪夜哨站").waitFor({ state: "visible" });
    await editor.getByText("[工坊] 边境骑士团 · 装备：制式长剑").waitFor({ state: "visible" });

    const [uploadStartRes] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/files/start") && res.request().method() === "PUT"),
      editor.getByRole("button", { name: "上传开局设定", exact: true }).click(),
    ]);
    assert(uploadStartRes.status() === 200, `start upload ${uploadStartRes.status()}`);
    await editor.getByText("已上传到当前版本。").waitFor({ state: "visible" });

    await editor.getByRole("button", { name: "核对送审", exact: true }).click();
    const [submitStartRes] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/submit") && res.request().method() === "POST"),
      page.getByRole("button", { name: "提交审核", exact: true }).click(),
    ]);
    assert(submitStartRes.status() === 201, `start submit ${submitStartRes.status()}`);

    let myStartEntry;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const mineRes = await api("/api/v1/me/projects", {}, tokens.author);
      myStartEntry = JSON.parse(mineRes.body).items.find((i) => i.project.id === startProjId);
      if (myStartEntry?.project?.publishedVersionId) break;
      await sleep(250);
    }
    assert(Boolean(myStartEntry?.project?.publishedVersionId), "start-pack project auto-published");

    await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    const receipt = page.getByRole("button", { name: /E2E 开局骑士团/ }).filter({ hasText: "已通过" });
    await receipt.getByText("未公开", { exact: true }).waitFor();
    assert(!(await receipt.textContent())?.includes("草稿"), "approved private project is not an editable draft");
    assert(myStartEntry.project.visibility === "private", "approval must not opt the author into public display");

    await receipt.click();
    const publish = editor.getByRole("status").getByRole("button", { name: "公开展示", exact: true });
    await publish.click();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    const mine = await api("/api/v1/me/projects", {}, tokens.author);
    const cancelled = JSON.parse(mine.body).items.find((item) => item.project.id === startProjId);
    assert(cancelled?.project.visibility === "private", "cancelling publication keeps the approved project private");
    await publish.click();
    const [visRes] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith(`/projects/${startProjId}/visibility`) && res.request().method() === "PATCH",
      ),
      page.getByRole("button", { name: "确认公开", exact: true }).click(),
    ]);
    assert(visRes.status() === 200, `start visibility ${visRes.status()}`);
    await editor.getByRole("button", { name: "预览公开页", exact: true }).waitFor();
    assert(!(await publish.count()), "the public version does not offer publication again");
    await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
    await editor.waitFor({ state: "hidden" });

    const nav = page.getByRole("navigation", { name: "个人导航" });
    await nav.getByRole("button", { name: "浏览工坊", exact: true }).click();
    const sidebar = page.getByRole("complementary", { name: "工坊导航与筛选" });
    await sidebar.getByRole("button", { name: "开局设定", exact: true }).click();
    const startCard = page.locator(".card").filter({ hasText: "E2E 开局骑士团" });
    await startCard.waitFor({ state: "visible" });
    assert((await startCard.textContent()).includes("开局 2"), "card displays 开局 2 count");
    await startCard.getByRole("button", { name: "E2E 开局骑士团", exact: true }).click();
    const detailDialog = page.locator(".detail");
    await detailDialog.waitFor({ state: "visible" });
    await detailDialog.getByRole("button", { name: "打开内容预览窗口", exact: true }).click();
    const startPreviewModal = page.locator(".preview-modal");
    await startPreviewModal.waitFor({ state: "visible" });
    await startPreviewModal.getByText("[工坊] 边境骑士团 · 开局：雪夜哨站").first().waitFor({ state: "visible" });
    await startPreviewModal.getByRole("button", { name: /行为配置/ }).click();
    assert(
      (await startPreviewModal.locator(".reader-behavior").textContent()).includes("[工坊] 边境骑士团"),
      "player preview behavior displays [工坊] pack name",
    );

    const dlRes = await api(
      `/api/v1/projects/${startProjId}/downloads`,
      { method: "POST", headers: { "Idempotency-Key": randomUUID() } },
      tokens.member,
    );
    assert(dlRes.response.status === 201, `start download issue ${dlRes.response.status}`);
    const startUrl = JSON.parse(dlRes.body).files.find((f) => f.kind === "start")?.url;
    assert(Boolean(startUrl), "downloads includes start file");
    const downloadedPack = JSON.parse((await api(startUrl, {}, tokens.member)).body);
    assert(
      downloadedPack.id === `cw:${startProjId}` && downloadedPack.name === "[工坊] 边境骑士团",
      "downloaded start pack has normalized cw:<projectId> and [工坊] name",
    );
    await checkStaleVisibility({ page, editor, api, base, id: startProjId });
    await context.close();
  });
}

async function checkStaleVisibility({ page, editor, api, base, id }) {
  const root = `/api/v1/projects/${id}`;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const visibilityWrite = () =>
    page.waitForResponse((res) => res.url().endsWith(`${root}/visibility`) && res.request().method() === "PATCH");
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await button("我的项目").click();
  await page.getByRole("button", { name: /E2E 开局骑士团/ }).click();
  const danger = editor.locator("summary", { hasText: "项目可见性与危险操作" });
  await danger.click();
  await button("设为仅自己可见").click();
  const [hidden] = await Promise.all([visibilityWrite(), button("确认隐藏").click()]);
  assert(hidden.ok(), "approved version can be hidden again");
  const publish = editor.getByRole("status").getByRole("button", { name: "公开展示", exact: true });
  await publish.click();

  // Another author window creates a draft while this confirmation is open.
  const changed = await api(
    `${root}/versions`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String((await hidden.json()).rowVersion) },
      body: JSON.stringify({ title: "E2E 开局骑士团" }),
    },
    tokens.author,
  );
  assert(changed.response.status === 201, "another window created the next working version");
  let writes = 0;
  page.on("request", (request) => {
    if (request.url().endsWith(`${root}/visibility`) && request.method() === "PATCH") writes++;
  });
  const [rejected] = await Promise.all([visibilityWrite(), button("确认公开").click()]);
  assert(rejected.status() === 412, "the stale confirmation must not publish");
  const alert = page.getByRole("dialog").getByRole("alert");
  await alert.waitFor();
  assert(await alert.evaluate((el) => el === document.activeElement), "the active modal focuses the conflict");
  assert(!(await button("确认公开").count()), "no stale retry is available");
  await button("刷新项目").click();
  await editor.getByText("草稿", { exact: true }).waitFor();
  assert(!(await publish.count()) && writes === 1, "refresh reevaluates the banner without a second write");
  const mine = await api("/api/v1/me/projects", {}, tokens.author);
  const entry = JSON.parse(mine.body).items.find((item) => item.project.id === id);
  assert(
    entry.workingVersionId === JSON.parse(changed.body).versionId && entry.project.visibility === "private",
    "the new draft is current and the project stays private",
  );
}
