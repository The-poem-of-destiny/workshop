import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseDestinedMetaYaml } from "../src/ejs-checker/destined-meta.mjs";
import { analyzeLocalProjectCode, analyzeProjectCodeV2, routeGate, toUploaderCodeCheck } from "../src/index.mjs";

function checkWorldbook(content, analyze = analyzeProjectCodeV2) {
  return analyze([
    {
      fileName: "wb.json",
      type: "worldbook",
      text: JSON.stringify({ entries: [{ uid: 1, name: "测试条目", content }] }),
    },
  ]);
}

function metaFindings(report) {
  return report.findings.filter((item) => item.ruleId === "DESTINED-META");
}

test("accepts valid destined_meta v1 across block, flow, -%> trim, and zero-indent list forms", () => {
  const validCases = [
    [
      "<%#",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies:",
      "      - kind: worldbook        # 省略默认 worldbook",
      '        target: "[种族-东方龙裔]"',
      "        match: tag             # exact | prefix | tag | id",
      '        reason: "依赖龙裔种族设定"',
      "    conflicts:",
      "      - mode: conflict         # conflict | override",
      '        target: "[DLC][玩法机制][命运抽卡阿比核心]"',
      "        match: prefix",
      "        reason: '同为抽卡核心系统'",
      "      - mode: override",
      "        kind: regex",
      "        target: 主界面美化",
      "        match: id",
      "%>",
      "正常世界书正文。",
    ].join("\n"),
    // Omitted version, omitted kind/match, -%> closing, zero-indented list under key
    [
      "<%#",
      "destined_meta:",
      "  relations:",
      "    dependencies:",
      '    - target: "[种族-精灵]"',
      "    conflicts:",
      "    - mode: override",
      '      target: "[本体][系统]旧规则"',
      "-%>",
    ].join("\n"),
    // Single-line and multiline flow forms
    '<%# destined_meta: { version: 1, relations: { dependencies: [{ target: "[标签A]" }], conflicts: [{ mode: conflict, kind: regex, target: "rx-1", match: id }] } } %>',
    [
      "<%#",
      "destined_meta: {",
      "  version: 1,",
      "  relations: {",
      "    dependencies: [],",
      "    conflicts: [",
      '      { mode: "override", target: "[本体]状态", reason: "替换状态说明" },',
      "    ],",
      "  },",
      "}",
      "%>",
    ].join("\n"),
    // After @@private decorator
    [
      "@@private",
      "<%#",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies:",
      '      - target: "[核心]"',
      "%>",
      "<% const x = 1; void x; %>",
    ].join("\n"),
    // Empty dependencies: / conflicts: (MINOR #10: parsed as null, treated tolerantly as empty lists)
    ["<%#", "destined_meta:", "  version: 1", "  relations:", "    dependencies:", "    conflicts:", "%>"].join("\n"),
    [
      "<%#",
      "---",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies: null",
      "    conflicts: ~",
      "...",
      "ignored_after_doc_end: [unclosed",
      "%>",
    ].join("\n"),
  ];

  for (const content of validCases) {
    const serverReport = checkWorldbook(content, analyzeProjectCodeV2);
    assert.deepEqual(metaFindings(serverReport), [], `unexpected findings for:\n${content}`);
    assert.equal(serverReport.gate, "accept");
    assert.equal(serverReport.audit, "green");
    assert.equal(routeGate(serverReport), "pass");

    const localReport = checkWorldbook(content, analyzeLocalProjectCode);
    assert.deepEqual(metaFindings(localReport), []);
  }
});

