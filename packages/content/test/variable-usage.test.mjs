import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocalProjectCode, analyzeProjectCodeV2 } from "../src/index.mjs";

function worldbookFile(content, name = "测试条目") {
  return {
    fileName: "book.json",
    type: "worldbook",
    text: JSON.stringify({
      entries: {
        0: { uid: 0, comment: name, content },
      },
    }),
  };
}

test("extracts EJS reads/writes, stat_data member narrowing, macros, and MVU prompt paths", () => {
  const file = worldbookFile(`
    <%
      const data = getMessageVar('stat_data');
      const open = data.事件?.开启;
      setMessageVar('stat_data.事件.某任务.阶段', '进行中');
      setGlobalVar('custom_flag', 1);
    %>
    {{getvar::stat_data.主角.金钱}}
    { "op": "insert", "path": "/事件/信号/-", "value": "开始" }
  `);

  const extracted = analyzeProjectCodeV2([file]).extractedVariables;
  assert.equal(extracted.dynamicWriteCount, 0);
  assert.deepEqual(
    extracted.entries.map((item) => `${item.scope}:${item.path}:${item.access}`),
    [
      "global:custom_flag:write",
      "stat_data:事件.某任务.阶段:write",
      "stat_data:事件.信号:write",
      "stat_data:事件.开启:read",
      "stat_data:主角.金钱:read",
    ],
  );
});

