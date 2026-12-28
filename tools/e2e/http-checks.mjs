import { randomUUID } from "node:crypto";
import { acquisitionHeaders, assert, sleep, taxonomyTags, tokens } from "./harness.mjs";

async function createPendingProject(api, title, key) {
  const created = await api(
    "/api/v1/projects",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title,
        description: "manual review",
        projectType: "世界与事件",
        includedTypes: ["角色", "玩法机制"],
        tags: ["单次事件", "人类", "cbz"],
      }),
    },
    tokens.author,
  );
  assert(created.response.status === 201, `pending create ${created.response.status}: ${created.body}`);
  const project = JSON.parse(created.body);
  const worldbook = JSON.stringify({ entries: [{ uid: 1, key: [key], content: key }] });
  const upload = await api(
    `/api/v1/projects/${project.project.id}/versions/${project.workingVersionId}/files/worldbook`,
    {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(worldbook)),
        "if-match": String(project.rowVersion),
      },
      body: worldbook,
    },
    tokens.author,
  );
  assert(upload.response.status === 200, `pending upload ${upload.response.status}: ${upload.body}`);
  project.rowVersion = JSON.parse(upload.body).rowVersion;
  const visibility = await api(
    `/api/v1/projects/${project.project.id}/visibility`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(project.rowVersion) },
      body: JSON.stringify({ visibility: "public" }),
    },
    tokens.author,
  );
  assert(visibility.response.status === 200, `pending visibility ${visibility.response.status}: ${visibility.body}`);
  project.rowVersion = JSON.parse(visibility.body).rowVersion;
  const submit = await api(
    `/api/v1/projects/${project.project.id}/versions/${project.workingVersionId}/submit`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(project.rowVersion) },
      body: JSON.stringify({ gate: "missing", acknowledged: true }),
    },
    tokens.author,
  );
  assert(submit.response.status === 201, `pending submit ${submit.response.status}: ${submit.body}`);
  return project.project.id;
}

async function checkBasicEndpoints(ctx) {
  const { base, api, check } = ctx;

  await check("health", async () => {
    const { response, body } = await api("/api/v1/health");
    assert(response.status === 200 && JSON.parse(body).ok === true, "health failed");
  });

  await check("static UI", async () => {
    const response = await fetch(`${base}/`);
    const body = await response.text();
    assert(response.status === 200 && response.headers.get("content-type")?.includes("text/html"), "root is not HTML");
    assert(body.includes('id="root"'), "root missing mount");
    const navigation = { headers: { accept: "text/html,application/xhtml+xml" }, redirect: "manual" };
    for (const path of ["/projects/public-id", "/collections/sample?type=角色"]) {
      const entry = await fetch(base + path, navigation);
      assert(entry.status === 200 && (await entry.text()) === body, `page route serves the same application: ${path}`);
      assert(
        entry.headers.get("content-security-policy") === response.headers.get("content-security-policy"),
        "page CSP",
      );
    }
    for (const path of ["/projects/a.js", "/projects/a/b", "/other", "/assets/missing.js", "/api/v1/missing"]) {
      const missing = await fetch(base + path, navigation);
      assert(missing.status === 404, `unknown path must remain missing: ${path}`);
    }
    const route = base + "/projects/public-id";
    const head = await fetch(route, { ...navigation, method: "HEAD" });
    assert(head.status === 200 && !(await head.text()), "HEAD navigations return no body");
    for (const headers of [
      { accept: "application/json" },
      { accept: "*/*,text/html;q=0" },
      { accept: "text/html", "sec-fetch-dest": "iframe" },
    ]) {
      const nonDocument = await fetch(route, { headers });
      assert(nonDocument.status === 404, "a non-document request cannot fall back to HTML");
    }
    const write = await fetch(route, { ...navigation, method: "POST" });
    assert(write.status === 404, "page routes never handle writes");
    const assetPath = /src="(\/assets\/[^"]+\.js)"/.exec(body)?.[1];
    assert(assetPath, "hashed asset missing");
    const asset = await fetch(`${base}${assetPath}`);
    assert(asset.status === 200, "hashed asset status");
    assert(asset.headers.get("cache-control")?.includes("immutable"), "hashed asset immutable");
  });

  await check("public list", async () => {
    const first = await api("/api/v1/projects");
    assert(first.response.status === 200 && Array.isArray(JSON.parse(first.body).items), "list shape");
    const second = await api("/api/v1/projects");
    assert(second.response.status === 200, `list status: ${second.response.status}`);
    const cacheControl = second.response.headers.get("cache-control") ?? "";
    const maxAge = /^public, max-age=(\d+), stale-if-error=0$/.exec(cacheControl);
    assert(maxAge && Number(maxAge[1]) > 0 && Number(maxAge[1]) <= 60, `public list cache policy: ${cacheControl}`);
  });
}

