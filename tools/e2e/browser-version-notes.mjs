import { assert, tokens } from "./harness.mjs";

async function checkConcurrentVersionNotes(ctx, desktop, projectId, versionId, previousComment) {
  const { base, browser, observePage, screenshot } = ctx;
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await mobile.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.member);
    const phone = await mobile.newPage();
    await observePage(phone);
    const phoneNotes = phone.getByRole("region", { name: "我的评分", exact: true });
    const putPath = "/api/v1/me/experience-notes/" + projectId + "/versions/" + versionId;
    const getPath = "/api/v1/me/experience-notes/" + projectId;
    const match = (method, path) => (res) => res.request().method() === method && new URL(res.url()).pathname === path;
    const waitForPhoneRead = () => phone.waitForResponse(match("GET", getPath));
    const openPhone = async () => {
      await phone.goto(base);
      await phone.locator(".card", { hasText: "E2E Project" }).first().locator(".card-title").click();
      await phoneNotes.getByRole("textbox", { name: "本版体验文字" }).waitFor();
    };
    const updatePhone = async (comment) => {
      const textbox = phoneNotes.getByRole("textbox", { name: "本版体验文字" });
      await phoneNotes.getByRole("button", { name: "3 星", exact: true }).click();
      await textbox.fill(comment);
      const [written, read] = await Promise.all([
        phone.waitForResponse(match("PUT", putPath)),
        waitForPhoneRead(),
        phoneNotes.getByRole("button", { name: "保存评分", exact: true }).click(),
      ]);
      assert(written.status() === 204 && read.ok(), "other device writes a genuine change and reads from D1");
      await phoneNotes.getByRole("combobox", { name: "查看版本评分" }).waitFor();
    };

    const notes = desktop.getByRole("region", { name: "我的评分", exact: true });
    const text = notes.getByRole("textbox", { name: "本版体验文字" });
    const save = notes.getByRole("button", { name: "保存评分", exact: true });
    const remove = notes.getByRole("button", { name: "删除评分", exact: true });
    const latest = notes.getByRole("region", { name: "最新评分", exact: true });
    const adopt = notes.getByRole("button", { name: "采用最新评分", exact: true });
    const readLatest = notes.getByRole("button", { name: "读取最新评分", exact: true });
    let writes = 0;
    const countWrites = (request) => {
      if (new URL(request.url()).pathname === putPath && ["PUT", "DELETE"].includes(request.method())) writes++;
    };
    desktop.on("request", countWrites);
    try {
      await openPhone();
      const firstUpdate = "New text from the phone";
      await updatePhone(firstUpdate);
      await notes.getByRole("button", { name: "4 星", exact: true }).click();
      const [stalePut] = await Promise.all([desktop.waitForResponse(match("PUT", putPath)), save.click()]);
      assert(stalePut.status() === 412, "an edit of stars only cannot replace a newer saved note");
      await notes.getByRole("alert").waitFor();
      assert((await text.inputValue()) === previousComment && (await save.isDisabled()), "retain and lock the draft");
      const retry = notes.getByRole("button", { name: "重试", exact: true });
      const expectCopyableDraft = async () => {
        assert(
          (await text.isVisible()) &&
            (await text.isEnabled()) &&
            !(await text.isEditable()) &&
            (await text.inputValue()) === previousComment &&
            (await notes.getByRole("button", { name: "4 星", pressed: true }).isVisible()) &&
            (await save.isDisabled()) &&
            (await remove.isDisabled()) &&
            !(await adopt.isVisible()) &&
            writes === 1,
          "a read outage keeps the local stars and selectable text, without unlocking stale writes or adoption",
        );
        await text.selectText();
        assert(
          (await text.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))) === previousComment,
          "the retained note can be selected for copying",
        );
      };
      for (const action of [readLatest, retry]) {
        const release = Promise.withResolvers();
        await desktop.route(
          `${base}${getPath}`,
          async (route) => {
            await release.promise;
            await route.fulfill({ status: 503, json: { error: "unavailable" } });
          },
          { times: 1 },
        );
        try {
          await Promise.all([desktop.waitForRequest(`${base}${getPath}`), action.click()]);
          await expectCopyableDraft();
        } finally {
          release.resolve();
        }
        await retry.waitFor();
        await expectCopyableDraft();
      }
      const stay = desktop.waitForEvent("dialog").then((dialog) => dialog.dismiss());
      await desktop.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();
      await stay;
      await expectCopyableDraft();
      await Promise.all([desktop.waitForResponse(match("GET", getPath)), retry.click()]);
      await latest.getByText(firstUpdate, { exact: true }).waitFor();
      assert((await text.inputValue()) === previousComment && writes === 1, "reading latest never applies the draft");
      await screenshot(desktop, "version-note-stale-draft");
      const declined = desktop.waitForEvent("dialog").then((dialog) => dialog.dismiss());
      await adopt.click();
      await declined;
      assert(
        (await text.inputValue()) === previousComment && (await save.isDisabled()),
        "declining adoption keeps the draft",
      );
      const accepted = desktop.waitForEvent("dialog").then((dialog) => dialog.accept());
      await adopt.click();
      await accepted;
      assert(
        (await text.inputValue()) === firstUpdate && (await save.isDisabled()) && writes === 1,
        "adopt without a PUT",
      );

      const secondUpdate = "Phone text after the desktop adopts";
      await updatePhone(secondUpdate);
      const [staleDelete] = await Promise.all([desktop.waitForResponse(match("DELETE", putPath)), remove.click()]);
      assert(staleDelete.status() === 412, "a stale delete cannot remove a newer note");
      await readLatest.waitFor();
      await openPhone();
      assert(
        (await phoneNotes.getByRole("textbox", { name: "本版体验文字" }).inputValue()) === secondUpdate,
        "authoritative readback still contains the second device's note",
      );
      await Promise.all([desktop.waitForResponse(match("GET", getPath)), readLatest.click()]);
      await latest.getByText(secondUpdate, { exact: true }).waitFor();
      await adopt.click();
      assert((await text.inputValue()) === secondUpdate && writes === 2, "adoption never repeats the delete");
      return secondUpdate;
    } finally {
      desktop.off("request", countWrites);
    }
  } finally {
    await mobile.close();
  }
}

