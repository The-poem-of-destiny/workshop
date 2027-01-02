import { describe, expect, it } from "vitest";
import {
  extractProjectEntries,
  extractWorkshopWorldbookGroup,
  formatWorldbookEntryName,
  hasWorkshopWorldbookPrefix,
  markWorldbookNames,
  normalizeStartContentPack,
  normalizeUploadedProjectContent,
  orderedPresetTagGroups,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  parseStartContentPack,
  presetTagGroup,
  reformatWorldbookEntryName,
  removeStartPackEntry,
  validateProjectContent,
  validateProjectContentPresence,
  WORLDBOOK_DLC_CATEGORIES,
} from "../src/index.js";
import { stripWorkshopEntryMetadata, stripWorldbookEntryMetadata } from "../src/workshop-entry-metadata.js";

describe("project content presence", () => {
  it.each([
    { worldbook: true, regex: false, start: false },
    { worldbook: false, regex: true, start: false },
    { worldbook: false, regex: false, start: true },
    { worldbook: true, regex: true, start: true },
  ])("accepts any valid nonempty file kind or combination (%j)", (presence) => {
    expect(validateProjectContentPresence(presence)).toEqual({ valid: true });
  });

  it("rejects projects with no valid nonempty content", () => {
    expect(validateProjectContentPresence({ worldbook: false, regex: false, start: false }).valid).toBe(false);
  });
});

describe("project taxonomy vocabulary", () => {
  it("maps only preset vocabulary to groups and exposes 开局设定 as 6th primary category", () => {
    expect(PROJECT_TYPES).toEqual(["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"]);
    expect(presetTagGroup("人类")).toBe("种族");
    expect(presetTagGroup("精灵/半精灵")).toBe("种族");
    expect(presetTagGroup("职业与流派")).toBe("内容类型");
    expect(presetTagGroup("开局剧本")).toBe("开局要素");
    expect(presetTagGroup("初始伙伴")).toBe("开局要素");
    for (const tag of ["合集", "cbz", "hnh", "1011", "尺度", "toString", "__proto__", "自定义"]) {
      expect(presetTagGroup(tag)).toBeNull();
    }
    expect(new Set(PRESET_TAG_GROUPS.flatMap((group) => group.tags)).size).toBe(
      PRESET_TAG_GROUPS.reduce((total, group) => total + group.tags.length, 0),
    );
  });

  it("orders selected-category groups before common groups and retains every other group", () => {
    const groups = orderedPresetTagGroups(["角色", "玩法机制"]);
    expect(groups.slice(0, 4).map((group) => group.name)).toEqual(["种族", "个性", "外貌特征", "玩法方向"]);
    expect(groups.slice(4, 6).map((group) => group.name)).toEqual(["组织", "势力"]);
    expect(groups).toHaveLength(PRESET_TAG_GROUPS.length);
    expect(new Set(groups)).toEqual(new Set(PRESET_TAG_GROUPS));
    expect(
      orderedPresetTagGroups(["世界与事件"])
        .slice(0, 2)
        .map((group) => group.name),
    ).toEqual(["内容类型", "事件形式"]);
    expect(
      orderedPresetTagGroups(["开局设定"])
        .slice(0, 1)
        .map((group) => group.name),
    ).toEqual(["开局要素"]);
    expect(
      orderedPresetTagGroups([])
        .slice(0, 2)
        .map((group) => group.name),
    ).toEqual(["组织", "势力"]);
  });
});