async function checkPrimaryProjectLifecycle(ctx, state) {
  const { base, api, check } = ctx;

  const intent = randomUUID();
  const create = (title = "E2E Project") =>
    api(
      "/api/v1/projects",
      {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": intent },
        body: JSON.stringify({
          title,
          description: "e2e",
          coverPositionX: 0,
          coverPositionY: 100,
          coverZoom: 1.25,
          discordThreadUrl: "https://discord.com/channels/1417861565679669272/222222222222222222",
          projectType: "角色",
          includedTypes: ["世界与事件", "玩法机制"],
          tags: taxonomyTags,
        }),
      },
      tokens.author,
    );
  await check("author creates project", async () => {
    const [{ response, body }, retry] = await Promise.all([create(), create()]);
    assert(response.status === 201, `create ${response.status}: ${body}`);
    const project = JSON.parse(body);
    state.project = project;
    const other = JSON.parse(retry.body);
    assert(
      retry.response.status === 201 &&
        other.project.id === project.project.id &&
        other.workingVersionId === project.workingVersionId,
      "simultaneous retries must share the author draft and version",
    );
    assert((await create("Changed request")).response.status === 409, "same intent must not replace metadata");
    const mine = JSON.parse((await api("/api/v1/me/projects", {}, tokens.author)).body).items;
    assert(
      mine.filter((row) => row.project.title === "E2E Project").length === 1 &&
        !mine.some((row) => row.project.title === "Changed request"),
      "only original draft should exist",
    );
    assert(project.project.id && project.workingVersionId, "create shape");
    assert(project.project.projectType === "角色", "one required primary type is returned");
    assert(
      project.project.includedTypes.join("、") === "世界与事件、玩法机制",
      "included types stay separate from tags",
    );
    assert(project.project.tags.length === 20, "twenty ordinary tags are stored without classification slots");
    const afterCreate = await api("/api/v1/projects");
    assert(afterCreate.response.status === 200, `post-create list ${afterCreate.response.status}`);
  });

  await check("author uploads assets", async () => {
    const { project } = state;
    const worldbook = '{"entries":[{"uid":1,"key":["e2e"],"content":"hello"}]}';
    const wb = await api(
      `/api/v1/projects/${project.project.id}/versions/${project.workingVersionId}/files/worldbook`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(worldbook)),
          "if-match": String(project.rowVersion),
        },
        body: worldbook,
      },
      tokens.author,
    );
    assert(wb.response.status === 200, `worldbook ${wb.response.status}: ${wb.body}`);
    project.rowVersion = JSON.parse(wb.body).rowVersion;
    // Real 2x2 PNG encoded by FFmpeg (same bytes as packages/domain/src/image.test.ts).
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8ywACLGCSAQANEQED1LYyQAAAAABJRU5ErkJggg==",
      "base64",
    );
    const cover = await api(
      `/api/v1/projects/${project.project.id}/versions/${project.workingVersionId}/files/cover`,
      {
        method: "PUT",
        headers: {
          "content-type": "image/png",
          "content-length": String(png.length),
          "if-match": String(project.rowVersion),
        },
        body: png,
      },
      tokens.author,
    );
    assert(cover.response.status === 200, `cover ${cover.response.status}: ${cover.body}`);
    project.rowVersion = JSON.parse(cover.body).rowVersion;
  });

  await check("author publishes and acquires through authorized file URLs", async () => {
    const { project } = state;
    const visibility = await api(
      `/api/v1/projects/${project.project.id}/visibility`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(project.rowVersion) },
        body: JSON.stringify({ visibility: "public" }),
      },
      tokens.author,
    );
    assert(visibility.response.status === 200, `visibility ${visibility.response.status}: ${visibility.body}`);
    project.rowVersion = JSON.parse(visibility.body).rowVersion;
    const submit = await api(
      `/api/v1/projects/${project.project.id}/versions/${project.workingVersionId}/submit`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": String(project.rowVersion) },
        body: JSON.stringify({ gate: "warn", checkerRevision: "e2e", warningCount: 1, acknowledged: true }),
      },
      tokens.author,
    );
    assert(submit.response.status === 201, `submit ${submit.response.status}: ${submit.body}`);
    project.rowVersion = JSON.parse(submit.body).rowVersion;

    let detail;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      detail = await api(`/api/v1/projects/${project.project.id}`);
      if (detail.response.status === 200) break;
      await sleep(250);
    }
    assert(detail?.response.status === 200, `public detail ${detail?.response.status}: ${detail?.body}`);
    assert(JSON.parse(detail.body).id === project.project.id, "public id");
    const indexed = await api(`/api/v1/projects/${project.project.id}/entries`);
    assert(indexed.response.status === 200, `entry index ${indexed.response.status}: ${indexed.body}`);
    const index = JSON.parse(indexed.body);
    assert(
      index.versionId === project.workingVersionId &&
        index.entries.length === 1 &&
        index.entries[0].entryKey === "uid:1" &&
        !("contentHash" in index.entries[0]) &&
        index.entries[0].contentLength === 5 &&
        !("content" in index.entries[0]),
      "published index must match frozen content without returning bytes",
    );
    const acquisition = await api(
      `/api/v1/projects/${project.project.id}/acquisitions`,
      { method: "POST", headers: acquisitionHeaders() },
      tokens.author,
    );
    assert(acquisition.response.status === 201, `acquisition ${acquisition.response.status}: ${acquisition.body}`);
    const payload = JSON.parse(acquisition.body);
    assert(
      payload.release.versionId === project.workingVersionId && payload.downloads.length === 1,
      "acquisition payload shape",
    );
    const file = await api(payload.downloads[0].url, {}, tokens.author);
    assert(file.response.status === 200 && file.body.includes("hello"), "authorized bytes");
    const cover = await fetch(`${base}${JSON.parse(detail.body).coverUrl}`);
    assert(cover.status === 200 && cover.headers.get("content-type")?.includes("image/png"), "public cover");
  });
}

