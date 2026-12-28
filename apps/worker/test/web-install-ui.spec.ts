import type {
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallScan,
  InstallUnmanagedGroup,
  ProjectSummary,
  RegexManagerSummary,
} from "@workshop/contracts";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { runBatchQueue } from "../web/src/features/installed/batchQueue";
import {
  filterConflictCandidates,
  initialConflictSelection,
  toConfirmConflictOptions,
} from "../web/src/features/installed/conflictSelection";
import {
  displayRepairText,
  installedCopyChoices,
  installReviewMode,
  matchesInstallIntent,
  previewNotices,
  previewOperations,
} from "../web/src/features/installed/installReview";
import {
  canInstallToNewLocation,
  createInstallationStateLookup,
  type InstallScanRegexScope,
  type InstallState,
} from "../web/src/features/installed/projectInstallState";
import { buildWorldbookGroups } from "../web/src/features/installed/worldbookTarget";
import { filterRegexSummaries } from "../web/src/features/worldbook-manager/worldbookManagerModel";

// Dynamic path indirection keeps apps/worker/tsconfig.json (non-JSX) clean while web/tsconfig.json typechecks .tsx.
const installDialogPath = "../web/src/features/installed/InstallDialog.tsx";
const installDialogStepsPath = "../web/src/features/installed/InstallDialogSteps.tsx";
const installedPath = "../web/src/features/installed/Installed.tsx";
const projectDetailPath = "../web/src/features/projects/ProjectDetail.tsx";
const cardMoreMenuPath = "../web/src/features/projects/CardMoreMenu.tsx";

const { reviewActions } = (await import(installDialogPath)) as {
  reviewActions: (
    action: InstallIntent["action"],
    risk: "edited" | "unknown" | null,
    hasAnomalies?: boolean,
    duplicateCollisions?: { total: number; selected: number },
  ) => { keep: string; confirm: string; keepStyle: string; confirmStyle: string };
};
const { diffEntryTitle, InstallPreviewStep } = (await import(installDialogStepsPath)) as {
  diffEntryTitle: (change: InstallDiff, fallbackIndex: number) => string;
  InstallPreviewStep: ComponentType<Record<string, unknown>>;
};
const { Installed } = (await import(installedPath)) as {
  Installed: ComponentType<Record<string, unknown>>;
};
const { DetailInstallCard } = (await import(projectDetailPath)) as {
  DetailInstallCard: ComponentType<Record<string, unknown>>;
};
const { CardMoreMenu } = (await import(cardMoreMenuPath)) as {
  CardMoreMenu: ComponentType<Record<string, unknown>>;
};

function makeProject(entries: ProjectSummary["entries"]): ProjectSummary {
  return {
    id: "proj-1",
    title: "星海物语",
    summary: "测试简介",
    changelog: null,
    description: null,
    projectType: "玩法机制",
    includedTypes: [],
    tags: [],
    coverUrl: null,
    gallery: [],
    editorialRecommended: false,
    visibility: "public",
    schemaVersion: "v4.4",
    author: { id: "u1", name: "作者", avatarUrl: null },
    publishedVersionId: "v1",
    versionLabel: "1.0.0",
    publishedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    entries,
    counts: { downloads: 10, likes: 2, subscriptions: 3, recommendations: 0 },
  };
}

function makeInstance(overrides: Partial<InstallInstance> = {}): InstallInstance {
  return {
    instanceId: "inst-1",
    projectId: "proj-1",
    version: "v1",
    source: "native",
    state: "clean",
    location: { worldbook: "主世界书", character: "card-a.png" },
    entryCount: 2,
    regexCount: 0,
    startCount: 0,
    ...overrides,
  };
}

function makePreview(action: InstallPreview["action"], extra: Partial<InstallPreview>): InstallPreview {
  return {
    previewId: "preview-1",
    instanceId: "inst-1",
    action,
    instance: action === "install" ? null : makeInstance(),
    target: { worldbook: "主世界书", character: null },
    playerChanges: [],
    changes: [],
    ...extra,
  };
}

function makeScan(character: string | null, instances: InstallInstance[]): InstallScanRegexScope {
  return {
    scope: { worldbooks: ["主世界书"], character, regex: "current-character-only", otherCharacters: "not-scanned" },
    instances,
  };
}

