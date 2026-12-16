import { assert } from "./harness.mjs";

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

export async function checkSubmissionTokenJump(page, editor, openTab, review) {
  await openTab(editor, "进阶声明");
  const constantMin = editor.getByRole("textbox", { name: "常态占用下限或单值", exact: true });
  const constantMax = editor.getByRole("textbox", { name: "常态占用上限", exact: true });
  const peakMin = editor.getByRole("textbox", { name: "最高占用下限或单值", exact: true });

  await constantMin.fill("90");
  await peakMin.fill("80");
  await openTab(editor, "作品资料");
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
  await openTab(editor, "作品资料");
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
  await openTab(editor, "作品资料");
}
