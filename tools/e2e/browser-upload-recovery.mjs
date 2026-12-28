import { holdNextRequest, openEditorTab, selectJsonFile } from "./browser-workbench-ux.mjs";
import { assert, closeContext, tokens } from "./harness.mjs";

async function createDraftProject(api, title, authorTokenEstimate) {
  const res = await api(
    "/api/v1/projects",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, projectType: "角色", authorTokenEstimate }),
    },
    tokens.author,
  );
  assert(res.response.status === 201, `create recovery fixture ${res.response.status}: ${res.body}`);
  const draft = JSON.parse(res.body);
  const projectPath = `/api/v1/projects/${draft.project.id}`;
  return { ...draft, projectPath, versionPath: `${projectPath}/versions/${draft.workingVersionId}` };
}

async function openDraftReleaseTab(browser, base, observePage, title, beforeOpen) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
  const page = await context.newPage();
  await observePage(page);
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  const row = page.locator(".workspace-project-row").filter({ hasText: title });
  await row.waitFor({ state: "visible" });
  await beforeOpen?.(page);
  await row.click();
  const editor = page.getByRole("region", { name: `${title} · 编辑项目`, exact: true });
  await editor.waitFor({ state: "visible" });
  await openEditorTab(editor, "版本更新与文件");
  return { context, page, editor };
}

function makeWorldbookJson(label, content) {
  return JSON.stringify({
    entries: [{ uid: 1, key: [label], comment: label, content }],
  });
}

function makeRegexJson(name, replaceString = "bar") {
  return JSON.stringify([
    {
      scriptName: name,
      findRegex: "/foo/g",
      replaceString,
      placement: [2],
    },
  ]);
}

async function putFile(api, path, body, rowVersion) {
  const result = await api(
    path,
    { method: "PUT", headers: { "content-type": "application/json", "if-match": String(rowVersion) }, body },
    tokens.author,
  );
  assert(result.response.status === 200, `upload ${path}: ${result.response.status}`);
  return JSON.parse(result.body).rowVersion;
}

async function checkLateListConfirmation({ base, browser, observePage, api }, remove) {
  const title = remove ? "E2E 重新确认删除" : "E2E 重新核对送审";
  const draft = await createDraftProject(api, title);
  const file = draft.versionPath + "/files/regex";
  const before = await putFile(api, file, makeRegexJson("同名条目"), draft.rowVersion);
  let release;
  const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title, async (list) => {
    release = await holdNextRequest(list, "**/me/projects");
    await Promise.all([
      list.waitForRequest("**/me/projects"),
      list.locator(".workspace-projects").getByRole("button", { name: "刷新", exact: true }).click(),
    ]);
  });
  try {
    if (remove) {
      await openEditorTab(editor, "合集、记录与管理");
      await editor.locator("summary", { hasText: "项目可见性与危险操作" }).click();
    }
    const open = editor.getByRole("button", { name: remove ? "删除项目…" : "核对送审", exact: true });
    const dialog = page.getByRole("dialog").last();
    const input = dialog.getByRole("textbox");
    const confirm = dialog.getByRole("button", {
      name: remove ? "确认永久删除" : /提交审核|确认并提交/,
      disabled: false,
    });
    await open.click();
    if (remove) await input.fill(title);
    await confirm.waitFor();

    // The other editor changes only the body. Neither the title nor the checklist count changes.
    const latest = await putFile(api, file, makeRegexJson("同名条目", "新版"), before);
    const read = page.waitForResponse("**/me/projects");
    release();
    assert((await read).ok(), "the pending refresh sees the new revision");
    await dialog.waitFor({ state: "hidden", timeout: 5000 });
    await open.click();
    if (remove) {
      assert((await input.inputValue()) === "" && !(await confirm.count()), "deletion requires fresh consent");
    } else {
      await confirm.waitFor();
      await checkSubmissionReadback(page, editor, confirm, draft, latest);
    }
  } finally {
    release();
    await closeContext(context);
  }
}