it("checks the exact installation target and only allows updates from the current scan", () => {
  const source = makeInstance({ location: { worldbook: "主世界书", character: null } });
  const intent: InstallIntent = { action: "update", instanceId: source.instanceId, files: { worldbook: "{}" } };
  const rules = makeInstance({ location: { worldbook: null, character: "card-a.png" }, entryCount: 0, regexCount: 1 });
  expect(installReviewMode(intent, source, [])).toBe("rescan");
  expect(installReviewMode(intent, source, [rules])).toBe("rescan");
  expect(installReviewMode(intent, rules, [rules])).toBe("target");

  const install: InstallIntent = { action: "install", files: intent.files, targetWorldbook: "主世界书" };
  expect(matchesInstallIntent(install, makePreview("install", {}), null)).toBe(true);
  expect(matchesInstallIntent({ ...install, targetWorldbook: "主世界书 " }, makePreview("install", {}), null)).toBe(
    false,
  );

  const move = makePreview("update", {
    instance: source,
    target: { ...source.location, worldbook: "另一册" },
  });
  expect(matchesInstallIntent(intent, move, source)).toBe(false);
  const migrate: InstallIntent = { action: "migrate", instanceId: source.instanceId, targetWorldbook: "另一册" };
  expect(matchesInstallIntent(migrate, { ...move, action: "migrate" }, source)).toBe(true);
});

function renderInstallCard(
  entries: ProjectSummary["entries"],
  state: InstallState,
  installationScan: InstallScanRegexScope | null = null,
): string {
  return renderToStaticMarkup(
    createElement(DetailInstallCard, {
      project: makeProject(entries),
      loggedIn: true,
      onLogin: () => {},
      onInstall: () => {},
      onUpdate: () => {},
      onUninstall: () => {},
      installationState: () => state,
      installationScan,
      installing: false,
      installBlock: null,
      installedWorldbook: entries.worldbook > 0 && state !== "notInstalled" ? "主世界书" : null,
    }),
  );
}

describe("diffEntryTitle", () => {
  it("extracts script_name for regex diffs instead of showing raw cw2/UUID keys", () => {
    const addChange: InstallDiff = {
      kind: "regex",
      key: "cw2_proj-1_0123456789abcdef0123456789abcdef_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      before: null,
      after: JSON.stringify({
        id: "cw2_proj-1_0123456789abcdef0123456789abcdef_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        script_name: "[工坊][星海物语]状态栏美化",
        find_regex: "a",
        replace_string: "b",
      }),
    };
    expect(diffEntryTitle(addChange, 0)).toBe("[工坊][星海物语]状态栏美化");

    const removeChange: InstallDiff = {
      kind: "regex",
      key: "4c748ef9-cdc8-4cfb-b47e-dc7bd4cdd49e",
      before: JSON.stringify({
        id: "4c748ef9-cdc8-4cfb-b47e-dc7bd4cdd49e",
        script_name: "[工坊][星海物语]旧规则",
      }),
      after: null,
    };
    expect(diffEntryTitle(removeChange, 1)).toBe("[工坊][星海物语]旧规则");
  });
});

