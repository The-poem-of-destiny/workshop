import { describe, expect, it } from "vitest";
import {
  migrateParsedJson,
  parseMigrationSource,
  serializeMigrationOutput,
} from "../web/src/features/toolbox/format-migrator";

describe("official toolbox format migrator", () => {
  it("migrates legacy worldbook JSON to canonical new format, cleans CRLF meta & internal entries", () => {
    const input = {
      name: "测试世界书",
      entries: {
        "0": {
          uid: 0,
          comment: "[WS][DLC][事件][冰之歌]序章",
          content:
            '<%# poem-workshop-meta:v1-start \r\n{"cw_project_id":"p1","cw_entry_key":"k1","cw_project_version":"1.0.0","cw_project_name_display":"P","cw_name_format_version":4}\r\n poem-workshop-meta:v1-end %>\r\n\r\n正文内容',
          extra: { cw_project_id: "p1", cw_entry_key: "k1", keepMe: true },
        },
        "1": {
          uid: 1,
          comment: "[WS]创意工坊项目注册表",
          content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>",
        },
      },
    };

    const result = migrateParsedJson(input, {
      kind: "worldbook",
      direction: "to-new",
      prefixMode: "strip",
      fileName: "ice-song.json",
    });

    expect(result.totalEntries).toBe(2);
    expect(result.removedInternalEntries).toEqual(["[WS]创意工坊项目注册表"]);
    expect(result.changedEntries).toBe(1);
    expect(result.suggestedFileName).toBe("ice-song-新版格式.json");
    expect(result.warnings).toEqual([]);

    const out = JSON.parse(serializeMigrationOutput(result.output)) as {
      entries: Record<string, Record<string, unknown>>;
    };
    expect(Object.keys(out.entries)).toEqual(["0"]);
    expect(out.entries["0"]?.comment).toBe("[DLC][世界与事件][冰之歌]序章");
    expect(out.entries["0"]?.content).toBe("正文内容");
    expect(out.entries["0"]?.extra).toEqual({ keepMe: true });
  });

  it("migrates new worldbook JSON back to v4.3-compatible legacy format and removes workshop_entry YAML", () => {
    const input = {
      entries: [
        {
          uid: 1,
          name: "[工坊][DLC][玩法机制][命运抽卡]主规则",
          content:
            "规则正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: p2\n  entry_key: k2\n  version_id: v2\n%>",
        },
        {
          uid: 2,
          name: "[工坊][DLC][角色][薇薇拉]角色档案",
          content: "角色正文",
        },
        {
          uid: 3,
          name: "[工坊][DLC][世界与事件][长夜]剧情入口",
          content: "剧情正文",
        },
      ],
    };

    const result = migrateParsedJson(input, {
      kind: "worldbook",
      direction: "to-legacy",
      prefixMode: "workshop",
      legacyWorldCategory: "事件",
      fileName: "pack-新版格式.json",
    });

    expect(result.suggestedFileName).toBe("pack-旧版兼容.json");
    expect(result.changedEntries).toBe(3);

    const out = JSON.parse(serializeMigrationOutput(result.output)) as { entries: Array<Record<string, unknown>> };
    expect(out.entries[0]?.name).toBe("[WS][DLC][扩展][命运抽卡]主规则");
    expect(out.entries[0]?.content).toBe("规则正文");
    expect(out.entries[1]?.name).toBe("[WS][DLC][角色][薇薇拉]角色档案");
    expect(out.entries[2]?.name).toBe("[WS][DLC][事件][长夜]剧情入口");
  });

  it("removes workshop_entry from flow-style and shared-namespace YAML comments while preserving unrelated data", () => {
    const input = [
      {
        uid: 1,
        name: "[工坊][DLC][角色][甲]流式单键",
        content:
          '正文A\n<%# { workshop_entry: { version: 1, project_id: "p1", entry_key: "k1", version_id: "v1" } } %>',
      },
      {
        uid: 2,
        name: "[工坊][DLC][角色][乙]流式共存",
        content:
          '正文B\n<%# { custom_meta: { tag: "keep" }, "workshop_entry": { version: 1, project_id: "p2", entry_key: "k2", version_id: "v2" } } %>',
      },
      {
        uid: 3,
        name: "[工坊][DLC][角色][丙]块级共存",
        content:
          "正文C\n<%#\ncustom_meta:\n  author: keep\nworkshop_entry:\n  version: 1\n  project_id: p3\n  entry_key: k3\n  version_id: v3\n%>",
      },
    ];

    const result = migrateParsedJson(input, {
      kind: "worldbook",
      direction: "to-legacy",
      prefixMode: "strip",
    });

    const out = JSON.parse(serializeMigrationOutput(result.output)) as Array<{ content: string }>;
    expect(out[0]?.content).toBe("正文A");
    expect(out[1]?.content).not.toContain("workshop_entry");
    expect(out[1]?.content).toContain("custom_meta");
    expect(out[2]?.content).not.toContain("workshop_entry");
    expect(out[2]?.content).toContain("custom_meta:\n  author: keep");
  });

  it("migrates regex JSON bidirectionally, cleans legacy workshop IDs and internal records", () => {
    const input = [
      {
        id: "creative_workshop:proj:v1:key:1.0",
        scriptName: "[WS]状态栏美化",
        findRegex: "/foo/g",
        replaceString: "bar",
        extensions: { cw_instance_id: "inst-1", custom: 1 },
      },
      {
        id: "proj",
        scriptName: "内部记录",
        replaceString: 'poem-workshop-regex-meta:v1\n{"schemaVersion":1}',
      },
    ];

    const toNew = migrateParsedJson(input, {
      kind: "regex",
      direction: "to-new",
      prefixMode: "workshop",
    });
    expect(toNew.removedInternalEntries).toEqual(["内部记录"]);
    const newOut = JSON.parse(serializeMigrationOutput(toNew.output)) as Array<Record<string, unknown>>;
    expect(newOut).toHaveLength(1);
    expect(newOut[0]?.scriptName).toBe("[工坊]状态栏美化");
    expect("id" in newOut[0]!).toBe(false);
    expect(newOut[0]?.extensions).toEqual({ custom: 1 });

    const toLegacy = migrateParsedJson(parseMigrationSource(serializeMigrationOutput(toNew.output)), {
      kind: "regex",
      direction: "to-legacy",
      prefixMode: "strip",
    });
    const legacyOut = JSON.parse(serializeMigrationOutput(toLegacy.output)) as Array<Record<string, unknown>>;
    expect(legacyOut[0]?.scriptName).toBe("状态栏美化");
  });

  it("throws a clear error on invalid JSON or unsupported structure", () => {
    expect(() => parseMigrationSource("{bad json")).toThrow(/JSON 解析失败/);
    expect(() =>
      migrateParsedJson({ hello: "world" }, { kind: "worldbook", direction: "to-new", prefixMode: "workshop" }),
    ).toThrow(/无法识别世界书 JSON 结构/);
  });
});

