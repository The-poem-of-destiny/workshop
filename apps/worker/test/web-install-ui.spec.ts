import type { InstallDiff, InstallInstance, InstallIntent, InstallPreview, ProjectSummary } from "@workshop/contracts";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { installedCopyChoices } from "../web/src/features/installed/installReview";
import {
  canInstallToNewLocation,
  createInstallationStateLookup,
  type InstallScanRegexScope,
  type InstallState,
} from "../web/src/features/installed/projectInstallState";

// Dynamic path indirection keeps apps/worker/tsconfig.json (non-JSX) clean while web/tsconfig.json typechecks .tsx.
const installDialogPath = "../web/src/features/installed/InstallDialog.tsx";
const installDialogStepsPath = "../web/src/features/installed/InstallDialogSteps.tsx";
const projectDetailPath = "../web/src/features/projects/ProjectDetail.tsx";
const cardMoreMenuPath = "../web/src/features/projects/CardMoreMenu.tsx";

const { reviewActions } = (await import(installDialogPath)) as {
  reviewActions: (
    action: InstallIntent["action"],
    risk: "edited" | "unknown" | null,
    hasAnomalies?: boolean,
  ) => { keep: string; confirm: string; keepStyle: string; confirmStyle: string };
};
const { diffEntryTitle, InstallPreviewStep } = (await import(installDialogStepsPath)) as {
  diffEntryTitle: (change: InstallDiff, fallbackIndex: number) => string;
  InstallPreviewStep: ComponentType<Record<string, unknown>>;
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

function makeScan(character: string | null, instances: InstallInstance[]): InstallScanRegexScope {
  return {
    scope: { worldbooks: ["主世界书"], character, regex: "current-character-only", otherCharacters: "not-scanned" },
    instances,
  };
}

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
    const lookupWithInstance = createInstallationStateLookup(withInstanceScan);
    expect(lookupWithInstance(project)).toBe("needsRepair");
    const markupWithInstance = renderInstallCard(project.entries, "needsRepair", withInstanceScan);
    expect(markupWithInstance).toContain("修复并重新安装");
    expect(markupWithInstance).not.toContain('disabled=""');
    expect(markupWithInstance).toContain("卸载");

    const orphanAmbiguousScan = { ...withInstanceScan, instances: [] };
    expect(createInstallationStateLookup(orphanAmbiguousScan)(project)).toBe("needsRepair");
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
    action: "install" | "update" | "uninstall" | "migrate",
    changes: InstallDiff[],
    extra: Partial<InstallPreview> = {},
  ): string {
    return renderToStaticMarkup(
      createElement(InstallPreviewStep, {
        label: action === "update" ? "更新" : action === "install" ? "安装" : action === "migrate" ? "迁移" : "卸载",
        stale: false,
        preview: {
          previewId: "preview-1",
          instanceId: "inst-1",
          action,
          instance: action === "install" ? null : makeInstance(),
          target: { worldbook: "主世界书", character: null },
          playerChanges: [],
          changes,
          ...extra,
        },
        risk: null,
        intent: {
          action,
          project: { id: "proj-1", version: "v2", versionLabel: "2.0.0" },
          files: { worldbook: "{}" },
        },
        worldbookTarget: false,
        create: false,
        isTargetAlreadyBound: true,
        conflictSelection: {},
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
  it("distinguishes same-card copies using local versions, or stable references when their descriptions coincide", () => {
    const project = { publishedVersionId: "next", versionLabel: "3" };
    const choices = (versions: string[]) =>
      installedCopyChoices(
        versions.map((version, i) => ({
          instance: makeInstance({
            instanceId: `copy-${i}-sametail`,
            version,
            location: { worldbook: null, character: "旅人" },
            entryCount: 0,
            regexCount: 1,
          }),
        })),
        project,
      );
    const emptyBook = installedCopyChoices([{ instance: makeInstance({ entryCount: 0, regexCount: 1 }) }], project)[0];
    expect(emptyBook?.label).toMatch(/主世界书.*无条目/);
    const known = choices(["v1", "v2"]);
    expect(known[0]?.label).toContain("v1");
    expect(known[1]?.label).toContain("v2");
    for (const { label, item } of known) expect(label).not.toContain(item.instance.instanceId);
    const unknown = choices(["unknown", "unknown"]);
    expect(new Set(unknown.map((c) => c.label)).size).toBe(2);
    for (const { label, item } of unknown) expect(label).toContain(item.instance.instanceId);
  });
});
