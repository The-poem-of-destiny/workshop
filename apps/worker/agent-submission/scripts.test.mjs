import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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

async function runNodeScriptAsync(scriptPath, args, envOverrides) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...envOverrides },
    });
    return { ok: true, stdout, stderr };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout ?? ""),
      stderr: String(err?.stderr ?? ""),
    };
  }
}

async function withMockServer(handler, fn) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const record = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(record);
      const reply = handler(record);
      res.writeHead(reply.status ?? 200, { "Content-Type": "application/json", ...(reply.headers ?? {}) });
      res.end(reply.body ?? JSON.stringify(reply.json ?? {}));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn({ baseUrl, requests });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("pack.mjs worldbook and regex round-trip", () => {
  it("preserves non-sequential object entryKeys, container formats, and allocates collision-free keys for new entries", () => {
    const dir = createTempDir();

    // 1) Object container with non-sequential keys "7" and "91"
    const objIn = path.join(dir, "obj-in.json");
    const objUnpacked = path.join(dir, "obj-src");
    const objOut = path.join(dir, "obj-out.json");
    writeFileSync(
      objIn,
      JSON.stringify({
        entries: {
          7: { uid: 7, comment: "条目七", content: "正文7" },
          91: { uid: 91, comment: "条目九一", content: "正文91" },
        },
      }),
      "utf8",
    );
    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-worldbook", objIn, objUnpacked]).ok, true);
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-worldbook", objUnpacked, objOut]).ok, true);
    const objPacked = JSON.parse(readFileSync(objOut, "utf8"));
    assert.deepEqual(Object.keys(objPacked.entries), ["7", "91"]);
    assert.equal(objPacked.entries["7"].uid, 7);
    assert.equal(objPacked.entries["91"].uid, 91);

    // Adding a new entry without entryKey allocates "0" without touching "7" or "91"
    writeFileSync(path.join(objUnpacked, "entries", "003_新增条目.md"), "---\ncomment: 新增条目\n---\n新内容", "utf8");
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-worldbook", objUnpacked, objOut]).ok, true);
    const objWithNew = JSON.parse(readFileSync(objOut, "utf8"));
    assert.deepEqual(Object.keys(objWithNew.entries).sort(), ["0", "7", "91"]);
    assert.equal(objWithNew.entries["7"].comment, "条目七");
    assert.equal(objWithNew.entries["91"].comment, "条目九一");
    assert.equal(objWithNew.entries["0"].comment, "新增条目");

    // 1b) Mixed explicit and missing UIDs do not collide during unpack -> pack round-trip
    const mixedIn = path.join(dir, "mixed-uid-in.json");
    const mixedUnpacked = path.join(dir, "mixed-uid-src");
    const mixedOut = path.join(dir, "mixed-uid-out.json");
    writeFileSync(
      mixedIn,
      JSON.stringify({
        entries: [
          { comment: "缺省UID首条", content: "正文A" },
          { uid: 0, comment: "显式UID零", content: "正文B" },
          { comment: "缺省UID第三条", content: "正文C" },
          { uid: 2, comment: "显式UID二", content: "正文D" },
        ],
      }),
      "utf8",
    );
    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-worldbook", mixedIn, mixedUnpacked]).ok, true);
    const mixedPackRes = runNodeScript(PACK_SCRIPT, ["pack-worldbook", mixedUnpacked, mixedOut]);
    assert.equal(mixedPackRes.ok, true, mixedPackRes.stderr);
    const mixedPacked = JSON.parse(readFileSync(mixedOut, "utf8"));
    const mixedUids = mixedPacked.entries.map((entry) => entry.uid);
    assert.equal(new Set(mixedUids).size, 4);
    assert.deepEqual(mixedUids, [1, 0, 3, 2]);

    // 2) entries-array container preserved as array
    const arrIn = path.join(dir, "arr-in.json");
    const arrUnpacked = path.join(dir, "arr-src");
    const arrOut = path.join(dir, "arr-out.json");
    writeFileSync(arrIn, JSON.stringify({ entries: [{ uid: 10, comment: "数组条", content: "hi" }] }), "utf8");
    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-worldbook", arrIn, arrUnpacked]).ok, true);
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-worldbook", arrUnpacked, arrOut]).ok, true);
    const arrPacked = JSON.parse(readFileSync(arrOut, "utf8"));
    assert.equal(Array.isArray(arrPacked.entries), true);
    assert.equal(arrPacked.entries[0].uid, 10);

    // 3) root-array container preserved as root array
    const rootArrIn = path.join(dir, "root-arr-in.json");
    const rootArrUnpacked = path.join(dir, "root-arr-src");
    const rootArrOut = path.join(dir, "root-arr-out.json");
    writeFileSync(rootArrIn, JSON.stringify([{ uid: 20, comment: "根数组条", content: "ok" }]), "utf8");
    assert.equal(runNodeScript(PACK_SCRIPT, ["unpack-worldbook", rootArrIn, rootArrUnpacked]).ok, true);
    assert.equal(runNodeScript(PACK_SCRIPT, ["pack-worldbook", rootArrUnpacked, rootArrOut]).ok, true);
    const rootArrPacked = JSON.parse(readFileSync(rootArrOut, "utf8"));
    assert.equal(Array.isArray(rootArrPacked), true);
    assert.equal(rootArrPacked[0].uid, 20);
  });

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

    // Unquoted YAML flow syntax for key/extra and non-integer placement fail loudly instead of silently wiping
    const badKeyDir = createTempDir();
    writeFileSync(path.join(badKeyDir, "001_k.md"), "---\ncomment: k\nkey: [艾瑟嘉德, 酒馆]\n---\nhi", "utf8");
    const badKeyRes = runNodeScript(PACK_SCRIPT, ["pack-worldbook", badKeyDir, outPath]);
    assert.equal(badKeyRes.ok, false);
    assert.match(JSON.parse(badKeyRes.stderr).error, /"key"/);

    const badExtraDir = createTempDir();
    writeFileSync(path.join(badExtraDir, "001_e.md"), "---\ncomment: e\nextra: { foo: bar }\n---\nhi", "utf8");
    const badExtraRes = runNodeScript(PACK_SCRIPT, ["pack-worldbook", badExtraDir, outPath]);
    assert.equal(badExtraRes.ok, false);
    assert.match(JSON.parse(badExtraRes.stderr).error, /"extra"/);

    const badPlacementDir = createTempDir();
    writeFileSync(
      path.join(badPlacementDir, "001_r.md"),
      '---\nid: r1\nscriptName: r\nfindRegex: /a/\nplacement: ["abc"]\n---\nok',
      "utf8",
    );
    const badPlacementRes = runNodeScript(PACK_SCRIPT, ["pack-regex", badPlacementDir, outPath]);
    assert.equal(badPlacementRes.ok, false);
    assert.match(JSON.parse(badPlacementRes.stderr).error, /"placement"/);
  });
});