test("allows sibling namespaces and arbitrary unknown extension fields without false positives", () => {
  const content = [
    "<%#",
    "workshop_entry:",
    "  projectId: proj-123",
    "  versionId: ver-1",
    "  notes: |",
    "    多行说明文本",
    "    保留原样",
    "destined_meta:",
    "  version: 1",
    "  futureFlag: true",
    "  futureNested:",
    "    score: 99.5",
    "    tags: [alpha, beta]",
    "  relations:",
    "    customChannel: experimental",
    "    dependencies:",
    "      - kind: worldbook",
    '        target: "[种族-东方龙裔]"',
    "        extraHint: 42",
    "    conflicts:",
    "      - mode: conflict",
    '        target: "[命运抽卡]"',
    "        vendorMeta: { priority: 1 }",
    "%>",
  ].join("\n");

  const report = checkWorldbook(content);
  assert.deepEqual(report.findings, []);
  assert.equal(routeGate(report), "pass");

  const parsed = parseDestinedMetaYaml(content.slice(3, -2)).value;
  assert.equal(parsed.workshop_entry.projectId, "proj-123");
  assert.equal(parsed.destined_meta.futureFlag, true);
  assert.equal(parsed.destined_meta.futureNested.score, 99.5);
  assert.deepEqual(parsed.destined_meta.futureNested.tags, ["alpha", "beta"]);
});

test("ignores ordinary human comments mentioning destined_meta and non-worldbook sources", () => {
  const proseWorldbook = [
    "<%# 这里只是顺口提到 destined_meta 的人类说明 %>",
    "<%# 注意: 后面会补充 destined_meta，不要删这条注释 %>",
    "<%# 句子中间出现 destined_meta: 也不是 YAML 块 %>",
    "<%#",
    "# 被注释掉的示例：",
    "# destined_meta:",
    "#   version: 999",
    "%>",
    "<%#",
    "这是一段中文说明",
    "  destined_meta: 这里只是举例",
    "%>",
    "<%#",
    "other_namespace:",
    "  destined_meta: 999",
    "%>",
    "<%#",
    "note: before doc end",
    "...",
    "destined_meta:",
    "  version: 999",
    "%>",
    "正文里提到 destined_meta: { version: 999 } 也不在 EJS 注释中。",
  ].join("\n");

  const wbReport = checkWorldbook(proseWorldbook);
  assert.deepEqual(metaFindings(wbReport), []);

  // Regex scripts are never checked for destined_meta
  const regexReport = analyzeProjectCodeV2([
    {
      fileName: "rx.json",
      type: "regex",
      text: JSON.stringify([
        {
          id: "rx-1",
          scriptName: "美化",
          findRegex: "foo",
          replaceString: "<%# destined_meta: { version: 999 } %><div>ok</div>",
        },
      ]),
    },
  ]);
  assert.deepEqual(metaFindings(regexReport), []);

  // Start packs are never checked for destined_meta
  const startReport = analyzeProjectCodeV2([
    {
      fileName: "start.json",
      type: "start",
      text: JSON.stringify({
        format: "destiny-start-content",
        schemaVersion: 1,
        id: "pack-1",
        name: "测试开局",
        openings: [{ id: "op-1", name: "开局一", text: "普通开局文本 destined_meta: { version: 999 }" }],
        contents: [],
      }),
    },
  ]);
  assert.deepEqual(metaFindings(startReport), []);
});

test("reports duplicate destined_meta declarations across blocks and within the same block", () => {
  const twoBlocks = [
    "<%#",
    "destined_meta:",
    "  version: 1",
    "%>",
    "正文",
    "<%#",
    "destined_meta:",
    "  version: 1",
    "%>",
  ].join("\n");

  const r1 = checkWorldbook(twoBlocks);
  const f1 = metaFindings(r1);
  assert.equal(f1.length, 1);
  assert.equal(f1[0].severity, "warn");
  assert.equal(f1[0].visibility, "uploader_detailed");
  assert.equal(f1[0].line, 7);
  assert.equal(r1.gate, "accept");
  assert.equal(routeGate(r1), "warn");
  assert.equal(toUploaderCodeCheck(r1).findings.length, 1);

  const sameBlock = ["<%#", "destined_meta:", "  version: 1", "destined_meta:", "  version: 1", "%>"].join("\n");
  const r2 = checkWorldbook(sameBlock);
  const f2 = metaFindings(r2);
  assert.equal(f2.length, 1);
  assert.equal(f2[0].line, 4);

  const sameFlow = "<%# { destined_meta: { version: 1 }, destined_meta: { version: 1 } } %>";
  const r3 = checkWorldbook(sameFlow);
  assert.equal(metaFindings(r3).length, 1);
});