describe("worldbook DLC name formatting", () => {
  it("formats bare names, bracketed titles, legacy categories, subgroups, and exempt entries idempotently", () => {
    expect(WORLDBOOK_DLC_CATEGORIES).toEqual(["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "其他"]);

    const cases: Array<[string, { projectType?: string | null; projectTitle?: string | null }, string]> = [
      [
        "[角色页][DLC][角色][北境][<港口]莉亚",
        { projectType: "其他", projectTitle: "总包" },
        "[工坊][DLC][角色][北境][角色页][<港口]莉亚",
      ],
      [
        "[DLC][角色页][角色][北境][<港口]莉亚",
        { projectType: "玩法机制", projectTitle: "总包" },
        "[工坊][DLC][角色][北境][角色页][<港口]莉亚",
      ],
      [
        "[DLC][角色][角色页][北境][<港口]莉亚",
        { projectType: "玩法机制", projectTitle: "总包" },
        "[工坊][DLC][角色][北境][角色页][<港口]莉亚",
      ],
      [
        "[DLC][角色][角色页][<港口]莉亚",
        { projectType: "玩法机制", projectTitle: "总包" },
        "[工坊][DLC][角色][总包][角色页][<港口]莉亚",
      ],
      [
        "[DLC][角色][北境][<港口][角色页]莉亚",
        { projectType: "玩法机制", projectTitle: "总包" },
        "[工坊][DLC][角色][北境][<港口][角色页]莉亚",
      ],
      [
        "[DLC][角色][北境]莉亚[角色页]",
        { projectType: "玩法机制", projectTitle: "总包" },
        "[工坊][DLC][角色][北境]莉亚[角色页]",
      ],
      ["莉亚", { projectType: "角色", projectTitle: "角色页" }, "[工坊][DLC][角色][角色页（项目）]莉亚"],
      ["薇薇拉-核心设定", { projectType: "角色", projectTitle: "薇薇拉" }, "[工坊][DLC][角色][薇薇拉]薇薇拉-核心设定"],
      ["", { projectType: "世界与事件", projectTitle: "北境[测试]篇" }, "[工坊][DLC][世界与事件][北境【测试】篇]"],
      ["开局补充条目", { projectType: "开局设定", projectTitle: "  " }, "[工坊][DLC][其他][未命名项目]开局补充条目"],
      [
        "[DLC][事件][雪夜]奇遇[!互斥](作者)",
        { projectType: "玩法机制", projectTitle: "合集" },
        "[工坊][DLC][世界与事件][雪夜]奇遇[!互斥](作者)",
      ],
      ["[DLC][美化][UI]暗金框", { projectType: "世界与事件", projectTitle: "X" }, "[工坊][DLC][美化与优化][UI]暗金框"],
      ["[DLC][内容扩展][北境]地理", { projectType: "角色", projectTitle: "X" }, "[工坊][DLC][世界与事件][北境]地理"],
      ["[DLC][玩法扩展][战斗]协议", { projectType: "角色", projectTitle: "X" }, "[工坊][DLC][玩法机制][战斗]协议"],
      ["[DLC][体验优化][UI]暗金框", { projectType: "角色", projectTitle: "X" }, "[工坊][DLC][美化与优化][UI]暗金框"],
      ["[DLC][命定核心][主控]初始化", { projectType: "角色", projectTitle: "X" }, "[工坊][DLC][系统核心][主控]初始化"],
      ["[DLC][核心][主控]A", { projectType: "角色", projectTitle: "X" }, "[工坊][DLC][系统核心][主控]A"],
      ["[DLC][系统][主控]B", { projectType: "角色", projectTitle: "X" }, "[工坊][DLC][系统核心][主控]B"],
      [
        "[WS][DLC][扩展][独立开关][>替换]说明",
        { projectType: "玩法机制", projectTitle: "总包" },
        "[工坊][DLC][玩法机制][独立开关][>替换]说明",
      ],
      [
        "[工坊][DLC][玩法][独立开关]说明",
        { projectType: "世界与事件", projectTitle: "总包" },
        "[工坊][DLC][玩法机制][独立开关]说明",
      ],
      ["[DLC][规则][战斗]修正", { projectType: "世界与事件", projectTitle: "总包" }, "[工坊][DLC][玩法机制][战斗]修正"],
      [
        "[DLC][机制]全局判定",
        { projectType: "世界与事件", projectTitle: "雪夜" },
        "[工坊][DLC][玩法机制][雪夜]全局判定",
      ],
      ["[DLC][子组A][!互斥]描述", { projectType: "角色", projectTitle: "总包" }, "[工坊][DLC][角色][子组A][!互斥]描述"],
      [
        "[DLC][世界与事件][!互斥]描述",
        { projectType: "角色", projectTitle: "薇薇拉" },
        "[工坊][DLC][世界与事件][薇薇拉][!互斥]描述",
      ],
      [
        "[DLC][事件][>替换]奇遇",
        { projectType: "玩法机制", projectTitle: "雪夜" },
        "[工坊][DLC][世界与事件][雪夜][>替换]奇遇",
      ],
      [
        "[DLC][扩展][<前置]机制",
        { projectType: "玩法机制", projectTitle: "暗黑规则" },
        "[工坊][DLC][玩法机制][暗黑规则][<前置]机制",
      ],
      [
        "[DLC][世界与事件]世界设定",
        { projectType: "角色", projectTitle: "薇薇拉" },
        "[工坊][DLC][世界与事件][薇薇拉]世界设定",
      ],
      ["[DLC]裸说明", { projectType: "美化与优化", projectTitle: "美化包" }, "[工坊][DLC][美化与优化][美化包]裸说明"],
      ["[WS][工坊][DLC][WS]设定", { projectType: "角色", projectTitle: "薇薇拉" }, "[工坊][DLC][角色][薇薇拉]设定"],
      [
        "[WS] [工坊] [命定系统] 星辰核心",
        { projectType: "系统核心", projectTitle: "星辰" },
        "[工坊][命定系统] 星辰核心",
      ],
      ["[命定系统] 核心", { projectType: "角色", projectTitle: "X" }, "[工坊][命定系统] 核心"],
      ["[工坊]创意工坊项目注册表", { projectType: "角色", projectTitle: "X" }, "[工坊]创意工坊项目注册表"],
      ["[WS]创意工坊项目注册表", { projectType: "角色", projectTitle: "X" }, "[WS]创意工坊项目注册表"],
    ];

    for (const [input, ctx, expected] of cases) {
      const formatted = formatWorldbookEntryName(input, ctx);
      expect(formatted).toBe(expected);
      expect(formatWorldbookEntryName(formatted, ctx)).toBe(expected);
    }
  });

  it("mutates SillyTavern comment and name consistently and updates fallback prefixes when draft metadata changes", () => {
    const raw = {
      entries: {
        "0": { uid: 0, name: "", comment: "角色设定", content: "正文" },
        "1": { uid: 1, name: "", comment: "[DLC][世界与事件][子组A]支线", content: "正文" },
        "2": { uid: 2, name: "[WS][命定系统] 核心", comment: "[WS][命定系统] 核心", content: "正文" },
        "3": { uid: 3, name: "无备注条目", content: "正文" },
      },
    };
    expect(markWorldbookNames(raw, { projectType: "角色", projectTitle: "旧[标题]" })).toBe(true);
    expect(raw.entries["0"]).toMatchObject({
      name: "[工坊][DLC][角色][旧【标题】]角色设定",
      comment: "[工坊][DLC][角色][旧【标题】]角色设定",
    });
    expect(raw.entries["1"]).toMatchObject({
      name: "[工坊][DLC][世界与事件][子组A]支线",
      comment: "[工坊][DLC][世界与事件][子组A]支线",
    });
    expect(raw.entries["2"]).toMatchObject({
      name: "[工坊][命定系统] 核心",
      comment: "[工坊][命定系统] 核心",
    });
    expect(raw.entries["3"]).toEqual({ uid: 3, name: "[工坊][DLC][角色][旧【标题】]无备注条目", content: "正文" });
    expect("comment" in raw.entries["3"]).toBe(false);

    expect(
      markWorldbookNames(
        raw,
        { projectType: "世界与事件", projectTitle: "新标题" },
        { projectType: "角色", projectTitle: "旧[标题]" },
      ),
    ).toBe(true);
    expect(raw.entries["0"].comment).toBe("[工坊][DLC][世界与事件][新标题]角色设定");
    expect(raw.entries["1"].comment).toBe("[工坊][DLC][世界与事件][子组A]支线");
    expect(raw.entries["2"].comment).toBe("[工坊][命定系统] 核心");
    expect(raw.entries["3"].name).toBe("[工坊][DLC][世界与事件][新标题]无备注条目");
    expect(
      reformatWorldbookEntryName(
        "[工坊][DLC][玩法机制][自定义组]条目",
        { projectType: "世界与事件", projectTitle: "新标题" },
        { projectType: "角色", projectTitle: "旧[标题]" },
      ),
    ).toBe("[工坊][DLC][玩法机制][自定义组]条目");
  });

  it("identifies workshop worldbook prefixes and extracts group names without matching ordinary prose", () => {
    expect(hasWorkshopWorldbookPrefix("[工坊][DLC][角色][星海]主角")).toBe(true);
    expect(hasWorkshopWorldbookPrefix("[WS][DLC][事件][星海]剧情")).toBe(true);
    expect(hasWorkshopWorldbookPrefix("[DLC][工坊][角色][星海]主角")).toBe(true);
    expect(hasWorkshopWorldbookPrefix({ comment: "[工坊]独立条目", name: "普通名" })).toBe(true);
    expect(hasWorkshopWorldbookPrefix("[工坊]创意工坊项目注册表")).toBe(false);
    expect(hasWorkshopWorldbookPrefix("[WS]创意工坊项目注册表")).toBe(false);
    expect(hasWorkshopWorldbookPrefix("矮人锻造工坊")).toBe(false);
    expect(hasWorkshopWorldbookPrefix("[普通分组]矮人锻造工坊")).toBe(false);

    expect(extractWorkshopWorldbookGroup("[工坊][DLC][角色][星海物语]主角")).toBe("星海物语");
    expect(extractWorkshopWorldbookGroup("[WS][DLC][角色][星海物语]主角")).toBe("星海物语");
    expect(extractWorkshopWorldbookGroup("[工坊][命定系统] 核心")).toBe("命定系统");
    expect(extractWorkshopWorldbookGroup("[工坊][DLC][角色]未分组")).toBeNull();
    expect(extractWorkshopWorldbookGroup("[工坊][自定义组]条目")).toBe("自定义组");
    expect(extractWorkshopWorldbookGroup("[工坊][分割线]")).toBeNull();
    expect(extractWorkshopWorldbookGroup("[工坊]裸条目")).toBeNull();
    expect(extractWorkshopWorldbookGroup("矮人锻造工坊")).toBeNull();
  });
});

describe("project entry identity and validation", () => {
  it("falls back to positional keys when primitive ids are blank or non-finite", () => {
    const refs = extractProjectEntries(
      [
        { id: "", scriptName: "A", replaceString: "" },
        { id: "   ", scriptName: "B", replaceString: "" },
        { id: Number.NaN, scriptName: "C", replaceString: "" },
      ],
      "regex",
    );
    expect(refs.map((ref) => ref.entryKey)).toEqual(["index:0", "index:1", "index:2"]);
  });

  it("rejects duplicate entry keys, over-limit entry counts/lengths, and missing regex replaceString", () => {
    expect(
      validateProjectContent(
        {
          entries: [
            { uid: 1, comment: "A", content: "x" },
            { uid: "1", comment: "B", content: "y" },
          ],
        },
        "worldbook",
      ).valid,
    ).toBe(false);

    expect(
      validateProjectContent(
        { entries: Array.from({ length: 2001 }, (_, uid) => ({ uid, comment: "T", content: "x" })) },
        "worldbook",
      ).valid,
    ).toBe(false);

    expect(
      validateProjectContent({ entries: [{ uid: 1, comment: "x".repeat(1996), content: "x" }] }, "worldbook").valid,
    ).toBe(false);

    expect(
      validateProjectContent({ entries: [{ uid: "k".repeat(2000), comment: "T", content: "x" }] }, "worldbook").valid,
    ).toBe(false);

    expect(
      validateProjectContent([{ id: "1", scriptName: "绕过测试", replace_string: "<script>eval(1)</script>" }], "regex")
        .valid,
    ).toBe(false);

    expect(
      validateProjectContent(
        [
          { id: "", scriptName: "A", replaceString: "1" },
          { id: "", scriptName: "B", replaceString: "2" },
        ],
        "regex",
      ),
    ).toEqual({ valid: true, entryCount: 2 });
  });

  it("rejects an open EJS comment that would swallow the appended installation identity", () => {
    const entries = [{ content: "<%# first %> next <%#" }];
    expect(validateProjectContent({ entries }, "worldbook").valid).toBe(false);
  });

  it("validates, normalizes, extracts, and edits destiny-start-content packs", () => {
    const validPack = {
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "author-export-1",
      name: "边境骑士团",
      officialContentVersion: "2026.04",
      contents: [
        {
          id: "eq-1",
          category: "初始武器",
          content: {
            source: "inline",
            kind: "equipment",
            data: {
              name: "制式长剑",
              type: "单手剑",
              tag: ["金属"],
              rarity: "uncommon",
              effect: { 锋利: "造成稳定挥砍伤害" },
              description: "边境巡逻队标配长剑。",
              position: "主手",
            },
          },
        },
      ],
      openings: [
        {
          id: "op-1",
          name: "雪夜哨站",
          text: { value: "寒风掠过北境哨站。", mode: "required" },
          character: {
            race: { value: "人类", mode: "recommended" },
            talentLevel: { value: "出众", mode: "required" },
            "basePoints.力量": { value: 5, mode: "required" },
          },
          selections: [
            {
              content: { source: "official", kind: "item", name: "干粮" },
              mode: "recommended",
            },
          ],
        },
      ],
    };

    expect(parseStartContentPack(validPack).ok).toBe(true);
    expect(validateProjectContent(validPack, "start")).toEqual({ valid: true, entryCount: 2 });
    expect(validateProjectContent(validPack, "worldbook")).toEqual({
      valid: false,
      entryCount: 0,
      error: "检测到开局设定包 JSON，请上传到开局设定文件",
    });
    expect(validateProjectContent(validPack, "regex")).toEqual({
      valid: false,
      entryCount: 0,
      error: "检测到开局设定包 JSON，请上传到开局设定文件",
    });
    expect(validateProjectContent({ entries: [{ uid: 1, name: "WB", content: "x" }] }, "start")).toEqual({
      valid: false,
      entryCount: 0,
      error: "检测到世界书 JSON，请上传到世界书文件",
    });

    const normalized = normalizeStartContentPack(validPack, "proj-42");
    expect(normalized.id).toBe("cw:proj-42");
    expect(normalized.name).toBe("[工坊] 边境骑士团");
    expect(normalized.openings[0]?.name).toBe("雪夜哨站");
    expect(normalized.contents[0]?.content.data.name).toBe("制式长剑");
    // Idempotent when normalized again
    expect(normalizeUploadedProjectContent(normalized, "start", "proj-42")).toEqual(normalized);

    const extracted = extractProjectEntries(normalized, "start");
    expect(extracted.map((item) => item.entryKey)).toEqual(["opening:op-1", "content:eq-1"]);
    expect(extracted.map((item) => item.entry.name)).toEqual([
      "[工坊] 边境骑士团 · 开局：雪夜哨站",
      "[工坊] 边境骑士团 · 装备：制式长剑",
    ]);

    const afterRemoveOpening = removeStartPackEntry(normalized, "opening:op-1");
    expect(afterRemoveOpening.found).toBe(true);
    expect(afterRemoveOpening.remaining).toBe(1);
    const afterRemoveLast = removeStartPackEntry(JSON.parse(afterRemoveOpening.serialized), "content:eq-1");
    expect(afterRemoveLast).toEqual({ found: true, remaining: 0, serialized: "" });

    // Top-level skill requires non-empty effect, while partner nested skills/equip allow effect: {} (matching card validator)
    expect(
      validateProjectContent(
        {
          ...validPack,
          contents: [
            {
              id: "sk-empty",
              category: "战斗",
              content: {
                source: "inline",
                kind: "skill",
                data: {
                  name: "空效果技能",
                  type: "主动",
                  tag: [],
                  rarity: "common",
                  effect: {},
                  description: "纯描述",
                },
              },
            },
          ],
        },
        "start",
      ).valid,
    ).toBe(false);
    expect(
      validateProjectContent(
        {
          ...validPack,
          contents: [
            {
              id: "pt-1",
              category: "同伴",
              content: {
                source: "inline",
                kind: "partner",
                data: {
                  name: "艾琳",
                  lifeLevel: "凡人",
                  level: 3,
                  race: "人类",
                  identity: ["游侠"],
                  career: ["斥候"],
                  personality: "冷静",
                  like: "篝火",
                  app: "黑发",
                  cloth: "皮甲",
                  equip: [{ name: "短弓", effect: {} }],
                  attributes: { strength: 2, dexterity: 5, constitution: 2, intelligence: 2, mind: 3 },
                  stairway: { isOpen: false },
                  isContract: true,
                  affinity: 60,
                  skills: [
                    { name: "鹰眼", type: "被动", tag: [], rarity: "uncommon", effect: {}, description: "视野提升" },
                  ],
                },
              },
            },
          ],
        },
        "start",
      ).valid,
    ).toBe(true);

    // Reject extra root fields, empty packs, or basePoints without talentLevel
    expect(validateProjectContent({ ...validPack, extraField: 1 }, "start").valid).toBe(false);
    expect(validateProjectContent({ ...validPack, contents: [], openings: [] }, "start").valid).toBe(false);
    expect(
      validateProjectContent(
        {
          ...validPack,
          openings: [
            {
              ...validPack.openings[0],
              character: { "basePoints.力量": { value: 4, mode: "required" } },
            },
          ],
        },
        "start",
      ).valid,
    ).toBe(false);
  });
});

describe("stripWorkshopEntryMetadata and worldbook upload normalization", () => {
  it("strips block and flow workshop_entry YAML with clean newline collapsing and preserves idempotency", () => {
    const blockOnly = "workshop_entry:\n  version: 1\n  project_id: p\n  entry_key: k\n  version_id: v";
    const cases: Array<[string, string]> = [
      [`hello\n<%#\n${blockOnly}\n%>`, "hello"],
      [`<%#\n${blockOnly}\n%>\nhello`, "hello"],
      [`<%#\n${blockOnly}\n%>`, ""],
      [`line1\n<%#\n${blockOnly}\n%>\nline2`, "line1\nline2"],
      [`foo<%#\n${blockOnly}\n%>bar`, "foobar"],
      ['hello\n<%# { workshop_entry: { version: 1, project_id: "p", entry_key: "k", version_id: "v" } } %>', "hello"],
      [
        `<%#\n${blockOnly}\n%>\nmid\n<%# { workshop_entry: { version: 1, project_id: "p2", entry_key: "k2", version_id: "v2" } } %>`,
        "mid",
      ],
    ];
    for (const [input, expected] of cases) {
      const stripped = stripWorkshopEntryMetadata(input);
      expect(stripped).toBe(expected);
      expect(stripWorkshopEntryMetadata(stripped)).toBe(expected);
    }
  });

  it("preserves co-located keys, YAML comments, and safe %> escaping while leaving broken/non-root/prose untouched", () => {
    const colocated =
      '正文\n<%#\n# 作者注释\ndestined_meta:\n  tag: keep\n  code: "a%\\u003eb"\nworkshop_entry:\n  version: 1\n  project_id: p\n  entry_key: k\n  version_id: v\n%>';
    const cleanedColocated = stripWorkshopEntryMetadata(colocated);
    expect(cleanedColocated).not.toContain("workshop_entry");
    expect(cleanedColocated).toContain("# 作者注释");
    expect(cleanedColocated).toContain("destined_meta:");
    expect(cleanedColocated).toContain("tag: keep");
    expect(cleanedColocated).toContain('code: "a%\\u003eb"');
    expect(cleanedColocated.indexOf("%>")).toBe(cleanedColocated.length - 2);
    expect(stripWorkshopEntryMetadata(cleanedColocated)).toBe(cleanedColocated);

    // Raw unescaped %> inside a string prematurely closes <%# ... %> and leaves broken YAML untouched
    const rawClosingInEjs =
      '正文\n<%#\ndestined_meta:\n  code: "a%>b"\nworkshop_entry:\n  version: 1\n  project_id: p\n%>';
    expect(stripWorkshopEntryMetadata(rawClosingInEjs)).toBe(rawClosingInEjs);

    // Preserves YAML comment even when workshop_entry was the only key
    const commentWithEntry = "<%#\n# keep note\nworkshop_entry:\n  version: 1\n  project_id: p\n%>";
    const cleanedCommentOnly = stripWorkshopEntryMetadata(commentWithEntry);
    expect(cleanedCommentOnly).not.toContain("workshop_entry");
    expect(cleanedCommentOnly).toContain("# keep note");

    // Leaves literal prose, non-root keys, broken EJS/YAML, dangling aliases, and comment containing %> untouched
    const untouchedCases = [
      "普通正文提及 workshop_entry: 和 poem-workshop-meta: 不应被删改",
      "<%# 普通注释 mentioning workshop_entry: version 1 %>",
      "<%#\nother:\n  workshop_entry:\n    version: 1\n%>",
      "<%#\nworkshop_entry: [broken\n%>",
      "<%#\nworkshop_entry:\n  a: &ref 1\ndestined_meta:\n  b: *ref\n%>",
      "<%#\n# unsafe %> comment\ndestined_meta:\n  a: 1\nworkshop_entry:\n  version: 1\n%>",
      "<%# poem-workshop-meta: 这里只是示例说明 %>",
    ];
    for (const sample of untouchedCases) {
      expect(stripWorkshopEntryMetadata(sample)).toBe(sample);
    }
  });

  it("handles legacy v1 markers inside single closed comments without spanning body text", () => {
    const pureLegacy =
      '正文\n<%# poem-workshop-meta:v1-start\n{"cw_project_id":"p1","cw_entry_key":"k1","cw_name_format_version":4}\npoem-workshop-meta:v1-end %>';
    expect(stripWorkshopEntryMetadata(pureLegacy)).toBe("正文");

    const legacyWithExtraKey =
      '<%# poem-workshop-meta:v1-start\n{"cw_project_id":"p1","custom_note":"keep"}\npoem-workshop-meta:v1-end %>\n正文';
    const cleaned = stripWorkshopEntryMetadata(legacyWithExtraKey);
    expect(cleaned).not.toContain("poem-workshop-meta:v1-start");
    expect(cleaned).not.toContain("poem-workshop-meta:v1-end");
    expect(cleaned).toContain("custom_note");
    expect(cleaned).toContain("正文");

    const splitAcrossBody = "<%# poem-workshop-meta:v1-start\n{} %>KEEP\n<%# note\npoem-workshop-meta:v1-end %>";
    const cleanedSplit = stripWorkshopEntryMetadata(splitAcrossBody);
    expect(cleanedSplit).toContain("KEEP");
    expect(cleanedSplit).toContain("note");
    expect(cleanedSplit).not.toContain("poem-workshop-meta:v1-start");
    expect(cleanedSplit).not.toContain("poem-workshop-meta:v1-end");
  });

  it("supports destined_meta frontmatter + markdown body and -%> closing tags", () => {
    const markdownMentionsOnly =
      "正文\n<%#\ndestined_meta:\n  version: 1\n  author: 测试作者\n---\n说明中提到 workshop_entry: 仅作示例。\n-%>";
    expect(stripWorkshopEntryMetadata(markdownMentionsOnly)).toBe(markdownMentionsOnly);

    const colocatedFrontmatter =
      "正文\n<%#\ndestined_meta:\n  version: 1\n  author: 测试作者\nworkshop_entry:\n  version: 1\n  project_id: p\n  entry_key: k\n  version_id: v\n---\n**龙裔**说明正文\n-%>";
    const cleaned = stripWorkshopEntryMetadata(colocatedFrontmatter);
    expect(cleaned).not.toContain("workshop_entry");
    expect(cleaned).toContain("destined_meta:");
    expect(cleaned).toContain("author: 测试作者");
    expect(cleaned).toContain("\n---\n**龙裔**说明正文\n-%>");
    expect(stripWorkshopEntryMetadata(cleaned)).toBe(cleaned);

    const standaloneDashClose =
      "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: p\n  entry_key: k\n  version_id: v\n-%>";
    expect(stripWorkshopEntryMetadata(standaloneDashClose)).toBe("正文");

    // Trailing `---%>` must not be misread as `-%>` or corrupt Markdown `<hr>`
    const hrBeforeClose = "<%#\ndestined_meta:\n  version: 1\nworkshop_entry:\n  version: 1\n---\n正文\n---%>";
    const cleanedHr = stripWorkshopEntryMetadata(hrBeforeClose);
    expect(cleanedHr).not.toContain("workshop_entry");
    expect(cleanedHr).toContain("\n---\n正文\n---\n%>");
    expect(cleanedHr.endsWith("-%>")).toBe(false);

    // Empty-body frontmatter (`--- ... ---` / `---%>`) still strips co-located workshop_entry
    const emptyBodyFrontmatter =
      '<%#\n---\ndestined_meta:\n  version: 1\n  description: "仅 YAML 描述"\nworkshop_entry:\n  version: 1\n---\n%>';
    const cleanedEmptyBody = stripWorkshopEntryMetadata(emptyBodyFrontmatter);
    expect(cleanedEmptyBody).not.toContain("workshop_entry");
    expect(cleanedEmptyBody).toContain('description: "仅 YAML 描述"');

    const emptyBodyDirectClose = "<%#\ndestined_meta:\n  version: 1\nworkshop_entry:\n  version: 1\n---%>";
    const cleanedDirectClose = stripWorkshopEntryMetadata(emptyBodyDirectClose);
    expect(cleanedDirectClose).not.toContain("workshop_entry");
    expect(cleanedDirectClose).toContain("destined_meta:");
    expect(cleanedDirectClose.endsWith("-%>")).toBe(false);
  });

  it("strips workshop_entry from worldbook entries via stripWorldbookEntryMetadata", () => {
    const raw = {
      entries: {
        "0": {
          uid: 0,
          comment: "核心设定",
          content: "规则正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: p\n  entry_key: k\n  version_id: v\n%>",
        },
      },
    };
    const normalized = normalizeUploadedProjectContent(raw, "worldbook", {
      projectType: "角色",
      projectTitle: "测试卡",
    }) as typeof raw;
    expect(stripWorldbookEntryMetadata(normalized)).toBe(true);
    expect(normalized.entries["0"].comment).toBe("[工坊][DLC][角色][测试卡]核心设定");
    expect(normalized.entries["0"].content).toBe("规则正文");
    expect(stripWorldbookEntryMetadata(normalized)).toBe(false);
  });
});