async function checkSubmissionReadback(page, editor, confirm, draft, latest) {
  const project = draft.projectPath;
  const submit = draft.versionPath + "/submit";
  const write = async (path, method, data, row) => {
    const response = await page.request.fetch(new URL(path, page.url()).href, {
      method,
      data,
      headers: { authorization: `Bearer ${tokens.author}`, "if-match": String(row) },
    });
    assert(response.ok(), "review setup " + path);
    return response.json();
  };
  // A never reached the server. B edits and submits the very same version.
  await page.route("**" + submit, (route) => route.fulfill({ status: 504 }), { times: 1 });
  await confirm.click();
  const verify = editor.getByRole("button", { name: "核对送审结果" });
  await verify.waitFor();
  const summary = "另一页已经修改的简介";
  const patch = await write(project, "PATCH", { summary }, latest);
  const review = await write(submit, "POST", { gate: "missing", acknowledged: true }, patch.rowVersion);
  await write(project + "/submissions/" + review.submissionId + "/withdraw", "POST", undefined, review.rowVersion);
  await verify.click();
  await editor.getByRole("button", { name: "核对送审", exact: true, disabled: false }).waitFor();
  await openEditorTab(editor, "作品资料");
  const field = editor.getByRole("textbox", { name: /卡片简介/ });
  assert((await field.inputValue()) === summary, "resuming edits must preserve B's submitted metadata");
}

async function checkSavedPreviews({ base, browser, observePage, api }) {
  const title = "E2E 核对保存后的文件";
  const draft = await createDraftProject(api, title);
  const files = draft.versionPath + "/files/";
  const collection = await api(
    "/api/v1/collections",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "E2E 预览核对" }),
    },
    tokens.author,
  );
  assert(collection.response.ok, "create collection for a list refresh");
  const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
  const upload = async (kind, name, body) => {
    await selectJsonFile(editor, kind, kind + ".json", body);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith(files + kind)),
      editor.getByRole("button", { name, exact: true }).click(),
    ]);
    assert(response.ok(), "save " + kind);
    await editor.getByRole("button", { name: "核对送审", disabled: false }).waitFor();
    return response;
  };
  try {
    await upload("worldbook", "保存世界书", makeWorldbookJson("旧条目", "旧正文"));
    const first = await upload("regex", "保存正则", makeRegexJson("原规则"));
    await openEditorTab(editor, "合集、记录与管理");
    await editor.getByRole("checkbox", { name: /E2E 预览核对/ }).check();
    const next = await putFile(
      api,
      files + "worldbook",
      makeWorldbookJson("新条目", "新正文"),
      (await first.json()).rowVersion,
    );
    await putFile(api, files + "regex", makeRegexJson("原规则", "另一页"), next);
    await Promise.all([page.waitForResponse("**/draft"), editor.getByRole("button", { name: "保存合集归属" }).click()]);
    await openEditorTab(editor, "进阶声明");
    const details = editor.locator("details").filter({ hasText: "按单个世界书条目微调" });
    if (!(await details.evaluate((el) => el.open))) await details.locator("summary").click();
    await editor
      .getByRole("textbox", { name: /常态下限或单值$/ })
      .first()
      .waitFor();
    assert(
      await editor.getByRole("textbox", { name: /新条目 常态下限或单值$/ }).isVisible(),
      "annotations follow the refreshed book, even with the same UID",
    );
    await openEditorTab(editor, "版本更新与文件");
    await upload("regex", "保存正则", makeRegexJson("新选规则"));
    const stored = await api(files + "regex", {}, tokens.author);
    assert(stored.response.ok, "read the saved regex");
    const rules = JSON.parse(stored.body);
    assert(rules.length === 1 && rules[0].scriptName === "新选规则", "a new pick cannot append a stale saved regex");
  } finally {
    await closeContext(context);
  }
}

