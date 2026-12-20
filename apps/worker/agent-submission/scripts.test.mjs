import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

const AGENT_DIR = import.meta.dirname;
const PACK_SCRIPT = path.join(AGENT_DIR, "pack.mjs");
const SUBMIT_SCRIPT = path.join(AGENT_DIR, "submit.mjs");
const BROWSER_CHECKER_PATH = path.resolve(AGENT_DIR, "../../../packages/content/dist/browser-checker.js");

const tempDirs = [];

function createTempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "workshop-agent-sub-"));
  tempDirs.push(dir);
  return dir;
}

function runNodeScript(scriptPath, args, envOverrides) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...envOverrides },
    });
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout ?? ""),
      stderr: String(err?.stderr ?? ""),
    };
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("pack.mjs worldbook and regex round-trip", () => {
  it("preserves extra fields, null content, default false recursion, string position, and numeric sort", () => {
    const dir = createTempDir();
    const inputPath = path.join(dir, "in.json");
    const unpackedDir = path.join(dir, "unpacked");
    const outputPath = path.join(dir, "out.json");

    const sourceEntries = {};
    for (let i = 0; i < 12; i += 1) {
      sourceEntries[String(i)] = {
        uid: i,
        comment: i === 0 ? "[系统] 第一条" : `条目-${i}`,
        ...(i === 0 ? { name: "stale-old-name" } : {}),
        content: i === 0 ? null : `正文 ${i}`,
        key: ["测试"],
        position: i === 0 ? "before_char" : 1,
        role: i === 0 ? "system" : 0,
        selectiveLogic: i === 0 ? "and_any" : 0,
        ...(i === 0 ? { addMemo: false, delayUntilRecursion: 2 } : {}),
      };
    }
    writeFileSync(inputPath, JSON.stringify({ entries: sourceEntries }, null, 2), "utf8");

    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-worldbook", inputPath, unpackedDir]).ok, true);

    const repeatUnpack = runNodeScript(PACK_SCRIPT, ["unpack-worldbook", inputPath, unpackedDir]);
    assert.equal(repeatUnpack.ok, false);
    assert.match(repeatUnpack.stderr, /--force/);

    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-worldbook", inputPath, unpackedDir, "--force"]).ok, true);
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-worldbook", unpackedDir, outputPath]).ok, true);

    const packed = JSON.parse(readFileSync(outputPath, "utf8"));
    const list = Object.values(packed.entries);
    assert.equal(list.length, 12);
    assert.equal(list[0].comment, "[系统] 第一条");
    assert.equal(list[0].name, undefined);
    assert.equal(list[0].content, "");
    assert.equal(list[0].addMemo, false);
    assert.equal(list[0].delayUntilRecursion, 2);
    assert.equal(list[0].excludeRecursion, false);
    assert.equal(list[0].preventRecursion, false);
    assert.equal(list[0].position, "before_char");
    assert.equal(list[0].role, "system");
    assert.equal(list[0].selectiveLogic, "and_any");
    assert.equal(list[11].comment, "条目-11");
  });

  it("preserves regex maxDepth: null, empty scalar minDepth, bracket findRegex, and rejects duplicate ids", () => {
    const dir = createTempDir();
    const inputPath = path.join(dir, "regex-in.json");
    const unpackedDir = path.join(dir, "rx-src");
    const outputPath = path.join(dir, "regex-out.json");

    writeFileSync(
      inputPath,
      JSON.stringify([
        {
          id: "rx-1",
          scriptName: "[显示] 测试",
          findRegex: "[foo]",
          replaceString: null,
          minDepth: null,
          maxDepth: null,
          placement: [2],
          markdownOnly: true,
          promptOnly: false,
        },
      ]),
      "utf8",
    );

    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-regex", inputPath, unpackedDir]).ok, true);
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-regex", unpackedDir, outputPath]).ok, true);

    const packed = JSON.parse(readFileSync(outputPath, "utf8"));
    assert.equal(packed.length, 1);
    assert.equal(packed[0].id, "rx-1");
    assert.equal(packed[0].scriptName, "[显示] 测试");
    assert.equal(packed[0].findRegex, "[foo]");
    assert.equal(packed[0].replaceString, "");
    assert.equal(packed[0].minDepth, null);
    assert.equal(packed[0].maxDepth, null);

    writeFileSync(
      path.join(unpackedDir, "002_empty_scalar.md"),
      "---\nid: rx-2\nscriptName: [测试2]\nfindRegex: [bar]\nminDepth:\nmaxDepth: null\n---\n<span>ok</span>",
      "utf8",
    );
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-regex", unpackedDir, outputPath]).ok, true);
    const packed2 = JSON.parse(readFileSync(outputPath, "utf8"));
    assert.equal(packed2[1].minDepth, null);
    assert.equal(packed2[1].findRegex, "[bar]");

    writeFileSync(
      path.join(unpackedDir, "003_dup.md"),
      "---\nid: rx-2\nscriptName: dup\nfindRegex: /a/\n---\n",
      "utf8",
    );
    const dupRes = runNodeScript(PACK_SCRIPT, ["pack-regex", unpackedDir, outputPath]);
    assert.equal(dupRes.ok, false);
    assert.match(dupRes.stderr, /重复/);
  });

  it("rejects duplicate worldbook uids, __proto__ keys, and unsupported multiline YAML", () => {
    const dir = createTempDir();
    const outPath = path.join(dir, "out.json");

    writeFileSync(path.join(dir, "001_a.md"), "---\nuid: 1\ncomment: a\n---\nhi", "utf8");
    writeFileSync(path.join(dir, "002_b.md"), "---\nuid: 1\ncomment: b\n---\nhi", "utf8");
    const dupUid = runNodeScript(PACK_SCRIPT, ["pack-worldbook", dir, outPath]);
    assert.equal(dupUid.ok, false);
    assert.match(dupUid.stderr, /uid=1/);

    const protoDir = createTempDir();
    writeFileSync(path.join(protoDir, "001_p.md"), "---\n__proto__: {}\ncomment: p\n---\nhi", "utf8");
    const protoRes = runNodeScript(PACK_SCRIPT, ["pack-worldbook", protoDir, outPath]);
    assert.equal(protoRes.ok, false);
    assert.match(protoRes.stderr, /__proto__/);

    const yamlDir = createTempDir();
    writeFileSync(path.join(yamlDir, "001_y.md"), "---\ncomment: |\n  line1\n---\nhi", "utf8");
    const yamlRes = runNodeScript(PACK_SCRIPT, ["pack-worldbook", yamlDir, outPath]);
    assert.equal(yamlRes.ok, false);
    assert.match(yamlRes.stderr, /多行 YAML/);
  });
});