describe("DetailInstallCard & canInstallToNewLocation", () => {
  it("hides '安装到新位置' when current card already has project regex or project has no worldbook", () => {
    const currentCardRegexScan = makeScan("card-a.png", [
      makeInstance({ location: { worldbook: "主世界书", character: "card-a.png" }, regexCount: 1 }),
    ]);
    const mixedMarkup = renderInstallCard({ worldbook: 2, regex: 1, start: 0 }, "upToDate", currentCardRegexScan);
    expect(mixedMarkup).not.toContain("安装到新位置");
    expect(mixedMarkup).toContain("已是最新");
    expect(mixedMarkup).toContain("卸载");

    const pureRegexScan = makeScan("card-a.png", [
      makeInstance({ location: { worldbook: null, character: "card-a.png" }, entryCount: 0, regexCount: 2 }),
    ]);
    const pureRegexMarkup = renderInstallCard({ worldbook: 0, regex: 2, start: 0 }, "updateAvailable", pureRegexScan);
    expect(pureRegexMarkup).not.toContain("安装到新位置");
    expect(pureRegexMarkup).toContain("更新");
    expect(pureRegexMarkup).toContain("卸载");

    const pureStartScan = makeScan("card-a.png", [
      makeInstance({ location: { worldbook: null, character: "card-a.png" }, entryCount: 0, startCount: 1 }),
    ]);
    const pureStartMarkup = renderInstallCard({ worldbook: 0, regex: 0, start: 1 }, "upToDate", pureStartScan);
    expect(pureStartMarkup).not.toContain("安装到新位置");
    expect(pureStartMarkup).toContain("卸载");
  });

  it("keeps '安装到新位置' when a mixed project only appears in another character's worldbook without regex on current card", () => {
    const otherCardBookScan = makeScan("card-b.png", [
      makeInstance({ location: { worldbook: "角色A世界书", character: null }, entryCount: 2, regexCount: 0 }),
    ]);
    const otherCardLinkedScan = makeScan("card-b.png", [
      makeInstance({ location: { worldbook: "角色A世界书", character: "card-a.png" }, entryCount: 2, regexCount: 1 }),
    ]);
    const mixedProject = makeProject({ worldbook: 2, regex: 1, start: 0 });
    expect(canInstallToNewLocation(mixedProject, "upToDate", otherCardBookScan)).toBe(true);
    expect(canInstallToNewLocation(mixedProject, "upToDate", otherCardLinkedScan)).toBe(true);

    const crossCardMarkup = renderInstallCard({ worldbook: 2, regex: 1, start: 0 }, "upToDate", otherCardBookScan);
    expect(crossCardMarkup).toContain("安装到新位置");
    expect(crossCardMarkup).toContain("已是最新");
    expect(crossCardMarkup).toContain("卸载");
  });

  it("keeps '安装到新位置' for installed pure-worldbook projects and primary install button when not installed", () => {
    const pureBookScan = makeScan("card-a.png", [makeInstance({ entryCount: 3, regexCount: 0 })]);
    const pureBookMarkup = renderInstallCard({ worldbook: 3, regex: 0, start: 0 }, "upToDate", pureBookScan);
    expect(pureBookMarkup).toContain("安装到新位置");
    expect(pureBookMarkup).toContain("已是最新");
    expect(pureBookMarkup).toContain("卸载");

    const notInstalledRegexMarkup = renderInstallCard({ worldbook: 0, regex: 1, start: 0 }, "notInstalled", null);
    expect(notInstalledRegexMarkup).toContain("安装到角色卡 / 世界书");
    expect(notInstalledRegexMarkup).not.toContain("卸载");
  });
  it("shows actionable '修复并重新安装' when scan.ambiguous references projectId", () => {
    const project = makeProject({ worldbook: 2, regex: 1, start: 0 });
    const withInstanceScan = {
      instances: [makeInstance()],
      failures: [],
      scope: {
        worldbooks: ["主世界书"],
        character: "card-a.png",
        regex: "current-character-only" as const,
        otherCharacters: "not-scanned" as const,
      },
      ambiguous: [
        {
          location: "主世界书",
          reason: "存在重复副本",
          guidance: "可直接重新安装修复",
          projectId: project.id,
        },
      ],
    };
    const { installationState } = createInstallationStateLookup(withInstanceScan);
    expect(installationState(project)).toBe("needsRepair");
    const markupWithInstance = renderInstallCard(project.entries, "needsRepair", withInstanceScan);
    expect(markupWithInstance).toContain("修复并重新安装");
    expect(markupWithInstance).not.toContain('disabled=""');
    expect(markupWithInstance).toContain("卸载");

    const orphanAmbiguousScan = { ...withInstanceScan, instances: [] };
    expect(createInstallationStateLookup(orphanAmbiguousScan).installationState(project)).toBe("needsRepair");
    const markupOrphan = renderInstallCard(project.entries, "needsRepair", orphanAmbiguousScan);
    expect(markupOrphan).toContain("修复并重新安装");
    expect(markupOrphan).not.toContain("卸载");

    const cardMenuMarkup = renderToStaticMarkup(
      createElement(CardMoreMenu, {
        project,
        layout: "cards",
        installState: "needsRepair",
        installing: false,
        subscribed: false,
        subscribing: false,
        canEdit: false,
        canHide: false,
        onOpen: () => {},
        onInstall: () => {},
        onUpdate: () => {},
        onUninstall: () => {},
      }),
    );
    expect(cardMenuMarkup).toContain("修复并重新安装");
    expect(cardMenuMarkup).not.toContain(">更新<");
    expect(cardMenuMarkup).not.toContain(">卸载<");
  });
});