describe("submit.mjs local check, optimistic locking, and idempotency", () => {
  it("rejects misplaced regex arrays and oversized books before normalizing uploads", () => {
    const file = path.join(createTempDir(), "book.json");
    const check = () =>
      runNodeScript(SUBMIT_SCRIPT, ["check", "--worldbook", file, "--checker-file", BROWSER_CHECKER_PATH]);
    writeFileSync(file, JSON.stringify([{ findRegex: "a", replaceString: "b" }]));
    assert.match(check().stderr, /正则/);
    writeFileSync(file, JSON.stringify({ entries: Array.from({ length: 2001 }, (_, uid) => ({ uid, content: "x" })) }));
    assert.match(check().stderr, /2000/);
  });

  it("passes ordinary scripted worldbooks beyond the Worker first-pass budget in local preflight", () => {
    const file = path.join(createTempDir(), "book.json");
    writeFileSync(
      file,
      JSON.stringify({
        entries: Array.from({ length: 550 }, (_, uid) => ({
          uid,
          comment: `条目 ${uid}`,
          content: "今天天气：<%= 1 %>",
        })),
      }),
    );
    const result = runNodeScript(SUBMIT_SCRIPT, ["check", "--worldbook", file, "--checker-file", BROWSER_CHECKER_PATH]);
    assert.equal(result.ok, true, result.stderr);
    const { data } = JSON.parse(result.stdout);
    assert.equal(data.gate, "pass");
    assert.equal(data.findingCount, 0);
  });

  it("rejects invalid carrier structure with the checker served by the public manifest", async () => {
    const dir = createTempDir();
    const out = path.join(dir, "submit-body.json");
    const checker = readFileSync(BROWSER_CHECKER_PATH, "utf8");
    const checkerSha = createHash("sha256").update(checker).digest("hex");
    let baseUrl;
    await withMockServer(
      (req) => {
        if (req.url === "/api/v1/agent/submission/manifest") {
          return { json: { files: { checker: { url: `${baseUrl}/browser-checker.js`, sha256: checkerSha } } } };
        }
        if (req.url === "/browser-checker.js") return { body: checker };
        return { status: 404 };
      },
      async ({ baseUrl: origin, requests }) => {
        baseUrl = origin;
        for (const [kind, value, expected] of [
          [
            "worldbook",
            {
              entries: [
                { uid: 1, content: "甲" },
                { uid: 1, content: "乙" },
              ],
            },
            /重复的条目标识/,
          ],
          ["regex", [{ findRegex: "a", replaceString: "b" }], /每条正则都需要填写名称/],
        ]) {
          const file = path.join(dir, `${kind}.json`);
          writeFileSync(file, JSON.stringify(value), "utf8");
          const result = await runNodeScriptAsync(SUBMIT_SCRIPT, ["check", `--${kind}`, file, "--out", out], {
            WORKSHOP_BASE_URL: origin,
            WORKSHOP_SUBMISSION_TOKEN: "",
          });
          assert.equal(result.ok, false);
          assert.equal(result.stdout, "");
          assert.match(JSON.parse(result.stderr).error, expected);
          assert.throws(() => readFileSync(out), { code: "ENOENT" });
        }
        assert.deepEqual(
          requests.map(({ method, url }) => [method, url]),
          [
            ["GET", "/api/v1/agent/submission/manifest"],
            ["GET", "/browser-checker.js"],
            ["GET", "/api/v1/agent/submission/manifest"],
            ["GET", "/browser-checker.js"],
          ],
        );
      },
    );
  });

  it("tells offline users to replace a checker that cannot validate carrier structure", () => {
    const dir = createTempDir();
    const file = path.join(dir, "book.json");
    const oldChecker = path.join(dir, "old-checker.js");
    writeFileSync(file, JSON.stringify({ entries: [{ uid: 0, content: "正文" }] }));
    writeFileSync(oldChecker, "var PoemEjsChecker = { analyzeProjectCode() { return {gate: 'accept'}; } };");
    const result = runNodeScript(SUBMIT_SCRIPT, ["check", "--worldbook", file, "--checker-file", oldChecker]);
    assert.equal(result.ok, false);
    assert.match(JSON.parse(result.stderr).error, /检查器版本不匹配/);
  });

  it("auto-extracts ordinary writes without --metadata and requires confirmation only for wide-scope writes", () => {
    const dir = createTempDir();
    const ordinaryWbPath = path.join(dir, "ordinary.json");
    const wideWbPath = path.join(dir, "wide.json");
    const metaPath = path.join(dir, "meta.json");
    const outPath = path.join(dir, "submit-body.json");

    // A legacy array from pack.mjs, with a script over the Worker's first-pass budget.
    const content = `<%_ { /*${"a".repeat(210_000)}*/ setMessageVar('stat_data.事件.信号', ['ev_1']); } _%>`;
    writeFileSync(ordinaryWbPath, JSON.stringify([{ uid: 0, comment: "普通事件", content }]), "utf8");

    const ordinaryRes = runNodeScript(SUBMIT_SCRIPT, [
      "check",
      "--worldbook",
      ordinaryWbPath,
      "--checker-file",
      BROWSER_CHECKER_PATH,
    ]);
    assert.equal(ordinaryRes.ok, true);
    const ordinaryReport = JSON.parse(ordinaryRes.stdout);
    assert.equal(ordinaryReport.data.gate, "pass");
    assert.equal(ordinaryReport.data.findingCount, 0);
    assert.equal(
      ordinaryReport.data.extractedVariables?.entries.some((v) => v.path === "事件.信号"),
      true,
    );

    writeFileSync(
      wideWbPath,
      JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "宽范围写入",
            content: "<%_ { setMessageVar('stat_data.主角.背包', {}); } _%>",
          },
        },
      }),
      "utf8",
    );

    const withoutMeta = runNodeScript(SUBMIT_SCRIPT, [
      "check",
      "--worldbook",
      wideWbPath,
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

    writeFileSync(
      metaPath,
      JSON.stringify({
        variableUsage: {
          schemaVersion: 1,
          entries: [{ scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: true }],
        },
      }),
      "utf8",
    );
    const withMeta = runNodeScript(SUBMIT_SCRIPT, [
      "check",
      "--worldbook",
      wideWbPath,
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

  it("pulls a frozen original into a new local workspace, reports edits offline and resumes after a partial save", async () => {
    const dir = path.join(createTempDir(), "workspace");
    const draft = {
      project: {
        id: "p1",
        title: "旧作品",
        author: { id: "u1" },
        visibility: "public",
        publishedVersionId: null,
        entries: { worldbook: 2, regex: 2, start: 0 },
        coverUrl: null,
        projectType: "角色",
      },
      rowVersion: 7,
      workingVersionId: "v1",
      latestSubmission: { versionId: "v1", status: "superseded" },
    };
    let original = {
      entries: [
        { uid: 1, comment: "旧名", content: "a" },
        { uid: 2, comment: "删除", content: "b" },
      ],
    };
    const regex = {
      entries: {
        first: { id: "legacy", scriptName: "规则甲", findRegex: "a", replaceString: "a" },
        second: { id: "legacy", scriptName: "规则乙", findRegex: "b", replaceString: "b" },
      },
    };
    let failUpload = true;
    await withMockServer(
      (req) => {
        if (req.method === "GET" && req.url === "/api/v1/me/projects") return { json: { items: [draft] } };
        if (req.method === "GET" && req.url === "/api/v1/projects/p1/draft")
          return { json: { ...draft, latestSubmission: { version_id: "v1", status: "superseded" } } };
        if (req.method === "GET" && req.url.endsWith("/files/worldbook")) return { json: original };
        if (req.method === "GET" && req.url.endsWith("/files/regex")) return { json: regex };
        if (req.headers["if-match"] !== String(draft.rowVersion)) return { status: 412 };
        if (req.method === "POST" && req.url === "/api/v1/projects/p1/versions") {
          Object.assign(draft.project, JSON.parse(req.body));
          draft.workingVersionId = "v2";
          return { status: 201, json: { versionId: "v2", rowVersion: ++draft.rowVersion } };
        }
        if (req.method === "PUT" && req.url === "/api/v1/projects/p1/versions/v2/files/worldbook") {
          if (failUpload) {
            failUpload = false;
            return { status: 500 };
          }
          original = JSON.parse(req.body);
          draft.authorTokenEstimate = null;
          return { json: { kind: "worldbook", rowVersion: ++draft.rowVersion } };
        }
        if (req.method === "PATCH" && req.url === "/api/v1/projects/p1") {
          draft.authorTokenEstimate = JSON.parse(req.body).authorTokenEstimate;
          return { json: { versionId: "v2", rowVersion: ++draft.rowVersion } };
        }
        return { status: 500 };
      },
      async ({ baseUrl, requests }) => {
        const env = { WORKSHOP_BASE_URL: baseUrl, WORKSHOP_SUBMISSION_TOKEN: "cw_sub_test" };
        const run = async (args, overrides = env) => {
          const result = await runNodeScriptAsync(SUBMIT_SCRIPT, args, overrides);
          assert.equal(result.ok, true, result.stderr);
          return JSON.parse(result.stdout).data;
        };
        const projects = await run(["projects"]);
        assert.equal(projects.items[0].draftState, "fork");
        assert.equal(projects.items[0].title, "旧作品");
        await run(["pull", "p1", "--dir", dir, "--only", "metadata,worldbook,regex"]);
        const metaPath = path.join(dir, "metadata.json");
        const bookPath = path.join(dir, "worldbook.json");
        const metadata = JSON.parse(readFileSync(metaPath, "utf8"));
        const estimate = { schemaVersion: 1, entries: { "uid:3": { constant: { min: 10, max: 15 } } } };
        writeFileSync(metaPath, JSON.stringify({ ...metadata, summary: "新简介", authorTokenEstimate: estimate }));
        writeFileSync(
          bookPath,
          JSON.stringify({
            entries: [
              { uid: 1, comment: "新名", content: "a" },
              { uid: 3, comment: "新增", content: "c" },
            ],
          }),
        );
        const regexPath = path.join(dir, "regex.json");
        const reordered = structuredClone(regex);
        reordered.entries.second.scriptName = "规则乙新名称";
        writeFileSync(regexPath, JSON.stringify(reordered));
        const count = requests.length;
        const conflictPull = await runNodeScriptAsync(SUBMIT_SCRIPT, ["pull", "p1", "--dir", dir], env);
        assert.equal(conflictPull.ok, false);
        assert.equal(JSON.parse(readFileSync(metaPath, "utf8")).summary, "新简介");
        const diff = await run(["diff", "--dir", dir], { WORKSHOP_BASE_URL: "", WORKSHOP_SUBMISSION_TOKEN: "" });
        assert.equal(requests.length, count);
        assert.equal(diff.needsNewVersion, true);
        const book = diff.changes.find((change) => change.kind === "worldbook");
        assert.equal(book.modified[0].previousName, "旧名");
        assert.equal(book.modified[0].name, "新名");
        assert.equal(book.added[0].id, 3);
        assert.equal(book.deleted[0].id, 2);
        const rx = diff.changes.find((change) => change.kind === "regex");
        assert.deepEqual(rx.added, []);
        assert.deepEqual(rx.deleted, []);
        assert.deepEqual(rx.modified, [
          {
            id: "legacy",
            entryKey: "object:second",
            name: "规则乙新名称",
            previousName: "规则乙",
            fields: ["scriptName"],
          },
        ]);
        writeFileSync(regexPath, JSON.stringify(regex));
        const partial = await runNodeScriptAsync(SUBMIT_SCRIPT, ["save-draft", "--dir", dir], env);
        assert.equal(partial.ok, false);
        assert.equal(draft.rowVersion, 8);
        const saved = await run(["save-draft", "--dir", dir]);
        assert.deepEqual(saved.saved, ["worldbook", "metadata"]);
        assert.equal(saved.rowVersion, 10);
        assert.deepEqual(draft.authorTokenEstimate, estimate);
        assert.deepEqual(
          (await run(["diff", "--dir", dir], { WORKSHOP_BASE_URL: "", WORKSHOP_SUBMISSION_TOKEN: "" })).changes,
          [],
        );
        const writes = requests.filter((req) => req.method !== "GET");
        assert.deepEqual(
          writes.map((req) => [req.method, req.headers["if-match"]]),
          [
            ["POST", "7"],
            ["PUT", "8"],
            ["PUT", "8"],
            ["PATCH", "9"],
          ],
        );
        assert.deepEqual(JSON.parse(writes[0].body), { summary: "新简介" });
        assert.deepEqual(JSON.parse(writes[3].body), { authorTokenEstimate: estimate });

        // A webpage update after pull blocks every later write until the author
        // reconciles changes in a new directory.
        writeFileSync(metaPath, JSON.stringify({ ...metadata, summary: "再次本地修改" }));
        draft.rowVersion++;
        const rejected = await runNodeScriptAsync(SUBMIT_SCRIPT, ["save-draft", "--dir", dir], env);
        assert.equal(rejected.ok, false);
        assert.match(rejected.stderr, /服务端草稿已改变/);
        assert.equal(requests.filter((req) => req.method !== "GET").length, writes.length);
      },
    );
  });

  it("requires explicit --row-version on mutations without silently refetching draft and honors --idempotency-key", async () => {
    const dir = createTempDir();
    const payloadPath = path.join(dir, "payload.json");
    const wbPath = path.join(dir, "wb.json");
    writeFileSync(payloadPath, JSON.stringify({ title: "测试", projectType: "角色" }), "utf8");
    writeFileSync(wbPath, JSON.stringify({ entries: { 0: { uid: 0, comment: "a", content: "b" } } }), "utf8");

    await withMockServer(
      (req) => {
        if (req.method === "POST" && req.url === "/api/v1/projects") {
          return { status: 201, json: { project: { id: "p1" }, rowVersion: 1, workingVersionId: "v1" } };
        }
        if (req.method === "POST" && req.url === "/api/v1/projects/p1/versions/v1/submit") {
          return { status: 201, json: { submissionId: "s1", rowVersion: 8 } };
        }
        return { status: 500, json: { error: "unexpected_request" } };
      },
      async ({ baseUrl, requests }) => {
        const env = { WORKSHOP_BASE_URL: baseUrl, WORKSHOP_SUBMISSION_TOKEN: "cw_sub_test" };

        // Omitting --row-version fails locally without touching the server
        for (const cmdArgs of [
          ["submit", "p1", "v1"],
          ["upload", "p1", "v1", "worldbook", wbPath],
          ["patch-project", "p1", "--file", payloadPath],
          ["delete-entry", "p1", "v1", "worldbook", "0"],
          ["delete-gallery", "p1", "0"],
          ["withdraw", "p1", "s1"],
          ["create-version", "p1"],
        ]) {
          const res = await runNodeScriptAsync(SUBMIT_SCRIPT, cmdArgs, env);
          assert.equal(res.ok, false, `expected ${cmdArgs[0]} without --row-version to fail`);
          assert.match(res.stderr, /--row-version/);
        }
        assert.equal(requests.length, 0);

        // Passing --row-version 7 sends If-Match: 7 directly with zero GET /draft calls
        const submitRes = await runNodeScriptAsync(SUBMIT_SCRIPT, ["submit", "p1", "v1", "--row-version", "7"], env);
        assert.equal(submitRes.ok, true);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].method, "POST");
        assert.equal(requests[0].headers["if-match"], "7");

        // create-project honors explicit UUID v4 --idempotency-key identically across retries
        const fixedKey = "11111111-2222-4333-8444-555555555555";
        const create1 = await runNodeScriptAsync(
          SUBMIT_SCRIPT,
          ["create-project", "--file", payloadPath, "--idempotency-key", fixedKey],
          env,
        );
        const create2 = await runNodeScriptAsync(
          SUBMIT_SCRIPT,
          ["create-project", "--file", payloadPath, "--idempotency-key", fixedKey],
          env,
        );
        assert.equal(create1.ok, true);
        assert.equal(create2.ok, true);
        assert.equal(requests[1].headers["idempotency-key"], fixedKey);
        assert.equal(requests[2].headers["idempotency-key"], fixedKey);

        // Invalid --idempotency-key rejected locally
        const badKey = await runNodeScriptAsync(
          SUBMIT_SCRIPT,
          ["create-project", "--file", payloadPath, "--idempotency-key", "not-a-uuid"],
          env,
        );
        assert.equal(badKey.ok, false);
        assert.match(badKey.stderr, /UUID v4/);
      },
    );
  });

  it("rejects gallery kind on upload and spoofed GIF image magic bytes locally", () => {
    const dir = createTempDir();
    const fakePng = path.join(dir, "fake.png");
    writeFileSync(fakePng, Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary"));

    const galleryRes = runNodeScript(SUBMIT_SCRIPT, ["upload", "p1", "v1", "gallery", fakePng, "--row-version", "1"], {
      WORKSHOP_BASE_URL: "https://workshop.example",
      WORKSHOP_SUBMISSION_TOKEN: "cw_sub_test",
    });
    assert.equal(galleryRes.ok, false);
    assert.match(galleryRes.stderr, /upload-gallery/);

    const spoofRes = runNodeScript(SUBMIT_SCRIPT, ["upload", "p1", "v1", "cover", fakePng, "--row-version", "1"], {
      WORKSHOP_BASE_URL: "https://workshop.example",
      WORKSHOP_SUBMISSION_TOKEN: "cw_sub_test",
    });
    assert.equal(spoofRes.ok, false);
    assert.match(spoofRes.stderr, /GIF/);
  });
});
