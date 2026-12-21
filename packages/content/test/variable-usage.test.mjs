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

test("auto-extracts ordinary green writes (including 命运点数, 事件.信号, scalars, and concrete fields) with zero blocking", () => {
  const ordinaryFile = worldbookFile(`
    <%
      setMessageVar('stat_data.命运点数', 3);
      setMessageVar('stat_data.世界.时间', '次日清晨');
      setMessageVar('stat_data.主角.金钱', 500);
      setMessageVar('stat_data.主角.背包.治愈药水', { 数量: 1 });
      setMessageVar('stat_data.主角.背包.旧钥匙', undefined);
      setMessageVar('stat_data.主角.生命值.当前', 80);
      setMessageVar('stat_data.主角.生命值.上限.额外', 20);
      setMessageVar('stat_data.关系列表.艾莉亚.好感度', 75);
      setMessageVar('stat_data.任务列表.寻找遗物', { 状态: '进行中' });
      setMessageVar('stat_data.事件.任务2.阶段', 'done');
      setMessageVar('stat_data.事件.信号', ['my_signal']);
      setMessageVar('stat_data.新闻.阿斯塔利亚快讯.头条', '王都盛会');
      setLocalVar('char_info', {});
      setGlobalVar('custom_flag', 1);
      setMessageVar('foo["bar.baz"]', 1);
    %>
    {{setvar::系统核心::测试核心}}
    {{incvar::workshop_count}}
    { "op": "replace", "path": "/主角/金钱", "value": 999 }
  `);

  const ordinaryReport = analyzeProjectCodeV2([ordinaryFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(ordinaryReport.gate, "accept");
  assert.equal(ordinaryReport.audit, "green");
  assert.equal(ordinaryReport.certification, "pass");
  assert.equal(ordinaryReport.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);
  assert.ok(ordinaryReport.extractedVariables.entries.some((e) => e.scope === "stat_data" && e.path === "命运点数"));
  assert.ok(ordinaryReport.extractedVariables.entries.some((e) => e.scope === "stat_data" && e.path === "事件.信号"));
  assert.ok(ordinaryReport.extractedVariables.entries.some((e) => e.scope === "chat" && e.path === "系统核心"));
});

test("routes Red wide-scope writes (*, 6 core object roots, 主角.*) to human review even with manual declarations", () => {
  const redCases = [
    {
      name: "root stat_data",
      code: `<% setMessageVar('stat_data', {}); %>`,
      ruleId: "VAR3",
      kind: "root",
      path: "*",
    },
    {
      name: "dynamic stat_data root",
      code: `<% { const k = getvar('slot'); setMessageVar(\`stat_data.\${k}\`, {}); } %>`,
      ruleId: "VAR3",
      kind: "root",
      path: "*",
    },
    {
      name: "core object domain 关系列表",
      code: `<% setMessageVar('stat_data.关系列表', {}); %>`,
      ruleId: "VAR1",
      kind: "core_domain",
      path: "关系列表",
    },
    {
      name: "dynamic player top-level key 主角.*",
      code: `<% { const k = getvar('k'); setMessageVar(\`stat_data.主角.\${k}\`, 1); } %>`,
      ruleId: "VAR1",
      kind: "core_wildcard",
      path: "主角.*",
    },
  ];

  for (const item of redCases) {
    const file = worldbookFile(item.code, item.name);
    const report = analyzeProjectCodeV2([file], {
      variableUsage: {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "*", access: "write", source: "manual" },
          { scope: "stat_data", path: item.path, access: "write", source: "manual" },
        ],
      },
      enforceVariableUsage: true,
    });
    assert.equal(report.gate, "reject", `${item.name} must always reject for human review`);
    const found = report.findings.find((f) => f.ruleId === item.ruleId);
    assert.ok(found, `${item.name} should emit ${item.ruleId}`);
    assert.equal(found.riskEvidence?.wideScopeTier, "red");
    assert.equal(found.riskEvidence?.wideScopeKind, item.kind);
    assert.equal(found.riskEvidence?.variablePath, item.path);
  }
});