async function checkNotesAndRepublish(ctx, state) {
  const { api, check } = ctx;

  await check("member records a private explicit-version note before republishing", async () => {
    const { project } = state;
    const saved = await api(
      `/api/v1/me/experience-notes/${project.project.id}/versions/${project.workingVersionId}`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rating: 5, comment: "Private first-version experience" }),
      },
      tokens.member,
    );
    assert(saved.response.status === 204, `initial note ${saved.response.status}: ${saved.body}`);
  });

  await check("author creates a second published project and republishes successor", async () => {
    const { project } = state;
    const created = await api(
      "/api/v1/projects",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "E2E Sort",
          description: "ordering",
          projectType: "美化与优化",
          includedTypes: [],
          tags: ["兽族", "冒险者公会", "e2e-a"],
        }),
      },
      tokens.author,
    );
    assert(created.response.status === 201, `sort create ${created.response.status}: ${created.body}`);
    const second = JSON.parse(created.body);
    state.mixedProject = second.project;
    // The browser installs this published pair through the real acquisition API.
    for (const [kind, content] of [
      ["worldbook", { entries: [{ uid: 1, key: ["sort"], content: "sort body" }] }],
      ["regex", [{ scriptName: "Sort", findRegex: "sort", replaceString: "sorted" }]],
    ]) {
      const upload = await api(
        `/api/v1/projects/${second.project.id}/versions/${second.workingVersionId}/files/${kind}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json", "if-match": String(second.rowVersion) },
          body: JSON.stringify(content),
        },
        tokens.author,
      );
      assert(upload.response.status === 200, `sort ${kind} upload ${upload.response.status}: ${upload.body}`);
      second.rowVersion = JSON.parse(upload.body).rowVersion;
    }
    const visibility = await api(
      `/api/v1/projects/${second.project.id}/visibility`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(second.rowVersion) },
        body: JSON.stringify({ visibility: "public" }),
      },
      tokens.author,
    );
    assert(visibility.response.status === 200, `sort visibility ${visibility.response.status}: ${visibility.body}`);
    second.rowVersion = JSON.parse(visibility.body).rowVersion;
    const submit = await api(
      `/api/v1/projects/${second.project.id}/versions/${second.workingVersionId}/submit`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": String(second.rowVersion) },
        body: JSON.stringify({ gate: "pass" }),
      },
      tokens.author,
    );
    assert(submit.response.status === 201, `sort submit ${submit.response.status}: ${submit.body}`);
    let detail;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      detail = await api(`/api/v1/projects/${second.project.id}`);
      if (detail.response.status === 200) break;
      await sleep(250);
    }
    assert(detail?.response.status === 200, `sort public detail ${detail?.response.status}`);
    const draft = await api(`/api/v1/projects/${project.project.id}/draft`, {}, tokens.author);
    const rowVersion = JSON.parse(draft.body).rowVersion;
    const revision = await api(
      `/api/v1/projects/${project.project.id}/versions`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": String(rowVersion) },
        body: JSON.stringify({ title: "E2E Project" }),
      },
      tokens.author,
    );
    assert(revision.response.status === 201, `successor ${revision.response.status}: ${revision.body}`);
    const next = JSON.parse(revision.body);
    state.experienceVersionId = next.versionId;
    const patched = await api(
      `/api/v1/projects/${project.project.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(next.rowVersion) },
        body: JSON.stringify({ title: "E2E Project", description: "unified snapshot update" }),
      },
      tokens.author,
    );
    assert(patched.response.status === 200, `successor patch ${patched.response.status}: ${patched.body}`);
    const frozen = await api(
      `/api/v1/projects/${project.project.id}/versions/${next.versionId}/submit`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": String(JSON.parse(patched.body).rowVersion) },
        body: JSON.stringify({ gate: "pass" }),
      },
      tokens.author,
    );
    assert(frozen.response.status === 201, `metadata submit ${frozen.response.status}: ${frozen.body}`);
    let publishedSuccessor = false;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const mine = await api("/api/v1/me/projects", {}, tokens.author);
      assert(mine.response.status === 200, `author projects ${mine.response.status}`);
      const entry = JSON.parse(mine.body).items.find((item) => item.project.id === project.project.id);
      if (entry?.project.publishedVersionId === next.versionId) {
        publishedSuccessor = true;
        break;
      }
      await sleep(250);
    }
    assert(publishedSuccessor, "successor release auto-published");
  });
}

