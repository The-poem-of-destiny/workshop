import assert from "node:assert/strict";
import test from "node:test";
import { loadClient } from "./load-client.mjs";

const { createManualAssociations } = await loadClient("manual-association");

function fixture() {
  const books = {
    A: [
      { uid: 1, name: "[工坊][DLC][其他][示例]同名", content: "同样的合成正文" },
      { uid: 2, name: "[工坊][DLC][其他][示例]同名", content: "同样的合成正文" },
      { uid: 3, name: "没有前缀的手工条目", content: "私人正文不能被列出" },
      { uid: 4, name: "仍由工坊管理", extra: { cw_project_id: "managed" }, content: "也不能被选择" },
    ],
    B: [{ uid: 2, name: "[工坊][DLC][其他][示例]同名", content: "同样的合成正文" }],
  };
  const regex = [
    { id: "personal-rule", script_name: "手动规则", replace_string: "合成规则原文" },
    { id: "creative_workshop:legacy:unknown", script_name: "旧版编号不明确", replace_string: "保护旧版" },
  ];
  const account = () => {
    const values = new Map();
    return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  };
  let storage = account();
  let uuid = 0;
  const reads = [];
  const host = {
    names: () => Object.keys(books),
    book: async (name) => {
      reads.push(name);
      return books[name];
    },
    character: () => "tester.png",
    bindings: () => ({ primary: "A", additional: [] }),
    records: () => ({}),
    regex: () => regex,
    uuid: () => `token-${++uuid}`,
    withInstallLock: async (fn) => fn(),
    updateBook: () => assert.fail("manual association must not write a book"),
    updateRegex: () => assert.fail("manual association must not write a character card"),
    saveRecords: () => assert.fail("manual association must not write the normal install registry"),
  };
  const service = () => createManualAssociations(host, () => ({ storage, key: "associations" }));
  const open = (service, projectId = "sample", scope = { kind: "worldbook", name: "A" }) =>
    service.find({ projectId, title: "示例", scope });
  return {
    books,
    regex,
    service,
    open,
    reads,
    switchAccount: () => {
      storage = account();
    },
  };
}

test("manually imported identical entries keep separate identities; restart and unlink never touch content", async () => {
  const h = fixture();
  const browser = h.service();
  const baseline = structuredClone(h.books);
  const page = await h.open(browser);
  assert.deepEqual(
    page.candidates.map((item) => item.locator),
    ["1", "2", "3"],
  );
  assert.deepEqual(h.reads, ["A"]);
  assert.equal(JSON.stringify(page).includes("私人正文"), false);
  const chosen = page.candidates.find((item) => item.locator === "2");
  const { association } = await browser.associate({ scanId: page.scanId, tokens: [chosen.token] });
  assert.equal(association.count, 1);
  const reopened = h.service();
  const after = await h.open(reopened);
  assert.deepEqual(
    after.candidates.filter((item) => item.selected).map((item) => item.locator),
    ["2"],
  );
  assert.equal(
    (await h.open(reopened, "other")).candidates.some((item) => item.locator === "2"),
    false,
  );
  await reopened.unlink(association.id);
  assert.deepEqual(reopened.list().associations, []);
  assert.deepEqual(h.books, baseline);
});

test("refuses changed snapshots, orphaned row handles, and account changes rather than redirecting selection", async () => {
  const h = fixture();
  const service = h.service();
  let page = await h.open(service);
  const request = () => ({ scanId: page.scanId, tokens: [page.candidates[0].token] });
  h.books.A[0].content = "复用原来编号的其他内容";
  await assert.rejects(service.associate(request()), /变化/);
  assert.deepEqual(service.list().associations, []);
  page = await h.open(service);
  await service.associate(request());
  h.books.A.splice(0, 1);
  page = await h.open(service);
  assert.equal(page.needsReview, 1);
  assert.deepEqual(page.selectedTokens, []);
  h.switchAccount();
  await assert.rejects(service.associate(request()), /账号/);
  assert.deepEqual(service.list().associations, []);
});

test("can keep a no-prefix manual regex, but never lists legacy ownership markers or sends rule bodies", async () => {
  const h = fixture();
  const service = h.service();
  h.regex.push(
    { id: "old-uuid", script_name: "规则 UUID 本身不含工坊前缀", replace_string: "从可信旧记录认出" },
    {
      id: "old",
      enabled: false,
      replace_string:
        "poem-workshop-regex-meta:v1\n" +
        JSON.stringify({
          schemaVersion: 1,
          projectId: "old",
          installedVersion: "1",
          entries: [{ regexId: "old-uuid", entryKey: "old-key" }],
        }),
    },
  );
  const scope = { kind: "regex", name: "tester.png" };
  const page = await h.open(service, "sample", scope);
  assert.deepEqual(
    page.candidates.map(({ locator }) => locator),
    ["personal-rule"],
  );
  assert.equal(JSON.stringify(page).includes("合成规则原文"), false);
  const { association } = await service.associate({ scanId: page.scanId, tokens: [page.candidates[0].token] });
  assert.equal(association.scope.kind, "regex");
  assert.equal(h.regex.length, 4);
});