describe("InstallPreviewStep anomalies, notices, and worldbook switch reset notice", () => {
  function renderPreview(
    action: InstallPreview["action"],
    changes: InstallDiff[],
    extra: Partial<InstallPreview> = {},
  ): string {
    return renderToStaticMarkup(
      createElement(InstallPreviewStep, {
        label: action === "update" ? "更新" : action === "install" ? "安装" : action === "migrate" ? "迁移" : "卸载",
        stale: false,
        preview: makePreview(action, { changes, ...extra }),
        risk: null,
        intent: {
          action,
          project: { id: "proj-1", version: "v2", versionLabel: "2.0.0" },
          files: { worldbook: "{}" },
        },
        worldbookTarget: false,
        create: false,
        isTargetAlreadyBound: true,
        conflictSelection: [],
        onToggleConflict: () => {},
        onSetAllAutoConflicts: () => {},
      }),
    );
  }

  it("shows the switch reset reminder when updating worldbook entries and omits it for install or regex-only updates", () => {
    const wbChange: InstallDiff = {
      kind: "worldbook",
      key: "object:0",
      before: JSON.stringify({ name: "[工坊][DLC][玩法机制][星海物语]可选开关", enabled: true }),
      after: JSON.stringify({ name: "[工坊][DLC][玩法机制][星海物语]可选开关", enabled: false }),
    };
    const regexChange: InstallDiff = {
      kind: "regex",
      key: "cw2_proj-1_0123456789abcdef0123456789abcdef_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      before: null,
      after: JSON.stringify({ script_name: "[工坊][星海物语]状态栏美化" }),
    };

    const updateWbMarkup = renderPreview("update", [wbChange]);
    expect(updateWbMarkup).toContain("世界书条目开关提示");
    expect(updateWbMarkup).toContain("重置为作者默认设置");

    const updateRegexOnlyMarkup = renderPreview("update", [regexChange]);
    expect(updateRegexOnlyMarkup).not.toContain("世界书条目开关提示");

    const freshInstallMarkup = renderPreview("install", [wbChange]);
    expect(freshInstallMarkup).not.toContain("世界书条目开关提示");
  });

  it("discloses anomalies and structured notices in plain Chinese without leaking internal names or duplicating warnings", () => {
    const wbChange: InstallDiff = {
      kind: "worldbook",
      key: "object:0",
      before: JSON.stringify({ name: "[工坊][DLC][玩法机制][星海物语]条目一" }),
      after: JSON.stringify({ name: "[工坊][DLC][玩法机制][星海物语]条目一" }),
    };
    const unknownMsg =
      "当前角色卡存在 1 条同名未认领正则，已保持原样。安装后如出现重复效果，请打开酒馆「正则」面板自行检查并关闭或删除旧条目。";
    const worldbookUnknownMsg = "目标世界书存在 1 条无法确认归属的条目，已保持原样。";
    const riskMsg = "旧版酒馆脚本写入正则时可能丢失部分高级选项。";
    const sharedMsg = "当前角色卡上还有其他世界书共用该正则组件。";
    const markup = renderPreview("install", [wbChange], {
      anomalies: [
        {
          kind: "existing_copy",
          scope: "worldbook",
          summary: "目标世界书已存在该作品的 4 条旧条目",
          location: "主世界书",
        },
        { kind: "interrupted_record", scope: "record", summary: "存在 1 条上次中断未完成的安装记录" },
      ],
      notices: [
        { kind: "host_write_risk", message: riskMsg },
        { kind: "unknown_ownership", message: unknownMsg },
        { kind: "shared_scope", message: sharedMsg },
      ],
      warnings: [riskMsg, unknownMsg, sharedMsg, "目标世界书已存在该作品的 4 条旧条目"],
    });

    expect(markup).toContain("将清理并覆盖以下异常或旧内容（2 项）");
    expect(markup.split("目标世界书已存在该作品的 4 条旧条目").length - 1).toBe(1);
    expect(markup).toContain("存在 1 条上次中断未完成的安装记录");
    expect(markup).toContain("写入风险提示");
    expect(markup).toContain("备份角色卡");
    expect(markup).toContain("未确认归属的内容（不会自动改动）");
    expect(markup).toContain("正则」面板");
    expect(markup).toContain("同角色卡共用提示");
    // Mirrored warnings must not be rendered twice, and regex-panel guidance is not duplicated by the preamble.
    expect(markup.split(unknownMsg).length - 1).toBe(1);
    expect(markup.split("正则」面板").length - 1).toBe(1);
    expect(markup.split(riskMsg).length - 1).toBe(1);
    // Worldbook-only unknown_ownership notice keeps a scope-neutral preamble without mentioning the Regex panel.
    const wbUnknownMarkup = renderPreview("install", [wbChange], {
      notices: [{ kind: "unknown_ownership", message: worldbookUnknownMsg }],
    });
    expect(wbUnknownMarkup).toContain(worldbookUnknownMsg);
    expect(wbUnknownMarkup).not.toContain("正则」面板");
    // Internal field/enum identifiers must never leak into rendered UI copy.
    for (const internal of [
      "existing_copy",
      "interrupted_record",
      "unknown_ownership",
      "host_write_risk",
      "shared_scope",
      "projectId",
    ]) {
      expect(markup).not.toContain(internal);
    }

    // Legacy client omitting `notices` still surfaces `warnings` as host_write_risk.
    const legacyMarkup = renderPreview("update", [wbChange], {
      warnings: ["旧版脚本写入风险"],
    });
    expect(legacyMarkup).toContain("写入风险提示");
    expect(legacyMarkup).toContain("旧版脚本写入风险");
    expect(legacyMarkup).toContain("世界书条目开关提示");
  });

  it("distinguishes an update target from a literal lookalike when reviewing and finding conflicts", () => {
    const target = { worldbook: "北岸  副本", character: null };
    const location = "北岸〔2个空格〕副本";
    const label = "北岸〔原文·2个空格〕副本";
    const match = { entryKind: "worldbook" as const, location, uid: 4, entryName: "归港基础规则" };
    const markup = renderPreview("update", [{ kind: "worldbook", key: "港", before: "旧", after: "新" }], {
      target,
      instance: makeInstance({ location: target }),
      conflictPlan: [
        {
          ruleIndex: 0,
          mode: "override",
          targetKind: "original-entry",
          label: match.entryName,
          status: "will_disable",
          matches: [match],
        },
      ],
    });
    expect(markup).toContain(`世界书「${location}」`);
    expect(markup).toContain(label);
    const regex = { entryKind: "regex" as const, location, regexId: "r", entryName: "角色正则" };
    expect(filterConflictCandidates([match, regex], label).filtered).toEqual([match]);
    expect(filterConflictCandidates([match], location).filtered).toEqual([match]);
  });

  it("labels ownership notices only for a unique book and avoids duplicating a legacy warning", () => {
    const label = "北岸〔2个空格〕副本";
    const message = `世界书「${label}」存在无法确认唯一归属的异常条目，工坊已原样保留未改动，将继续正常操作。`;
    const target = { worldbook: label, character: null };
    const update = makePreview("update", {
      instance: makeInstance({ location: target }),
      target,
      notices: [{ kind: "unknown_ownership", message }],
      warnings: [message],
    });
    expect(previewNotices(update)).toEqual([
      { kind: "unknown_ownership", message: message.replace(label, "北岸〔原文·2个空格〕副本") },
    ]);

    const collision = message.replace(label, "北岸 副本");
    const migration = makePreview("migrate", {
      target: { worldbook: "北岸 副本", character: null },
      instance: makeInstance({ location: { worldbook: "北岸  副本", character: null } }),
      notices: [{ kind: "unknown_ownership", message: collision }],
    });
    expect(previewNotices(migration)).toEqual([{ kind: "unknown_ownership", message: collision }]);
  });

  it("identifies the actual repair target without rewriting entry names or custom warnings", () => {
    const book = "北岸〔2个空格〕副本";
    const heading = `世界书「${book}」· 条目「${book}」`;
    const summary = `移除世界书「${book}」中的异常条目「${book}」，保留其他条目`;
    const label = "北岸〔原文·2个空格〕副本";
    expect(displayRepairText(heading, book)).toBe(heading.replace(book, label));
    expect(displayRepairText(summary, book)).toBe(summary.replace(book, label));
    expect(displayRepairText("移除世界书「北岸 副本」中的重复副本", "北岸  副本")).toBe(
      `移除世界书「${book}」中的重复副本`,
    );
    expect(displayRepairText(heading)).toBe(heading);
    expect(displayRepairText("请先备份", book)).toContain("请先备份");
  });

  it("keeps the failed conflict location and the host write warning consistent", async () => {
    const path = "../web/src/features/installed/InstallConflictSection.tsx";
    const { InstallConflictReportSection } = await import(path);
    const location = " 北岸";
    const reason = `写入世界书「${location}」失败，请手动关闭该条目。`;
    const item = { location, label: "归港规则", mode: "override", status: "not_disabled" };
    const other = "请核对「 北岸」的内容。";
    const markup = renderToStaticMarkup(
      createElement(InstallConflictReportSection, {
        report: [
          { ...item, reason },
          { ...item, label: "港口规则", reason: other },
        ],
      }),
    );
    expect(markup).toContain("写入世界书「〔空格〕北岸」失败，请手动关闭该条目。");
    expect(markup).not.toContain(reason);
    expect(markup).toContain(other);
  });

  const prefix = "海".repeat(39) + "🌊";
  it.each([
    [" 主世界书", "主世界书", "〔空格〕主世界书"],
    [`${prefix}南`, `${prefix}…`, `${prefix}南`],
  ])("names the exact overwrite target %s and retains distinct warnings", (worldbook, location, label) => {
    const summary = `目标世界书「${location}」已存在该作品的 1 条旧条目，确认后将清理旧条目并重新写入。`;
    const otherWarning = "目标世界书「主世界书」还有旧版脚本写入风险。";
    const markup = renderPreview("install", [], {
      target: { worldbook, character: null },
      anomalies: [{ kind: "existing_copy", scope: "worldbook", location, count: 1, summary }],
      warnings: [summary, otherWarning],
    });
    expect(markup).toContain(label);
    expect(markup).not.toContain(summary);
    expect(markup).toContain(otherWarning);
  });

  it("switches confirmation actions to explicit destructive copy when anomalies are disclosed", () => {
    expect(reviewActions("install", null, true)).toEqual({
      keep: "取消，保留现状",
      confirm: "确认清理并覆盖安装",
      keepStyle: "secondary",
      confirmStyle: "destructive",
    });
    expect(reviewActions("update", "edited", true)).toEqual({
      keep: "取消，保留现状",
      confirm: "确认清理并更新",
      keepStyle: "secondary",
      confirmStyle: "destructive",
    });
    expect(reviewActions("install", null, false)).toEqual({
      keep: "取消",
      confirm: "确认安装",
      keepStyle: "ghost",
      confirmStyle: "secondary",
    });
  });
});