test("reports invalid version, relations shape, mode, kind (with project hint), target, match, and reason", () => {
  const badVersion = checkWorldbook("<%# destined_meta: { version: 2 } %>");
  assert.equal(metaFindings(badVersion).length, 1);
  assert.match(metaFindings(badVersion)[0].title, /version/);

  const stringVersion = checkWorldbook('<%# destined_meta: { version: "1" } %>');
  assert.equal(metaFindings(stringVersion).length, 1);

  const nonObjectMeta = checkWorldbook("<%# destined_meta: 123 %>");
  assert.equal(metaFindings(nonObjectMeta).length, 1);

  const badRelations = checkWorldbook("<%# destined_meta: { version: 1, relations: [] } %>");
  assert.equal(metaFindings(badRelations).length, 1);
  assert.match(metaFindings(badRelations)[0].title, /relations/);

  const nonArrayLists = checkWorldbook(
    [
      "<%#",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies: {}",
      '    conflicts: "bad"',
      "%>",
    ].join("\n"),
  );
  assert.equal(metaFindings(nonArrayLists).length, 2);

  const nonObjectItems = checkWorldbook(
    ["<%#", "destined_meta:", "  version: 1", "  relations:", "    dependencies:", '      - "bare-string"', "%>"].join(
      "\n",
    ),
  );
  assert.equal(metaFindings(nonObjectItems).length, 1);

  const badFields = checkWorldbook(
    [
      "<%#",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies:",
      "      - kind: project",
      '        target: "   "',
      "        match: glob",
      "        reason: 123",
      "      - target: [未加引号的标签]",
      "    conflicts:",
      '      - target: "[缺少mode]"',
      "      - mode: replace",
      "        kind: unknown",
      '        target: "[有效目标]"',
      "%>",
    ].join("\n"),
  );
  const findings = metaFindings(badFields);
  assert.equal(findings.length, 8);

  const projectFinding = findings.find((item) => item.detail.includes('"project"'));
  assert.ok(projectFinding, "expected specific finding for kind: project");
  assert.match(projectFinding.suggestion, /requirements/);

  const unquotedBracketTarget = findings.find((item) => item.detail.includes('["未加引号的标签"]'));
  assert.ok(unquotedBracketTarget, "expected unquoted [tag] array target finding");
  assert.match(unquotedBracketTarget.suggestion, /引号/);

  const missingMode = findings.find((item) => item.detail.includes("conflicts[0].mode"));
  assert.ok(missingMode, "expected missing conflicts[0].mode finding");

  const invalidMode = findings.find((item) => item.detail.includes("conflicts[1].mode"));
  assert.ok(invalidMode, "expected invalid conflicts[1].mode finding");

  // Local analyzer reports the exact same DESTINED-META findings
  const localFindings = metaFindings(
    checkWorldbook(
      ["<%#", "destined_meta:", "  relations:", "    conflicts:", '      - target: "[缺少mode]"', "%>"].join("\n"),
      analyzeLocalProjectCode,
    ),
  );
  assert.equal(localFindings.length, 1);
  assert.equal(localFindings[0].visibility, "uploader_detailed");
});

