import { assert } from "./harness.mjs";

async function openTab(editor, name) {
  await editor
    .getByRole("tab", { name: new RegExp(`^${name}`) })
    .first()
    .click();
}

export async function checkImageReplacement(page, editor) {
  await openTab(editor, "作品封面");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8ywACLGCSAQANEQED1LYyQAAAAABJRU5ErkJggg==",
    "base64",
  );
  for (const [id, upload] of [
    ["cover-file", "上传封面"],
    ["gallery-file-0", "上传展示图 1"],
  ]) {
    await openTab(editor, id === "cover-file" ? "作品封面" : "详情展示图");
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
  await openTab(editor, "作品封面");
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
  let coverHandled = false;
  await page.route(
    (url) => url.pathname.endsWith("/files/cover") && url.searchParams.has("coverZoom"),
    async (route) => {
      if (coverHandled) return route.continue();
      coverHandled = true;
      const response = await route.fetch();
      committed.resolve();
      await release.promise;
      if (page.isClosed()) return;
      await route.fulfill({ response });
    },
  );
  const upload = page.waitForResponse(
    (res) => new URL(res.url()).pathname.endsWith("/files/cover") && res.request().method() === "PUT",
  );
  await cover.getByRole("button", { name: "上传封面" }).click();
  const row = page.locator(".workspace-project-row").filter({ hasText: "E2E Taxonomy Draft" });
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
  await openTab(editor, "作品封面");
  assert((await zoom.inputValue()) === originalZoom, "reopening after a detached upload uses its saved crop");
  await cover.getByRole("button", { name: "取消选择" }).waitFor({ state: "hidden" });
  await pick("replacement.png");
  await zoom.press("Home");
  assert((await zoom.inputValue()) !== originalZoom, "candidate has different framing");
  await cover.getByRole("button", { name: "取消选择" }).click();
  assert((await zoom.inputValue()) === originalZoom, "cancel restores the saved cover framing");
  return checkUncertainCover(page, editor, row, cover, zoom, pick);
}

async function checkUncertainCover(page, editor, row, cover, zoom, pick) {
  await pick("times-out.png");
  await zoom.press("Home");
  const newZoom = Number(await zoom.inputValue());
  const received = Promise.withResolvers();
  let uncertainHandled = false;
  await page.route(
    (url) => url.pathname.endsWith("/files/cover") && url.searchParams.has("coverZoom"),
    async (route) => {
      if (uncertainHandled) return route.continue();
      uncertainHandled = true;
      const request = route.request();
      received.resolve({
        url: request.url(),
        method: request.method(),
        headers: await request.allHeaders(),
        body: request.postDataBuffer(),
      });
      await route.fulfill({ status: 504, json: { error: { code: "internal", message: "Gateway timed out" } } });
    },
  );
  const firstRead = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/v1/me/projects" && response.request().method() === "GET",
  );
  await cover.getByRole("button", { name: "更新封面" }).click();
  const request = await received.promise;
  assert((await firstRead).ok(), "the first list read can succeed before the timed-out upload commits");
  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  const confirmBack = page.getByRole("dialog", { name: "放弃未保存的修改？", exact: true });
  await confirmBack.getByRole("button", { name: "放弃并返回", exact: true }).click();
  await row.getByText("核对封面状态并打开").waitFor();
  const { url, method, headers, body } = request;
  const committed = await fetch(url, {
    method,
    body,
    headers: {
      authorization: headers.authorization,
      "content-type": headers["content-type"],
      "if-match": headers["if-match"],
    },
  });
  assert(committed.ok, `the original upload eventually commits (HTTP ${committed.status})`);
  await row.click();
  await editor.waitFor();
  await openTab(editor, "作品封面");
  assert(Number(await zoom.inputValue()) === newZoom, "opening the draft re-reads the late committed crop");
  return newZoom;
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
