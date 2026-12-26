import type {
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallScan,
  InstallUnmanagedGroup,
  ProjectSummary,
  RegexManagerSummary,
  WorldbookManagerEntrySummary,
} from "@workshop/contracts";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { confirmBatchPreview } from "../web/src/features/installed/batchQueue";
import { toConfirmConflictOptions } from "../web/src/features/installed/conflictSelection";
import { installedCopyChoices } from "../web/src/features/installed/installReview";
import {
  canInstallToNewLocation,
  createInstallationStateLookup,
  type InstallScanRegexScope,
  type InstallState,
} from "../web/src/features/installed/projectInstallState";
import {
  filterRegexSummaries,
  filterWorldbookEntries,
} from "../web/src/features/worldbook-manager/worldbookManagerModel";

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

    expect(markup).toContain("扫描范围内没有找到已安装模组。");
    expect(markup).toContain("未托管的工坊内容（手动导入 / 无识别标记）");
    expect(markup).toContain("手导扩展");
    expect(markup).toContain("未分组的工坊条目");
    expect(markup).toContain("未托管 · 无识别标记");
    expect(markup).toContain("世界书：主世界书");
    expect(markup).toContain("角色卡：主角.png");
    expect(markup).toContain("已启用 2/3 条");
    expect(markup).toContain("已启用 1/1 条");
    expect(markup).toContain("常驻约 240 · 按需约 120 token");
    expect(markup).toContain("[工坊][DLC][玩法机制][手导扩展]条目A");
    expect(markup).toContain("[WS]未分组正则");
    expect(markup).toContain("查看 / 开关条目");
    expect(markup).toContain("查看 / 开关正则");
    // Only grouped unmanaged entries render 「去工坊搜索」.
    expect(markup.split("去工坊搜索").length - 1).toBe(1);
    // No toggle checkboxes, update buttons, or uninstall/delete buttons on unmanaged cards.
    expect(markup).not.toContain('type="checkbox"');
    expect(markup).not.toContain(">更新<");
    expect(markup).not.toContain(">卸载<");
  });

  it("matches untagged [工坊]/[WS] entries and regexes in worldbook/regex manager filter models", () => {
    const wbEntries: WorldbookManagerEntrySummary[] = [
      {
        bookName: "主世界书",
        uid: 1,
        name: "[工坊][DLC][玩法机制][手导扩展]条目A",
        enabled: true,
        strategyType: "constant",
        keys: [],
        secondaryKeys: [],
        positionType: "before_character_definition",
        order: 100,
        tokenEstimate: 120,
        indentLevel: 0,
      },
      {
        bookName: "主世界书",
        uid: 2,
        name: "[本体][设定]世界观",
        enabled: true,
        strategyType: "constant",
        keys: [],
        secondaryKeys: [],
        positionType: "before_character_definition",
        order: 101,
        tokenEstimate: 100,
        indentLevel: 0,
      },
    ];
    expect(
      filterWorldbookEntries(wbEntries, {
        search: "手导扩展",
        origin: "workshop",
        status: "all",
        projectId: null,
        showInternalAndControl: false,
      }).map((entry) => entry.uid),
    ).toEqual([1]);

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
        projectId: null,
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
    target: { worldbook: "主世界书", character: "主角.png" },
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
        location: "主世界书",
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

  it("renders cross-project duplicateCollisions with checkboxes unchecked by default and shows switch reset on duplicate_name_overwrite", () => {
    const projectTitleMap = new Map<string, string>([["proj-known", "已知作品A"]]);
    const defaultMarkup = renderToStaticMarkup(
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
        conflictSelection: {},
        onToggleConflict: () => {},
        onSetAllAutoConflicts: () => {},
        projectTitleMap,
        selectedDuplicateTokens: new Set<string>(),
      }),
    );

    expect(defaultMarkup).toContain("跨作品同名冲突（默认不覆盖，勾选后才会替换）");
    expect(defaultMarkup).toContain("世界书条目开关提示");
    expect(defaultMarkup).toContain("重置为作者默认设置");
    expect(defaultMarkup).toContain("[工坊][DLC][角色][A]重名条目（2 条）");
    expect(defaultMarkup).toContain("归属：已知作品A");
    expect(defaultMarkup).toContain("归属：其他作品 (proj-unknown)");
    expect(defaultMarkup).not.toContain('checked=""');

    const checkedMarkup = renderToStaticMarkup(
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
        conflictSelection: {},
        onToggleConflict: () => {},
        onSetAllAutoConflicts: () => {},
        projectTitleMap,
        selectedDuplicateTokens: new Set<string>(["tok-known"]),
      }),
    );
    expect(checkedMarkup.split('checked=""').length - 1).toBe(1);
  });

  it("omits overwriteDuplicateTokens when unchecked, sends checked tokens, and merges cleanly with conflict selections", () => {
    expect(toConfirmConflictOptions(duplicatePreview, {}, new Set())).toBeUndefined();
    expect(toConfirmConflictOptions(duplicatePreview, {}, new Set(["tok-known"]))).toEqual({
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
    const conflictSelection = {
      "0:worldbook:主世界书\x007": { entryKind: "worldbook" as const, location: "主世界书", uid: 7, ruleIndex: 0 },
    };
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
    const step = await confirmBatchPreview(
      {
        preview: vi.fn(),
        cancel,
        confirm,
      },
      previewOnlyCollision,
      { allowedAnomalyKinds: "all" },
    );

    expect(step).toEqual({
      status: "skipped",
      detail: "检测到与其他已安装作品同名的条目冲突，请单独预览并确认是否覆盖。",
    });
    expect(cancel).toHaveBeenCalledExactlyOnceWith("pv-dup-ui");
    expect(confirm).not.toHaveBeenCalled();
  });
});