export async function checkPrivateVersionNotes(ctx, state) {
  const { base, browser, observePage, api, screenshot, check } = ctx;
  const { project, experienceVersionId } = state;

  await check("browser private version notes save reload edit and delete independently", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript((token) => sessionStorage.setItem("cw_session_token", token), tokens.member);
    const page = await context.newPage();
    await observePage(page);
    const open = async () => {
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator(".card", { hasText: "E2E Project" }).first().locator(".card-title").click();
      await page.locator(".detail").waitFor({ state: "visible" });
      await page.getByRole("combobox", { name: "查看版本评分", exact: true }).waitFor();
    };
    await open();
    const notes = page.getByRole("region", { name: "我的评分", exact: true });
    const versions = notes.getByRole("combobox", { name: "查看版本评分", exact: true });
    const text = notes.getByRole("textbox", { name: "本版体验文字", exact: true });
    const mutate = async (button, method, suffix) => {
      const written = page.waitForResponse((item) => item.request().method() === method && item.url().endsWith(suffix));
      const refreshed = page.waitForResponse(
        (item) => item.request().method() === "GET" && item.url().endsWith(`/experience-notes/${project.project.id}`),
      );
      await notes.getByRole("button", { name: button, exact: true }).click();
      assert((await written).status() === 204, `${button} reaches exact version`);
      assert((await refreshed).status() === 200, "own notes refreshed after mutation");
      await versions.waitFor();
    };
    assert(
      (await versions.inputValue()) === experienceVersionId && (await text.inputValue()) === "",
      "current version starts blank in UI",
    );
    assert(
      (await notes.getByRole("button", { name: "5 星", exact: true }).getAttribute("aria-pressed")) === "false",
      "old stars not reused",
    );
    const expectDraft = async (stars, comment) => {
      assert(
        (await text.inputValue()) === comment &&
          (await notes.getByRole("button", { name: `${stars} 星`, exact: true }).getAttribute("aria-pressed")) ===
            "true",
        `version ${await versions.inputValue()} keeps its own comment and ${stars}-star rating`,
      );
    };
    await notes.getByRole("button", { name: "2 星", exact: true }).click();
    await text.fill("Current-version private experience");
    await versions.selectOption(project.workingVersionId);
    await expectDraft(5, "Private first-version experience");
    const save = notes.getByRole("button", { name: "保存评分", exact: true });
    assert(await save.isDisabled(), "a draft on another version cannot enable resubmitting this saved note");
    await notes.getByRole("button", { name: "4 星", exact: true }).click();
    await text.fill("Edited historical experience");
    const historyPath = `/versions/${project.workingVersionId}`;
    const interruptOnce = (path) =>
      page.route(`${base}/api/v1/me/${path}`, (route) => route.abort("internetdisconnected"), { times: 1 });
    await interruptOnce(`experience-notes/${project.project.id}${historyPath}`);
    await save.click();
    const writeError = notes.getByRole("alert");
    await writeError.waitFor();
    await versions.selectOption(experienceVersionId);
    await expectDraft(2, "Current-version private experience");
    assert(!(await writeError.isVisible()), "historical save failure does not follow the current version");
    await versions.selectOption(project.workingVersionId);
    await expectDraft(4, "Edited historical experience");
    await writeError.waitFor();
    // Same network failure, different operation. The global alert sits outside the modal.
    await interruptOnce(`likes/${project.project.id}`);
    await page.getByRole("region", { name: "社区互动" }).getByRole("button", { name: /点赞/ }).click();
    const alerts = page.getByRole("alert", { includeHidden: true });
    await alerts.nth(1).waitFor();
    await mutate("保存评分", "PUT", historyPath);
    assert(!(await writeError.isVisible()) && (await alerts.count()) === 1, "retry clears only the rating error");
    const saved = await api(`/api/v1/me/experience-notes/${project.project.id}`, {}, tokens.member);
    assert(
      JSON.parse(saved.body).versions.find((version) => version.projectVersionId === experienceVersionId)?.note ===
        null,
      "switching versions and saving history must not submit the current draft",
    );
    await versions.selectOption(experienceVersionId);
    await expectDraft(2, "Current-version private experience");
    await mutate("保存评分", "PUT", `/versions/${experienceVersionId}`);
    assert(await save.isDisabled(), "after saving, an untouched editor cannot overwrite a newer note from elsewhere");
    await text.fill("Current-version private experience ");
    assert(await save.isDisabled(), "typing trailing space does not enable save");
    const refreshedComment = "Saved from another session";
    const currentPath = `/experience-notes/${project.project.id}/versions/${experienceVersionId}`;
    const externalSave = await api(
      `/api/v1/me${currentPath}`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rating: 5, comment: refreshedComment }),
      },
      tokens.member,
    );
    assert(externalSave.response.status === 204, "same member saves newer current note from another session");
    await versions.selectOption(project.workingVersionId);
    await notes.getByRole("button", { name: "3 星", exact: true }).click();
    await mutate("保存评分", "PUT", historyPath);
    await versions.selectOption(experienceVersionId);
    await notes.locator('button[aria-label="5 星"][aria-pressed="true"]').waitFor();
    await expectDraft(5, refreshedComment);
    assert(await save.isDisabled(), "after refreshing, old padding cannot resurrect the stale note as a draft");
    let repeatedWrites = 0;
    const countWrites = (request) => {
      if (request.method() === "PUT" && request.url().endsWith(currentPath)) repeatedWrites++;
    };
    page.on("request", countWrites);
    await save.evaluate((button) => button.click());
    await open();
    page.off("request", countWrites);
    assert(repeatedWrites === 0, "an unchanged save cannot send a stale write after refresh");
    await expectDraft(5, refreshedComment);
    const latestComment = await checkConcurrentVersionNotes(
      ctx,
      page,
      project.project.id,
      experienceVersionId,
      refreshedComment,
    );
    await versions.selectOption(project.workingVersionId);
    assert((await text.inputValue()) === "Edited historical experience", "historical edit persists after reload");
    assert(
      (await notes.getByRole("button", { name: "3 星", exact: true }).getAttribute("aria-pressed")) === "true",
      "historical rating retained",
    );
    await screenshot(page, "version-note-history");
    await mutate("删除评分", "DELETE", `/versions/${project.workingVersionId}`);
    await versions.locator("option").filter({ hasText: "已记备忘" }).waitFor({ state: "detached" });
    assert((await text.inputValue()) === latestComment, "historical deletion leaves current note");
    const retained = notes.getByRole("region", { name: "未标版本的旧备忘", exact: true });
    assert(
      (await retained.textContent()).includes("Retained old note without version evidence"),
      "old unversioned text remains separate",
    );
    await mutate("删除这条旧备忘", "DELETE", "/unversioned");
    await retained.waitFor({ state: "detached" });
    await versions.waitFor();
    await mutate("删除评分", "DELETE", `/versions/${experienceVersionId}`);
    await open();
    assert(
      (await text.inputValue()) === "" && (await versions.locator("option").count()) === 1,
      "deleted notes remain absent after reload",
    );
    await screenshot(page, "version-note-current-blank");
    const final = await api(`/api/v1/me/experience-notes/${project.project.id}`, {}, tokens.member);
    const data = JSON.parse(final.body);
    assert(
      data.versions.length === 1 && data.versions[0].note === null && data.unversionedNote === null,
      "UI mutations reached D1 exactly",
    );
    await context.close();
  });
}
