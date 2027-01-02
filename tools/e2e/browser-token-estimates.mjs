import { assert } from "./harness.mjs";

export const mixedTokenWorldbook = {
  entries: [
    // One token per digit keeps the 90-token baseline independent of the Chinese text weights.
    { uid: 1, comment: "测试世界书条目", content: "0123456789".repeat(9) },
    { uid: 2, comment: "对照条目", content: "潮汐" },
  ],
};

export async function checkMixedTokenEstimate(editor) {
  await editor
    .getByRole("tab", { name: /^变量与 Token/ })
    .first()
    .click();
  const details = editor.locator("details").filter({ hasText: "按单个世界书条目微调" });
  if (!(await details.evaluate((el) => el.open))) {
    await details.locator("summary").click();
  }
  // One enabled entry uses automatic normal and a manual peak; the other is a valid range.
  const peak = editor.getByRole("textbox", { name: /测试世界书条目 最高下限或单值$/ });
  const manual = [
    [/对照条目 常态下限或单值$/, "50"],
    [/对照条目 常态上限$/, "110"],
    [/对照条目 最高下限或单值$/, "95"],
    [/对照条目 最高上限$/, "110"],
  ];
  for (const [name, value] of manual) await editor.getByRole("textbox", { name }).fill(value);
  const save = editor.getByRole("button", { name: "保存草稿", exact: true });
  await peak.fill("80");
  assert(await save.isDisabled(), "conflicting totals must not be saved");
  const estimate = editor.locator(".token-estimate-system-ref");
  assert(
    await estimate.filter({ hasText: /未保存.*140.*200.*175.*190/s }).isVisible(),
    "show the rejected mixed ranges, not the unrelated all-automatic estimate",
  );
  assert(
    await peak.and(editor.getByRole("textbox", { description: /90.*80.*90.*清空/ })).isVisible(),
    "the affected input explains the automatic estimate and how to restore it",
  );
  await peak.fill("90");
  assert(await save.isEnabled(), "raising the affected peak restores saving");
  await peak.fill("80");
  await peak.fill("");
  assert(await save.isEnabled(), "removing the override also restores saving");
  for (const [name] of manual) await editor.getByRole("textbox", { name }).fill("");
}
