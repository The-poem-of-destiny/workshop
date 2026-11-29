import { describe, expect, it } from "vitest";
import {
  extractProjectEntries,
  markWorldbookNames,
  normalizeStartContentPack,
  normalizeUploadedProjectContent,
  orderedPresetTagGroups,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  parseStartContentPack,
  presetTagGroup,
  removeStartPackEntry,
  validateProjectContent,
  validateProjectContentPresence,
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
    expect(PROJECT_TYPES).toEqual(["系统核心", "角色", "内容扩展", "规则扩展", "体验优化", "开局设定"]);
    expect(presetTagGroup("人类")).toBe("种族");
    expect(presetTagGroup("精灵/半精灵")).toBe("种族");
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
    const groups = orderedPresetTagGroups(["角色", "规则扩展"]);
    expect(groups.slice(0, 5).map((group) => group.name)).toEqual(["种族", "身份", "个性", "外貌特征", "玩法方向"]);
    expect(groups.slice(5, 8).map((group) => group.name)).toEqual(["组织", "势力", "组成形式"]);
    expect(groups).toHaveLength(PRESET_TAG_GROUPS.length);
    expect(new Set(groups)).toEqual(new Set(PRESET_TAG_GROUPS));
    expect(
      orderedPresetTagGroups(["内容扩展"])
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

describe("markWorldbookNames", () => {
  it("preserves SillyTavern comment titles when name is empty and avoids double-prefixing", () => {
    const raw = {
      entries: {
        "0": { uid: 0, name: "", comment: "角色设定", content: "正文" },
        "1": { uid: 1, name: "", comment: "关于 [工坊] 的说明", content: "正文" },
        "2": { uid: 2, name: "  [工坊] 已有前缀", comment: "旧备注", content: "正文" },
        "3": { uid: 3, name: "无备注条目", content: "正文" },
      },
    };
    markWorldbookNames(raw);
    expect(raw.entries["0"]).toMatchObject({ name: "[工坊] 角色设定", comment: "[工坊] 角色设定" });
    expect(raw.entries["1"]).toMatchObject({ name: "[工坊] 关于 [工坊] 的说明", comment: "[工坊] 关于 [工坊] 的说明" });
    expect(raw.entries["2"]).toMatchObject({ name: "  [工坊] 已有前缀", comment: "  [工坊] 已有前缀" });
    expect(raw.entries["3"]).toEqual({ uid: 3, name: "[工坊] 无备注条目", content: "正文" });
    expect("comment" in raw.entries["3"]).toBe(false);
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
