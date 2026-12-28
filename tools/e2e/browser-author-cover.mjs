import { holdNextRequest, openEditorTab as openTab, selectJsonFile } from "./browser-workbench-ux.mjs";
import { assert, tokens } from "./harness.mjs";

const coverUpload = (url) => url.pathname.endsWith("/files/cover") && url.searchParams.has("coverZoom");
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8ywACLGCSAQANEQED1LYyQAAAAABJRU5ErkJggg==",
  "base64",
);

// A new project already exists while its first cover is still being uploaded.
export async function createWithPendingCover(page, create) {
  const title = await create.getByRole("textbox", { name: "标题", exact: true }).inputValue();
  await openTab(create, "版本与封面");
  await create.locator("#create-cover").setInputFiles({ name: "start.png", mimeType: "image/png", buffer: png });
  await create
    .getByText(/start\.png/)
    .first()
    .waitFor();
  const cover = (url) => url.pathname.endsWith("/files/cover");
  const release = await holdNextRequest(page, cover);
  const row = page.locator(".workspace-project-row").filter({ hasText: title });
  let response;
  try {
    [response] = await Promise.all([
      page.waitForResponse(
        (res) => new URL(res.url()).pathname === "/api/v1/projects" && res.request().method() === "POST",
      ),
      page.waitForRequest((req) => req.method() === "PUT" && cover(new URL(req.url()))),
      create.getByRole("button", { name: "创建草稿", exact: true }).click(),
    ]);
    assert(response.status() === 201, `start project create ${response.status()}`);
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.getByRole("button", { name: "放弃并离开", exact: true }).click();
    assert(await row.isDisabled(), "wait for the first cover before reopening the newly created draft");
  } finally {
    release();
  }
  await row.click();
  return response.json();
}

