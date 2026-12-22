import type {
  ManualAssociation,
  ManualCandidate,
  ManualCandidatePage,
  ManualContentScope,
} from "@workshop/contracts/install";
import { cloneValue, hasOwn } from "@workshop/domain";
import { capture, hasCharacterRegexFailure, manualRegexClaims } from "./install-discovery.js";
import { bookRowDisplayName, regexRowDisplayName } from "./install-discovery-helpers.js";
import {
  type InstallHost,
  identity,
  isRow,
  MANIFEST,
  REGEX_RECORD,
  type Row,
  regexIdentity,
  stable,
} from "./install-model.js";
import { ruleIdentity } from "./regex-identity.js";
import { isIndex, readIndex } from "./workshop-yaml.js";

type StorageKey = { storage: Pick<Storage, "getItem" | "setItem">; key: string };
type LinkRow = { locator: string; digest: string };
type Link = Omit<ManualAssociation, "count"> & { rows: LinkRow[] };
type Candidate = { public: Omit<ManualCandidate, "suggested" | "selected">; row: Row };
type Source = InstallHost;
type Target = { projectId: string; title: string; scope: ManualContentScope };
type Scan = Target & {
  id: string;
  storage: StorageKey;
  raw: string | null;
  candidates: Candidate[];
  expires: number;
};
const PAGE_SIZE = 40;
const MAX_ITEMS = 200;
const MAX_LINKS = 60;
const MAX_STORE_SIZE = 512_000;
const MAX_SOURCE_ROWS = 12_000;
const TTL_MS = 5 * 60_000;
const extraWorkshopClaims = (row: Row) =>
  [row.extensions, row.extra].some(
    (value) => isRow(value) && ["cw_project_id", "cw_instance_id", "cw_entry_key"].some((name) => hasOwn(value, name)),
  );

function boundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\p{Cc}\p{Cf}]/u.test(value);
}
function label(value: string) {
  return (
    Array.from(value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim())
      .slice(0, 100)
      .join("") || "未命名作品"
  );
}
function contentScope(value: unknown): value is ManualContentScope {
  return isRow(value) && (value.kind === "worldbook" || value.kind === "regex") && boundedText(value.name, 256);
}
const sameScope = (a: ManualContentScope, b: ManualContentScope) => a.kind === b.kind && a.name === b.name;
const sameStore = (a: StorageKey, b: StorageKey | null) => a.storage === b?.storage && a.key === b.key;

function read(store: StorageKey): { raw: string | null; links: Link[] } {
  const raw = store.storage.getItem(store.key);
  if (raw === null) return { raw, links: [] };
  const invalid = () => new Error("本机的手动关联记录无法读取，请勿覆盖旧记录。");
  if (raw.length > MAX_STORE_SIZE) throw invalid();
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw invalid();
  }
  if (!isRow(decoded) || decoded.version !== 1 || !Array.isArray(decoded.links) || decoded.links.length > MAX_LINKS)
    throw invalid();
  const linkIds = new Set<string>();
  for (const link of decoded.links) {
    if (
      !isRow(link) ||
      !boundedText(link.id, 64) ||
      linkIds.has(link.id) ||
      !boundedText(link.projectId, 128) ||
      !boundedText(link.title, 220) ||
      !contentScope(link.scope) ||
      !Array.isArray(link.rows) ||
      !link.rows.length ||
      link.rows.length > MAX_ITEMS
    )
      throw invalid();
    linkIds.add(link.id);
    const rows = new Set<string>();
    for (const row of link.rows) {
      if (
        !isRow(row) ||
        !boundedText(row.locator, 180) ||
        rows.has(row.locator) ||
        typeof row.digest !== "string" ||
        !/^[0-9a-f]{64}$/.test(row.digest)
      )
        throw invalid();
      rows.add(row.locator);
    }
  }
  return { raw, links: decoded.links as Link[] };
}

async function fingerprint(row: Row) {
  // Only chosen rows are digested. No body is persisted or sent to the frame.
  const value = new TextEncoder().encode(stable(row));
  const digest = await crypto.subtle.digest("SHA-256", value);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function groups(name: string, scope: ManualContentScope) {
  return scope.kind === "worldbook"
    ? /^\[(?:工坊|WS)\]\[DLC\]\[[^\]]+\]\[([^\]]+)\]/i.exec(name)?.[1]
    : /^\[(?:工坊|WS)\]\[([^\]]+)\]/i.exec(name)?.[1];
}
const normalize = (input: string) => input.normalize("NFKC").toLowerCase().trim();

