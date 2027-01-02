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
  return JSON.parse(res.body);
}

async function openDraftReleaseTab(browser, base, observePage, title) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
  const page = await context.newPage();
  await observePage(page);
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "我的项目", exact: true }).click();
  const row = page.locator(".workspace-project-row").filter({ hasText: title });
  await row.waitFor({ state: "visible" });
  await row.click();
  const editor = page.getByRole("region", { name: `${title} · 编辑项目`, exact: true });
  await editor.waitFor({ state: "visible" });
  await editor
    .getByRole("tab", { name: /^世界书/ })
    .first()
    .click();
  return { context, page, editor };
}

function makeWorldbookJson(label, content) {
  return JSON.stringify({
    entries: [{ uid: 1, key: [label], comment: label, content }],
  });
}

function makeRegexJson(name) {
  return JSON.stringify([
    {
      scriptName: name,
      findRegex: "/foo/g",
      replaceString: "bar",
      placement: [2],
    },
  ]);
}

export async function runUploadRecoveryChecks(ctx) {
  const { base, browser, observePage, api, check } = ctx;

  await check("top-bar save lost receipt verifies without duplicate upload and continues remaining files", async () => {
    const title = "E2E 上传核对 · 顶部保存";
    const created = await createDraftProject(api, title);
    const { project, workingVersionId } = created;
    const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
    try {
      await editor.locator("#worldbook-file").setInputFiles({
        name: "local-book.json",
        mimeType: "application/json",
        buffer: Buffer.from(makeWorldbookJson("核对条目", "顶部保存失联测试正文"), "utf8"),
      });
      await editor.getByRole("tab", { name: /^正则/ }).first().click();
      await editor.locator("#regex-file").setInputFiles({
        name: "local-regex.json",
        mimeType: "application/json",
        buffer: Buffer.from(makeRegexJson("核对正则"), "utf8"),
      });

      let worldbookPuts = 0;
      let regexPuts = 0;
      await page.route(`**/projects/${project.id}/versions/${workingVersionId}/files/worldbook`, async (route) => {
        if (route.request().method() !== "PUT") return route.continue();
        worldbookPuts += 1;
        if (worldbookPuts === 1) {
          const committed = await route.fetch();
          assert(committed.status() === 200, `worldbook committed ${committed.status()}`);
          await route.fulfill({ status: 503, body: "synthetic lost receipt" });
          return;
        }
        await route.continue();
      });
      await page.route(`**/projects/${project.id}/versions/${workingVersionId}/files/regex`, async (route) => {
        if (route.request().method() === "PUT") regexPuts += 1;
        await route.continue();
      });

      const saveBtn = editor.getByRole("button", { name: "保存草稿", exact: true });
      const submitBtn = editor.getByRole("button", { name: "核对送审", exact: true });
      const [lostRes] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/files/worldbook") && res.request().method() === "PUT"),
        saveBtn.click(),
      ]);
      assert(lostRes.status() === 503, `expected synthetic 503, got ${lostRes.status()}`);

      const verifyBtn = page.getByRole("button", { name: "核对上传结果", exact: true });
      await verifyBtn.waitFor({ state: "visible" });
      await page.getByText("未收到上传结果。请先核对，避免重复上传。").waitFor({ state: "visible" });
      assert(await saveBtn.isDisabled(), "top-bar save must be disabled during upload recovery");
      assert(await submitBtn.isDisabled(), "top-bar submit must be disabled during upload recovery");
      assert(worldbookPuts === 1, `expected 1 worldbook PUT, got ${worldbookPuts}`);
      assert(regexPuts === 0, `flush must stop before regex upload, got ${regexPuts}`);

      const [regexRes] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/files/regex") && res.request().method() === "PUT"),
        verifyBtn.click(),
      ]);
      assert(regexRes.status() === 200, `remaining regex upload ${regexRes.status()}`);
      await verifyBtn.waitFor({ state: "hidden" });
      assert(worldbookPuts === 1, `verify must not duplicate worldbook upload, got ${worldbookPuts}`);
      assert(regexPuts === 1, `expected 1 regex upload after verify, got ${regexPuts}`);

      const rxRow = editor.getByRole("region", { name: "正则" });
      await rxRow.getByText("已保存", { exact: true }).waitFor({ state: "visible" });
      await editor
        .getByRole("tab", { name: /^世界书/ })
        .first()
        .click();
      await editor
        .getByRole("region", { name: "世界书" })
        .getByText("已保存", { exact: true })
        .waitFor({ state: "visible" });
    } finally {
      await closeContext(context);
    }
  });

  for (const receipt of ["normal", "lost", "retry"]) {
    await check(`pre-submit flush reports unmatched Token annotations after ${receipt} upload receipt`, async () => {
      const title = `E2E 上传核对 · 送审前保存 · ${receipt}`;
      const created = await createDraftProject(api, title, {
        schemaVersion: 1,
        entries: { "uid:absent": { constant: { min: 100, max: 100 }, peak: { min: 200, max: 200 } } },
      });
      const { project, workingVersionId } = created;
      const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
      try {
        await editor.locator("#worldbook-file").setInputFiles({
          name: "submit-book.json",
          mimeType: "application/json",
          buffer: Buffer.from(makeWorldbookJson("送审核对条目", "送审前失联测试正文"), "utf8"),
        });

        let worldbookPuts = 0;
        let submitPosts = 0;
        await page.route(`**/projects/${project.id}/versions/${workingVersionId}/files/worldbook`, async (route) => {
          if (route.request().method() !== "PUT") return route.continue();
          worldbookPuts += 1;
          if (receipt === "normal" || worldbookPuts > 1) return route.continue();
          if (receipt === "lost") {
            const committed = await route.fetch();
            assert(committed.status() === 200, `pre-submit worldbook committed ${committed.status()}`);
          }
          await route.fulfill({ status: 503, body: "synthetic lost receipt" });
        });
        await page.route(`**/projects/${project.id}/versions/${workingVersionId}/submit`, async (route) => {
          if (route.request().method() === "POST") submitPosts += 1;
          await route.continue();
        });

        await editor.getByRole("button", { name: "核对送审", exact: true }).click();
        const submitResponse = page.waitForResponse(
          (res) => res.url().endsWith("/submit") && res.request().method() === "POST",
        );
        const [upload] = await Promise.all([
          page.waitForResponse((res) => res.url().endsWith("/files/worldbook") && res.request().method() === "PUT"),
          page.getByRole("button", { name: "自动保存并提交审核", exact: true }).click(),
        ]);
        assert(
          upload.status() === (receipt === "normal" ? 200 : 503),
          `unexpected first upload status ${upload.status()}`,
        );

        if (receipt !== "normal") {
          const verifyBtn = page.getByRole("button", { name: "核对上传结果", exact: true });
          await verifyBtn.waitFor();
          assert(worldbookPuts === 1 && submitPosts === 0, "do not submit before an uncertain upload is verified");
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
          worldbookPuts === (receipt === "retry" ? 2 : 1),
          "only resend uploads that the row version did not commit",
        );
        assert(submitPosts === 1, `expected 1 submit POST, got ${submitPosts}`);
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
        const { project, workingVersionId, rowVersion } = created;
        const { context, page, editor } = await openDraftReleaseTab(browser, base, observePage, title);
        try {
          await editor.locator("#worldbook-file").setInputFiles({
            name: "window-a.json",
            mimeType: "application/json",
            buffer: Buffer.from(makeWorldbookJson("窗口A条目", "来自窗口A的内容"), "utf8"),
          });

          let worldbookPuts = 0;
          let submitPosts = 0;
          await page.route(`**/projects/${project.id}/versions/${workingVersionId}/files/worldbook`, async (route) => {
            if (route.request().method() !== "PUT") return route.continue();
            worldbookPuts += 1;
            await route.fulfill({ status: 503, body: "synthetic network failure" });
          });
          await page.route(`**/projects/${project.id}/versions/${workingVersionId}/submit`, async (route) => {
            if (route.request().method() === "POST") submitPosts += 1;
            await route.continue();
          });

          if (mode === "save") {
            const [lostRes] = await Promise.all([
              page.waitForResponse((res) => res.url().endsWith("/files/worldbook") && res.request().method() === "PUT"),
              editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
            ]);
            assert(lostRes.status() === 503, `conflict(${mode}) synthetic 503, got ${lostRes.status()}`);
          } else {
            await editor.getByRole("button", { name: "核对送审", exact: true }).click();
            const [lostRes] = await Promise.all([
              page.waitForResponse((res) => res.url().endsWith("/files/worldbook") && res.request().method() === "PUT"),
              page.getByRole("button", { name: "自动保存并提交审核", exact: true }).click(),
            ]);
            assert(lostRes.status() === 503, `conflict(${mode}) synthetic 503, got ${lostRes.status()}`);
          }

          const verifyBtn = page.getByRole("button", { name: "核对上传结果", exact: true });
          await verifyBtn.waitFor({ state: "visible" });

          // Simulate another window committing a different worldbook to the same working version.
          const otherBook = makeWorldbookJson("窗口B条目", "来自另一窗口的内容，不可被覆盖");
          const otherRes = await api(
            `/api/v1/projects/${project.id}/versions/${workingVersionId}/files/worldbook`,
            {
              method: "PUT",
              headers: {
                "content-type": "application/json",
                "content-length": String(Buffer.byteLength(otherBook)),
                "if-match": String(rowVersion),
              },
              body: otherBook,
            },
            tokens.author,
          );
          assert(otherRes.response.status === 200, `other window upload ${otherRes.response.status}: ${otherRes.body}`);

          await verifyBtn.click();
          await page.getByText(/服务器上的草稿与本次操作不符，未覆盖任何资料/).waitFor({ state: "visible" });
          assert(
            (await page.getByRole("button", { name: "重试上传", exact: true }).count()) === 0,
            `conflict(${mode}) must not offer retry`,
          );
          assert(
            await editor.getByRole("button", { name: "保存草稿", exact: true }).isDisabled(),
            `conflict(${mode}) must keep top-bar save disabled`,
          );
          assert(worldbookPuts === 1, `conflict(${mode}) must not resend worldbook, got ${worldbookPuts}`);
          assert(submitPosts === 0, `conflict(${mode}) must not submit, got ${submitPosts}`);

          // Local pending selection is preserved (not marked saved).
          const wbRow = editor.getByRole("region", { name: "世界书" });
          assert(
            (await wbRow.getByText("已保存", { exact: true }).count()) === 0,
            `conflict(${mode}) must keep local file pending`,
          );
          await wbRow.getByRole("button", { name: "撤销 window-a.json" }).waitFor({ state: "visible" });

          // Confirm via API that the other window's worldbook was NOT overwritten.
          const storedRes = await api(
            `/api/v1/projects/${project.id}/versions/${workingVersionId}/files/worldbook`,
            {},
            tokens.author,
          );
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