export async function checkImageReplacement(page, editor) {
  await openTab(editor, "封面与展示图");
  const other = await page.context().newPage();
  try {
    await checkVersionRefresh(other, new URL(page.url()).origin);
  } finally {
    await other.close();
  }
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

  await checkGalleryRecovery(page, editor);
  const row = page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" });
  await checkDetachedGallery(page, editor, row);
  const cover = editor.locator(".image-picker-cover");
  const pick = async (name) => {
    await cover.locator("input[type=file]").setInputFiles({ name, mimeType: "image/png", buffer: png });
    await cover.getByText(name, { exact: false }).waitFor();
  };
  const zoom = cover.getByRole("slider");
  await pick("current.png");
  await zoom.press("End");
  const originalZoom = await zoom.inputValue();
  const committed = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(
    coverUpload,
    async (route) => {
      const response = await route.fetch();
      committed.resolve();
      await release.promise;
      if (page.isClosed()) return;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const upload = page.waitForResponse(
    (res) => new URL(res.url()).pathname.endsWith("/files/cover") && res.request().method() === "PUT",
  );
  await cover.getByRole("button", { name: "上传封面" }).click();
  try {
    await committed.promise;
    await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
    const confirmBack = page.getByRole("dialog", { name: "放弃未保存的修改？", exact: true });
    await confirmBack.getByRole("button", { name: "放弃并返回", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert(await row.isDisabled(), "do not reopen the old draft while its cover receipt is pending");
  } finally {
    release.resolve();
  }
  const uploaded = await upload;
  assert(
    uploaded.ok() && (await uploaded.json()).coverCrop?.coverZoom === Number(originalZoom),
    "upload saves its crop",
  );
  await row.click();
  await openTab(editor, "封面与展示图");
  assert((await zoom.inputValue()) === originalZoom, "reopening after a detached upload uses its saved crop");
  await cover.getByRole("button", { name: "取消选择" }).waitFor({ state: "hidden" });
  await pick("replacement.png");
  await zoom.press("Home");
  assert((await zoom.inputValue()) !== originalZoom, "candidate has different framing");
  await cover.getByRole("button", { name: "取消选择" }).click();
  assert((await zoom.inputValue()) === originalZoom, "cancel restores the saved cover framing");
  return checkUncertainCover(page, editor, row, cover, zoom, pick);
}

async function checkVersionRefresh(page, base) {
  // A withdrawn submission provides a frozen source without publishing a test
  // project in the catalogue shared by the rest of the browser suite.
  async function write(path, method, data, before) {
    const response = await page.request.fetch(base + "/api/v1/" + path, {
      method,
      data,
      headers: {
        authorization: `Bearer ${tokens.author}`,
        ...(Buffer.isBuffer(data) ? { "content-type": "image/png" } : {}),
        ...(before ? { "if-match": String(before) } : {}),
      },
    });
    assert(response.ok(), `version refresh setup ${method} ${path} failed with ${response.status()}`);
    return response.json();
  }
  const initial = "E2E 封面与展示图同步";
  const created = await write("projects", "POST", { title: initial, projectType: "角色" });
  const project = "projects/" + created.project.id;
  const version = project + "/versions/" + created.workingVersionId;
  const book = { entries: [{ uid: 1, key: ["渡口"], content: "<%_ var hold = 1; _%>" }] };
  const file = await write(version + "/files/worldbook", "PUT", book, created.rowVersion);
  const review = await write(version + "/submit", "POST", { gate: "missing", acknowledged: true }, file.rowVersion);
  await write(project + "/submissions/" + review.submissionId + "/withdraw", "POST", undefined, review.rowVersion);

  async function openProject(title) {
    await page.goto(base);
    await page.getByRole("button", { name: "我的项目", exact: true }).click();
    await page.locator(".workspace-project-row").filter({ hasText: title }).click();
  }
  await openProject(initial);
  const editor = page.getByRole("region", { name: / · 编辑项目$/ });
  const title = editor.getByRole("textbox", { name: "标题", exact: true });
  const save = editor.getByRole("button", { name: "保存草稿", exact: true });
  const candidate = { name: "candidate.png", mimeType: "image/png", buffer: png };
  let covers = 0;
  let coverRow;
  await page.route(
    (url) => url.pathname.endsWith("/files/cover"),
    async (route) => {
      covers++;
      const saved = await route.fetch();
      assert(saved.ok(), "the new draft's cover was stored");
      coverRow = (await saved.json()).rowVersion;
      await route.fulfill({ status: 504, body: "lost cover receipt" });
    },
  );
  await title.fill("保留封面以外的改动");
  await openTab(editor, "封面与展示图");
  await editor.locator("#cover-file").setInputFiles(candidate);
  await editor.getByText(/candidate.png/).waitFor();
  const [fork] = await Promise.all([page.waitForResponse("**/versions"), save.click()]);
  assert(fork.status() === 201, "saving from the frozen source creates a new draft");
  const read = editor.getByRole("button", { name: "读取最新封面" });
  await read.waitFor();
  await editor.locator("#cover-file").setInputFiles({ ...candidate, name: "reselected.png" });
  await editor.getByText(/reselected\.png/).waitFor();
  assert(await read.isEnabled(), "replacing a local pick must keep the lost receipt recoverable");
  await read.click();
  await page.getByRole("button", { name: "继续读取" }).click();
  await editor.getByText(/reselected\.png/).waitFor({ state: "hidden" });
  await openTab(editor, "作品资料");
  assert((await title.inputValue()) === "保留封面以外的改动", "cover recovery only clears the selected cover");
  const [patch] = await Promise.all([page.waitForResponse("**/" + project), save.click()]);
  assert(patch.ok() && covers === 1, "manual save uses the verified version without repeating the upload");

  const stageDraft = async () => {
    await title.fill("冲突时保留改动");
    await openTab(editor, "版本更新与文件");
    await selectJsonFile(editor, "worldbook", "staged.json", book);
    await editor
      .getByText(/staged.json/)
      .first()
      .waitFor();
    await openTab(editor, "封面与展示图");
    await editor.locator("#gallery-file-0:enabled").waitFor({ state: "attached" });
  };
  await stageDraft();
  // Reading the same image must not accept another window's file update.
  await editor.locator("#cover-file").setInputFiles(candidate);
  const [lost] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname.endsWith("/files/cover")),
    editor.getByRole("button", { name: "更新封面", exact: true }).click(),
  ]);
  assert(lost.status() === 504 && covers === 2, "the repeated cover was stored but its response was lost");
  const other = await write(
    project + "/versions/" + (await fork.json()).versionId + "/files/worldbook",
    "PUT",
    { entries: [{ uid: 2, key: ["另一页"], content: "另一页的世界书" }] },
    coverRow,
  );
  await read.click();
  await page.getByRole("button", { name: "继续读取" }).click();
  await editor.getByText(/candidate.png/).waitFor();
  await page
    .getByText(/无法确认只有封面发生了变化/)
    .first()
    .waitFor();
  assert(await save.isDisabled(), "a cover read must not unlock overwriting someone else's staged file");
  await editor.getByRole("button", { name: "返回我的项目" }).click();
  await page.getByRole("button", { name: "放弃并返回" }).click();
  await openProject("保留封面以外的改动");
  await stageDraft();
  const newer = await write(project + "/versions", "POST", { title: "另一窗口的新版本" }, other.rowVersion);
  await editor.locator("#gallery-file-0").setInputFiles(candidate);
  const [conflict] = await Promise.all([
    page.waitForResponse("**/gallery/0"),
    editor.getByRole("button", { name: "上传展示图 1" }).click(),
  ]);
  assert(conflict.status() === 412, "the other editor changed the version");
  assert(
    Number(conflict.request().headers()["if-match"]) === other.rowVersion && covers === 2,
    "the reopened project uses its verified row without retrying the cover",
  );
  const reload = editor.getByRole("button", { name: "重新加载展示图" });
  await reload.click();
  await editor.getByText(/项目已更新，请重新加载展示图/).waitFor();
  await reload.click();
  await editor
    .getByText(/草稿已更新，请保留修改/)
    .first()
    .waitFor();
  assert(await save.isDisabled(), "the original form cannot use the new version's write lock");
  await openTab(editor, "版本更新与文件");
  await editor
    .getByText(/staged.json/)
    .first()
    .waitFor();
  await openTab(editor, "作品资料");
  assert((await title.inputValue()) === "冲突时保留改动", "a gallery read cannot replace the draft");
  await editor.getByRole("button", { name: "返回我的项目" }).click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert((await title.inputValue()) === "冲突时保留改动", "the dirty editor still protects navigation");
  await editor.getByRole("button", { name: "返回我的项目" }).click();
  await page.getByRole("button", { name: "放弃并返回" }).click();

  // The pending preview hides this slot's saved image. A list refresh while
  // saving membership must not let that selection overwrite another tab.
  const slot = project + "/gallery/0";
  const original = await write(slot, "PUT", png, newer.rowVersion);
  await write("collections", "POST", { title: "E2E 展示图核对" });
  await openProject("另一窗口的新版本");
  await openTab(editor, "封面与展示图");
  const current = editor.getByAltText("当前展示图 1");
  await current.waitFor();
  const first = editor.locator(".image-picker").filter({ has: page.locator("#gallery-file-0") });
  await first.locator("input").setInputFiles(candidate);
  await first.getByText(/candidate.png/).waitFor();
  await editor.locator("#gallery-file-1").setInputFiles({ ...candidate, name: "second.png" });
  await editor.getByText(/second.png/).waitFor();
  await openTab(editor, "合集、记录与管理");
  await editor.getByRole("checkbox", { name: /E2E 展示图核对/ }).check();
  const remote = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  const changed = await write(slot, "PUT", Buffer.from(remote, "base64"), original.rowVersion);
  await Promise.all([
    page.waitForResponse("**/me/projects"),
    editor.getByRole("button", { name: "保存合集归属" }).click(),
  ]);
  await openTab(editor, "封面与展示图");
  const warning = first.getByRole("alert");
  await warning.waitFor();
  const replace = first.getByRole("button", { name: "替换展示图 1" });
  assert(await replace.isDisabled(), "the hidden replacement needs a fresh selection");
  await first.getByText(/candidate.png/).waitFor();
  const [second] = await Promise.all([
    page.waitForResponse("**/gallery/1"),
    editor.getByRole("button", { name: "上传展示图 2" }).click(),
  ]);
  assert(second.ok() && Number(second.request().headers()["if-match"]) === changed.rowVersion, "other slot is usable");
  await editor.getByAltText("当前展示图 2").waitFor();
  assert((await warning.isVisible()) && (await replace.isDisabled()), "another receipt cannot clear the conflict");
  await first.getByRole("button", { name: "取消选择" }).click();
  await current.waitFor();
  await first.locator("input").setInputFiles(candidate);
  const [retry] = await Promise.all([page.waitForResponse("**/gallery/0"), replace.click()]);
  assert(retry.ok(), "after seeing the current image the author can explicitly replace it");
  await checkPublishedCoverRead(page, editor, candidate, created.project.id);
}

async function checkPublishedCoverRead(page, editor, candidate, id) {
  await page.route(
    (u) => u.pathname.endsWith("/files/cover"),
    (r) => r.fulfill({ status: 504 }),
    { times: 1 },
  );
  await editor.locator("#cover-file").setInputFiles(candidate);
  await Promise.all([
    page.waitForResponse("**/me/projects"),
    editor.getByRole("button", { name: /^(更新|上传)封面$/ }).click(),
  ]);
  await editor.getByRole("button", { name: "读取最新封面" }).click();
  // Simulate first publication between the two reads without changing the shared catalogue.
  await page.route(
    "**/me/projects",
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const item = json.items.find((p) => p.project.id === id);
      item.rowVersion += 2;
      item.project.publishedVersionId = item.workingVersionId;
      item.project.visibility = "public";
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "继续读取" }).click();
  await editor.getByText(/candidate.png/).waitFor({ state: "hidden" });
  await openTab(editor, "合集、记录与管理");
  await editor.locator("summary", { hasText: "项目可见性与危险操作" }).click();
  assert(!(await editor.getByRole("button", { name: "删除项目…", exact: true }).count()), "not an unpublished draft");
  await editor.getByRole("button", { name: "删除整个项目…" }).click();
  await page
    .getByRole("dialog", { name: "删除整个项目" })
    .getByText(/仅自己可见/)
    .waitFor();
}

