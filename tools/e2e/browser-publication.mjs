import { assert, sleep, tokens } from "./harness.mjs";

const publicCatalogue = (response) => new URL(response.url()).pathname === "/api/v1/projects";

export async function markDraftPublic(page, editor) {
  await editor.getByRole("button", { name: "先设为公开", exact: true }).click();
  const [outcome] = await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith("/visibility") && response.request().method() === "PATCH",
    ),
    page.getByRole("button", { name: "确认公开", exact: true }).click(),
  ]);
  assert(outcome.ok(), `prepare public release ${outcome.status()}: ${await outcome.text()}`);
  await editor.getByRole("button", { name: "核对送审", exact: true }).waitFor();
}

export async function waitForPublicCard(api, query, id, visible) {
  const deadline = Date.now() + 10_000;
  do {
    const { response, body } = await api("/api/v1/projects" + query);
    if (response.ok && JSON.parse(body).items.some((item) => item.id === id) === visible) return;
    await sleep(250);
  } while (Date.now() < deadline);
  throw new Error("public catalogue has not reflected the visibility write");
}

export async function returnToPublicCatalogue(page, match = publicCatalogue) {
  const [catalogue, home] = await Promise.all([
    page.waitForResponse(match),
    page.waitForResponse((res) => new URL(res.url()).pathname === "/api/v1/home"),
    page.getByRole("button", { name: "浏览工坊", exact: true }).click(),
  ]);
  assert(catalogue.ok() && home.ok(), "Browse revalidates the current catalogue and home after a confirmed write");
}

export async function checkStaleVisibility({ page, editor, api, base, id }) {
  const root = `/api/v1/projects/${id}`;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const visibilityWrite = () =>
    page.waitForResponse((res) => res.url().endsWith(`${root}/visibility`) && res.request().method() === "PATCH");
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  const search = page.getByRole("searchbox", { name: "搜索" });
  const term = "E2E 开局骑士团";
  const match = (res) => {
    const url = new URL(res.url());
    return (
      publicCatalogue(res) &&
      url.searchParams.get("search") === term &&
      url.searchParams.get("sort") === "likes" &&
      url.searchParams.get("period") === "30d"
    );
  };
  await search.fill(term);
  await search.press("Enter");
  await page.getByRole("navigation", { name: "排序" }).getByRole("button", { name: "点赞" }).click();
  await Promise.all([
    page.waitForResponse(match),
    page.getByRole("combobox", { name: "统计周期" }).selectOption("30d"),
  ]);
  const card = page.locator(".card-title").filter({ hasText: term });
  await card.waitFor();
  const openEditor = async () => {
    await button("我的项目").click();
    await page.locator(".workspace-project-row").filter({ hasText: "E2E 开局骑士团" }).click();
  };
  await openEditor();
  await editor
    .getByRole("tab", { name: /^合集、记录与管理/ })
    .first()
    .click();
  const danger = editor.locator("summary", { hasText: "项目可见性与危险操作" });
  await danger.click();
  await button("设为仅自己可见").click();
  const [hidden] = await Promise.all([visibilityWrite(), button("确认隐藏").click()]);
  assert(hidden.ok(), "approved version can be hidden again");
  const publish = editor.getByRole("status").getByRole("button", { name: "公开展示", exact: true });
  await publish.waitFor();
  await editor.getByRole("button", { name: "返回我的项目", exact: true }).click();
  const query = new URLSearchParams({ search: term, sort: "likes", period: "30d" });
  await waitForPublicCard(api, "?" + query, id, false);
  await returnToPublicCatalogue(page, match);
  await page.getByText("没有符合条件的项目", { exact: true }).waitFor();
  assert((await card.count()) === 0, "the refreshed filtered catalogue excludes the hidden project");
  assert((await search.inputValue()) === term, "same search remains applied after hiding the only match");
  assert(
    (await page.getByRole("combobox", { name: "统计周期" }).inputValue()) === "30d",
    "retains the previous liked sort window",
  );
  await openEditor();
  await publish.click();

  const hiddenRowVersion = (await hidden.json()).rowVersion;
  // Hidden published projects must not allow creating new update revisions.
  const blockedDraft = await api(
    `${root}/versions`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(hiddenRowVersion) },
      body: JSON.stringify({ title: "E2E 开局骑士团" }),
    },
    tokens.author,
  );
  assert(blockedDraft.response.status === 409, "hidden published project blocks new working version");

  // Another author window archives the project while this confirmation is open.
  const changed = await api(
    `${root}/archive`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(hiddenRowVersion) },
      body: JSON.stringify({ archived: true }),
    },
    tokens.author,
  );
  assert(changed.response.status === 200, "another window archived the project");
  let writes = 0;
  page.on("request", (request) => {
    if (request.url().endsWith(`${root}/visibility`) && request.method() === "PATCH") writes++;
  });
  const [rejected] = await Promise.all([visibilityWrite(), button("确认公开").click()]);
  assert(rejected.status() === 412, "the stale confirmation must not publish");
  const alert = page.getByRole("dialog").getByRole("alert");
  await alert.waitFor();
  assert(await alert.evaluate((el) => el === document.activeElement), "the active modal focuses the conflict");
  assert(!(await button("确认公开").count()), "no stale retry is available");
  await button("刷新项目").click();
  await editor.getByText("作品已归档", { exact: true }).waitFor();
  assert(!(await publish.count()) && writes === 1, "refresh reevaluates the banner without a second write");
  const mine = await api("/api/v1/me/projects", {}, tokens.author);
  const entry = JSON.parse(mine.body).items.find((item) => item.project.id === id);
  assert(
    Boolean(entry.project.archivedAt) && entry.project.visibility === "private",
    "the project stays archived and private",
  );
}