test("reports malformed YAML syntax inside destined_meta blocks", () => {
  const cases = [
    "<%# destined_meta: [broken %>",
    "<%#\ndestined_meta:\n\tversion: 1\n%>",
    '<%#\ndestined_meta:\n  relations:\n    dependencies:\n      - target: "[unclosed\n%>',
    "<%#\ndestined_meta:\n  version: 1\n relations:\n    conflicts: []\n%>",
    "<%# destined_meta: { version: 1 } trailing %>",
  ];

  for (const content of cases) {
    const report = checkWorldbook(content);
    const findings = metaFindings(report);
    assert.equal(findings.length, 1, `expected syntax finding for:\n${content}`);
    assert.equal(findings[0].severity, "warn");
    assert.match(findings[0].title, /YAML 语法/);
  }
});

test("documented destined_meta example in workshop-rules.md passes checker with zero findings", () => {
  const doc = readFileSync(
    new URL("../../../apps/worker/agent-submission/refs/workshop-rules.md", import.meta.url),
    "utf8",
  );
  const match = /```yaml\r?\n([\s\S]*?)\r?\n```/.exec(doc);
  assert.ok(match && match[1], "expected yaml example block in workshop-rules.md");
  const report = checkWorldbook(match[1]);
  assert.deepEqual(report.findings, []);
  assert.equal(routeGate(report), "pass");
});

test("supports destined_meta v1 Frontmatter with author, description, Markdown body, and indented ---", () => {
  const validCases = [
    // Frontmatter without leading --- + Markdown body with internal blank lines & ---
    [
      "<%#",
      "destined_meta:",
      "  version: 1",
      '  author: "作者A"',
      "---",
      "",
      "# 介绍标题",
      "",
      "第一段说明。",
      "",
      "---",
      "",
      "第二段说明。",
      "",
      "%>",
    ].join("\n"),
    // Frontmatter with leading --- + Markdown body + author array + -%>
    [
      "<%#",
      "---",
      "destined_meta:",
      "  version: 1",
      "  author:",
      '    - "作者A"',
      '    - "作者B"',
      "---",
      "单行正文说明",
      "-%>",
    ].join("\n"),
    // YAML description: |- with indented --- (must NOT split as Frontmatter)
    [
      "<%#",
      "destined_meta:",
      "  version: 1",
      '  author: "作者A"',
      "  description: |-",
      "    第一段介绍",
      "",
      "    ---",
      "",
      "    第二段介绍",
      "%>",
    ].join("\n"),
    // BOM + leading --- + empty body after closing --- + YAML description allowed
    `<%#\uFEFF---\ndestined_meta:\n  version: 1\n  description: "仅 YAML 描述"\n---\n   \n%>`,
  ];

  for (const content of validCases) {
    const report = checkWorldbook(content);
    assert.deepEqual(metaFindings(report), [], `unexpected findings for:\n${content}`);
    assert.equal(routeGate(report), "pass");
  }
});