async function checkUncertainCover(page, editor, row, cover, zoom, pick) {
  await pick("times-out.png");
  await zoom.press("Home");
  const newZoom = Number(await zoom.inputValue());
  const update = cover.getByRole("button", { name: "更新封面" });
  await page.route(
    coverUpload,
    (route) => route.fulfill({ status: 504, json: { error: { code: "internal", message: "Gateway timed out" } } }),
    { times: 1 },
  );
  const [request, firstRead] = await Promise.all([
    page.waitForRequest((req) => req.method() === "PUT" && coverUpload(new URL(req.url()))),
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/v1/me/projects" && response.request().method() === "GET",
    ),
    update.click(),
  ]);
  assert(firstRead.ok(), "the first list read can succeed before the timed-out upload commits");
  assert(await update.isDisabled(), "verify the pending cover before retrying");
  await pick("another.png");
  assert(
    (await update.isDisabled()) &&
      (await editor.getByRole("button", { name: "保存草稿", exact: true }).isDisabled()) &&
      (await editor.getByRole("button", { name: "核对送审", exact: true }).isDisabled()),
    "changing the pick cannot retry an uncertain upload through direct upload, save or submission",
  );
  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  const confirmBack = page.getByRole("dialog", { name: "放弃未保存的修改？", exact: true });
  await confirmBack.getByRole("button", { name: "放弃并返回", exact: true }).click();
  await row.getByText("核对封面状态并打开").waitFor();
  // The Worker receives the original bytes and revision only after the author leaves.
  const committed = await page.request.fetch(request);
  assert(committed.ok(), `the original upload eventually commits (HTTP ${committed.status()})`);
  // A newer collection edit takes precedence over opening the project, not over its cover receipt.
  const release = await holdNextRequest(page, "**/me/projects");
  const dialog = page.getByRole("dialog", { name: "新建作品合集" });
  const name = dialog.getByRole("textbox", { name: /合集名称/ });
  try {
    await Promise.all([page.waitForRequest("**/me/projects"), row.click()]);
    await page.getByRole("button", { name: "新建合集", exact: true }).click();
    await name.fill("留在当前合集");
  } finally {
    release();
  }
  await row.getByText("核对封面状态并打开").waitFor({ state: "hidden" });
  assert(
    (await dialog.isVisible()) && (await name.inputValue()) === "留在当前合集",
    "late cover read lost collection edits",
  );
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await row.click();
  await editor.waitFor();
  await openTab(editor, "封面与展示图");
  assert(Number(await zoom.inputValue()) === newZoom, "opening the draft re-reads the late committed crop");
  return newZoom;
}

