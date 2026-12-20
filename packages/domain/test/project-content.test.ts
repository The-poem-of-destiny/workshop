import { describe, expect, it } from "vitest";
import {
  extractProjectEntries,
  formatWorldbookEntryName,
  markWorldbookNames,
  matchRegexKeys,
  normalizeStartContentPack,
  normalizeUploadedProjectContent,
  orderedPresetTagGroups,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  parseStartContentPack,
  presetTagGroup,
  reformatWorldbookEntryName,
  removeStartPackEntry,
  serializeRegexBehavior,
  validateProjectContent,
  validateProjectContentPresence,
  WORLDBOOK_DLC_CATEGORIES,
} from "../src/index.js";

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
    expect(presetTagGroup("合集")).toBe("组成形式");
    expect(presetTagGroup("开局剧本")).toBe("开局要素");
    expect(presetTagGroup("初始伙伴")).toBe("开局要素");
    for (const tag of ["cbz", "hnh", "1011", "尺度", "toString", "__proto__", "自定义"]) {
      expect(presetTagGroup(tag)).toBeNull();
    }
    expect(new Set(PRESET_TAG_GROUPS.flatMap((group) => group.tags)).size).toBe(
      PRESET_TAG_GROUPS.reduce((total, group) => total + group.tags.length, 0),
    );
  });

  it("orders selected-category groups before common groups and retains every other group", () => {
    const groups = orderedPresetTagGroups(["角色", "玩法机制"]);
    expect(groups.slice(0, 4).map((group) => group.name)).toEqual(["种族", "个性", "外貌特征", "玩法方向"]);
    expect(groups.slice(4, 7).map((group) => group.name)).toEqual(["组织", "势力", "组成形式"]);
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
        .slice(0, 3)
        .map((group) => group.name),
    ).toEqual(["组织", "势力", "组成形式"]);
  });
});

describe("worldbook DLC name formatting", () => {
  it("formats bare names, bracketed titles, legacy categories, subgroups, and exempt entries idempotently", () => {
    expect(WORLDBOOK_DLC_CATEGORIES).toEqual(["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "其他"]);

    const cases: Array<[string, { projectType?: string | null; projectTitle?: string | null }, string]> = [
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
});

describe("project entry identity and validation", () => {
  it("only matches a unique regex with the same behavior, irrespective of author labels and object order", () => {
    const rule = {
      scriptName: "A",
      id: "author",
      findRegex: "a",
      replaceString: "x",
      source: { user_input: true, ai_output: false },
    };
    const before = serializeRegexBehavior(rule);
    const renamed = serializeRegexBehavior({
      ...rule,
      id: "new",
      scriptName: "B",
      source: { ai_output: false, user_input: true },
    });
    expect(matchRegexKeys([renamed], [before], ["key"])).toEqual(["key"]);
    expect(matchRegexKeys([before, renamed], [before], ["key"])).toEqual([null, null]);
    for (const change of [
      { findRegex: "b" },
      { replaceString: "y" },
      { source: { user_input: false, ai_output: true } },
      { destination: { prompt: true } },
      { trimStrings: ["x"] },
      { disabled: true },
      { substituteRegex: 1 },
      { minDepth: 1 },
      { maxDepth: 3 },
      { futureOption: true },
    ]) {
      expect(serializeRegexBehavior({ ...rule, ...change }), JSON.stringify(change)).not.toBe(before);
    }
  });

  it("indexes the validated single regex even when it has unrelated entries", () => {
    const rule = { id: "real", scriptName: "R", replaceString: "", entries: [{ id: "other" }] };
    expect(validateProjectContent(rule, "regex")).toEqual({ valid: true, entryCount: 1 });
    expect(extractProjectEntries(rule, "regex").map((ref) => ref.entryKey)).toEqual(["id:real"]);
  });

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

    // Choices are embedded or use the official catalogue, never pointers into contents[].
    const withChoices = structuredClone(validPack);
    const opening = {
      ...withChoices.openings[0]!,
      selections: [
        ...withChoices.openings[0]!.selections,
        { content: withChoices.contents[0]!.content, mode: "required", placement: "inventory" },
      ],
    };
    const uploaded = normalizeStartContentPack({ ...withChoices, openings: [opening] }, "proj-42");
    const withoutLibrary = removeStartPackEntry(uploaded, "content:eq-1");
    expect(withoutLibrary.remaining).toBe(1);
    const remaining = normalizeStartContentPack(JSON.parse(withoutLibrary.serialized), "proj-42");
    expect(remaining.contents).toEqual([]);
    expect(remaining.officialContentVersion).toBe(validPack.officialContentVersion);
    expect(remaining.openings).toEqual([opening]);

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

describe("worldbook delivery", () => {
  it("resolves object keys and array identifiers before host UID allocation", () => {
    const raw = {
      entries: [
        { uid: "uid:42" },
        { uid: 0 },
        { uid: "", extensions: { cw_entry_key: " " } },
        { extensions: { cw_entry_id: "uid:7" } },
        { extensions: { cw_entry_key: "word" } },
      ],
    };
    expect(extractProjectEntries(raw, "worldbook").map((row) => row.entryKey)).toEqual([
      "uid:42",
      "uid:0",
      "index:2",
      "uid:7",
      "uid:word",
    ]);
    expect(
      extractProjectEntries({ entries: { a: { uid: 3 }, b: { uid: 3 } } }, "worldbook").map((row) => row.entryKey),
    ).toEqual(["object:a", "object:b"]);
    for (const key of ["cw_entry_id", "cw_entry_key"]) {
      const entries = ["42", "uid:42"].map((id) => ({ extensions: { [key]: id } }));
      expect(validateProjectContent({ entries }, "worldbook").valid).toBe(false);
    }
  });
  it("keeps ordinary notes and rejects malformed text and internal control records", () => {
    const name = "[工坊]创意工坊项目注册表";
    for (const entry of [
      { name, content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>" },
      { content: "poem-workshop-character-regex-meta:v1\n{}" },
      { content: null },
      { content: 1 },
      { extra: "bad" },
    ]) {
      expect(validateProjectContent({ entries: [entry] }, "worldbook").valid).toBe(false);
    }
    expect(
      validateProjectContent({ entries: [{ name, content: "personal", id: 7, extensions: null }] }, "worldbook").valid,
    ).toBe(true);
    expect(
      validateProjectContent([{ scriptName: "R", replaceString: "poem-workshop-regex-meta:v1\n{}" }], "regex").valid,
    ).toBe(false);
  });
});

it("rejects an unfinished EJS comment that would consume installation metadata, without gating unrelated syntax", () => {
  const validate = (content: string) =>
    validateProjectContent({ entries: [{ content: "ordinary" }, { content }] }, "worldbook");
  for (const content of ["<%# unclosed", "<%# first %> next <%#", "%> text <%#\n"]) {
    expect(validate(content)).toMatchObject({
      valid: false,
      error: expect.stringMatching(/第 2 条.*未闭合的 EJS 注释/),
    });
  }
  for (const content of ["<%# old %>", "<% if (%>", "<%# one <%# two %>", "story %>"])
    expect(validate(content).valid).toBe(true);
});