test("enforces VAR1 on undeclared EJS writes, respects segment prefixes, and ignores MVU prompts for hard gate", () => {
  const file = worldbookFile(`
    <% setMessageVar('stat_data.事件.任务2.阶段', 'done'); %>
    { "op": "replace", "path": "/主角/金钱", "value": 999 }
  `);

  // Undeclared write triggers VAR1
  const undeclared = analyzeProjectCodeV2([file], { variableUsage: null, enforceVariableUsage: true });
  assert.equal(undeclared.gate, "reject");
  assert.ok(undeclared.findings.some((f) => f.ruleId === "VAR1" && f.detail.includes("事件.任务2.阶段")));

  // Sibling prefix must NOT cover 任务2
  const siblingPrefix = analyzeProjectCodeV2([file], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.任务", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(siblingPrefix.gate, "reject");
  assert.ok(siblingPrefix.findings.some((f) => f.ruleId === "VAR1"));

  // Read-only declaration must NOT cover a write
  const readOnly = analyzeProjectCodeV2([file], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.任务2.阶段", access: "read", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(readOnly.gate, "reject");
  assert.ok(readOnly.findings.some((f) => f.ruleId === "VAR1"));

  // Matching parent prefix clears VAR1; MVU prompt write to 主角.金钱 does NOT trigger VAR1
  const covered = analyzeProjectCodeV2([file], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.任务2", access: "write", source: "auto" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(covered.gate, "accept");
  assert.equal(covered.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);
});

test("flags dynamic write keys (VAR2 as warn), root stat_data overwrites (VAR3), and wide-scope declarations (VAR4)", () => {
  const dynamicFile = worldbookFile(`<% { let k = getvar('src'); setvar(k, 1); } %>`);
  const dynamicReport = analyzeProjectCodeV2([dynamicFile], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.equal(dynamicReport.gate, "accept");
  assert.equal(dynamicReport.certification, "review");
  const var2 = dynamicReport.findings.find((f) => f.ruleId === "VAR2");
  assert.ok(var2);
  assert.equal(var2.severity, "warn");
  assert.equal(var2.visibility, "uploader_detailed");

  const staticConstFile = worldbookFile(`<% { const K = "my_var"; setvar(K, 1); } %>`);
  const staticConstExtracted = analyzeProjectCodeV2([staticConstFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "chat", path: "my_var", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(staticConstExtracted.gate, "accept");
  assert.equal(
    staticConstExtracted.findings.some((f) => f.ruleId === "VAR2"),
    false,
  );
  assert.deepEqual(
    staticConstExtracted.extractedVariables.entries.map((item) => `${item.scope}:${item.path}:${item.access}`),
    ["chat:my_var:write"],
  );

  // with (...) shadowing must stop static const key resolution and report VAR2
  const withShadowedFile = worldbookFile(`<% { const K = "declared"; with (obj) { setvar(K, 1); } } %>`);
  const withShadowedReport = analyzeProjectCodeV2([withShadowedFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "chat", path: "declared", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(
    withShadowedReport.findings.some((f) => f.ruleId === "VAR2"),
    true,
  );

  // Exponential const-concatenation DAG must stay bounded and fall back to VAR2
  const dagDecls = ['const a0 = "x";'];
  for (let i = 1; i <= 20; i += 1) dagDecls.push(`const a${i} = a${i - 1} + a${i - 1};`);
  const dagFile = worldbookFile(`<% { ${dagDecls.join(" ")} setvar(a20, 1); } %>`);
  const dagStart = Date.now();
  const dagReport = analyzeProjectCodeV2([dagFile], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.ok(Date.now() - dagStart < 500, "const key DAG resolution must remain bounded");
  assert.equal(
    dagReport.findings.some((f) => f.ruleId === "VAR2"),
    true,
  );

  const rootWriteFile = worldbookFile(`<% setMessageVar('stat_data', {}); %>`);
  const blockedRoot = analyzeProjectCodeV2([rootWriteFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.信号", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(blockedRoot.gate, "reject");
  const var3 = blockedRoot.findings.find((f) => f.ruleId === "VAR3");
  assert.ok(var3);
  assert.equal(var3.visibility, "uploader_detailed");

  const declaredRoot = analyzeProjectCodeV2([rootWriteFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "*", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(declaredRoot.gate, "accept");
  const var4 = declaredRoot.findings.find((f) => f.ruleId === "VAR4" && f.severity === "warn");
  assert.ok(var4);
  assert.equal(var4.visibility, "reviewer_only");
});

test("preserves bracket-quoted path segments containing dots during normalization and VAR1 checks", () => {
  const file = worldbookFile(`<% setMessageVar('foo["bar.baz"]', 1); %>`);
  const extracted = analyzeProjectCodeV2([file]).extractedVariables;
  assert.deepEqual(
    extracted.entries.map((item) => `${item.scope}:${item.path}:${item.access}`),
    ['message:foo["bar.baz"]:write'],
  );

  const partial = analyzeProjectCodeV2([file], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "message", path: "foo.bar", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(partial.gate, "reject");
  assert.ok(partial.findings.some((f) => f.ruleId === "VAR1"));

  const exact = analyzeProjectCodeV2([file], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "message", path: 'foo["bar.baz"]', access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(exact.gate, "accept");
});

test("offers declaration actions only for explicit write paths without broad or ambiguous scope", () => {
  const file = worldbookFile(
    [
      "<%",
      "setMessageVar('stat_data.事件.支线.阶段', '进行中');",
      "setMessageVar('stat_data.事件', {});",
      "setMessageVar('stat_data', {});",
      "setvar('quests', {});",
      "setvar('quests.steps.' + currentStep, 1);",
      "setvar(currentKey, 1);",
      "setvar('other[\"name.with.dots\"]', 1);",
      "getvar('only_read');",
      "%>",
      "{{incvar::workshop_count}}",
      '{ "op": "replace", "path": "/事件/信号", "value": "开始" }',
    ].join("\n"),
  );
  const normal = analyzeLocalProjectCode([file], { variableUsage: null });
  const local = analyzeLocalProjectCode([file], { variableUsage: null, includeDeclarationActions: true });
  const server = analyzeProjectCodeV2([file], { variableUsage: null, includeDeclarationActions: true });

  const candidates = local.findings.filter((record) => record.riskEvidence?.variableDeclarationAction === "add_write");
  assert.deepEqual(
    candidates.map(({ riskEvidence }) => [riskEvidence.variableScope, riskEvidence.variablePath]).sort(),
    [
      ["chat", 'other["name.with.dots"]'],
      ["chat", "workshop_count"],
      ["stat_data", "事件.支线.阶段"],
    ],
  );
  assert.deepEqual(
    local.findings.map(({ ruleId, severity, detail }) => [ruleId, severity, detail]),
    normal.findings.map(({ ruleId, severity, detail }) => [ruleId, severity, detail]),
    "The declaration action must not change findings or send/review thresholds",
  );
  assert.equal(local.gate, normal.gate);
  assert.ok(normal.findings.every((record) => !record.riskEvidence?.variableDeclarationAction));
  assert.ok(server.findings.every((record) => !record.riskEvidence?.variableDeclarationAction));
});

test("recognizes an unresolved macro template without granting a declaration shortcut or changing the warning", () => {
  const file = worldbookFile(
    "<% const district = 'west'; %> {{setvar::route_<%= district %>::open}} {{setvar::route_name::night}}",
  );
  const options = { variableUsage: { schemaVersion: 1, entries: [] } };
  const baseline = analyzeLocalProjectCode([file], options);
  const interactive = analyzeLocalProjectCode([file], { ...options, includeDeclarationActions: true });
  const warnings = interactive.findings.filter((item) => item.ruleId === "VAR1");
  assert.equal(interactive.gate, baseline.gate);
  assert.deepEqual(
    warnings.map((item) => [item.ruleId, item.severity, item.detail]),
    baseline.findings.filter((item) => item.ruleId === "VAR1").map((item) => [item.ruleId, item.severity, item.detail]),
  );
  const literal = warnings.find((item) => item.riskEvidence?.variablePath === "route_name");
  const unresolved = warnings.find((item) => item.riskEvidence?.variablePath.includes("<%"));
  assert.equal(literal?.riskEvidence?.variableDeclarationAction, "add_write");
  assert.equal(unresolved?.riskEvidence?.variableDeclarationAction, "cannot_infer");
});

test("exempts whitelisted character display chat-variable prefixes without exempting parent overwrites or core macros", () => {
  const charTemplate = worldbookFile(`<%# char-info-ejs-builder:start:v2 %>
<%_
{
  const profile = {
    "characterName": "哈桑",
    "avatarUrl": "https://wsrv.nl/?url=files.catbox.moe/isagz7.png",
    "gallery": [{ "title": "主立绘", "sources": ["https://wsrv.nl/?url=files.catbox.moe/isagz7.png"] }]
  };
  const npcName = profile.characterName;
  setLocalVar(\`char_info.profiles[\${JSON.stringify(npcName)}]\`, {
    schema_version: 2,
    gallery: profile.gallery.map(image => ({ title: image.title, sources: image.sources })),
  });
  if (profile.avatarUrl) {
    setLocalVar(\`status.externalAvatars.partners[\${JSON.stringify(npcName)}].url\`, profile.avatarUrl);
  }
}
_%>
<%# char-info-ejs-builder:end:v2 %>`);

  const charReport = analyzeProjectCodeV2([charTemplate], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.equal(charReport.gate, "accept");
  assert.equal(charReport.findings.length, 0, JSON.stringify(charReport.findings));

  const legacyAndGallery = worldbookFile(`<% {
    const npcName = "澪";
    setLocalVar(\`status.externalGalleries.partners[\${JSON.stringify(npcName)}].images\`, []);
    setLocalVar('char_info_visuals["澪"]', { avatarUrl: "https://files.catbox.moe/a.png" });
    setLocalVar('char_info.visual["澪"]', { avatarUrl: "https://files.catbox.moe/a.png" });
  } %>`);
  const legacyReport = analyzeProjectCodeV2([legacyAndGallery], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.equal(legacyReport.gate, "accept");
  assert.equal(
    legacyReport.findings.filter((item) => item.ruleId.startsWith("VAR")).length,
    0,
    JSON.stringify(legacyReport.findings),
  );

  // Overwriting parent object or non-whitelisted core system macro must still trigger VAR1
  const parentOverwrite = worldbookFile(`<% { setLocalVar('char_info', {}); setLocalVar('status', {}); } %>`);
  const parentReport = analyzeProjectCodeV2([parentOverwrite], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.equal(parentReport.gate, "reject");
  assert.equal(parentReport.findings.filter((item) => item.ruleId === "VAR1").length, 2);

  const coreMacro = worldbookFile(`
    {{setvar::系统名::命定之诗}}
    {{setvar::系统核心名::命定之灵}}
    {{setvar::系统核心::测试核心}}
    {{setvar::fp定义::驱动命定之诗的核心资源}}
    {{setvar::爆料风格::独家爆料}}
    {{setvar::登神长阶系统优势::加护}}
    {{setvar::生命层级成长系统优势::}}
    {{setvar::技能获取系统优势::加护}}
    {{setvar::经验值获取系统优势::}}
    {{setvar::复活机制::复活}}
  `);
  // Non-system-core or unspecified projectType must still trigger VAR1 for system-core macros
  const nonCoreReport = analyzeProjectCodeV2([coreMacro], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
    projectType: "角色",
  });
  assert.equal(nonCoreReport.gate, "reject");
  assert.ok(nonCoreReport.findings.some((item) => item.ruleId === "VAR1" && item.detail.includes("系统核心")));

  const unspecifiedTypeReport = analyzeProjectCodeV2([coreMacro], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.equal(unspecifiedTypeReport.gate, "reject");
  assert.ok(unspecifiedTypeReport.findings.some((item) => item.ruleId === "VAR1" && item.detail.includes("系统核心")));

  // System-core projectType exempts the 10 official chat-scope protocol keys, but not unrelated or stat_data keys
  const systemCoreReport = analyzeProjectCodeV2([coreMacro], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
    projectType: "系统核心",
  });
  assert.equal(systemCoreReport.gate, "accept");
  assert.equal(systemCoreReport.findings.filter((item) => item.ruleId.startsWith("VAR")).length, 0);

  const systemCoreExtraWrites = worldbookFile(`<% {
    setLocalVar('系统核心', '示例核心');
    setLocalVar('系统核心.子字段', 'extra');
    setLocalVar('custom_core_flag', 1);
    setMessageVar('stat_data.系统核心', 'bad');
  } %>`);
  const systemCoreExtraReport = analyzeProjectCodeV2([systemCoreExtraWrites], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
    projectType: "系统核心",
  });
  assert.equal(systemCoreExtraReport.gate, "reject");
  assert.deepEqual(
    systemCoreExtraReport.findings
      .filter((item) => item.ruleId === "VAR1")
      .map((item) => `${item.riskEvidence?.variableScope}:${item.riskEvidence?.variablePath}`)
      .sort(),
    ["chat:custom_core_flag", "chat:系统核心.子字段", "stat_data:系统核心"],
  );

  // stat_data scope with the same name must never be whitelisted
  const statDataCollision = worldbookFile(`<% { setMessageVar('stat_data.char_info.profiles.x', 1); } %>`);
  const statDataReport = analyzeProjectCodeV2([statDataCollision], {
    variableUsage: { schemaVersion: 1, entries: [] },
    enforceVariableUsage: true,
  });
  assert.equal(statDataReport.gate, "reject");
  assert.ok(statDataReport.findings.some((item) => item.ruleId === "VAR1"));
});