it("preserves namesake private notes and text between separate comments", () => {
  const input = {
    entries: [
      { name: "[工坊]创意工坊项目注册表", content: "my note" },
      { name: "B", content: "<%# poem-workshop-meta:v1-start\n{} %>KEEP\n<%# note\npoem-workshop-meta:v1-end %>" },
    ],
  };
  const out = migrateParsedJson(input, { kind: "worldbook", direction: "to-new", prefixMode: "strip" });
  expect(out.removedInternalEntries).toEqual([]);
  const entries = JSON.parse(serializeMigrationOutput(out.output)).entries;
  expect(entries[0].content).toBe("my note");
  expect(entries[1].content).toContain("KEEP");
});

it("reuses a single parsed source across option changes without mutating it and matches deferred serialization", () => {
  const sourceText = JSON.stringify({
    entries: [
      { uid: 0, comment: "[WS][DLC][角色][甲]档案", content: "正文" },
      { uid: 1, comment: "[WS][DLC][扩展][乙]说明", content: "内容" },
    ],
  });
  const parsed = parseMigrationSource(sourceText);
  const snapshotBefore = JSON.stringify(parsed);

  const asWorkshop = migrateParsedJson(parsed, { kind: "worldbook", direction: "to-new", prefixMode: "workshop" });
  const asStripped = migrateParsedJson(parsed, { kind: "worldbook", direction: "to-new", prefixMode: "strip" });
  const asLegacy = migrateParsedJson(parsed, { kind: "worldbook", direction: "to-legacy", prefixMode: "workshop" });

  expect(JSON.stringify(parsed)).toBe(snapshotBefore);
  expect(asWorkshop.diffs[0]?.afterName).toBe("[工坊][DLC][角色][甲]档案");
  expect(asStripped.diffs[0]?.afterName).toBe("[DLC][角色][甲]档案");
  expect(asLegacy.diffs[0]?.afterName).toBe("[WS][DLC][角色][甲]档案");
  const expected = {
    entries: [
      { uid: 0, comment: "[DLC][角色][甲]档案", content: "正文" },
      { uid: 1, comment: "[DLC][世界与事件][乙]说明", content: "内容" },
    ],
  };
  expect(serializeMigrationOutput(asStripped.output)).toBe(JSON.stringify(expected, null, 2) + "\n");
});

it("caps table rows without truncating the download or its warnings", () => {
  const tail = { comment: "[WS]尾部", content: "poem-workshop-meta:" };
  const source = [null, ...Array.from({ length: 80 }, () => ({ comment: "普通" })), tail];
  const result = migrateParsedJson(source, { kind: "worldbook", direction: "to-new", prefixMode: "strip" });
  expect(result.diffs).toHaveLength(80);
  expect(result.totalEntries).toBe(81);
  expect(result.warnings[0]).toContain("尾部");
  expect(JSON.parse(serializeMigrationOutput(result.output))[80].content).toBe(tail.content);
});
