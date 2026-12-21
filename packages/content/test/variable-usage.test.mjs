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

test("auto-extracts ordinary EJS/macro writes without VAR1 blocking and enforces confirmation only for wide-scope writes", () => {
  const ordinaryFile = worldbookFile(`
    <%
      setMessageVar('stat_data.事件.任务2.阶段', 'done');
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
  assert.deepEqual(
    ordinaryReport.extractedVariables.entries
      .filter((item) => item.access === "write")
      .map((item) => `${item.scope}:${item.path}`)
      .sort(),
    [
      "chat:char_info",
      "chat:workshop_count",
      "chat:系统核心",
      "global:custom_flag",
      'message:foo["bar.baz"]',
      "stat_data:事件.任务2.阶段",
      "stat_data:主角.金钱",
    ].sort(),
  );

  // Writing directly to one of the 7 core stat_data top-level domains requires explicit confirmation (VAR1)
  const coreRootFile = worldbookFile(`<% setMessageVar('stat_data.关系列表', {}); %>`);
  const unconfirmedCore = analyzeProjectCodeV2([coreRootFile], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(unconfirmedCore.gate, "reject");
  assert.ok(unconfirmedCore.findings.some((f) => f.ruleId === "VAR1" && f.detail.includes("关系列表")));

  // Auto-extracted entry or read-only declaration must NOT satisfy explicit wide-scope confirmation
  const autoOnlyCore = analyzeProjectCodeV2([coreRootFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "关系列表", access: "write", source: "auto" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(autoOnlyCore.gate, "reject");
  assert.ok(autoOnlyCore.findings.some((f) => f.ruleId === "VAR1"));

  const readOnlyCore = analyzeProjectCodeV2([coreRootFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "关系列表", access: "read", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(readOnlyCore.gate, "reject");

  // Explicit author confirmation clears VAR1 with zero warnings (no VAR4, straight to auto-publish)
  const confirmedCore = analyzeProjectCodeV2([coreRootFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "关系列表", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(confirmedCore.gate, "accept");
  assert.equal(confirmedCore.audit, "green");
  assert.equal(confirmedCore.certification, "pass");
  assert.equal(confirmedCore.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);
});

test("flags dynamic write keys (VAR2 as warn) and root stat_data overwrites (VAR3) until explicitly confirmed", () => {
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

  // Auto-extracted '*' must not bypass explicit confirmation
  const autoRoot = analyzeProjectCodeV2([rootWriteFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "*", access: "write", source: "auto" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(autoRoot.gate, "reject");

  // Dynamic prefix rooted at stat_data (`stat_data.${k}`) can overwrite any core domain and must also require VAR3 confirmation
  const dynamicRootPrefix = worldbookFile(
    `<% { const k = getvar("slot"); setMessageVar(\`stat_data.\${k}\`, {}); } %>`,
  );
  const blockedDynamicRoot = analyzeProjectCodeV2([dynamicRootPrefix], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(blockedDynamicRoot.gate, "reject");
  assert.ok(blockedDynamicRoot.findings.some((f) => f.ruleId === "VAR3"));
  const confirmedDynamicRoot = analyzeProjectCodeV2([dynamicRootPrefix], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "*", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(confirmedDynamicRoot.gate, "accept");
  assert.equal(confirmedDynamicRoot.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);

  // Multi-interpolation templates with resolved const namespace prefixes must NOT fall back to core root or '*'
  const constNamespaceTemplate = worldbookFile(`<% {
    const MOD = "my_mod";
    const SUB = "事件.my_mod";
    const step = getvar("step");
    setMessageVar(\`stat_data.事件.\${MOD}.\${step}\`, 1);
    setMessageVar(\`stat_data.\${SUB}.\${step}\`, 2);
  } %>`);
  const constNamespaceReport = analyzeProjectCodeV2([constNamespaceTemplate], {
    variableUsage: null,
    enforceVariableUsage: true,
  });
  assert.equal(constNamespaceReport.gate, "accept");
  assert.equal(constNamespaceReport.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);
  assert.deepEqual(
    constNamespaceReport.extractedVariables.entries
      .filter((item) => item.access === "write")
      .map((item) => `${item.scope}:${item.path}`),
    ["stat_data:事件.my_mod"],
  );

  // Explicit author confirmation clears VAR3 cleanly without emitting VAR4 warnings
  const declaredRoot = analyzeProjectCodeV2([rootWriteFile], {
    variableUsage: {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "*", access: "write", source: "manual" }],
    },
    enforceVariableUsage: true,
  });
  assert.equal(declaredRoot.gate, "accept");
  assert.equal(declaredRoot.audit, "green");
  assert.equal(declaredRoot.certification, "pass");
  assert.equal(declaredRoot.findings.filter((f) => f.ruleId.startsWith("VAR")).length, 0);
});

test("offers one-click confirm_wide_scope actions only in local mode for unconfirmed wide-scope writes", () => {
  const file = worldbookFile(
    [
      "<%",
      "setMessageVar('stat_data.事件.支线.阶段', '进行中');",
      "setMessageVar('stat_data.事件', {});",
      "setMessageVar('stat_data', {});",
      "setvar('quests', {});",
      "setvar(currentKey, 1);",
      "getvar('only_read');",
      "%>",
      "{{incvar::workshop_count}}",
      '{ "op": "replace", "path": "/事件/信号", "value": "开始" }',
    ].join("\n"),
  );
  const normal = analyzeLocalProjectCode([file], { variableUsage: null });
  const local = analyzeLocalProjectCode([file], { variableUsage: null, includeDeclarationActions: true });
  const server = analyzeProjectCodeV2([file], { variableUsage: null, includeDeclarationActions: true });

  const confirmable = local.findings.filter(
    (record) => record.riskEvidence?.variableDeclarationAction === "confirm_wide_scope",
  );
  assert.deepEqual(
    confirmable.map(({ ruleId, riskEvidence }) => [ruleId, riskEvidence.variableScope, riskEvidence.variablePath]),
    [
      ["VAR1", "stat_data", "事件"],
      ["VAR3", "stat_data", "*"],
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
