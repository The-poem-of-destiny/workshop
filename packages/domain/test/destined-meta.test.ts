import { describe, expect, it, vi } from "vitest";
import {
  conflictRegexMatchKeys,
  extractDestinedMeta,
  extractLegacyTitleRelations,
  findEjsCommentBlocks,
  hasDestinedMetaOverride,
  hasTopLevelDestinedMetaKey,
  inferDestinedMetaMatchMode,
  matchesRegexRelationTarget,
  matchesWorldbookRelationTarget,
  normalizeConflictEntryName,
  resolveEffectiveRelations,
  resolveSourcedRelations,
  splitDestinedMetaFrontmatter,
} from "../src/destined-meta.js";
import { parseSimpleDestinedMetaYaml } from "./simple-yaml-helper.js";

describe("destined-meta parser and relation matching", () => {
  it("prunes entries and unrelated EJS comments before invoking parseYaml and supports -%> endings", () => {
    const parseYaml = vi.fn(() => ({}));

    expect(extractDestinedMeta("普通世界书正文，没有任何元信息", parseYaml)).toEqual({ meta: null, issues: [] });
    expect(parseYaml).not.toHaveBeenCalled();

    const content = [
      "<%# 普通作者注释 -%>",
      "<%# workshop_entry:\n  projectId: p1 %>",
      "<%# destined_meta:\n  relations:\n    conflicts:\n      - mode: conflict\n        target: '[命运抽卡]' -%>",
    ].join("\n");

    const blocks = findEjsCommentBlocks(content);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]?.raw).toBe(" 普通作者注释 ");
    expect(blocks[2]?.raw.endsWith("-")).toBe(false);

    parseYaml.mockImplementationOnce(() => ({
      destined_meta: {
        relations: {
          conflicts: [{ mode: "conflict", target: "[命运抽卡]" }],
        },
      },
    }));

    const result = extractDestinedMeta(content, parseYaml);
    expect(parseYaml).toHaveBeenCalledTimes(1);
    expect(result.issues).toEqual([]);
    expect(result.meta).toEqual({
      version: 1,
      relations: {
        dependencies: [],
        conflicts: [{ mode: "conflict", kind: "worldbook", target: "[命运抽卡]" }],
      },
    });
  });

  it("ignores human comments casually mentioning destined_meta, preserves unknown fields, and coexists with workshop_entry", () => {
    const content = [
      "<%# [说明] 本条目暂不写 destined_meta %>",
      "<%#\nTODO: 后续迁移到 destined_meta:\n  - 第一步: 检查冲突\n%>",
      "<%#\nworkshop_entry:\n  projectId: proj-1\ndestined_meta:\n  version: 1\n%>",
    ].join("\n");

    const parseYaml = vi.fn().mockReturnValueOnce({
      workshop_entry: { projectId: "proj-1", versionId: "v1" },
      destined_meta: {
        version: 1,
        futureExtension: { flag: true },
        relations: {
          customChannel: "keep-me",
          dependencies: [
            {
              kind: "worldbook",
              target: "[种族-东方龙裔]",
              match: "tag",
              reason: "依赖龙裔种族设定",
              extraHint: 42,
            },
          ],
          conflicts: [
            {
              mode: "override",
              kind: "regex",
              target: "主界面美化",
              reason: "替代默认美化",
              vendorTag: "v1",
            },
          ],
        },
      },
    });

    const result = extractDestinedMeta(content, parseYaml);
    expect(parseYaml).toHaveBeenCalledTimes(1);
    expect(result.issues).toEqual([]);
    expect(result.meta?.version).toBe(1);
    const metaRecord = result.meta as unknown as Record<string, unknown>;
    const relationsRecord = result.meta!.relations as unknown as Record<string, unknown>;
    const depRecord = result.meta!.relations!.dependencies[0] as unknown as Record<string, unknown>;
    const conflictRecord = result.meta!.relations!.conflicts[0] as unknown as Record<string, unknown>;
    expect(metaRecord.futureExtension).toEqual({ flag: true });
    expect(relationsRecord.customChannel).toBe("keep-me");
    expect(depRecord.extraHint).toBe(42);
    expect(conflictRecord.vendorTag).toBe("v1");
  });

  it("reports validation errors for bad version, malformed relations, parse failure, and duplicate blocks", () => {
    const badVersion = extractDestinedMeta("<%# destined_meta: { version: 2 } %>", () => ({
      destined_meta: { version: 2 },
    }));
    expect(badVersion.meta).toBeNull();
    expect(badVersion.issues.map((item) => item.path)).toEqual(["destined_meta.version"]);

    const badFields = extractDestinedMeta("<%# destined_meta: {} %>", () => ({
      destined_meta: {
        version: 1,
        relations: {
          dependencies: [{ kind: "invalid", target: "   ", match: "glob", reason: 123 }],
          conflicts: [{ mode: "replace", target: "" }],
        },
      },
    }));
    expect(badFields.issues.map((item) => item.path)).toEqual([
      "destined_meta.relations.dependencies[0].kind",
      "destined_meta.relations.dependencies[0].target",
      "destined_meta.relations.dependencies[0].match",
      "destined_meta.relations.dependencies[0].reason",
      "destined_meta.relations.conflicts[0].mode",
      "destined_meta.relations.conflicts[0].target",
    ]);

    const parseFailed = extractDestinedMeta("<%# destined_meta: [broken %>", () => {
      throw new Error("unexpected EOF");
    });
    expect(parseFailed.meta).toBeNull();
    expect(parseFailed.issues).toHaveLength(1);
    expect(parseFailed.issues[0]?.message).toContain("unexpected EOF");

    const duplicate = extractDestinedMeta("<%# destined_meta: 1 %>\n<%# destined_meta: 2 %>", () => ({
      destined_meta: { version: 1 },
    }));
    expect(duplicate.meta).toEqual({ version: 1 });
    expect(duplicate.issues).toHaveLength(1);
    expect(duplicate.issues[0]?.path).toBe("destined_meta");
  });

  it("merges destined_meta and legacy title markers with deduplication preserving destined_meta reason", () => {
    const title = "[DLC][玩法机制][命运抽卡][! 命运抽卡阿比核心 ][> 旧抽卡][< 种族-东方龙裔 ]命运抽卡";
    const legacy = extractLegacyTitleRelations(title);
    expect(legacy).toEqual({
      dependencies: [{ kind: "worldbook", target: "[种族-东方龙裔]", match: "tag" }],
      conflicts: [
        { mode: "conflict", kind: "worldbook", target: "[命运抽卡阿比核心]", match: "tag" },
        { mode: "override", kind: "worldbook", target: "[旧抽卡]", match: "tag" },
      ],
    });

    const meta = {
      version: 1 as const,
      relations: {
        dependencies: [],
        conflicts: [
          // match omitted -> inferred as "tag", should deduplicate against legacy [! 命运抽卡阿比核心 ]
          {
            mode: "conflict" as const,
            kind: "worldbook" as const,
            target: "[命运抽卡阿比核心]",
            reason: "同为抽卡核心系统",
          },
        ],
      },
    };
    const sourced = resolveSourcedRelations(title, meta);
    expect(sourced.conflicts).toEqual([
      {
        source: "destined_meta",
        mode: "conflict",
        kind: "worldbook",
        target: "[命运抽卡阿比核心]",
        match: "tag",
        reason: "同为抽卡核心系统",
      },
      { source: "legacy_title", mode: "override", kind: "worldbook", target: "[旧抽卡]", match: "tag" },
    ]);
    expect(sourced.dependencies).toEqual([
      { source: "legacy_title", kind: "worldbook", target: "[种族-东方龙裔]", match: "tag" },
    ]);

    const effective = resolveEffectiveRelations(title, meta);
    expect(effective.conflicts).toEqual([
      { mode: "conflict", kind: "worldbook", target: "[命运抽卡阿比核心]", match: "tag", reason: "同为抽卡核心系统" },
      { mode: "override", kind: "worldbook", target: "[旧抽卡]", match: "tag" },
    ]);
    expect(effective.dependencies).toEqual([{ kind: "worldbook", target: "[种族-东方龙裔]", match: "tag" }]);
  });

  it("infers match modes and matches worldbook and regex targets without tag/prefix false positives", () => {
    expect(inferDestinedMetaMatchMode("worldbook", "[种族-东方龙裔]")).toBe("tag");
    expect(inferDestinedMetaMatchMode("worldbook", "[DLC][玩法机制][命运抽卡]")).toBe("prefix");
    expect(inferDestinedMetaMatchMode("worldbook", "[本体][世界设定]世界规则")).toBe("exact");
    expect(inferDestinedMetaMatchMode("regex", "[美化]状态栏")).toBe("exact");

    // Tag matching matches real tag but not legacy [!tag] / [<tag] references
    expect(
      matchesWorldbookRelationTarget("[DLC][世界与事件/种族生态][种族-东方龙裔]东方龙裔(lili)", "[种族-东方龙裔]"),
    ).toBe(true);
    expect(matchesWorldbookRelationTarget("[DLC][角色][傲雪][<种族-东方龙裔]龙娘傲雪", "[种族-东方龙裔]")).toBe(false);

    // Prefix matching ends with ']' so [命运抽卡] does not falsely match [命运抽卡阿比核心]
    expect(
      matchesWorldbookRelationTarget(
        "[DLC][玩法机制][命运抽卡][!命运抽卡阿比核心]命运抽卡(作者十七)",
        "[DLC][玩法机制][命运抽卡]",
      ),
    ).toBe(true);
    expect(
      matchesWorldbookRelationTarget(
        "[DLC][玩法机制][命运抽卡阿比核心][!命运抽卡]命运抽卡阿比核心(风见幽冷)",
        "[DLC][玩法机制][命运抽卡]",
      ),
    ).toBe(false);

    // Regex matching across exact (id or scriptName), id, prefix, and tag
    const regex = { id: "rx-status-01", scriptName: "[美化]状态栏渲染" };
    expect(matchesRegexRelationTarget(regex, "rx-status-01")).toBe(true);
    expect(matchesRegexRelationTarget(regex, "[美化]状态栏渲染")).toBe(true);
    expect(matchesRegexRelationTarget(regex, "[美化]状态栏渲染", "id")).toBe(false);
    expect(matchesRegexRelationTarget(regex, "[美化]", "prefix")).toBe(true);
    expect(matchesRegexRelationTarget(regex, "[美化]", "tag")).toBe(true);
  });

  it("parses standard indented destined_meta YAML with comments, quotes, booleans, numbers and coexisting workshop_entry", () => {
    const content = [
      "<%#",
      "# 顶部注释",
      "workshop_entry:",
      "  projectId: proj-abc",
      "  managed: true",
      "destined_meta:",
      "  version: 1 # 版本号",
      "  extraFlag: false",
      "  relations:",
      "    dependencies:",
      "      - kind: worldbook",
      "        target: '[种族-东方龙裔]'",
      "        match: tag",
      '        reason: "需要龙裔设定 # 内含井号"',
      "    conflicts:",
      "      - mode: override",
      '        target: "[DLC][玩法机制][命运抽卡阿比核心]"',
      "        reason: 覆盖旧核心",
      "-%>",
      "正文内容",
    ].join("\n");

    const result = extractDestinedMeta(content, parseSimpleDestinedMetaYaml);
    expect(result.issues).toEqual([]);
    expect(result.meta).toEqual({
      version: 1,
      extraFlag: false,
      relations: {
        dependencies: [
          {
            kind: "worldbook",
            target: "[种族-东方龙裔]",
            match: "tag",
            reason: "需要龙裔设定 # 内含井号",
          },
        ],
        conflicts: [
          {
            mode: "override",
            kind: "worldbook",
            target: "[DLC][玩法机制][命运抽卡阿比核心]",
            reason: "覆盖旧核心",
          },
        ],
      },
    });
  });

  it("parses single-line flow objects/arrays, ignores prose comments, and throws on malformed flow YAML", () => {
    expect(
      parseSimpleDestinedMetaYaml(
        'destined_meta: { version: 1, relations: { conflicts: [{ mode: "conflict", target: "[命运抽卡]" }], dependencies: [] } }',
      ),
    ).toEqual({
      destined_meta: {
        version: 1,
        relations: {
          conflicts: [{ mode: "conflict", target: "[命运抽卡]" }],
          dependencies: [],
        },
      },
    });

    // Human comment casually mentioning destined_meta without mapping parses as plain string and is ignored
    const proseResult = extractDestinedMeta(
      "<%# 这里只是顺口提到 destined_meta 的人类说明 %>",
      parseSimpleDestinedMetaYaml,
    );
    expect(proseResult).toEqual({ meta: null, issues: [] });

    // Unclosed flow array throws and surfaces as a parse issue
    const brokenResult = extractDestinedMeta("<%# destined_meta: [broken %>", parseSimpleDestinedMetaYaml);
    expect(brokenResult.meta).toBeNull();
    expect(brokenResult.issues).toHaveLength(1);
    expect(brokenResult.issues[0]?.path).toBe("destined_meta");
  });

  it("supports document markers, block scalars, multi-line flow collections, and rejects duplicate keys or misaligned/trailing lines", () => {
    const content = [
      "<%#",
      "---",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies:",
      "      - target: '[种族-东方龙裔]'",
      "        reason: |",
      "          第一行说明 # 保留井号",
      "",
      "          第二段说明",
      "    conflicts: [",
      '      { mode: override, target: "[旧系统]", reason: "多行 flow 替代" }',
      "    ]",
      "...",
      "%>",
    ].join("\n");

    const parsed = extractDestinedMeta(content, parseSimpleDestinedMetaYaml);
    expect(parsed.issues).toEqual([]);
    expect(parsed.meta).toEqual({
      version: 1,
      relations: {
        dependencies: [
          {
            kind: "worldbook",
            target: "[种族-东方龙裔]",
            reason: "第一行说明 # 保留井号\n\n第二段说明",
          },
        ],
        conflicts: [
          {
            mode: "override",
            kind: "worldbook",
            target: "[旧系统]",
            reason: "多行 flow 替代",
          },
        ],
      },
    });

    expect(parseSimpleDestinedMetaYaml("reason: >-\n  第一行\n  第二行")).toEqual({ reason: "第一行 第二行" });

    // Empty dependencies / conflicts (parsed as null in YAML) default to empty arrays without issues
    const emptyLists = extractDestinedMeta(
      ["<%#", "destined_meta:", "  version: 1", "  relations:", "    dependencies:", "    conflicts:", "%>"].join("\n"),
      parseSimpleDestinedMetaYaml,
    );
    expect(emptyLists.issues).toEqual([]);
    expect(emptyLists.meta).toEqual({ version: 1, relations: { dependencies: [], conflicts: [] } });

    // Tabs inside block scalar content or after `...` must not fail, while structural tab indentation fails
    const blockWithTab = [
      "<%#",
      "destined_meta:",
      "  version: 1",
      "  relations:",
      "    dependencies:",
      "      - target: '[A]'",
      "        reason: |",
      "          第一行",
      "          \t含制表符内容",
      "...",
      "\t文档结束后的任意文本",
      "%>",
    ].join("\n");
    const tabResult = extractDestinedMeta(blockWithTab, parseSimpleDestinedMetaYaml);
    expect(tabResult.issues).toEqual([]);
    expect(tabResult.meta?.relations?.dependencies[0]?.reason).toBe("第一行\n\t含制表符内容");
    expect(() => parseSimpleDestinedMetaYaml("destined_meta:\n\tversion: 1")).toThrow(/Tab/);

    // Duplicate key in mapping or flow object must fail rather than silently overwrite
    expect(() => parseSimpleDestinedMetaYaml("destined_meta:\n  version: 1\ndestined_meta:\n  version: 1")).toThrow(
      /重复键/,
    );
    expect(() => parseSimpleDestinedMetaYaml("{ version: 1, version: 2 }")).toThrow(/重复键/);

    // Misaligned sequence item continuation key must fail
    expect(() => parseSimpleDestinedMetaYaml("conflicts:\n  - mode: conflict\n      target: '[A]'")).toThrow(
      /缩进异常/,
    );

    // Unconsumed trailing line after root block must fail
    expect(() => parseSimpleDestinedMetaYaml("{ version: 1 }\nstray_key: 2")).toThrow(/未解析/);

    // Human comments with YAML-like punctuation or brackets mentioning destined_meta must not produce errors
    const humanComments = [
      "<%# [说明] 本条目暂不写 destined_meta %>",
      "<%#\nTODO: 后续迁移到 destined_meta:\n  - 第一步: 检查冲突\n%>",
    ].join("\n");
    expect(extractDestinedMeta(humanComments, parseSimpleDestinedMetaYaml)).toEqual({ meta: null, issues: [] });
  });

  it("splits frontmatter with optional leading ---, ignores indented --- in block scalars, and guards precheck on yamlPart", () => {
    const withBomAndCrlf =
      "\uFEFF\r\n---\r\ndestined_meta:\r\n  version: 1\r\n  author: 大白兔泡芙\r\n--- \t\r\n\r\n**龙裔**，游历大陆\r\n\r\n---\r\n\r\n第二段\r\n\r\n";
    expect(splitDestinedMetaFrontmatter(withBomAndCrlf)).toEqual({
      yamlPart: "destined_meta:\n  version: 1\n  author: 大白兔泡芙",
      markdownBody: "**龙裔**，游历大陆\n\n---\n\n第二段",
    });

    const pureYamlWithIndentedDash = [
      "---",
      "destined_meta:",
      "  version: 1",
      "  description: |-",
      "    第一行",
      "    ---",
      "    第二行",
    ].join("\n");
    expect(splitDestinedMetaFrontmatter(pureYamlWithIndentedDash)).toEqual({
      yamlPart: "destined_meta:\n  version: 1\n  description: |-\n    第一行\n    ---\n    第二行",
      markdownBody: undefined,
    });

    // Closing --- with only blank lines after it produces markdownBody = undefined
    const trailingEmptyDash = ["---", "destined_meta:", "  version: 1", "---", "   ", ""].join("\n");
    expect(splitDestinedMetaFrontmatter(trailingEmptyDash)).toEqual({
      yamlPart: "destined_meta:\n  version: 1",
      markdownBody: undefined,
    });

    // Ordinary prose comment with --- divider mentioning destined_meta after --- must not trigger parseYaml
    const parseYaml = vi.fn();
    const proseWithDivider = ["<%#", "普通作者说明，含分隔线", "---", "destined_meta:", "  version: 1", "%>"].join(
      "\n",
    );
    expect(hasTopLevelDestinedMetaKey("普通作者说明，含分隔线")).toBe(false);
    expect(extractDestinedMeta(proseWithDivider, parseYaml)).toEqual({ meta: null, issues: [] });
    expect(parseYaml).not.toHaveBeenCalled();

    // CR-only (\r) line endings in splitDestinedMetaFrontmatter & extractDestinedMeta
    const crOnly = "\uFEFF---\rdestined_meta:\r  version: 1\r  author: 作者甲\r---\r\r第一段\r\r---\r\r第二段\r";
    expect(splitDestinedMetaFrontmatter(crOnly)).toEqual({
      yamlPart: "destined_meta:\n  version: 1\n  author: 作者甲",
      markdownBody: "第一段\n\n---\n\n第二段",
    });
    expect(extractDestinedMeta(`<%#${crOnly}%>`, parseSimpleDestinedMetaYaml)).toEqual({
      meta: {
        version: 1,
        author: "作者甲",
        description: "第一段\n\n---\n\n第二段",
      },
      issues: [],
    });

    // Indented --- is NOT skipped as a YAML document marker
    expect(() => parseSimpleDestinedMetaYaml("  ---\ndestined_meta:\n  version: 1")).toThrow(/未解析/);
  });

  it("preserves ---%> closing delimiter and trailing Markdown <hr> without trailing newline", () => {
    const emptyFrontmatterDashClose = "<%#\ndestined_meta:\n  version: 1\n---%>";
    const blocks1 = findEjsCommentBlocks(emptyFrontmatterDashClose);
    expect(blocks1).toHaveLength(1);
    expect(blocks1[0]?.raw).toBe("\ndestined_meta:\n  version: 1\n---");
    expect(splitDestinedMetaFrontmatter(blocks1[0]!.raw)).toEqual({
      yamlPart: "\ndestined_meta:\n  version: 1",
      markdownBody: undefined,
    });
    expect(splitDestinedMetaFrontmatter("\n---\ndestined_meta:\n  version: 1\n---")).toEqual({
      yamlPart: "destined_meta:\n  version: 1",
      markdownBody: undefined,
    });
    expect(extractDestinedMeta(emptyFrontmatterDashClose, parseSimpleDestinedMetaYaml)).toEqual({
      meta: { version: 1 },
      issues: [],
    });

    const trailingHrDashClose = "<%#\ndestined_meta:\n  version: 1\n---\n正文\n\n---%>";
    const blocks2 = findEjsCommentBlocks(trailingHrDashClose);
    expect(blocks2).toHaveLength(1);
    expect(blocks2[0]?.raw).toBe("\ndestined_meta:\n  version: 1\n---\n正文\n\n---");
    expect(extractDestinedMeta(trailingHrDashClose, parseSimpleDestinedMetaYaml)).toEqual({
      meta: { version: 1, description: "正文\n\n---" },
      issues: [],
    });

    // Normal -%> trim marker and ----%> (Markdown --- followed by -%>) still trim trailing '-'
    expect(findEjsCommentBlocks("<%# hello -%>")[0]?.raw).toBe(" hello ");
    expect(findEjsCommentBlocks("<%#\n----%>")[0]?.raw).toBe("\n---");
  });

  it("parses author (string or deduped string[]) and description (YAML or Frontmatter markdown body) with validation", () => {
    // 1. Frontmatter form with author array (trimmed & deduped) and -%> closing
    const frontmatterEntry = [
      "<%#",
      "destined_meta:",
      "  version: 1",
      "  author:",
      "    - ' 大白兔泡芙 '",
      "    - 风见幽冷",
      "    - 大白兔泡芙",
      "---",
      "",
      "**龙裔**，游历大陆的古老种族。",
      "",
      "---",
      "",
      "- 特性：高魔抗",
      "-%>",
    ].join("\n");
    const fmResult = extractDestinedMeta(frontmatterEntry, parseSimpleDestinedMetaYaml);
    expect(fmResult.issues).toEqual([]);
    expect(fmResult.meta).toEqual({
      version: 1,
      author: "大白兔泡芙、风见幽冷",
      description: "**龙裔**，游历大陆的古老种族。\n\n---\n\n- 特性：高魔抗",
    });

    // 2. Pure YAML form with author string and multiline description containing indented ---
    const pureYamlEntry = [
      "<%#",
      "---",
      "destined_meta:",
      "  version: 1",
      "  author: [ 作者甲, 作者乙 ]",
      "  description: |",
      "",
      "    第一段描述",
      "    ---",
      "    第二段描述",
      "",
      "%>",
    ].join("\n");
    const yamlResult = extractDestinedMeta(pureYamlEntry, parseSimpleDestinedMetaYaml);
    expect(yamlResult.issues).toEqual([]);
    expect(yamlResult.meta).toEqual({
      version: 1,
      author: "作者甲、作者乙",
      description: "第一段描述\n---\n第二段描述",
    });

    // 3. Dual-description conflict: pushes issue at destined_meta.description, runtime Frontmatter wins
    const dualEntry = [
      "<%#",
      "destined_meta:",
      "  version: 1",
      '  description: "YAML 中的描述"',
      "---",
      "**Frontmatter 正文获胜**",
      "%>",
    ].join("\n");
    const dualResult = extractDestinedMeta(dualEntry, parseSimpleDestinedMetaYaml);
    expect(dualResult.issues).toHaveLength(1);
    expect(dualResult.issues[0]?.path).toBe("destined_meta.description");
    expect(dualResult.meta).toEqual({
      version: 1,
      description: "**Frontmatter 正文获胜**",
    });

    // 4. Author & description validation issues keep meta intact without crashing
    for (const badAuthor of ["", "   ", [], ["A", ""], ["A", 123], 42, null, { name: "A" }]) {
      const res = extractDestinedMeta("<%# destined_meta: {} %>", () => ({
        destined_meta: { version: 1, author: badAuthor },
      }));
      expect(res.meta).toEqual({ version: 1 });
      expect(res.issues.map((i) => i.path)).toEqual(["destined_meta.author"]);
    }

    for (const badDesc of ["", "  \n \n ", 123, null, ["line"]]) {
      const res = extractDestinedMeta("<%# destined_meta: {} %>", () => ({
        destined_meta: { version: 1, description: badDesc },
      }));
      expect(res.meta).toEqual({ version: 1 });
      expect(res.issues.map((i) => i.path)).toEqual(["destined_meta.description"]);
    }
  });

  it("normalizes conflict entry names and regex match keys with safe wrapper stripping", () => {
    expect(normalizeConflictEntryName("「[本体]核心数值」")).toBe("[本体]核心数值");
    expect(normalizeConflictEntryName("《  角色设定  》")).toBe("角色设定");
    expect(normalizeConflictEntryName("《「  嵌套  标题  」》")).toBe("嵌套 标题");
    expect(normalizeConflictEntryName("「A」与「B」")).toBe("「a」与「b」");
    expect(normalizeConflictEntryName("「A」「B」")).toBe("「a」「b」");
    expect(normalizeConflictEntryName("  Foo\t\n  Bar  ")).toBe("foo bar");
    expect(normalizeConflictEntryName("「」")).toBe("");

    expect(conflictRegexMatchKeys("「[本体] 状态栏」")).toEqual(["[本体] 状态栏", "状态栏"]);
    expect(conflictRegexMatchKeys("[本体] 「状态栏」")).toEqual(["[本体] 「状态栏」", "状态栏"]);
    expect(conflictRegexMatchKeys("战斗&生产制作美化")).toEqual(["战斗&生产制作美化"]);
    expect(conflictRegexMatchKeys("[本体]")).toEqual(["[本体]"]);
    expect(conflictRegexMatchKeys("   ")).toEqual([]);
  });

  it("matches exact worldbook and regex targets across wrapper, whitespace, case, and [本体] variants", () => {
    // Worldbook exact matching uses normalizeConflictEntryName while preserving prefix/tag
    expect(matchesWorldbookRelationTarget("《  核心设定  》", "「核心设定」")).toBe(true);
    expect(matchesWorldbookRelationTarget("[本体][世界设定]World Rules", "「[本体][世界设定]world   rules」")).toBe(
      true,
    );
    expect(matchesWorldbookRelationTarget("「A」与「B」", "A」与「B")).toBe(false);
    expect(matchesWorldbookRelationTarget("「」", "《》")).toBe(false);
    expect(matchesWorldbookRelationTarget("《「前置」》后续", "「前置」", "prefix")).toBe(false);

    // Regex exact matching shares conflictRegexMatchKeys and still supports id, prefix, and tag
    const mainRegex = { id: "rx-hud-1", scriptName: "「[本体] 状态栏美化」" };
    expect(matchesRegexRelationTarget(mainRegex, "状态栏美化")).toBe(true);
    expect(matchesRegexRelationTarget(mainRegex, "[本体]  状态栏美化")).toBe(true);
    expect(matchesRegexRelationTarget(mainRegex, "rx-hud-1")).toBe(true);
    expect(matchesRegexRelationTarget({ id: "rx-2", scriptName: "Status Bar HUD" }, "《  status   bar   hud 》")).toBe(
      true,
    );
    expect(matchesRegexRelationTarget({ id: "rx-3", scriptName: "「A」与「B」" }, "A」与「B")).toBe(false);
    expect(matchesRegexRelationTarget({ id: "rx-4", scriptName: "[美化]状态栏" }, "[美化]", "prefix")).toBe(true);
    expect(matchesRegexRelationTarget({ id: "rx-4", scriptName: "[美化]状态栏" }, "[美化]", "tag")).toBe(true);
  });

  it("hasDestinedMetaOverride detects override across block and flow YAML forms without false positives", () => {
    // Positive: standard block YAML (- mode: override as first key or subsequent key, plain or quoted)
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "workshop_entry:",
          "  projectId: p1",
          "destined_meta:",
          "  version: 1",
          "  relations:",
          "    conflicts:",
          "      - mode: override",
          '        target: "[旧系统]"',
          "%>",
        ].join("\n"),
      ),
    ).toBe(true);

    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "---",
          "destined_meta:",
          "  relations:",
          "    conflicts:",
          '      - kind: "regex"',
          '        target: "[美化]"',
          '        "mode": "override" # comment',
          "---",
          "正文内容",
          "-%>",
        ].join("\n"),
      ),
    ).toBe(true);

    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  relations:",
          "    conflicts:",
          "    - kind: worldbook",
          "      mode: 'override'",
          '      target: "[A]"',
          "%>",
        ].join("\n"),
      ),
    ).toBe(true);

    // Positive: bare '-' followed by mapping, and inline/multi-line flow items inside conflicts
    expect(
      hasDestinedMetaOverride(
        ["<%#", "destined_meta:", "  relations:", "    conflicts:", "      -", "        mode: override", "%>"].join(
          "\n",
        ),
      ),
    ).toBe(true);

    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  relations:",
          "    conflicts:",
          '      - { kind: worldbook, mode: conflict, target: "[A]" }',
          '      - { kind: worldbook, mode: override, target: "[B]" }',
          "%>",
        ].join("\n"),
      ),
    ).toBe(true);

    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  relations:",
          "    conflicts: [",
          '      { target: "[B]", mode: "override" }',
          "    ]",
          "%>",
        ].join("\n"),
      ),
    ).toBe(true);

    // Positive: single-line & multi-line flow destined_meta / root flow object
    expect(
      hasDestinedMetaOverride(
        '<%# destined_meta: { version: 1, relations: { conflicts: [ { mode: override, target: "[A]" } ] } } %>',
      ),
    ).toBe(true);

    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "{",
          "  workshop_entry: { projectId: p1 },",
          "  destined_meta: {",
          "    relations: {",
          "      conflicts: [{ mode: 'override', target: '[A]' }]",
          "    }",
          "  }",
          "}",
          "%>",
        ].join("\n"),
      ),
    ).toBe(true);

    // Negative: mode: conflict only
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  version: 1",
          "  relations:",
          "    conflicts:",
          "      - mode: conflict",
          '        target: "[A]"',
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);

    // Negative: mode: override inside description: |- or > or reason: |- block scalars
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  version: 1",
          "  description: |-",
          "    relations:",
          "      conflicts:",
          "        - mode: override",
          "  relations:",
          "    conflicts:",
          "      - target: '[A]'",
          "        reason: >-",
          "          mode: override",
          "        mode: conflict",
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);

    // Negative: mode: override inside # comments
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  relations:",
          "    conflicts:",
          "      # - mode: override",
          "      - mode: conflict # mode: override",
          '        target: "[A]"',
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);

    // Negative: mode: override in Markdown body after column-0 ---
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "---",
          "destined_meta:",
          "  version: 1",
          "---",
          "relations:",
          "  conflicts:",
          "    - mode: override",
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);

    // Negative: mode: override outside destined_meta (e.g. under workshop_entry, sibling relations, or dependencies)
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "workshop_entry:",
          "  relations:",
          "    conflicts:",
          "      - mode: override",
          "destined_meta:",
          "  version: 1",
          "  other_section:",
          "    relations:",
          "      conflicts:",
          "        - mode: override",
          "  relations:",
          "    dependencies:",
          "      - target: '[A]'",
          "        mode: override",
          "    conflicts:",
          "      - mode: conflict",
          "        extra:",
          "          mode: override",
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);

    // Negative: relations: null / empty block / empty conflicts followed by dependencies
    expect(
      hasDestinedMetaOverride(["<%#", "destined_meta:", "  version: 1", "  relations: null", "%>"].join("\n")),
    ).toBe(false);

    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  version: 1",
          "  relations:",
          "    conflicts:",
          "    dependencies:",
          "      - mode: override",
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);

    // Negative: flow syntax strings / nested extra / empty conflicts
    expect(
      hasDestinedMetaOverride(
        '<%# destined_meta: { description: "conflicts: [{ mode: override }]", relations: { conflicts: [ { mode: conflict, reason: "mode: override", extra: { mode: override } } ] } } %>',
      ),
    ).toBe(false);

    // Negative: plain prose or content after YAML '...' end marker
    expect(hasDestinedMetaOverride("<%# 这里提到 destined_meta 和 mode: override %>")).toBe(false);
    expect(
      hasDestinedMetaOverride(
        [
          "<%#",
          "destined_meta:",
          "  version: 1",
          "...",
          "  relations:",
          "    conflicts:",
          "      - mode: override",
          "%>",
        ].join("\n"),
      ),
    ).toBe(false);
  });
});
