import { deepStrictEqual } from "node:assert";
import { assert, closeContext, tokens } from "./harness.mjs";

export async function runWorldbookEstimateReceiptCheck({ api, base, browser, check, observePage }) {
  await check("browser keeps the surviving worldbook estimate when the project list fails after deletion", async () => {
    const range = (value) => ({ min: value, max: value });
    const override = (constant, peak) => ({ constant: range(constant), peak: range(peak) });
    const first = override(30, 50);
    const second = override(130, 150);
    const authorTokenEstimate = {
      schemaVersion: 1,
      ...override(160, 200),
      entries: { "index:0": first, "index:1": second },
    };
    const expected = { schemaVersion: 1, ...second, entries: { "index:0": second } };
    const title = "E2E Delete Estimate";
    const call = async (path, method, body, rowVersion) => {
      const result = await api(
        path,
        {
          method,
          body: JSON.stringify(body),
          headers: { "content-type": "application/json", ...(rowVersion ? { "if-match": String(rowVersion) } : {}) },
        },
        tokens.author,
      );
      assert(result.response.ok, `authoring ${method} ${path} ${result.response.status}`);
      return JSON.parse(result.body);
    };
    const draft = await call("/api/v1/projects", "POST", { title, projectType: "角色" });
    const project = `/api/v1/projects/${draft.project.id}`;
    const same = { comment: "白帆", content: "海风" };
    const uploaded = await call(
      `${project}/versions/${draft.workingVersionId}/files/worldbook`,
      "PUT",
      { entries: [same, same] },
      draft.rowVersion,
    );
    await call(project, "PATCH", { authorTokenEstimate }, uploaded.rowVersion);

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      await context.addInitScript((token) => localStorage.setItem("cw_session_token", token), tokens.author);
      const page = await context.newPage();
      await observePage(page);
      await page.goto(base, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "我的项目", exact: true }).click();
      await page.locator(".workspace-project-row").filter({ hasText: title }).click();
      const editor = page.getByRole("region", { name: `${title} · 编辑项目`, exact: true });
      const writes = [];
      page.on("request", (req) => {
        if (new URL(req.url()).pathname.startsWith(project) && req.method() !== "GET") writes.push(req.method());
      });
      await editor
        .getByRole("tab", { name: /^世界书/ })
        .first()
        .click();
      await editor.getByRole("button", { name: /^管理已保存世界书/ }).click();
      const row = editor.getByRole("button", { name: /删除已保存条目.*文件内第 1 条/ });
      await row.click();
      await page.route(
        "**/api/v1/me/projects",
        (route) =>
          route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "稍后再试" } } }),
        { times: 1 },
      );
      const [deleted, failed] = await Promise.all([
        page.waitForResponse((res) => res.request().method() === "DELETE" && res.url().includes("/entries/worldbook/")),
        page.waitForResponse((res) => res.url().endsWith("/api/v1/me/projects") && res.status() === 503),
        page.getByRole("button", { name: "确认删除条目", exact: true }).click(),
      ]);
      assert(deleted.ok() && failed.status() === 503, "deletion succeeds even when its follow-up read fails");
      await editor
        .getByRole("tab", { name: /^基本资料/ })
        .first()
        .click();
      const summary = editor.getByRole("textbox", { name: "卡片简介（选填）" });
      await summary.fill("这里只修改简介");
      const [saved] = await Promise.all([
        page.waitForResponse((res) => new URL(res.url()).pathname === project && res.request().method() === "PATCH"),
        editor.getByRole("button", { name: "保存草稿", exact: true }).click(),
      ]);
      assert(saved.ok(), "summary can be saved after the deletion receipt");
      deepStrictEqual(writes, ["DELETE", "PATCH"], "a failed refresh must not trigger another write");
      const latest = (await call("/api/v1/me/projects", "GET")).items.find(
        (item) => item.project.id === draft.project.id,
      );
      deepStrictEqual(latest?.authorTokenEstimate, expected, "summary edit must not restore the deleted estimate");
      assert(latest?.project.summary === "这里只修改简介", "summary edit is persisted");
    } finally {
      await closeContext(context);
    }
  });
}