async function checkUnchangedInput({ base, browser, observePage, api }) {
  for (const field of ["世界书", "简介", "包含分类"]) {
    const metadata = field !== "世界书";
    const title = "E2E 同值核对 · " + field;
    const draft = await createDraftProject(api, title);
    const project = draft.projectPath;
    const files = draft.versionPath + "/files";
    const book = makeWorldbookJson("原条目", "保持原内容");
    let before = await putFile(api, files + "/worldbook", book, draft.rowVersion);
    const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
    try {
      if (metadata) {
        await openEditorTab(editor, "作品资料");
        if (field === "包含分类") {
          // The server sorts types, but the failed refresh leaves the editor in click order.
          const option = (name) => editor.getByRole("checkbox", { name, exact: true });
          await option("玩法机制").check();
          await option("世界与事件").check();
          await page.route("**/me/projects", (route) => route.fulfill({ status: 503 }), { times: 1 });
          const [saved, stale] = await Promise.all([
            page.waitForResponse("**" + project),
            page.waitForResponse("**/me/projects"),
            editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
          ]);
          assert(saved.ok() && stale.status() === 503, "saved metadata despite the missed list refresh");
          before = (await saved.json()).rowVersion;
          await option("玩法机制").uncheck();
          await option("玩法机制").check();
        } else {
          await editor.getByRole("textbox", { name: /卡片简介/ }).fill(" ");
        }
        await openEditorTab(editor, "版本更新与文件");
      } else {
        await selectJsonFile(editor, "worldbook", "same.json", book);
      }
      await selectJsonFile(editor, "regex", "pending.json", makeRegexJson("本页"));
      await editor
        .getByRole("button", { name: metadata ? "保存草稿" : "核对送审", disabled: false, exact: true })
        .waitFor();
      const endpoint = metadata ? project : files + "/worldbook";
      const writes = [];
      page.on("request", (req) => {
        if (req.method() !== "GET" && req.url().includes(project)) writes.push(req.method());
      });
      await page.route("**" + endpoint, (route) => route.fulfill({ status: 504 }), { times: 1 });
      await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
      const verify = editor.getByRole("button", {
        name: metadata ? "核对保存结果" : "核对上传结果",
        disabled: false,
      });
      await verify.waitFor();
      const other = makeRegexJson("另一页");
      await putFile(api, files + "/regex", other, before);
      const [read] = await Promise.all([page.waitForResponse("**/me/projects"), verify.click()]);
      await read.finished();
      await editor.getByText(/服务器上的草稿与本次操作不符/).waitFor();
      await verify.waitFor();
      assert(writes.join() === (metadata ? "PATCH" : "PUT"), "verification must not continue the write queue");
      assert(await editor.getByRole("button", { name: "保存草稿", exact: true }).isDisabled(), "save stays locked");
      await editor
        .getByRole("region", { name: "正则" })
        .getByText(/pending\.json/)
        .waitFor();
      const stored = await api(files + "/regex", {}, tokens.author);
      assert(stored.response.ok && stored.body === other, "other window's regex survives");
    } finally {
      await closeContext(context);
    }
  }
}

async function checkEstimateRecovery({ base, browser, observePage, api }) {
  const title = "E2E 标注核对";
  const draft = await createDraftProject(api, title, {
    schemaVersion: 1,
    entries: { "uid:1": { constant: { min: 100, max: 100 }, peak: { min: 200, max: 200 } } },
  });
  const path = draft.versionPath + "/files/worldbook";
  const version = await putFile(api, path, makeWorldbookJson("渡口", "原稿"), draft.rowVersion);
  const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
  try {
    const submit = editor.getByRole("button", { name: "核对送审", exact: true });
    await editor.getByRole("button", { name: "核对送审", disabled: false }).waitFor();
    await openEditorTab(editor, "进阶声明");
    await editor.getByRole("textbox", { name: /渡口 常态下限或单值$/ }).fill("");
    await editor.getByRole("textbox", { name: /渡口 最高下限或单值$/ }).fill("");
    await page.route("**" + draft.projectPath, (route) => route.fulfill({ status: 504 }), { times: 1 });
    const save = editor.getByRole("button", { name: "保存草稿", exact: true });
    const [patch] = await Promise.all([page.waitForRequest("**" + draft.projectPath), save.click()]);
    assert(patch.postDataJSON().authorTokenEstimate === null, "clearing the final annotation sends null");
    // A different book with the same UID and entry count also clears that annotation.
    await putFile(api, path, makeWorldbookJson("渡口", "另一页的正文"), version);
    const [read] = await Promise.all([
      page.waitForResponse("**/me/projects"),
      editor.getByRole("button", { name: "核对保存结果" }).click(),
    ]);
    const updated = (await read.json()).items.find((item) => item.project.id === draft.project.id);
    assert(updated.authorTokenEstimate === null && updated.rowVersion === version + 1, "ambiguous metadata match");
    await editor.getByText(/服务器上的草稿与本次操作不符/).waitFor();
    assert((await save.isDisabled()) && (await submit.isDisabled()), "cannot adopt or submit another window's book");
  } finally {
    await closeContext(context);
  }
}

