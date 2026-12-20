import { ChevronRight, Link2, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail, subscribeSessionChange } from "../../api";
import { Badge } from "../../components/ui/badge";
import { DETAIL_SECTION_CLASS, DETAIL_SUBTLE_BTN_CLASS } from "./detailStyles";
import type { PreviewLinkEntry, ProjectExternalLinksSummary } from "./projectExternalLinks";
import { type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

const SOURCE_LABELS: Record<string, string> = {
  description: "作品介绍",
  requirements: "依赖说明",
  discordThreadUrl: "社区讨论帖",
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
  charInfoMedia: "角色立绘",
  ejs: "脚本",
};

interface ScanState {
  key: string;
  summary: ProjectExternalLinksSummary | null;
  error: string | null;
}

export function ProjectExternalLinks({ detail, loggedIn }: { detail: ProjectDetail; loggedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [scan, setScan] = useState<ScanState | null>(null);
  const session = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const requestKey = `${detail.id}:${detail.publishedVersionId ?? ""}:${session}:${loggedIn ? "in" : "out"}:${attempt}`;
  const activeKeyRef = useRef(requestKey);
  activeKeyRef.current = requestKey;

  const contentKinds = useMemo<PreviewKind[]>(() => {
    const kinds: PreviewKind[] = [];
    if (detail.entries.worldbook > 0) kinds.push("worldbook");
    if (detail.entries.regex > 0) kinds.push("regex");
    if (detail.entries.start > 0) kinds.push("start");
    return kinds;
  }, [detail.entries.regex, detail.entries.start, detail.entries.worldbook]);

  const currentScan = scan?.key === requestKey ? scan : null;
  const loading = open && !currentScan;

  useEffect(() => {
    if (!open || currentScan) return;
    let cancelled = false;
    const expectedKey = requestKey;

    async function runScan(): Promise<void> {
      const [{ buildProjectExternalLinksSummary }, contentResult] = await Promise.all([
        import("./projectExternalLinks"),
        loggedIn && contentKinds.length > 0
          ? Promise.all(
              contentKinds.map(async (kind) => {
                const preview = await api.projectPreview(detail.id, kind);
                if (detail.publishedVersionId && preview.versionId !== detail.publishedVersionId) {
                  throw new Error(VERSION_DRIFT_ERROR);
                }
                return {
                  kind,
                  versionId: preview.versionId,
                  entries: preview.entries as PreviewLinkEntry[],
                };
              }),
            )
              .then((items) => {
                const versionIds = new Set(items.map((item) => item.versionId).filter(Boolean));
                if (versionIds.size > 1) throw new Error(VERSION_DRIFT_ERROR);
                return { items, error: null as string | null };
              })
              .catch((reason: unknown) => ({ items: null, error: formatUserError(reason) }))
          : Promise.resolve({
              items: [] as Array<{ kind: PreviewKind; versionId: string; entries: PreviewLinkEntry[] }>,
              error: null,
            }),
      ]);
      if (cancelled || activeKeyRef.current !== expectedKey) return;

      let worldbookEntries: PreviewLinkEntry[] | undefined;
      let regexEntries: PreviewLinkEntry[] | undefined;
      let startEntries: PreviewLinkEntry[] | undefined;
      for (const item of contentResult.items ?? []) {
        if (item.kind === "worldbook") worldbookEntries = item.entries;
        else if (item.kind === "regex") regexEntries = item.entries;
        else if (item.kind === "start") startEntries = item.entries;
      }

      const summary = buildProjectExternalLinksSummary({
        description: detail.description,
        requirements: detail.requirements,
        discordThreadUrl: detail.discordThreadUrl,
        worldbookEntries,
        regexEntries,
        startEntries,
      });
      setScan({ key: expectedKey, summary, error: contentResult.error });
    }

    void runScan().catch((reason: unknown) => {
      if (cancelled || activeKeyRef.current !== expectedKey) return;
      setScan({ key: expectedKey, summary: null, error: formatUserError(reason) });
    });

    return () => {
      cancelled = true;
    };
  }, [
    open,
    currentScan,
    requestKey,
    loggedIn,
    contentKinds,
    detail.id,
    detail.publishedVersionId,
    detail.description,
    detail.requirements,
    detail.discordThreadUrl,
  ]);

  const summary = currentScan?.summary ?? null;

  return (
    <details
      data-testid="project-external-links"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={`${DETAIL_SECTION_CLASS} group`}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <ChevronRight
            className="h-4 w-4 shrink-0 text-dim transition-transform group-open:rotate-90"
            aria-hidden="true"
          />
          <Link2 className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <h3 className="m-0 text-base font-semibold text-ink">外部链接</h3>
          {summary && !loading ? (
            <Badge tone="neutral" size="pill">
              {summary.totalLinks > 0 ? `${summary.hostGroups.length} 个域名 · ${summary.totalLinks} 条` : "无外链"}
            </Badge>
          ) : null}
        </div>
        <span className="shrink-0 text-xs text-muted">{open ? "点击收起" : "默认收起 · 点击查看"}</span>
      </summary>

      {open ? (
        <div className="mt-1 grid gap-3 border-t border-border pt-3">
          <p className="m-0 text-compact leading-normal text-muted">
            汇总本作品在介绍、依赖说明及内容文件中引用到的外部域名与地址，方便判断外部图床或跳转来源。
          </p>

          {!loggedIn && contentKinds.length > 0 ? (
            <p className="m-0 rounded-md border border-border bg-surface px-3 py-2 text-xs text-muted">
              当前仅扫描作品介绍与公开说明；登录后展开可一并扫描世界书 / 正则 / 开局设定中的外部链接。
            </p>
          ) : null}

          {loading ? (
            <p className="m-0 text-compact text-muted" role="status">
              正在读取作品内容并汇总外部链接…
            </p>
          ) : null}

          {currentScan?.error ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
              <span>读取内容文件失败（下方仅展示介绍中的链接）：{currentScan.error}</span>
              <button
                type="button"
                className={DETAIL_SUBTLE_BTN_CLASS}
                onClick={() => setAttempt((value) => value + 1)}
              >
                <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重试
              </button>
            </div>
          ) : null}

          {summary && !loading ? (
            summary.hostGroups.length === 0 ? (
              <p className="m-0 text-compact text-muted">未检测到外部链接。</p>
            ) : (
              <div className="grid gap-2.5">
                {summary.hostGroups.map((group) => (
                  <div
                    key={group.hostname}
                    className="grid gap-2 rounded-lg border border-border bg-surface px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <strong className="font-mono text-compact text-ink">{group.hostname}</strong>
                      <Badge tone="neutral" size="pill">
                        {group.links.length} 条
                      </Badge>
                      {group.trustedOnly ? (
                        <Badge tone="worldbook" size="pill">
                          可信媒体来源
                        </Badge>
                      ) : null}
                    </div>
                    <ul className="m-0 grid list-none gap-1.5 p-0">
                      {group.links.map((link) => (
                        <li
                          key={link.url}
                          className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/60 pt-1.5 text-xs first:border-t-0 first:pt-0"
                        >
                          <a
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="break-all font-mono text-accent-strong underline-offset-2 hover:underline"
                          >
                            {link.url}
                          </a>
                          <div className="flex flex-wrap items-center gap-1">
                            {link.sources.map((src) => (
                              <Badge key={src} tone="muted" size="xs">
                                {SOURCE_LABELS[src] ?? src}
                              </Badge>
                            ))}
                            {link.trusted ? (
                              <Badge tone="worldbook" size="xs">
                                可信
                              </Badge>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