function describe(link: Link): ManualAssociation {
  return { id: link.id, projectId: link.projectId, title: link.title, scope: link.scope, count: link.rows.length };
}
function workshopBookMarker(value: Row) {
  const body = String(value.content ?? "");
  // Bad/broken markers also stay out of the manual list. A label prefix alone is not a marker.
  return (
    isIndex(value) ||
    body.startsWith(MANIFEST) ||
    /workshop_(?:index|entry)\s*:|poem-workshop-meta:/.test(body) ||
    extraWorkshopClaims(value) ||
    Boolean(identity(value))
  );
}

export function createManualAssociations(
  host: Source,
  getStorage: () => StorageKey | null | Promise<StorageKey | null>,
  now = Date.now,
) {
  let scan: Scan | null = null;
  let generation = 0;

  async function storage() {
    const result = await Promise.resolve()
      .then(getStorage)
      .catch(() => null);
    if (!result || !host.withInstallLock || !globalThis.crypto?.subtle)
      throw new Error("当前酒馆无法核对并保存手动关联。");
    return result;
  }

  async function readBook(name: string) {
    if (!host.names().includes(name)) throw new Error("所选世界书已不存在，请重新选择。");
    const rows = await host.book(name);
    // A damaged index cannot prove that unmarked rows are free to associate.
    readIndex(rows);
    const blocked = new Set<string>();
    for (const record of Object.values(host.records())) {
      if (record.instance?.location.worldbook !== name) continue;
      for (const row of record.baseline?.book ?? []) if (Number.isSafeInteger(row.uid)) blocked.add(String(row.uid));
    }
    return { rows, blocked };
  }
  async function readRegex(avatar: string) {
    if (host.character() !== avatar) throw new Error("当前角色卡已变更，请重新选择。");
    // Older installations can keep their UUID-to-rule manifest in an unbound
    // worldbook. Without evidence from every readable book, plain UUIDs are not
    // safely classifiable. This only runs for explicit current-card lookup.
    const snapshot = await capture({
      ...host,
      book: async (name) => (await host.book(name)).filter((row) => String(row.content ?? "").startsWith(MANIFEST)),
      globalRegexIds: undefined,
      packs: undefined,
      regexRewriteWarning: undefined,
    });
    if (
      hasCharacterRegexFailure(snapshot) ||
      snapshot.names.some((name) => !snapshot.books.has(name)) ||
      stable(snapshot.names) !== stable([...host.names()].sort())
    )
      throw new Error("角色正则或世界书里的旧安装记录未能完整核对。");
    const blocked = manualRegexClaims(snapshot);
    for (const record of Object.values(snapshot.records)) {
      if (record.instance?.location.character !== avatar) continue;
      for (const id of Object.keys(record.regexRuleKeys ?? {})) blocked.add(id);
    }
    return { rows: snapshot.regex, blocked };
  }

  async function source(scope: ManualContentScope): Promise<Candidate[]> {
    const { rows, blocked } = await (scope.kind === "worldbook" ? readBook(scope.name) : readRegex(scope.name));
    if (!Array.isArray(rows) || rows.length > MAX_SOURCE_ROWS) throw new Error("目标内的内容太多，无法完整核对。");
    const byLocator = new Map<string, number>();
    const locators = rows.map((row) => {
      const locator =
        scope.kind === "worldbook"
          ? Number.isSafeInteger(row.uid) && Number(row.uid) >= 0
            ? String(row.uid)
            : null
          : boundedText(row.id, 180)
            ? row.id
            : null;
      if (locator !== null) byLocator.set(locator, (byLocator.get(locator) ?? 0) + 1);
      return locator;
    });
    return rows.flatMap((row, index) => {
      const locator = locators[index];
      if (!locator || byLocator.get(locator) !== 1 || blocked.has(locator)) return [];
      try {
        if (
          scope.kind === "worldbook"
            ? workshopBookMarker(row)
            : extraWorkshopClaims(row) ||
              String(row.replace_string ?? "").startsWith(REGEX_RECORD) ||
              ruleIdentity(row.id, scope.name) ||
              regexIdentity(row)
        )
          return [];
      } catch {
        // A malformed ownership marker doesn't turn into an unclaimed row.
        return [];
      }
      const name = scope.kind === "worldbook" ? bookRowDisplayName(row, index + 1) : regexRowDisplayName(row);
      const group = groups(
        String(scope.kind === "worldbook" ? (row.name ?? row.comment ?? "") : (row.script_name ?? "")),
        scope,
      );
      return [
        {
          row: cloneValue(row),
          public: { token: String(index + 1), locator, label: name, ...(group ? { group: label(group) } : {}) },
        },
      ];
    });
  }

  function checked(id: unknown) {
    const current = scan;
    if (!current || current.id !== id || current.expires <= now())
      throw new Error("此处的内容或酒馆账号已变更，请重新查找。");
    return current;
  }

  async function page(current: Scan, query: string, offset: number): Promise<ManualCandidatePage> {
    const { raw, links } = read(current.storage);
    if (raw !== current.raw) throw new Error("关联记录已变化，请重新查找。");
    const link = links.find((item) => sameScope(item.scope, current.scope) && item.projectId === current.projectId);
    const byLocator = new Map(current.candidates.map((item) => [item.public.locator, item]));
    const selected = new Set<string>();
    if (link) {
      for (const item of link.rows) {
        const candidate = byLocator.get(item.locator);
        if (candidate && item.digest === (await fingerprint(candidate.row))) selected.add(candidate.public.token);
      }
    }
    if (!sameStore(current.storage, await storage())) throw new Error("酒馆账号已更换，请重新查找。");
    checked(current.id);
    const elsewhere = new Set(
      links
        .filter((item) => item.id !== link?.id && sameScope(item.scope, current.scope))
        .flatMap((item) => item.rows.map((row) => row.locator)),
    );
    const text = normalize(query);
    const title = normalize(current.title);
    const matching = current.candidates
      .filter((item) => !elsewhere.has(item.public.locator))
      .map(({ public: item }) => ({
        ...item,
        suggested: !!item.group && normalize(item.group) === title,
        selected: selected.has(item.token),
      }))
      .filter((item) => !text || normalize(`${item.group ?? ""} ${item.label} ${item.locator}`).includes(text))
      .sort((a, b) => Number(b.selected) - Number(a.selected) || Number(b.suggested) - Number(a.suggested));
    return {
      scanId: current.id,
      candidates: matching.slice(offset, offset + PAGE_SIZE),
      total: matching.length,
      offset,
      association: link ? describe(link) : null,
      needsReview: link ? link.rows.length - selected.size : 0,
      selectedTokens: [...selected],
    };
  }

  async function find(input: unknown) {
    if (
      !isRow(input) ||
      (input.query !== undefined && typeof input.query !== "string") ||
      (typeof input.query === "string" && input.query.length > 100)
    )
      throw new Error("请检查查找条件。");
    const offset = input.offset ?? 0;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > MAX_SOURCE_ROWS)
      throw new Error("页码无效。");
    const query = typeof input.query === "string" ? input.query : "";
    if (input.scanId !== undefined) return page(checked(input.scanId), query, offset);
    if (!boundedText(input.projectId, 128) || !boundedText(input.title, 220) || !contentScope(input.scope))
      throw new Error("请选择作品和一个本地位置。");
    const token = ++generation;
    const target = { projectId: input.projectId, title: label(input.title), scope: input.scope };
    const store = await storage();
    const { raw } = read(store);
    const candidates = await source(target.scope);
    if (token !== generation) throw new Error("位置或账号已改变，请重新查找。");
    scan = { ...target, storage: store, raw, candidates, id: host.uuid(), expires: now() + TTL_MS };
    return page(scan, query, offset);
  }

  async function list() {
    return { associations: read(await storage()).links.map(describe) };
  }

  function save(store: StorageKey, raw: string | null, links: Link[]) {
    if (store.storage.getItem(store.key) !== raw) throw new Error("关联记录发生变化，请重新查找。");
    const value = JSON.stringify({ version: 1, links });
    if (links.length > MAX_LINKS || value.length > MAX_STORE_SIZE)
      throw new Error("手动关联记录已满，请先解除不用的关联。");
    try {
      store.storage.setItem(store.key, value);
    } catch {
      throw new Error("无法写入浏览器关联存储，可能已超出可用配额；请先重新打开核对。");
    }
    if (store.storage.getItem(store.key) !== value) throw new Error("无法确认关联记录已保存；请重新打开后核对。");
  }

  async function prepareLinkRows(candidates: Candidate[], tokens: string[], elsewhere: Set<string>, previous?: Link) {
    const currentTargets = new Map(candidates.map((item) => [item.public.token, item]));
    const expected = new Map<string, string>();
    const chosen: LinkRow[] = [];
    for (const token of tokens) {
      const candidate = currentTargets.get(token);
      if (!candidate || elsewhere.has(candidate.public.locator))
        throw new Error("选中的条目已变化或已经关联，请重新查找。");
      expected.set(candidate.public.locator, stable(candidate.row));
      chosen.push({ locator: candidate.public.locator, digest: await fingerprint(candidate.row) });
    }
    const previousRows = new Map(candidates.map((item) => [item.public.locator, item]));
    const previouslyMatched = new Map<string, string>();
    for (const item of previous?.rows ?? []) {
      const candidate = previousRows.get(item.locator);
      if (candidate && (await fingerprint(candidate.row)) === item.digest)
        previouslyMatched.set(item.locator, stable(candidate.row));
    }
    return { chosen, expected, previouslyMatched };
  }

  function finishLinkRows(
    { chosen, expected, previouslyMatched }: Awaited<ReturnType<typeof prepareLinkRows>>,
    latest: ReadonlyMap<string, Row>,
    previous?: Link,
  ) {
    for (const [locator, content] of expected) {
      const row = latest.get(locator);
      if (!row || stable(row) !== content) throw new Error("选中的条目已变化或已经关联，请重新查找。");
    }
    // A new association must not silently drop previously stale selections.
    for (const item of previous?.rows ?? []) {
      if (expected.has(item.locator)) continue;
      const row = latest.get(item.locator);
      if (!row || stable(row) !== previouslyMatched.get(item.locator)) chosen.push(item);
    }
    if (chosen.length > MAX_ITEMS) throw new Error("关联条目过多，请解除旧关联后再选择。");
    return chosen;
  }

  async function associate(input: unknown) {
    if (
      !isRow(input) ||
      !Array.isArray(input.tokens) ||
      !input.tokens.length ||
      input.tokens.length > MAX_ITEMS ||
      !input.tokens.every((token) => typeof token === "string") ||
      new Set(input.tokens).size !== input.tokens.length
    )
      throw new Error("请选择要保留原样并关联的具体条目。");
    const tokens = input.tokens as string[];
    const scanId = input.scanId;
    if (!host.withInstallLock) throw new Error("当前酒馆无法保护关联记录。");
    return host.withInstallLock(async () => {
      const current = checked(scanId);
      if (!sameStore(current.storage, await storage())) throw new Error("酒馆账号已更换，请重新查找。");
      checked(scanId);
      const { raw, links } = read(current.storage);
      if (raw !== current.raw) throw new Error("关联记录已变化，请重新查找。");
      const previous = links.find(
        (item) => sameScope(item.scope, current.scope) && item.projectId === current.projectId,
      );
      const elsewhere = new Set(
        links
          .filter((item) => item !== previous && sameScope(item.scope, current.scope))
          .flatMap((item) => item.rows.map((row) => row.locator)),
      );
      const choice = await prepareLinkRows(current.candidates, tokens, elsewhere, previous);
      // Revalidate the account after digest work, then read the actual rows.
      // No async work after the final row comparison and before the local write.
      // The verified browser-account key is fixed; host edits/auth have no joint CAS.
      if (!sameStore(current.storage, await storage())) throw new Error("酒馆账号已更换，请重新查找。");
      checked(scanId);
      const latest = new Map((await source(current.scope)).map((item) => [item.public.locator, item.row]));
      checked(scanId);
      const chosen = finishLinkRows(choice, latest, previous);
      if (current.scope.kind === "regex" && current.scope.name !== host.character())
        throw new Error("当前角色卡已更换。");
      const next: Link = {
        id: previous?.id ?? host.uuid(),
        projectId: current.projectId,
        title: current.title,
        scope: current.scope,
        rows: chosen,
      };
      save(current.storage, raw, [...links.filter((item) => item !== previous), next]);
      reset();
      return { association: describe(next) };
    });
  }

  async function unlink(id: unknown) {
    if (!boundedText(id, 64) || !host.withInstallLock) throw new Error("未找到有效的手动关联。");
    const store = await storage();
    return host.withInstallLock(async () => {
      if (!sameStore(store, await storage())) throw new Error("酒馆账号已更换。");
      const { raw, links } = read(store);
      if (links.some((item) => item.id === id))
        save(
          store,
          raw,
          links.filter((item) => item.id !== id),
        );
      reset();
      return { removed: true };
    });
  }
  function reset() {
    ++generation;
    scan = null;
  }
  return { find, list, associate, unlink, reset };
}