async function checkReopenedInput(page, back, row, summary, local, stored) {
  await back.click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert((await summary.inputValue()) === local, "a late receipt cannot erase later input");
  await back.click();
  await page.getByRole("button", { name: "放弃并返回" }).click();
  await row.click();
  assert((await summary.inputValue()) === stored, "explicit discard reopens the committed row");
}

async function checkReopenBeforeReceipt(page, editor, project) {
  const endpoint = "**/api/v1/projects/" + project.id;
  const release = Promise.withResolvers();
  let reads = 0;
  let writes = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/me/projects")) reads++;
    if (request.method() === "PATCH") writes++;
  });
  await page.route(
    endpoint,
    async (route) => {
      const committed = await route.fetch();
      assert(committed.ok(), "metadata committed before the editor closed");
      await release.promise;
      await route.fulfill({ status: 504, body: "lost receipt" });
    },
    { times: 1 },
  );
  const summary = editor.getByRole("textbox", { name: /卡片简介/ });
  await openEditorTab(editor, "作品资料");
  await summary.fill("关闭前保存的简介");
  const save = editor.getByRole("button", { name: "保存草稿", exact: true });
  const back = editor.getByRole("button", { name: "返回我的项目" });
  const row = page.locator(".workspace-project-row").filter({ hasText: project.title });
  const response = page.waitForResponse(endpoint);
  try {
    await Promise.all([page.waitForRequest(endpoint), save.click()]);
    await back.click();
    await page.getByRole("button", { name: "放弃并返回" }).click();
    await editor.waitFor({ state: "hidden" });
  } finally {
    release.resolve();
  }
  await response;
  const before = reads;
  await row.click();
  assert((await summary.inputValue()) === "关闭前保存的简介", "reopen uses the stored draft after a late receipt");
  assert(reads === before + 1 && writes === 1, "reopen verifies once and never resends the write");

  // Reopening can also beat the original write to the server. Its eventual
  // success cannot authorize saving another edit against the previous row.
  const dispatch = await holdNextRequest(page, endpoint);
  const late = page.waitForResponse(endpoint);
  const review = page.getByRole("dialog", { name: /核对发版清单并送审|发现阻断项/ });
  try {
    await summary.fill("上一页的保存请求");
    await Promise.all([page.waitForRequest(endpoint), save.click()]);
    await back.click();
    await page.getByRole("button", { name: "放弃并返回" }).click();
    await row.click();
    await summary.fill("重开后尚未保存");
    await editor.getByRole("button", { name: "核对送审", exact: true }).click();
    await review.waitFor();
  } finally {
    dispatch();
  }
  assert((await late).ok(), "the previous editor's save is accepted after reopening");
  await page.getByText("草稿已更新，请保留修改并重开项目").first().waitFor();
  if (await review.isVisible()) {
    assert(
      await review.getByRole("button", { name: "取消", exact: true }).isEnabled(),
      "a stale review stays dismissible",
    );
    await page.keyboard.press("Escape");
    await review.waitFor({ state: "hidden" });
  }
  assert(await editor.getByRole("button", { name: "核对送审", exact: true }).isDisabled(), "cannot submit a stale row");
  assert((await save.isDisabled()) && writes === 2, "a stale row cannot start another write");
  await checkReopenedInput(page, back, row, summary, "重开后尚未保存", "上一页的保存请求");
  await summary.fill("重新编辑的简介");
  const [next] = await Promise.all([page.waitForResponse(endpoint), save.click()]);
  assert(next.ok() && writes === 3, "the current row accepts an explicit save exactly once");
}