describe("selecting among historical copies", () => {
  it("labels a scanned copy without needing a full directory or changing its identity", () => {
    const instance = makeInstance({ location: { worldbook: "远洋  航线", character: null } });
    const [choice] = installedCopyChoices([instance], { publishedVersionId: "next", versionLabel: "3" });
    expect(choice?.label).toContain("远洋〔2个空格〕航线");
    expect(choice?.instance).toBe(instance);
  });

  it("distinguishes same-card copies using local versions, or stable references when their descriptions coincide", () => {
    const project = { publishedVersionId: "next", versionLabel: "3" };
    const choices = (versions: string[]) =>
      installedCopyChoices(
        versions.map((version, i) =>
          makeInstance({
            instanceId: `copy-${i}-sametail`,
            version,
            location: { worldbook: null, character: "旅人" },
            entryCount: 0,
            regexCount: 1,
          }),
        ),
        project,
      );
    const emptyBook = installedCopyChoices([makeInstance({ entryCount: 0, regexCount: 1 })], project)[0];
    expect(emptyBook?.label).toMatch(/主世界书.*无条目/);
    const known = choices(["v1", "v2"]);
    expect(known[0]?.label).toContain("v1");
    expect(known[1]?.label).toContain("v2");
    for (const { label, instance } of known) expect(label).not.toContain(instance.instanceId);
    const unknown = choices(["unknown", "unknown"]);
    expect(new Set(unknown.map((c) => c.label)).size).toBe(2);
    for (const { label, instance } of unknown) expect(label).toContain(instance.instanceId);
  });
});