async function checkDetachedGallery(page, editor, row) {
  const slot = editor.locator("#gallery-file-1");
  await slot.setInputFiles({ name: "late.png", mimeType: "image/png", buffer: png });
  const release = await holdNextRequest(page, "**/gallery/1");
  try {
    const started = page.waitForRequest("**/gallery/1");
    await editor.getByRole("button", { name: "上传展示图 2" }).click();
    await started;
    await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
    await page.getByRole("button", { name: "放弃并返回", exact: true }).click();
    await row.click();
    await openTab(editor, "封面与展示图");
    await editor.locator("#gallery-file-1:enabled").waitFor({ state: "attached" });
  } finally {
    release();
  }
  // Reopening before commit read an empty slot. Do not silently replace the image with a fresh write lock.
  await editor.getByAltText("当前展示图 2").waitFor();
  await editor.getByRole("button", { name: "替换展示图 2" }).waitFor();

  // The delete succeeds, but the client never receives its receipt.
  await page.route(
    "**/gallery/1",
    async (route) => {
      const saved = await route.fetch();
      assert(saved.ok(), "delete reached storage");
      await route.fulfill({ status: 504, json: { error: { code: "internal", message: "Timeout" } } });
    },
    { times: 1 },
  );
  await editor.getByRole("button", { name: "移除当前图片" }).click();
  await page.getByRole("button", { name: "确认移除", exact: true }).click();
  await editor.getByRole("button", { name: "重新加载展示图" }).click();
  await editor.locator("#gallery-file-1:enabled").waitFor({ state: "attached" });
  await editor.getByRole("button", { name: "上传展示图 2" }).waitFor();
}