describe("submit.mjs local check and transport preflight", () => {
  it("enforces variableUsage via official browser-checker.js and supports --metadata", () => {
    const dir = createTempDir();
    const wbPath = path.join(dir, "wb.json");
    const metaPath = path.join(dir, "meta.json");
    const outPath = path.join(dir, "submit-body.json");

    writeFileSync(
      wbPath,
      JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "测试事件",
            content: "<%_ { setMessageVar('stat_data.事件.信号', ['ev_1']); } _%>",
          },
        },
      }),
      "utf8",
    );

    const withoutMeta = runNodeScript(SUBMIT_SCRIPT, [
      "check",
      "--worldbook",
      wbPath,
      "--checker-file",
      BROWSER_CHECKER_PATH,
    ]);
    assert.equal(withoutMeta.ok, true);
    const reportWithout = JSON.parse(withoutMeta.stdout);
    assert.equal(reportWithout.data.gate, "block");
    assert.equal(
      reportWithout.data.findings.some((f) => f.ruleId === "VAR1"),
      true,
    );
    assert.equal(
      reportWithout.data.extractedVariables?.entries.some((v) => v.path === "事件.信号"),
      true,
    );

    writeFileSync(
      metaPath,
      JSON.stringify({
        variableUsage: {
          schemaVersion: 1,
          entries: [{ scope: "stat_data", path: "事件.信号", access: "write", note: "测试信号" }],
        },
      }),
      "utf8",
    );
    const withMeta = runNodeScript(SUBMIT_SCRIPT, [
      "check",
      "--worldbook",
      wbPath,
      "--metadata",
      metaPath,
      "--checker-file",
      BROWSER_CHECKER_PATH,
      "--out",
      outPath,
    ]);
    assert.equal(withMeta.ok, true);
    const reportWith = JSON.parse(withMeta.stdout);
    assert.equal(reportWith.data.gate, "pass");
    assert.equal(reportWith.data.findingCount, 0);
    const submitBody = JSON.parse(readFileSync(outPath, "utf8"));
    assert.equal(submitBody.gate, "pass");
    assert.equal(submitBody.acknowledged, true);
  });

  it("does not falsely reject angle-bracket text like <user> or <Lv.5> in start packs", () => {
    const dir = createTempDir();
    const startPath = path.join(dir, "start.json");
    writeFileSync(
      startPath,
      JSON.stringify({
        format: "destiny-start-content",
        schemaVersion: 1,
        id: "pack-1",
        name: "示例开局",
        officialContentVersion: "4.3.4",
        contents: [],
        openings: [
          {
            id: "open-1",
            name: "序章",
            text: { value: "冒险者<user>在达到<Lv.5>后启程。", mode: "required" },
            character: {},
            selections: [],
          },
        ],
      }),
      "utf8",
    );

    const res = runNodeScript(SUBMIT_SCRIPT, ["check", "--start", startPath, "--checker-file", BROWSER_CHECKER_PATH]);
    assert.equal(res.ok, true);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.data.gate, "pass");
  });

  it("rejects gallery kind on upload and spoofed GIF image magic bytes locally", () => {
    const dir = createTempDir();
    const fakePng = path.join(dir, "fake.png");
    writeFileSync(fakePng, Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary"));

    const galleryRes = runNodeScript(SUBMIT_SCRIPT, ["upload", "p1", "v1", "gallery", fakePng], {
      WORKSHOP_BASE_URL: "https://workshop.example",
      WORKSHOP_SUBMISSION_TOKEN: "cw_sub_test",
    });
    assert.equal(galleryRes.ok, false);
    assert.match(galleryRes.stderr, /upload-gallery/);

    const spoofRes = runNodeScript(SUBMIT_SCRIPT, ["upload", "p1", "v1", "cover", fakePng], {
      WORKSHOP_BASE_URL: "https://workshop.example",
      WORKSHOP_SUBMISSION_TOKEN: "cw_sub_test",
    });
    assert.equal(spoofRes.ok, false);
    assert.match(spoofRes.stderr, /GIF/);
  });
});
