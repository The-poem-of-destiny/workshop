import { expect, it } from "vitest";
import { buildFixPrompt, buildReportMarkdown, runLocalCheck } from "../web/src/features/projects/authoring/checker";

const draft = {
  saved: {
    worldbook: { entries: [{ uid: 1, content: "<% if (%>" }] },
    regex: [{ scriptName: "broken", replaceString: "<script>if (</script>" }],
  },
  expectedCounts: { worldbook: 1, regex: 1, start: 0 },
};
const regex = { type: "regex", fileName: "fixed.json", text: '{"scriptName":"fixed","replaceString":"ok"}' } as const;
const book = { type: "worldbook", fileName: "book.json", text: '{"entries":[{"uid":1,"content":"ok"}]}' } as const;

it("checks inherited content and only replaces the pending file kind", () => {
  const findings = (pending: Parameters<typeof runLocalCheck>[0]) =>
    runLocalCheck(pending, null, draft).check?.warnings.map((warning) => warning.ruleId);
  expect(findings([regex])).toEqual(["EJS-PARSE"]);
  expect(findings([book])).toEqual(["JS-PARSE"]);
  expect(findings([])?.sort()).toEqual(["EJS-PARSE", "JS-PARSE"]);
  expect(runLocalCheck([book, regex], null, draft).check?.gate).toBe("pass");
  const report = buildReportMarkdown(runLocalCheck([regex], null, draft).check!);
  expect(report).toContain("<% if (%>");
  expect(report).not.toContain("<script>if (</script>");
});

it("distinguishes a removed asset from an incomplete read", () => {
  const removed = { saved: {}, expectedCounts: { worldbook: 0, regex: 0, start: 0 } };
  expect(runLocalCheck([book], null, removed).check?.gate).toBe("pass");
  expect(runLocalCheck([book], null, { ...removed, expectedCounts: draft.expectedCounts }).check).toBeNull();
  expect(runLocalCheck([book], null, { ...draft, expectedCounts: removed.expectedCounts }).check).toBeNull();
});

it("uses the inherited write for both the submission gate and the declaration suggestion", () => {
  const worldbook = { entries: [{ content: "<% setMessageVar('stat_data.事件.阶段', 'done'); %>" }] };
  const result = runLocalCheck([regex], null, { ...draft, saved: { ...draft.saved, worldbook } });
  expect(result.check?.gate).toBe("block");
  expect(result.variablePreview).toMatchObject({
    status: "ready",
    fileCount: 1,
    warnings: [{ candidate: { scope: "stat_data", path: "事件.阶段", access: "write" } }],
  });
});

it("keeps author declaration actions out of AI code repair, without hiding them from reports", () => {
  const formOnly = {
    ...book,
    text: JSON.stringify({
      entries: [
        { content: "<% setMessageVar('stat_data.事件.阶段', 'done'); %>" },
        { content: "<% setMessageVar('stat_data', {}); %>" },
      ],
    }),
  };
  const check = runLocalCheck([formOnly, regex], null, draft).check!;
  expect(check.gate).toBe("block");
  expect(buildReportMarkdown(check)).toContain("[VAR1]");
  expect(buildReportMarkdown(check)).toContain("[VAR3]");
  expect(buildFixPrompt(check.warnings, check.files)).toContain("变量使用声明");
  const mixed = runLocalCheck([formOnly], null, draft).check!;
  const prompt = buildFixPrompt(mixed.warnings, mixed.files);
  expect(prompt).toContain("[JS-PARSE]");
  expect(prompt).not.toMatch(/VAR1|VAR3|setMessageVar/);
  const syntax = runLocalCheck([regex], null, draft).check!;
  expect(buildReportMarkdown(syntax)).not.toContain("统计：阻断");
});

it("shows the offending row for a metadata-swallowing comment, including on inherited books", () => {
  const worldbook = { entries: [{ content: "<%# broken" }] };
  const fresh = runLocalCheck([{ ...book, text: JSON.stringify(worldbook) }], null, draft);
  const saved = runLocalCheck([regex], null, { ...draft, saved: { ...draft.saved, worldbook } });
  for (const result of [fresh, saved])
    expect(result).toMatchObject({
      check: null,
      variablePreview: { status: "incomplete", message: expect.stringMatching(/第 1 条.*未闭合的 EJS 注释/) },
    });
});
