import { assert } from "./harness.mjs";

export async function openEditorTab(editor, label) {
  await editor
    .getByRole("tab", { name: new RegExp(`^${label}`) })
    .first()
    .click();
}

export function selectJsonFile(editor, kind, name, json) {
  return editor.locator(`#${kind}-file`).setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(typeof json === "string" ? json : JSON.stringify(json)),
  });
}

// Hold dispatch, not the response. The Worker must still see the original request.
export async function holdNextRequest(page, url) {
  const release = Promise.withResolvers();
  await page.route(
    url,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  return release.resolve;
}

async function selectRange(locator, start, end) {
  await locator.evaluate(
    (el, [s, e]) => {
      el.focus();
      el.setSelectionRange(s, e);
    },
    [start, end],
  );
}

export async function checkMarkdownToolbarAndUndo(page, editor) {
  const description = editor.getByRole("textbox", { name: "作品详细介绍（支持 Markdown）", exact: true });
  await description.fill("前往旧码头看看");
  await selectRange(description, 2, 5);
  await editor.getByRole("button", { name: "加粗", exact: true }).click();
  assert((await description.inputValue()) === "前往**旧码头**看看", "bold wraps selected text instead of replacing it");
  await page.keyboard.press("ControlOrMeta+z");
  assert((await description.inputValue()) === "前往旧码头看看", "undo restores text after markdown toolbar formatting");

  await selectRange(description, 2, 5);
  await editor.getByRole("button", { name: "行内代码", exact: true }).click();
  assert((await description.inputValue()) === "前往`旧码头`看看", "inline code wraps selected text");

  for (const [buttonName, expected] of [
    ["插入二级标题", "## 旧码头"],
    ["列表", "- 旧码头"],
    ["引用", "> 旧码头"],
  ]) {
    await description.fill("旧码头");
    await selectRange(description, 0, 3);
    await editor.getByRole("button", { name: buttonName, exact: true }).click();
    assert((await description.inputValue()) === expected, `${buttonName} prefixes selected text`);
  }
  await description.fill("");
}

export async function checkSubmissionTokenJump(page, editor, review) {
  await openEditorTab(editor, "版本更新与文件");
  await editor.locator("summary").filter({ hasText: "补充整包 Token 实测" }).click();
  const constantMin = editor.getByRole("textbox", { name: "常态占用下限或单值", exact: true });
  const constantMax = editor.getByRole("textbox", { name: "常态占用上限", exact: true });
  const peakMin = editor.getByRole("textbox", { name: "最高占用下限或单值", exact: true });

  await constantMin.fill("90");
  await peakMin.fill("80");
  await openEditorTab(editor, "作品资料");
  await review.click();
  const dialog = page.getByRole("dialog", { name: "核对发版清单并送审", exact: true });
  await dialog.waitFor({ state: "visible" });
  await dialog.getByRole("button", { name: "前往修改", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "最高占用下限或单值");
  assert(
    (await constantMin.inputValue()) === "90" && (await peakMin.inputValue()) === "80",
    "jumping to invalid peak preserves entered values",
  );

  await peakMin.fill("");
  await constantMin.fill("120");
  await constantMax.fill("80");
  await openEditorTab(editor, "作品资料");
  await review.click();
  await dialog.waitFor({ state: "visible" });
  await dialog.getByRole("button", { name: "前往修改", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "常态占用下限或单值");
  assert(
    (await constantMin.inputValue()) === "120" && (await constantMax.inputValue()) === "80",
    "jumping to reversed normal range focuses normal field and preserves values",
  );

  await constantMin.fill("");
  await constantMax.fill("");
  await openEditorTab(editor, "作品资料");
}

export async function checkUnfinishedDependencyLocate(editor) {
  await openEditorTab(editor, "进阶声明");
  await editor.getByText("前置依赖、冲突与推荐搭配", { exact: true }).click();
  await editor.getByRole("button", { name: "+ 添加前置依赖" }).click();
  await editor
    .getByRole("status")
    .filter({ hasText: /前置依赖.*1/ })
    .waitFor();
  await editor.getByRole("button", { name: "去修改" }).click();
  const missing = editor.getByRole("textbox", { name: "对象说明" });
  const targetHandle = await missing.elementHandle();
  assert(targetHandle !== null, "unfinished dependency textbox is rendered");
  await missing
    .page()
    .waitForFunction((el) => el === document.activeElement && el.getAttribute("aria-invalid") === "true", targetHandle);
  await editor.getByRole("button", { name: "移除依赖" }).click();
}

export async function checkUnloadOnInput(field, edit, dirty) {
  // A second Playwright action would miss a gap between the edit and its parent's next render.
  const sample = await field.evaluateHandle((input) => {
    const blocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    const result = { before: blocked() };
    window.addEventListener(
      "input",
      (event) => {
        if (event.target === input) result.after = blocked();
      },
      { once: true },
    );
    return result;
  });
  await edit();
  const { before, after } = await sample.jsonValue();
  await sample.dispose();
  assert(before === !dirty && after === dirty, `unload protection on input: ${before} → ${after}, expected ${dirty}`);
}

export async function checkFailedLogout(page, title) {
  await checkUnloadOnInput(title, () => title.fill("登出前的修改"), true);
  const endpoint = "**/api/v1/sessions/current";
  const release = Promise.withResolvers();
  await page.route(
    endpoint,
    async (route) => {
      await release.promise;
      await route.fulfill({ status: 503, body: "unavailable" });
    },
    { times: 1 },
  );
  const prompt = page.getByRole("dialog", { name: "放弃未保存的修改？" });
  const field = await title.elementHandle();
  await page.getByRole("button", { name: /账号菜单/ }).click();
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  try {
    await Promise.all([page.waitForRequest(endpoint), prompt.getByRole("button", { name: "放弃并离开" }).click()]);
    // Browsers may force a second close request even if the first was canceled.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await field.evaluate((input) => input.focus());
    await page.keyboard.type("x");
    assert((await field.inputValue()) === "登出前的修改", "a pending logout must prevent new edits");
  } finally {
    release.resolve();
    await field.dispose();
  }
  await page
    .getByText(/退出登录失败/)
    .first()
    .waitFor();
  await page.getByRole("button", { name: "关闭提示", exact: true }).first().click();
  await title.fill("E2E Taxonomy Draft");
  await page.getByRole("banner").getByRole("button", { name: "浏览工坊", exact: true }).click();
  await prompt.getByRole("button", { name: "取消", exact: true }).click();
  assert((await title.inputValue()) === "E2E Taxonomy Draft", "a failed logout cannot disable draft protection");
}
