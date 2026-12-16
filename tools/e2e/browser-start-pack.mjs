import { checkStaleVisibility, returnToPublicCatalogue, waitForPublicCard } from "./browser-publication.mjs";
import { acquisitionHeaders, assert, sleep, tokens } from "./harness.mjs";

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
    const create = page.getByRole("region", { name: "新建项目", exact: true });
    await create.waitFor({ state: "visible" });
    await create.getByRole("textbox", { name: "标题", exact: true }).fill("E2E 开局骑士团");
    await create.getByRole("combobox", { name: "主要分类（必选）", exact: true }).selectOption("开局设定");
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

    const editor = page.getByRole("region", { name: "E2E 开局骑士团 · 编辑项目", exact: true });
    await editor.waitFor({ state: "visible" });
    await editor
      .getByRole("tab", { name: /^版本更新与文件/ })
      .first()
      .click();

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

    const startRow = editor.getByRole("region", { name: "开局设定" });
    await startRow.getByRole("button", { name: /^查看明细/ }).click();
    await editor.getByText("[工坊] 边境骑士团 · 开局：雪夜哨站").waitFor({ state: "visible" });
    await editor.getByText("[工坊] 边境骑士团 · 装备：制式长剑").waitFor({ state: "visible" });

    const [uploadStartRes] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/files/start") && res.request().method() === "PUT"),
      startRow.getByRole("button", { name: "保存开局设定", exact: true }).click(),
    ]);
    assert(uploadStartRes.status() === 200, `start upload ${uploadStartRes.status()}`);
    await startRow.getByText("已保存", { exact: true }).waitFor({ state: "visible" });
    await startRow.getByRole("button", { name: "重新选择", exact: true }).waitFor({ state: "visible" });

    await editor.getByRole("button", { name: "核对送审", exact: true }).click();
    const [submitStartRes] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/submit") && res.request().method() === "POST"),
      page.waitForResponse((res) => res.url().includes("/api/v1/me/projects") && res.request().method() === "GET"),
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
    const receipt = page
      .locator(".workspace-project-row")
      .filter({ hasText: "E2E 开局骑士团" })
      .filter({ hasText: "已通过" });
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

    // Test same-tab revalidation, not cache invalidation: first check the public endpoint can see the write.
    await waitForPublicCard(api, "", startProjId, true);
    await returnToPublicCatalogue(page);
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
      `/api/v1/projects/${startProjId}/acquisitions`,
      { method: "POST", headers: acquisitionHeaders() },
      tokens.member,
    );
    assert(dlRes.response.status === 201, `start acquisition issue ${dlRes.response.status}`);
    const startUrl = JSON.parse(dlRes.body).downloads.find((f) => f.kind === "start")?.url;
    assert(Boolean(startUrl), "acquisitions includes start file");
    const downloadedPack = JSON.parse((await api(startUrl, {}, tokens.member)).body);
    assert(
      downloadedPack.id === `cw:${startProjId}` && downloadedPack.name === "[工坊] 边境骑士团",
      "downloaded start pack has normalized cw:<projectId> and [工坊] name",
    );
    await checkStaleVisibility({ page, editor, api, base, id: startProjId });
    await context.close();
  });
}