test("classifies literal empty container clears as High-Yellow requiring exact confirmation and preserving clearContainer", () => {
  const clearFile = worldbookFile(`
    <%
      setMessageVar('stat_data.主角.身份', []);
      setMessageVar('stat_data.主角.背包', {});
    %>
  `);

  const unconfirmed = analyzeProjectCodeV2([clearFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(unconfirmed.gate, "reject");
  const highYellowFindings = unconfirmed.findings.filter((f) => f.ruleId === "VAR1");
  assert.equal(highYellowFindings.length, 2);
  for (const finding of highYellowFindings) {
    assert.equal(finding.riskEvidence?.wideScopeTier, "high_yellow");
    assert.equal(finding.riskEvidence?.wideScopeKind, "clear_container");
    assert.equal(finding.riskEvidence?.clearContainer, true);
  }
  assert.deepEqual(
    unconfirmed.extractedVariables.entries.map((e) => [e.path, e.clearContainer]),
    [
      ["主角.背包", true],
      ["主角.身份", true],
    ],
  );

  // Wildcard or parent declaration must NOT bypass High-Yellow exact confirmation
  const wildcardBypassAttempt = analyzeProjectCodeV2([clearFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "主角.*", access: "write", source: "manual" },
        { scope: "stat_data", path: "主角.背包.圣剑", access: "write", source: "manual" },
      ],
    },
    enforceVariableUsage: true,
  });
  assert.equal(wildcardBypassAttempt.gate, "reject");
  assert.equal(wildcardBypassAttempt.findings.filter((f) => f.ruleId === "VAR1").length, 2);

  // Exact manual write declarations WITHOUT clearContainer: true must NOT satisfy High-Yellow clearing
  const missingClearContainerFlag = analyzeProjectCodeV2([clearFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "主角.身份", access: "write", source: "manual" },
        { scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: false },
      ],
    },
    enforceVariableUsage: true,
  });
  assert.equal(missingClearContainerFlag.gate, "reject");
  assert.equal(missingClearContainerFlag.findings.filter((f) => f.ruleId === "VAR1").length, 2);

  // Exact manual confirmations clear High-Yellow and allow auto-publish
  const confirmed = analyzeProjectCodeV2([clearFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "主角.身份", access: "write", source: "manual", clearContainer: true },
        { scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: true },
      ],
    },
    enforceVariableUsage: true,
  });
  assert.equal(confirmed.gate, "accept");
  assert.equal(confirmed.audit, "green");
  assert.equal(confirmed.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);

  // Non-empty read-modify-write container update is Normal Yellow (NOT High-Yellow)
  const updateListFile = worldbookFile(`
    <% {
      const ids = getMessageVar('stat_data.主角.身份') ?? [];
      ids.push('骑士');
      setMessageVar('stat_data.主角.身份', ids);
      const jobs = getMessageVar('stat_data.主角.职业') ?? [];
      jobs.push('剑士');
      setMessageVar('stat_data.主角.职业', jobs);
    } %>
  `);
  const updateReport = analyzeProjectCodeV2([updateListFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(updateReport.gate, "reject");
  assert.deepEqual(
    updateReport.findings
      .filter((f) => f.ruleId === "VAR1")
      .map((f) => [f.riskEvidence?.variablePath, f.riskEvidence?.wideScopeTier, f.riskEvidence?.wideScopeKind]),
    [
      ["主角.身份", "yellow", "shared_container"],
      ["主角.职业", "yellow", "shared_container"],
    ],
  );

  // ST macro literal empty container clears (`{}` and `[]`) must also be detected as High-Yellow
  const macroClearFile = worldbookFile(`
    {{setvar::stat_data.主角.背包::{}}}
    {{setvar::stat_data.主角.身份::[]}}
  `);
  const macroClearReport = analyzeProjectCodeV2([macroClearFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(macroClearReport.gate, "reject");
  assert.deepEqual(
    macroClearReport.findings
      .filter((f) => f.ruleId === "VAR1")
      .map((f) => [f.riskEvidence?.variablePath, f.riskEvidence?.wideScopeTier, f.riskEvidence?.clearContainer]),
    [
      ["主角.背包", "high_yellow", true],
      ["主角.身份", "high_yellow", true],
    ],
  );

  // Dynamic chat variables prefixed with "stat_data_" must emit advisory VAR2, NOT Red VAR3
  const prefixedChatVarFile = worldbookFile(
    `<% { const id = getvar('id'); setLocalVar(\`stat_data_cache_\${id}\`, 1); } %>`,
  );
  const prefixedChatReport = analyzeProjectCodeV2([prefixedChatVarFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(prefixedChatReport.gate, "accept");
  assert.equal(
    prefixedChatReport.findings.some((f) => f.ruleId === "VAR3"),
    false,
  );
  assert.equal(
    prefixedChatReport.findings.some((f) => f.ruleId === "VAR2"),
    true,
  );

  // Non-stat_data root wildcard `*.foo` is Red VAR3; literal partial wildcards are excluded from extracted entries
  const chatWildcardRootFile = worldbookFile(`{{setvar::*.foo::1}}<% setMessageVar('stat_data.主角.背*', 1); %>`);
  const chatWildcardRootReport = analyzeProjectCodeV2([chatWildcardRootFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(chatWildcardRootReport.gate, "reject");
  assert.equal(
    chatWildcardRootReport.findings.some((f) => f.ruleId === "VAR3" && f.riskEvidence?.variableScope === "chat"),
    true,
  );
  assert.equal(
    chatWildcardRootReport.extractedVariables.entries.some((e) => e.path.includes("背*")),
    false,
  );
});

test("extracts single-segment * wildcards from templates and + concatenation and enforces non-bypassable coverage", () => {
  const wildcardFile = worldbookFile(`
    <% {
      const npc = getvar('npc');
      const item = getvar('item');
      const field = getvar('field');
      setMessageVar(\`stat_data.关系列表.\${npc}._隐藏\`, true);
      setMessageVar('stat_data.主角.背包.' + item + '.数量', 2);
      setMessageVar('stat_data.关系列表.艾莉亚', { 好感度: 80 });
      setMessageVar(\`stat_data.关系列表.艾莉亚.\${field}\`, 1);
      setMessageVar('stat_data.新闻.阿斯塔利亚快讯', { 头条: '新消息' });
      const MOD = "my_mod";
      const step = getvar("step");
      setMessageVar(\`stat_data.事件.\${MOD}.\${step}\`, 1);
    } %>
  `);

  const unconfirmed = analyzeProjectCodeV2([wildcardFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(unconfirmed.gate, "reject");
  assert.deepEqual(
    unconfirmed.extractedVariables.entries
      .filter((item) => item.access === "write")
      .map((item) => item.path)
      .sort(),
    [
      "事件.my_mod.*",
      "主角.背包.*.数量",
      "关系列表.*._隐藏",
      "关系列表.艾莉亚",
      "关系列表.艾莉亚.*",
      "新闻.阿斯塔利亚快讯",
    ].sort(),
  );

  // All 5 shared writes are Yellow (NOT Red), and 事件.my_mod.* is Green (no finding)
  const var1Targets = unconfirmed.findings
    .filter((f) => f.ruleId === "VAR1")
    .map((f) => [f.riskEvidence?.variablePath, f.riskEvidence?.wideScopeTier, f.riskEvidence?.wideScopeKind]);
  assert.deepEqual(var1Targets, [
    ["关系列表.*._隐藏", "yellow", "shared_wildcard"],
    ["主角.背包.*.数量", "yellow", "shared_wildcard"],
    ["关系列表.艾莉亚", "yellow", "partner_object"],
    ["关系列表.艾莉亚.*", "yellow", "shared_wildcard"],
    ["新闻.阿斯塔利亚快讯", "yellow", "news_board"],
  ]);

  // Narrow concrete declarations must NOT cover wildcard targets
  const narrowAttempt = analyzeProjectCodeV2([wildcardFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "关系列表.艾莉亚._隐藏", access: "write", source: "manual" },
        { scope: "stat_data", path: "主角.背包.药水.数量", access: "write", source: "manual" },
      ],
    },
    enforceVariableUsage: true,
  });
  assert.equal(narrowAttempt.gate, "reject");
  assert.equal(narrowAttempt.findings.filter((f) => f.ruleId === "VAR1").length, 5);

  // Confirming matching wildcards / paths clears all Yellow findings cleanly
  const confirmed = analyzeProjectCodeV2([wildcardFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "关系列表.*._隐藏", access: "write", source: "manual" },
        { scope: "stat_data", path: "主角.背包.*.数量", access: "write", source: "manual" },
        { scope: "stat_data", path: "关系列表.艾莉亚", access: "write", source: "manual" },
        { scope: "stat_data", path: "新闻.阿斯塔利亚快讯", access: "write", source: "manual" },
      ],
    },
    enforceVariableUsage: true,
  });
  assert.equal(confirmed.gate, "accept");
  assert.equal(confirmed.audit, "green");
  assert.equal(confirmed.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);
});

test("flags dynamic write keys (VAR2 as warn) and keeps const/shadowing/DAG extraction bounded", () => {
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
    variableUsage: null,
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
    variableUsage: null,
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
});

test("offers confirm_wide_scope actions only in local mode and only for Yellow/High-Yellow (never Red)", () => {
  const file = worldbookFile(
    [
      "<%",
      "setMessageVar('stat_data.事件.支线.阶段', '进行中');",
      "setMessageVar('stat_data.事件', {});",
      "setMessageVar('stat_data', {});",
      "setMessageVar('stat_data.主角.背包', {});",
      "setMessageVar('stat_data.关系列表.艾莉亚', { 好感度: 50 });",
      "setvar('quests', {});",
      "setvar(currentKey, 1);",
      "getvar('only_read');",
      "%>",
    ].join("\n"),
  );
  const normal = analyzeLocalProjectCode([file], { variableUsage: null });
  const local = analyzeLocalProjectCode([file], { variableUsage: null, includeDeclarationActions: true });
  const server = analyzeProjectCodeV2([file], { variableUsage: null, includeDeclarationActions: true });

  const confirmable = local.findings.filter(
    (record) => record.riskEvidence?.variableDeclarationAction === "confirm_wide_scope",
  );
  assert.deepEqual(
    confirmable.map(({ ruleId, riskEvidence }) => [
      ruleId,
      riskEvidence.wideScopeTier,
      riskEvidence.variableScope,
      riskEvidence.variablePath,
    ]),
    [
      ["VAR1", "high_yellow", "stat_data", "主角.背包"],
      ["VAR1", "yellow", "stat_data", "关系列表.艾莉亚"],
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

test("keeps whitelisted character display chat-variable templates passing with zero variable findings", () => {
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
});