// The fork and the upload succeed, but the first editor's list is still
// loading when the author returns to start another edit.
export async function checkReopenAfterRevisionUpload(page, editor) {
  const release = Promise.withResolvers();
  await page.route(
    "**/me/projects",
    async (route) => {
      const response = await route.fetch();
      await release.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  try {
    await selectJsonFile(editor, "worldbook", "worldbook.json", {
      entries: [{ uid: 2, key: ["revised"], content: "revised pending" }],
    });
    const [fork, upload, request] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/versions") && r.request().method() === "POST"),
      page.waitForResponse((r) => r.url().endsWith("/files/worldbook") && r.request().method() === "PUT"),
      page.waitForRequest("**/me/projects"),
      editor.getByRole("button", { name: "保存世界书", exact: true }).click(),
    ]);
    assert(fork.status() === 201, `successor response ${fork.status()}: ${await fork.text()}`);
    assert(upload.ok(), `revision upload ${upload.status()}: ${await upload.text()}`);
    const back = editor.getByRole("button", { name: "返回我的项目" });
    await back.click();
    await page.getByRole("button", { name: "放弃并返回" }).click();
    const row = page.locator(".workspace-project-row").filter({ hasText: "E2E Pending" });
    await row.click();
    const summary = editor.getByRole("textbox", { name: /卡片简介/ });
    const saved = await summary.inputValue();
    await summary.fill("重开后的新修改");
    const late = page.waitForResponse((r) => r.request() === request);
    release.resolve();
    await (await late).finished();
    await checkReopenedInput(page, back, row, summary, "重开后的新修改", saved);
  } finally {
    release.resolve();
  }
}

async function checkWithdrawalAfterMissedEdit({ base, browser, observePage, api }) {
  const title = "E2E 撤回后重开";
  const draft = await createDraftProject(api, title);
  const path = draft.versionPath;
  const book = makeWorldbookJson("渡口", "<%_ var holdForReview = 1; _%>");
  const uploaded = await putFile(api, path + "/files/worldbook", book, draft.rowVersion);
  const submitted = await api(
    path + "/submit",
    {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(uploaded) },
      body: JSON.stringify({ gate: "missing", acknowledged: true }),
    },
    tokens.author,
  );
  assert(submitted.response.status === 201, "pending submission created");
  const { context, page } = await openDraftReleaseTab(browser, base, observePage, title);
  try {
    const editor = page.getByRole("region", { name: / · 编辑项目$/ });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = editor.getByRole("textbox", { name: "标题", exact: true });
    const listRead = () => page.waitForResponse("**/me/projects");
    await button("新建版本").click();
    await button("撤回并继续编辑现有草稿").waitFor();
    await openEditorTab(editor, "作品资料");
    const saved = title + " · 已保存";
    await field.fill(saved);
    // Commit both writes. The list still shows the version from before the edit.
    await page.route("**/me/projects", (route) => route.fulfill({ status: 503, body: "list unavailable" }), {
      times: 2,
    });
    const [patch] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "PATCH" && r.url().endsWith("/projects/" + draft.project.id),
      ),
      listRead(),
      button("保存草稿").click(),
    ]);
    assert(patch.ok(), "metadata saved");
    await openEditorTab(editor, "合集、记录与管理");
    await button("撤回这次提交").click();
    const [withdraw] = await Promise.all([page.waitForResponse("**/withdraw"), listRead(), button("确认撤回").click()]);
    assert(withdraw.ok(), "withdrawal saved");
    await editor.locator(".submission-item").first().getByText("已撤回", { exact: true }).waitFor();
    // History can update while the editor is still refreshing the project and collection lists.
    await editor.getByRole("button", { name: "核对送审", exact: true, disabled: false }).waitFor();
    await button("返回我的项目").click();
    await page.locator(".workspace-project-row").filter({ hasText: title }).click();
    assert((await field.inputValue()) === saved, "reopening must read the saved title before permitting another edit");
  } finally {
    await closeContext(context);
  }
}

// A lost receipt follows a real commit. A retry starts with no commit, while
// the conflict case keeps every attempted overwrite away from the other editor's data.
async function watchDraftWrites(page, version, receipt) {
  const writes = { worldbook: 0, regex: 0, submit: 0 };
  await page.route("**" + version + "/files/worldbook", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    writes.worldbook++;
    if (receipt === "normal" || (receipt !== "conflict" && writes.worldbook > 1)) return route.continue();
    if (receipt === "lost") {
      const committed = await route.fetch();
      assert(committed.status() === 200, `worldbook committed ${committed.status()}`);
    }
    await route.fulfill({ status: 503, body: "synthetic lost receipt" });
  });
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith(version + "/files/regex")) writes.regex++;
    if (request.method() === "POST" && request.url().endsWith(version + "/submit")) writes.submit++;
  });
  return writes;
}