describe("unmanaged workshop discovery UI and jump filters", () => {
  const unmanagedGroups: InstallUnmanagedGroup[] = [
    {
      id: "unmanaged:wb:主世界书:手导扩展",
      kind: "worldbook",
      location: { worldbook: "主世界书", character: null },
      groupName: "手导扩展",
      entryCount: 3,
      enabledCount: 2,
      entryNames: ["[工坊][DLC][玩法机制][手导扩展]条目A", "[工坊][DLC][玩法机制][手导扩展]条目B"],
      tokenEstimate: {
        schemaVersion: 1,
        constantTokens: 240,
        conditionalTokens: 120,
        disabledTokens: 60,
        constantCount: 1,
        conditionalCount: 1,
        disabledCount: 1,
        hasEjs: false,
        ejsEntryCount: 0,
      },
    },
    {
      id: "unmanaged:regex:主角.png:",
      kind: "regex",
      location: { worldbook: null, character: "主角.png" },
      groupName: null,
      entryCount: 1,
      enabledCount: 1,
      entryNames: ["[WS]未分组正则"],
    },
  ];

  function makeFullScan(unmanaged: InstallUnmanagedGroup[]): InstallScan {
    return {
      instances: [],
      scope: {
        worldbooks: ["主世界书"],
        character: "主角.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      unmanaged,
    };
  }

  it("renders calm unmanaged workshop section even when managed list is empty and omits update/uninstall/toggle controls", () => {
    const markup = renderToStaticMarkup(
      createElement(Installed, {
        scan: makeFullScan(unmanagedGroups),
        worldbooks: null,
        characterName: "主角",
        items: [],
        installBlock: null,
        loading: false,
        scanning: false,
        converting: false,
        conversionReceipt: null,
        onConvertLegacy: async () => {},
        repairing: false,
        repairReceipt: null,
        onRepairAmbiguous: async () => {},
        mutating: false,
        onScan: () => {},
        onRetry: () => {},
        onOpen: () => {},
        onOpenUnmanagedGroup: () => {},
        onSearchWorkshop: () => {},
        onUpdate: () => {},
        onUninstall: () => {},
        onMigrate: () => {},
        onInspect: () => {},
      }),
    );

    expect(markup).toContain("未托管的工坊内容");
    expect(markup).toContain("手导扩展");
    expect(markup).toContain("未分组的工坊条目");
    expect(markup).toContain("查看 / 开关条目");
    expect(markup).toContain("查看 / 开关正则");
    // Only grouped unmanaged entries render the workshop search shortcut.
    expect(markup.split("去工坊搜索").length - 1).toBe(1);
    // No toggle checkboxes, update buttons, or uninstall buttons on unmanaged cards.
    expect(markup).not.toContain('type="checkbox"');
    expect(markup).not.toContain(">更新<");
    expect(markup).not.toContain(">卸载<");
  });

  it("includes untagged [工坊]/[WS] regexes in workshopOnly filter", () => {
    const regexes: RegexManagerSummary[] = [
      {
        id: "rx-unmanaged",
        scope: "character",
        scriptName: "[WS]状态栏美化",
        enabled: true,
        findRegex: "foo",
        source: ["ai_output"],
        destination: ["display"],
      },
      {
        id: "rx-native",
        scope: "character",
        scriptName: "普通正则",
        enabled: true,
        findRegex: "bar",
        source: ["ai_output"],
        destination: ["display"],
      },
    ];
    expect(
      filterRegexSummaries(regexes, {
        search: "",
        status: "all",
        workshopOnly: true,
      }).map((item) => item.id),
    ).toEqual(["rx-unmanaged"]);
  });
});

describe("cross-project duplicateCollisions & duplicate_name_overwrite preview/batch guard", () => {
  const duplicatePreview: InstallPreview = {
    previewId: "pv-dup-ui",
    instanceId: "inst-new",
    action: "install",
    instance: null,
    target: { worldbook: " 主世界书", character: "主角.png" },
    playerChanges: [],
    changes: [
      {
        kind: "worldbook",
        key: "object:0",
        before: JSON.stringify({ name: "[工坊][DLC][角色][测试]同名条目" }),
        after: JSON.stringify({ name: "[工坊][DLC][角色][测试]同名条目" }),
      },
    ],
    anomalies: [
      {
        kind: "duplicate_name_overwrite",
        scope: "worldbook",
        summary: "将覆盖 1 条同名未托管条目",
        location: "主世界书",
      },
    ],
    duplicateCollisions: [
      {
        token: "tok-known",
        kind: "worldbook",
        location: " 主世界书",
        entryName: "[工坊][DLC][角色][A]重名条目",
        ownerProjectId: "proj-known",
        count: 2,
      },
      {
        token: "tok-unknown",
        kind: "regex",
        location: "主角.png",
        entryName: "[工坊][B]重名正则",
        ownerProjectId: "proj-unknown",
        count: 1,
      },
    ],
  };

  it("renders cross-project duplicateCollisions unchecked by default, reflects checked state, and shows switch reset on duplicate_name_overwrite", () => {
    const projectTitleMap = new Map<string, string>([["proj-known", "已知作品A"]]);
    const renderPreview = (selectedDuplicateTokens: ReadonlySet<string>) =>
      renderToStaticMarkup(
        createElement(InstallPreviewStep, {
          label: "安装",
          stale: false,
          busy: false,
          preview: duplicatePreview,
          risk: null,
          intent: { action: "install", project: { id: "proj-1", version: "v2" }, files: { worldbook: "{}" } },
          worldbookTarget: false,
          create: false,
          isTargetAlreadyBound: true,
          conflictSelection: [],
          onToggleConflict: () => {},
          onSetAllAutoConflicts: () => {},
          projectTitleMap,
          selectedDuplicateTokens,
        }),
      );

    const defaultMarkup = renderPreview(new Set());
    expect(defaultMarkup).toContain("位置：〔空格〕主世界书");
    expect(defaultMarkup).toContain("世界书条目开关提示");
    expect(defaultMarkup).toContain("含 2 项跨作品同名冲突，默认保留");
    expect(defaultMarkup).toContain("归属：已知作品A");
    expect(defaultMarkup).toContain("归属：其他作品 (proj-unknown)");
    expect(defaultMarkup).not.toContain('checked=""');

    const checkedMarkup = renderPreview(new Set(["tok-known"]));
    expect(checkedMarkup.split('checked=""').length - 1).toBe(1);
    expect(checkedMarkup).toContain("并将覆盖所选的 1 项跨作品同名条目");
  });

  it("omits overwriteDuplicateTokens when unchecked, sends checked tokens, and merges cleanly with conflict selections", () => {
    expect(toConfirmConflictOptions(duplicatePreview, [], new Set())).toBeUndefined();
    expect(toConfirmConflictOptions(duplicatePreview, [], new Set(["tok-known"]))).toEqual({
      overwriteDuplicateTokens: ["tok-known"],
    });

    const withConflictPlan: InstallPreview = {
      ...duplicatePreview,
      conflictPlan: [
        {
          ruleIndex: 0,
          mode: "override",
          targetKind: "original-entry",
          entryKind: "worldbook",
          label: "本体条目",
          status: "will_disable",
          matches: [{ entryKind: "worldbook", location: "主世界书", uid: 7, entryName: "本体条目" }],
        },
      ],
    };
    const conflictSelection = initialConflictSelection(withConflictPlan);
    expect(toConfirmConflictOptions(withConflictPlan, conflictSelection, new Set())).toEqual({
      disableConflictTargets: [{ entryKind: "worldbook", location: "主世界书", uid: 7, ruleIndex: 0 }],
    });
    expect(toConfirmConflictOptions(withConflictPlan, conflictSelection, new Set(["tok-known"]))).toEqual({
      disableConflictTargets: [{ entryKind: "worldbook", location: "主世界书", uid: 7, ruleIndex: 0 }],
      overwriteDuplicateTokens: ["tok-known"],
    });

    expect(reviewActions("install", null, false, { total: 2, selected: 0 })).toMatchObject({
      confirmStyle: "secondary",
    });
    expect(reviewActions("install", null, false, { total: 2, selected: 1 })).toMatchObject({
      confirmStyle: "destructive",
    });
  });

  it("skips batch confirmation and cancels preview when duplicateCollisions are present", async () => {
    const cancel = vi.fn(async () => ({ cancelled: true }));
    const confirm = vi.fn();
    const previewOnlyCollision: InstallPreview = {
      ...duplicatePreview,
      anomalies: undefined,
    };
    const result = await runBatchQueue(
      [
        {
          id: "P",
          title: "作品",
          project: "P",
          target: { targetWorldbook: " 主世界书", targetCharacter: "主角.png", allowOverwriteAnomalies: true },
        },
      ],
      {
        ...previewOperations({ preview: async () => previewOnlyCollision, cancel, confirm }, () => null),
        load: async (id) => ({ project: { id, version: "1" }, files: { worldbook: "[]", regex: "[]" } }),
        isCancelled: () => false,
        onCompleted: vi.fn(),
      },
    );
    expect(result.skipped[0]).toMatchObject({
      status: "skipped",
      detail: "检测到与其他已安装作品同名的条目冲突，请单独预览并确认是否覆盖。",
    });
    expect(cancel).toHaveBeenCalledExactlyOnceWith("pv-dup-ui");
    expect(confirm).not.toHaveBeenCalled();
  });
});

// A global-only book is active, but an unselected available book must remain a valid installation target.
it("classifies install targets using current effective worldbooks", () => {
  const groups = buildWorldbookGroups({
    primary: "main",
    global: ["main", "global", "gone"],
    available: ["main", "global", "other"],
  });
  expect(groups.optionGroups[0]?.options).toEqual([
    { name: "main", label: "main（主世界书 / 全局世界书）" },
    { name: "global", label: "global（全局世界书）" },
  ]);
  expect(groups.optionGroups[1]?.options.map((book) => book.name)).toEqual(["other"]);
});