test("validates author, description, dual-description conflict, workshop_entry mixing, and prose --- comments", () => {
  // Invalid author values
  for (const badAuthor of [
    "<%# destined_meta: { version: 1, author: 123 } %>",
    "<%# destined_meta: { version: 1, author: [] } %>",
    '<%# destined_meta: { version: 1, author: ["作者A", "   "] } %>',
    '<%# destined_meta: { version: 1, author: "" } %>',
  ]) {
    const findings = metaFindings(checkWorldbook(badAuthor));
    assert.equal(findings.length, 1, `expected author error for: ${badAuthor}`);
    assert.match(findings[0].title, /author/);
  }

  // Invalid description values
  for (const badDesc of [
    "<%# destined_meta: { version: 1, description: 123 } %>",
    '<%# destined_meta: { version: 1, description: "   " } %>',
  ]) {
    const findings = metaFindings(checkWorldbook(badDesc));
    assert.equal(findings.length, 1, `expected description error for: ${badDesc}`);
    assert.match(findings[0].title, /description/);
  }

  // Dual-description conflict (YAML description + non-empty Frontmatter body)
  const dualDesc = checkWorldbook(
    ["<%#", "destined_meta:", "  version: 1", '  description: "YAML 简介"', "---", "正文简介", "%>"].join("\n"),
  );
  const dualFindings = metaFindings(dualDesc);
  assert.equal(dualFindings.length, 1);
  assert.equal(dualFindings[0].title, "destined_meta 不能同时在 description 字段与 --- 正文中填写介绍，请二选一");
  assert.equal(dualFindings[0].line, 4);

  // Mixing workshop_entry or workshop_index into Frontmatter block with non-empty Markdown body
  for (const wk of ["workshop_entry", "workshop_index"]) {
    const mixed = checkWorldbook(
      ["<%#", `${wk}:`, "  version: 1", "destined_meta:", "  version: 1", "---", "正文简介", "%>"].join("\n"),
    );
    const mixedFindings = metaFindings(mixed);
    assert.equal(mixedFindings.length, 1, `expected error for mixing ${wk} with Frontmatter body`);
    assert.match(mixedFindings[0].title, new RegExp(wk));
  }

  // Prose comment with --- dividers (must NOT trigger false positives)
  const proseWithDividers = [
    "<%#",
    "这是一段普通注释，说明 destined_meta 的用法：",
    "---",
    "destined_meta:",
    "  version: 999",
    "---",
    "另一段说明",
    "%>",
    "<%#",
    "---",
    "普通人类备注",
    "---",
    "destined_meta:",
    "  version: 999",
    "%>",
  ].join("\n");
  assert.deepEqual(metaFindings(checkWorldbook(proseWithDividers)), []);
});

test("supports ---%> without trailing newline, content tabs in block scalars, CR-only line endings, and empty-body --- mixing checks", () => {
  // 1. ---%> closing empty frontmatter and trailing Markdown <hr> ---%>
  const validEdgeCases = [
    "<%#\ndestined_meta:\n  version: 1\n  description: 仅YAML描述\n---%>",
    "<%#\ndestined_meta:\n  version: 1\n---\n正文第一段\n\n---%>",
    // Content tab inside description: |- block scalar (sp > parentInd)
    ["<%#", "destined_meta:", "  version: 1", "  description: |-", "    第一行", "    \t含制表符内容", "%>"].join("\n"),
    // Bare CR (\r) line endings
    "<%#\r---\rdestined_meta:\r  version: 1\r  author: 作者甲\r---\r\r正文\r%>",
  ];
  for (const content of validEdgeCases) {
    const report = checkWorldbook(content);
    assert.deepEqual(metaFindings(report), [], `unexpected findings for:\n${JSON.stringify(content)}`);
    assert.equal(routeGate(report), "pass");
  }

  // Structural tab at <= parentInd inside description: |- still fails on the next line
  const structuralTabAfterBlock = checkWorldbook(
    ["<%#", "destined_meta:", "  version: 1", "  description: |-", "    第一行", "\tversion: 2", "%>"].join("\n"),
  );
  const tabFindings = metaFindings(structuralTabAfterBlock);
  assert.equal(tabFindings.length, 1);
  assert.match(tabFindings[0].detail, /Tab/);

  // Bare CR line endings preserve accurate line numbers for errors
  const crError = checkWorldbook("<%#\r---\rdestined_meta:\r  version: 99\r---\r正文\r%>");
  const crFindings = metaFindings(crError);
  assert.equal(crFindings.length, 1);
  assert.equal(crFindings[0].line, 4);

  // Empty-body --- (both ---\n%> and ---%>) + workshop_entry / workshop_index mixing error
  for (const wk of ["workshop_entry", "workshop_index"]) {
    for (const content of [
      ["<%#", `${wk}:`, "  version: 1", "destined_meta:", "  version: 1", "---", "%>"].join("\n"),
      ["<%#", `${wk}:`, "  version: 1", "destined_meta:", "  version: 1", "---%>"].join("\n"),
    ]) {
      const findings = metaFindings(checkWorldbook(content));
      assert.equal(findings.length, 1, `expected mixing error for ${wk}:\n${content}`);
      assert.match(findings[0].title, new RegExp(wk));
    }
  }
});