async function uploadBook(page, button, expectedStatus) {
  const [upload] = await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith("/files/worldbook") && response.request().method() === "PUT",
    ),
    button.click(),
  ]);
  assert(upload.status() === expectedStatus, `worldbook PUT expected ${expectedStatus}, got ${upload.status()}`);
}

export async function runUploadRecoveryChecks(ctx) {
  const { base, browser, observePage, api, check } = ctx;

  await check("a refreshed draft drops saved previews before annotating or appending", () => checkSavedPreviews(ctx));
  await check("a late list refresh cannot transfer submission or permanent deletion consent", async () => {
    await checkLateListConfirmation(ctx, false);
    await checkLateListConfirmation(ctx, true);
  });
  await check("reopening after withdrawal keeps an edit missed by the list", () => checkWithdrawalAfterMissedEdit(ctx));

  await check("top-bar save lost receipt verifies without duplicate upload and continues remaining files", async () => {
    const title = "E2E 上传核对 · 顶部保存";
    const created = await createDraftProject(api, title);
    const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
    try {
      const book = makeWorldbookJson("核对条目", "顶部保存失联测试正文");
      await selectJsonFile(editor, "worldbook", "local-book.json", book);
      await selectJsonFile(editor, "regex", "local-regex.json", makeRegexJson("核对正则"));

      const writes = await watchDraftWrites(page, created.versionPath, "lost");
      const saveBtn = editor.getByRole("button", { name: "保存草稿", exact: true });
      const submitBtn = editor.getByRole("button", { name: "核对送审", exact: true });
      // Start from the verified empty draft, after its saved-file reads finish.
      await editor.getByRole("button", { name: "核对送审", disabled: false }).waitFor();
      await uploadBook(page, saveBtn, 503);

      const verifyBtn = page.getByRole("button", { name: "核对上传结果", exact: true });
      await verifyBtn.waitFor({ state: "visible" });
      await page.getByText("未收到上传结果。请先核对，避免重复上传。").waitFor({ state: "visible" });
      assert(await saveBtn.isDisabled(), "top-bar save must be disabled during upload recovery");
      assert(await submitBtn.isDisabled(), "top-bar submit must be disabled during upload recovery");
      assert(writes.worldbook === 1, `expected 1 worldbook PUT, got ${writes.worldbook}`);
      assert(writes.regex === 0, `flush must stop before regex upload, got ${writes.regex}`);

      const [regexRes] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/files/regex") && res.request().method() === "PUT"),
        verifyBtn.click(),
      ]);
      assert(regexRes.status() === 200, `remaining regex upload ${regexRes.status()}`);
      await verifyBtn.waitFor({ state: "hidden" });
      assert(writes.worldbook === 1, `verify must not duplicate worldbook upload, got ${writes.worldbook}`);
      assert(writes.regex === 1, `expected 1 regex upload after verify, got ${writes.regex}`);

      for (const name of ["世界书", "正则"]) {
        await editor.getByRole("region", { name }).getByText("已保存", { exact: true }).waitFor();
      }
      await checkReopenBeforeReceipt(page, editor, created.project);
    } finally {
      await closeContext(context);
    }
  });

  await check("verifying unchanged input never adopts another window's regex revision", () => checkUnchangedInput(ctx));
  await check("clearing annotations does not authorize a replacement book from another window", () =>
    checkEstimateRecovery(ctx),
  );

  for (const receipt of ["normal", "lost", "retry"]) {
    await check(`pre-submit flush reports unmatched Token annotations after ${receipt} upload receipt`, async () => {
      const title = `E2E 上传核对 · 送审前保存 · ${receipt}`;
      const created = await createDraftProject(api, title, {
        schemaVersion: 1,
        entries: { "uid:absent": { constant: { min: 100, max: 100 }, peak: { min: 200, max: 200 } } },
      });
      const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
      try {
        const book = makeWorldbookJson("送审核对条目", "送审前失联测试正文");
        await selectJsonFile(editor, "worldbook", "submit-book.json", book);

        const writes = await watchDraftWrites(page, created.versionPath, receipt);
        await editor.getByRole("button", { name: "核对送审", exact: true }).click();
        const submitResponse = page.waitForResponse(
          (res) => res.url().endsWith("/submit") && res.request().method() === "POST",
        );
        const confirm = page.getByRole("button", { name: "自动保存并提交审核", exact: true });
        await uploadBook(page, confirm, receipt === "normal" ? 200 : 503);

        if (receipt !== "normal") {
          const verifyBtn = page.getByRole("button", { name: "核对上传结果", exact: true });
          await verifyBtn.waitFor();
          assert(writes.worldbook === 1 && writes.submit === 0, "do not submit before an uncertain upload is verified");
          assert(
            await editor.getByRole("button", { name: "保存草稿", exact: true }).isDisabled(),
            "top-bar save must be disabled during pre-submit upload recovery",
          );
          await verifyBtn.click();
          if (receipt === "retry") await page.getByRole("button", { name: "重试上传", exact: true }).click();
          await verifyBtn.waitFor({ state: "hidden" });
        }

        const submitted = await submitResponse;
        assert(submitted.status() === 201, `submit after upload status ${submitted.status()}`);
        const notice =
          receipt === "lost"
            ? /已提交审核。.*有些逐条 Token 标注未保留/
            : /已提交审核。.*有 1 条 Token 标注未匹配到唯一的世界书条目，未保存这些标注/;
        await page.getByText(notice).waitFor({ state: "visible" });
        assert(
          writes.worldbook === (receipt === "retry" ? 2 : 1),
          "only resend uploads that the row version did not commit",
        );
        assert(writes.submit === 1, `expected 1 submit POST, got ${writes.submit}`);
      } finally {
        await closeContext(context);
      }
    });
  }

  await check(
    "other window saving a different worldbook blocks overwrite on both save and pre-submit flush",
    async () => {
      for (const mode of ["save", "submit"]) {
        const title = mode === "save" ? "E2E 并发防覆盖 · 顶部保存" : "E2E 并发防覆盖 · 送审前保存";
        const created = await createDraftProject(api, title);
        const file = created.versionPath + "/files/worldbook";
        const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
        try {
          await selectJsonFile(editor, "worldbook", "window-a.json", makeWorldbookJson("窗口A条目", "来自窗口A的内容"));

          const writes = await watchDraftWrites(page, created.versionPath, "conflict");
          if (mode === "submit") await editor.getByRole("button", { name: "核对送审", exact: true }).click();
          const save = editor.getByRole("button", { name: "保存草稿", exact: true });
          const confirm = page.getByRole("button", { name: "自动保存并提交审核", exact: true });
          await uploadBook(page, mode === "save" ? save : confirm, 503);

          const verifyBtn = page.getByRole("button", { name: "核对上传结果", exact: true });
          await verifyBtn.waitFor({ state: "visible" });

          // Simulate another window committing a different worldbook to the same working version.
          const otherBook = makeWorldbookJson("窗口B条目", "来自另一窗口的内容，不可被覆盖");
          await putFile(api, file, otherBook, created.rowVersion);

          await verifyBtn.click();
          await page.getByText(/服务器上的草稿与本次操作不符，未覆盖任何资料/).waitFor({ state: "visible" });
          assert(
            (await page.getByRole("button", { name: "重试上传", exact: true }).count()) === 0,
            `conflict(${mode}) must not offer retry`,
          );
          assert(await save.isDisabled(), `conflict(${mode}) must keep top-bar save disabled`);
          assert(writes.worldbook === 1, `conflict(${mode}) must not resend worldbook, got ${writes.worldbook}`);
          assert(writes.submit === 0, `conflict(${mode}) must not submit, got ${writes.submit}`);

          // Local pending selection is preserved (not marked saved).
          const wbRow = editor.getByRole("region", { name: "世界书" });
          assert(
            (await wbRow.getByText("已保存", { exact: true }).count()) === 0,
            `conflict(${mode}) must keep local file pending`,
          );
          await wbRow.getByRole("button", { name: "撤销 window-a.json" }).waitFor({ state: "visible" });

          // Confirm via API that the other window's worldbook was NOT overwritten.
          const storedRes = await api(file, {}, tokens.author);
          assert(storedRes.response.status === 200, `read stored worldbook ${storedRes.response.status}`);
          assert(
            storedRes.body.includes("来自另一窗口的内容，不可被覆盖") && !storedRes.body.includes("来自窗口A的内容"),
            `conflict(${mode}) must preserve other window's worldbook`,
          );
        } finally {
          await closeContext(context);
        }
      }
    },
  );
}