async function checkSubscriptionsAndManualSubmissions(ctx, state) {
  const { api, check } = ctx;

  await check("member acquires release and author subscribes", async () => {
    const { project } = state;
    const memberIssue = await api(
      `/api/v1/projects/${project.project.id}/acquisitions`,
      { method: "POST", headers: acquisitionHeaders() },
      tokens.member,
    );
    assert(
      memberIssue.response.status === 201,
      `member acquisition ${memberIssue.response.status}: ${memberIssue.body}`,
    );
    const memberUrl = JSON.parse(memberIssue.body).downloads[0].url;
    const memberFile = await api(memberUrl, {}, tokens.member);
    assert(memberFile.response.status === 200 && memberFile.body.includes("hello"), "member authorized download");
    const subscribed = await api(`/api/v1/me/subscriptions/${project.project.id}`, { method: "PUT" }, tokens.author);
    assert(subscribed.response.status === 204, `subscribe ${subscribed.response.status}: ${subscribed.body}`);
    const list = await api("/api/v1/me/subscriptions", {}, tokens.author);
    assert(
      list.response.status === 200 && JSON.parse(list.body).items.some((item) => item.id === project.project.id),
      "subscription list",
    );
  });

  await check("author submits without client checker", async () => {
    const { project } = state;
    state.pendingId = await createPendingProject(api, "E2E Pending", "pending");
    state.approveProjectId = await createPendingProject(api, "E2E Approve", "approve");
    const withdrawnId = await createPendingProject(api, "E2E Withdrawn", "withdrawn");
    let withdrawnEntry;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const mine = await api("/api/v1/me/projects", {}, tokens.author);
      assert(mine.response.status === 200, `withdraw project list ${mine.response.status}`);
      withdrawnEntry = JSON.parse(mine.body).items.find((item) => item.project.id === withdrawnId);
      if (withdrawnEntry?.latestSubmission?.status === "pending") break;
      await sleep(250);
    }
    assert(
      withdrawnEntry?.latestSubmission?.status === "pending",
      "manual submission reaches withdrawable pending state",
    );
    const withdrawal = await api(
      `/api/v1/projects/${withdrawnId}/submissions/${withdrawnEntry.latestSubmission.id}/withdraw`,
      { method: "POST", headers: { "if-match": String(withdrawnEntry.rowVersion) } },
      tokens.author,
    );
    assert(withdrawal.response.status === 200, `withdraw ${withdrawal.response.status}: ${withdrawal.body}`);
    const withdrawn = JSON.parse(withdrawal.body);
    assert(withdrawn.status === "superseded" && withdrawn.withdrawnAt, "withdrawal is explicit and timestamped");
    const history = await api(`/api/v1/me/projects/${withdrawnId}/submissions`, {}, tokens.author);
    assert(
      history.response.status === 200 &&
        JSON.parse(history.body).items.some(
          (item) => item.id === withdrawn.submissionId && item.withdrawnAt && item.status === "superseded",
        ),
      "withdrawn frozen submission remains in author history",
    );
    const unpublished = await api(`/api/v1/projects/${withdrawnId}`);
    assert(unpublished.response.status === 404, "withdrawn submission does not become public");
    let refreshed;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      refreshed = await api(`/api/v1/projects/${project.project.id}`);
      if (refreshed.response.status === 200) {
        const snapshot = JSON.parse(refreshed.body);
        if (snapshot.description === "unified snapshot update" && snapshot.counts.downloads === 1) break;
      }
      await sleep(250);
    }
    assert(
      refreshed?.response.status === 200 &&
        JSON.parse(refreshed.body).description === "unified snapshot update" &&
        JSON.parse(refreshed.body).counts.downloads === 1,
      "public detail reflects successor metadata and member download after cache expiry",
    );
  });
}

export async function runHttpChecks(ctx) {
  const state = {
    project: null,
    mixedProject: null,
    experienceVersionId: "",
    pendingId: "",
    approveProjectId: "",
  };
  await checkBasicEndpoints(ctx);
  await checkPrimaryProjectLifecycle(ctx, state);
  await checkNotesAndRepublish(ctx, state);
  await checkSubscriptionsAndManualSubmissions(ctx, state);
  return state;
}
