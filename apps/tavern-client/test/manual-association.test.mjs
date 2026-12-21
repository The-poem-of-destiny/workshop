import assert from "node:assert/strict";
import test from "node:test";
import { loadClient } from "./load-client.mjs";

const { createManualAssociations, manualAccountIdentity } = await loadClient(
  "manual-association",
  "manual-account-identity",
);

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
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        if (quotaFull) throw new Error("quota");
        values.set(key, value);
      },
    };
  };
  let storage = account();
  let permitted = true;
  let quotaFull = false;
  let authorize = null;
  let uuid = 0;
  const reads = [];
  const unreadable = new Set();
  const host = {
    names: () => Object.keys(books),
    book: async (name) => {
      reads.push(name);
      if (unreadable.has(name)) throw new Error("worldbook unreadable");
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
  const service = () =>
    createManualAssociations(host, async () => {
      await authorize?.();
      return permitted ? { storage, key: "associations" } : null;
    });
  const open = (service, projectId = "sample", scope = { kind: "worldbook", name: "A" }) =>
    service.find({ projectId, title: "示例", scope });
  return {
    books,
    regex,
    service,
    open,
    reads,
    unreadable,
    denyStorage: () => {
      permitted = false;
    },
    fillQuota: () => {
      quotaFull = true;
    },
    onAuthorization: (fn) => {
      authorize = fn;
    },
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
  assert.deepEqual((await reopened.list()).associations, []);
  assert.deepEqual(h.books, baseline);
});

test("refuses changed snapshots, orphaned row handles, and account changes rather than redirecting selection", async () => {
  const h = fixture();
  const service = h.service();
  let page = await h.open(service);
  const request = () => ({ scanId: page.scanId, tokens: [page.candidates[0].token] });
  h.books.A[0].content = "复用原来编号的其他内容";
  await assert.rejects(service.associate(request()), /变化/);
  assert.deepEqual((await service.list()).associations, []);
  page = await h.open(service);
  await service.associate(request());
  h.books.A.splice(0, 1);
  page = await h.open(service);
  assert.equal(page.needsReview, 1);
  assert.deepEqual(page.selectedTokens, []);
  h.switchAccount();
  await assert.rejects(service.associate(request()), /账号/);
  assert.deepEqual((await service.list()).associations, []);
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

test("an unbound legacy manifest excludes its plain UUID from manual regex choices and missing reads fail closed", async () => {
  const h = fixture();
  const service = h.service();
  const scope = { kind: "regex", name: "tester.png" };
  h.regex.push({ id: "claimed-elsewhere", script_name: "规则无归属前缀", replace_string: "已由一份旧清单认领" });
  const before = await h.open(service, "sample", scope);
  const item = before.candidates.find((candidate) => candidate.locator === "claimed-elsewhere");
  assert.ok(item, "the row is eligible without the legacy claim");
  h.books.B.push({
    uid: 5,
    enabled: false,
    content:
      "poem-workshop-character-regex-meta:v1\n" +
      JSON.stringify({
        schemaVersion: 1,
        characterAvatar: "tester.png",
        pending: [],
        projects: [
          {
            schemaVersion: 1,
            projectId: "old-mixed",
            installedVersion: "1",
            entries: [{ regexId: "claimed-elsewhere", entryKey: "key1" }],
          },
        ],
      }),
  });
  await assert.rejects(service.associate({ scanId: before.scanId, tokens: [item.token] }), /变化或已经关联/);
  assert.deepEqual(
    (await h.open(service, "sample", scope)).candidates.map((candidate) => candidate.locator),
    ["personal-rule"],
  );
  h.unreadable.add("B");
  await assert.rejects(h.open(service, "sample", scope), /未能完整核对/);
  // Reading a selected, unrelated worldbook does not gain a cross-book dependency.
  h.reads.length = 0;
  await h.open(service);
  assert.deepEqual(h.reads, ["A"]);
});

test("only the server-provided default account uses a stable reserved namespace", () => {
  const first = manualAccountIdentity({ handle: "default-user", created: 100 });
  const restarted = manualAccountIdentity({ handle: "default-user", created: 200 });
  assert.deepEqual(first, restarted);
  assert.notDeepEqual(
    manualAccountIdentity({ handle: "alice", created: 100 }),
    manualAccountIdentity({ handle: "alice", created: 200 }),
  );
  assert.notDeepEqual(
    manualAccountIdentity({ handle: "alice", created: 100 }),
    manualAccountIdentity({ handle: "bob", created: 100 }),
  );
  assert.equal(manualAccountIdentity({ name: "default-user", created: 100 }), null);
  assert.equal(manualAccountIdentity({ handle: "default-user" }), null);
});

test("two views of one persisted account don't overwrite stale associations", async () => {
  const h = fixture();
  const first = h.service();
  const second = h.service();
  const a = await h.open(first);
  const b = await h.open(second, "other");
  await first.associate({ scanId: a.scanId, tokens: [a.candidates[0].token] });
  await assert.rejects(second.associate({ scanId: b.scanId, tokens: [b.candidates[1].token] }), /变化/);
  const fresh = await h.open(second, "other");
  await second.associate({ scanId: fresh.scanId, tokens: [fresh.candidates[0].token] });
  const reopened = h.service();
  assert.deepEqual(
    (await reopened.list()).associations.map((item) => item.projectId),
    ["sample", "other"],
  );
});

test("failed account verification or browser quota never acknowledges a save", async () => {
  const h = fixture();
  const service = h.service();
  const page = await h.open(service);
  h.fillQuota();
  await assert.rejects(service.associate({ scanId: page.scanId, tokens: [page.candidates[0].token] }), /配额|存储/);
  assert.deepEqual((await service.list()).associations, []);
  h.denyStorage();
  await assert.rejects(service.list(), /账号|酒馆/);
});

test("switch or sign out at the write's second identity check leaves both namespaces unchanged", async () => {
  for (const action of ["switchAccount", "denyStorage"]) {
    const h = fixture();
    const service = h.service();
    const page = await h.open(service);
    let checks = 0;
    h.onAuthorization(() => {
      if (++checks === 2) h[action]();
    });
    await assert.rejects(service.associate({ scanId: page.scanId, tokens: [page.candidates[0].token] }), /账号|酒馆/);
  }
});

test("reusing a selected UID during the second account request invalidates the association", async () => {
  const h = fixture();
  const service = h.service();
  const page = await h.open(service);
  let checks = 0;
  h.onAuthorization(() => {
    if (++checks === 2) h.books.A[0] = { ...h.books.A[0], content: "同一个物理编号，现在已是另一条内容" };
  });
  await assert.rejects(service.associate({ scanId: page.scanId, tokens: [page.candidates[0].token] }), /条目已变化/);
  assert.deepEqual((await service.list()).associations, []);
});