async function checkGalleryRecovery(page, editor) {
  const writes = [];
  const recordWrite = (request) => {
    if (new URL(request.url()).pathname.endsWith("/gallery/0")) writes.push(request.method());
  };
  page.on("request", recordWrite);
  try {
    // A narrow PNG stays below the byte limit but still needs resizing before the Worker accepts it.
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 4097;
      canvas.height = 16;
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await editor
      .locator("#gallery-file-0")
      .setInputFiles({ name: "gallery.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await editor.getByText(/已自动压缩.*4097×16/).waitFor();
    await page.route(
      "**/gallery",
      (route) => route.fulfill({ status: 503, json: { error: { code: "internal", message: "Unavailable" } } }),
      { times: 1 },
    );
    await editor.getByRole("button", { name: "上传展示图 1" }).click();
    const retry = editor.getByRole("button", { name: "重新加载展示图" });
    await retry.waitFor();
    assert(await editor.locator("#gallery-file-0").isDisabled(), "unknown gallery state blocks replacement");
    assert((await editor.getByText("展示图状态未知").count()) === 2, "failed gallery reads never report empty slots");
    await retry.click();
    await editor.getByAltText("当前展示图 1").waitFor();
    await editor.getByRole("button", { name: "移除当前图片" }).click();
    await page.getByRole("button", { name: "确认移除", exact: true }).click();
    await editor.locator("#gallery-file-0:enabled").waitFor({ state: "attached" });
    await editor.getByAltText("当前展示图 1").waitFor({ state: "hidden" });
    assert(writes.join(",") === "PUT,DELETE", "gallery recovery must not repeat a write");
  } finally {
    page.off("request", recordWrite);
  }
}
