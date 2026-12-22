import { describe, expect, it } from "vitest";
import { parseStartContentPack } from "../src/start-pack.js";

function makeBasePack() {
  return {
    format: "destiny-start-content",
    schemaVersion: 1,
    id: "pack-1",
    name: "测试开局包",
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
            effect: { 锋利: "造成稳定挥砍伤害" } as Record<string, string>,
            description: "边境巡逻队标配长剑。",
            position: "主手",
          },
        },
      },
    ],
    openings: [],
  };
}

function makeAssetPack(internalAssets: Record<string, unknown>) {
  return {
    ...makeBasePack(),
    contents: [
      {
        id: "asset-1",
        category: "初始资产",
        content: {
          source: "inline",
          kind: "asset",
          data: {
            name: "行囊",
            rarity: "common",
            类型: "容器",
            标签: ["随身"],
            总空间: "10",
            结算: "按格",
            描述: "随身携带的行囊。",
            位置: "背包",
            内部资产: internalAssets,
          },
        },
      },
    ],
  };
}

function makePartnerPack(elements: Record<string, Record<string, string>>) {
  return {
    ...makeBasePack(),
    contents: [
      {
        id: "pt-1",
        category: "初始伙伴",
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
            equip: [],
            attributes: { strength: 2, dexterity: 5, constitution: 2, intelligence: 2, mind: 3 },
            stairway: { isOpen: true, elements },
            isContract: true,
            affinity: 60,
            skills: [],
          },
        },
      },
    ],
  };
}

describe("start-pack sentinel and key validation", () => {
  it("rejects the SillyTavern reserved __@@UNSET@@__ deletion sentinel in string fields and dynamic keys", () => {
    const inDescription = makeBasePack();
    inDescription.contents[0]!.content.data.description = "__@@UNSET@@__";
    expect(parseStartContentPack(inDescription)).toMatchObject({
      ok: false,
      error: expect.stringContaining("不能使用酒馆保留的删除标记"),
    });

    const inEffectKey = makeBasePack();
    inEffectKey.contents[0]!.content.data.effect = { "__@@UNSET@@__": "+1" };
    expect(parseStartContentPack(inEffectKey)).toMatchObject({
      ok: false,
      error: expect.stringContaining("不能使用酒馆保留的删除标记"),
    });
  });

  it("rejects Object.prototype keys in dynamic maps including readAsset 内部资产 and names", () => {
    for (const badKey of ["toString", "valueOf", "hasOwnProperty"]) {
      const inEffect = makeBasePack();
      inEffect.contents[0]!.content.data.effect = { [badKey]: "+1" };
      expect(parseStartContentPack(inEffect)).toMatchObject({
        ok: false,
        error: expect.stringContaining("不允许使用此对象键"),
      });

      const inPartner = makePartnerPack({ [badKey]: { 阶位: "1" } });
      expect(parseStartContentPack(inPartner)).toMatchObject({
        ok: false,
        error: expect.stringContaining("不允许使用此对象键"),
      });

      // readAsset filters out Object.prototype keys after record() flags them instead of cascading item-field errors
      const inAsset = makeAssetPack({ [badKey]: "not-an-object" });
      expect(parseStartContentPack(inAsset)).toMatchObject({
        ok: false,
        error: expect.stringContaining(`内部资产.${badKey}：不允许使用此对象键`),
      });

      const inName = makeBasePack();
      inName.contents[0]!.content.data.name = badKey;
      expect(parseStartContentPack(inName)).toMatchObject({
        ok: false,
        error: expect.stringContaining("不允许使用此名称"),
      });
    }
  });

  it("accepts dynamic map keys containing dots and square brackets such as Lv.1 and [被动]破甲", () => {
    const withPunctuatedEffect = makeBasePack();
    withPunctuatedEffect.contents[0]!.content.data.effect = {
      "[被动]破甲": "无视 10% 护甲",
      "Lv.1": "基础伤害 +2",
      "a[0].b": "保留原样",
    };
    const parsedEffect = parseStartContentPack(withPunctuatedEffect);
    expect(parsedEffect.ok).toBe(true);
    if (parsedEffect.ok) {
      expect(parsedEffect.value.contents[0]?.content.data).toMatchObject({
        effect: {
          "[被动]破甲": "无视 10% 护甲",
          "Lv.1": "基础伤害 +2",
          "a[0].b": "保留原样",
        },
      });
    }

    const parsedAsset = parseStartContentPack(
      makeAssetPack({
        "[常用]药水.Lv.1": {
          品质: "普通",
          标签: ["消耗品"],
          数量: 2,
          效果: { "[即时]回复": "+20 生命" },
          描述: "基础回复药剂。",
          总占用空间: "1",
        },
      }),
    );
    expect(parsedAsset.ok).toBe(true);

    const parsedPartner = parseStartContentPack(
      makePartnerPack({
        "[元素]风.Lv.1": { "[被动]迅捷": "敏捷 +1" },
      }),
    );
    expect(parsedPartner.ok).toBe(true);
  });
});
