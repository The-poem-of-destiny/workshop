import type { AuthorTokenEstimateContract, EntryAuthorTokenEstimateContract } from "@workshop/contracts";
import {
  type EntryTokenEstimate,
  estimateWorldbookEntryTokens,
  formatWorldbookEntryName,
  type ProjectType,
} from "@workshop/domain";
import { ArrowLeft, BookOpen, Code2, Compass, Layers, Maximize2, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, formatUserError, type ProjectPreview, type ProjectPreviewKind, type ProjectSummary } from "../../api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { BehaviorConfiguration } from "./BehaviorConfiguration";
import { EjsHighlightedContent } from "./EjsHighlightedContent";
import {
  normalizeWorldbookPositionKey,
  WORLDBOOK_POSITION_GROUPS,
  type WorldbookPositionGroupKey,
  type WorldbookPositionGroupMeta,
} from "./positionLabel";
import "../../styles/task-workspaces.css";

type PreviewKind = ProjectPreviewKind;
type PreviewData = ProjectPreview;
type PreviewEntry = PreviewData["entries"][number];
type WorldbookBehavior = Extract<NonNullable<PreviewEntry["behavior"]>, { kind: "worldbook" }>;

const PREVIEW_KINDS: readonly PreviewKind[] = ["worldbook", "regex", "start"];
const VERSION_DRIFT_ERROR = "项目版本已更新，请重新打开项目详情。";
const NUM_FMT = new Intl.NumberFormat("zh-CN");

const PREVIEW_KIND_META: Record<PreviewKind, { label: string; unit: string }> = {
  worldbook: { label: "世界书", unit: "条" },
  regex: { label: "正则", unit: "条" },
  start: { label: "开局设定", unit: "项" },
};

function PreviewKindIcon({ kind }: { kind: PreviewKind }) {
  if (kind === "worldbook") return <BookOpen aria-hidden="true" />;
  if (kind === "regex") return <Code2 aria-hidden="true" />;
  return <Compass aria-hidden="true" />;
}

function defaultPreviewKind(entries: ProjectSummary["entries"]): PreviewKind {
  if (entries.worldbook > 0) return "worldbook";
  if (entries.regex > 0) return "regex";
  if (entries.start > 0) return "start";
  return "worldbook";
}

function formatPreviewEntryName(
  entry: PreviewEntry,
  kind: PreviewKind,
  context: { projectType: ProjectType; projectTitle: string },
): string {
  if (kind === "worldbook") {
    return formatWorldbookEntryName({ name: entry.name }, context);
  }
  return entry.name || "未命名条目";
}

function resolveLamp(behavior: WorldbookBehavior | null): {
  kind: "constant" | "selective" | "vectorized";
  label: string;
} {
  const strategy =
    behavior?.strategy ??
    (behavior?.constant === true ? "constant" : behavior?.constant === false ? "selective" : null);
  if (strategy === "constant") return { kind: "constant", label: "蓝灯" };
  if (strategy === "vectorized") return { kind: "vectorized", label: "向量" };
  return { kind: "selective", label: "绿灯" };
}

interface WorldbookEntryMeta {
  entry: PreviewEntry;
  originalIndex: number;
  positionKey: WorldbookPositionGroupKey;
  behavior: WorldbookBehavior | null;
  lamp: { kind: "constant" | "selective" | "vectorized"; label: string };
  enabled: boolean;
  tokenEstimate: EntryTokenEstimate;
}

interface WorldbookGroup {
  meta: WorldbookPositionGroupMeta;
  items: WorldbookEntryMeta[];
}

function formatEntryTokenChip(estimate: EntryTokenEstimate): string {
  if (estimate.isPureDynamic) return "动态";
  return `~${NUM_FMT.format(estimate.tokens)}`;
}

function positionDetailLabel(item: WorldbookEntryMeta): string | null {
  const b = item.behavior;
  if (!b) return null;
  if (item.positionKey === "at_depth") {
    const parts: string[] = [];
    if (b.depth !== null) parts.push(`深度 ${b.depth}`);
    if (b.order !== null) parts.push(`序 ${b.order}`);
    return parts.length ? parts.join(" · ") : null;
  }
  if (item.positionKey === "outlet") {
    const name = b.outletName?.trim();
    if (name && b.order !== null) return `${name} · 序 ${b.order}`;
    if (name) return name;
  }
  return b.order !== null ? `序 ${b.order}` : null;
}

function buildWorldbookGroups(entries: readonly PreviewEntry[]): WorldbookGroup[] {
  const buckets = new Map<WorldbookPositionGroupKey, WorldbookEntryMeta[]>();
  for (const group of WORLDBOOK_POSITION_GROUPS) {
    buckets.set(group.key, []);
  }

  entries.forEach((entry, originalIndex) => {
    const behavior = entry.behavior?.kind === "worldbook" ? entry.behavior : null;
    const positionKey = normalizeWorldbookPositionKey(behavior?.position);
    const item: WorldbookEntryMeta = {
      entry,
      originalIndex,
      positionKey,
      behavior,
      lamp: resolveLamp(behavior),
      enabled: behavior?.enabled !== false,
      tokenEstimate: estimateWorldbookEntryTokens(entry.content),
    };
    buckets.get(positionKey)?.push(item);
  });

  const groups: WorldbookGroup[] = [];
  for (const meta of WORLDBOOK_POSITION_GROUPS) {
    const items = buckets.get(meta.key) ?? [];
    if (items.length === 0) continue;
    items.sort((a, b) => {
      if (meta.key === "at_depth") {
        const depthA = a.behavior?.depth ?? Number.NEGATIVE_INFINITY;
        const depthB = b.behavior?.depth ?? Number.NEGATIVE_INFINITY;
        if (depthA !== depthB) return depthB - depthA;
      }
      const orderA = a.behavior?.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = b.behavior?.order ?? Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return a.originalIndex - b.originalIndex;
    });
    groups.push({ meta, items });
  }
  return groups;
}

function formatAuthorRange(range: { min: number; max: number }): string {
  return range.min === range.max
    ? NUM_FMT.format(range.min)
    : `${NUM_FMT.format(range.min)}~${NUM_FMT.format(range.max)}`;
}

function formatAuthorEntryTokenChip(override: EntryAuthorTokenEstimateContract): string {
  const parts: string[] = [];
  if (override.constant) parts.push(`常态 ${formatAuthorRange(override.constant)}`);
  if (override.peak) parts.push(`最高 ${formatAuthorRange(override.peak)}`);
  return parts.join(" · ");
}

function WorldbookEntryList({
  groups,
  selectedKey,
  searchQuery,
  formatContext,
  authorEntries,
  onSelect,
}: {
  groups: readonly WorldbookGroup[];
  selectedKey: string | null;
  searchQuery: string;
  formatContext: { projectType: ProjectType; projectTitle: string };
  authorEntries?: Readonly<Record<string, EntryAuthorTokenEstimateContract>>;
  onSelect: (key: string) => void;
}) {
  if (!groups.length) {
    return <p className="preview-empty">{searchQuery.trim() ? "没有匹配的条目。" : "暂无条目。"}</p>;
  }
  return (
    <>
      {groups.map((group) => (
        <div key={group.meta.key} className="preview-position-group">
          <div className="preview-position-group-head">
            <div className="preview-position-group-title">
              <span>{group.meta.label}</span>
              <span className="preview-position-group-count">{group.items.length} 条</span>
            </div>
            <p className="preview-position-group-hint">{group.meta.hint}</p>
          </div>
          {group.items.map((item) => {
            const posDetail = positionDetailLabel(item);
            const isSelected = selectedKey === item.entry.key;
            const displayName = formatPreviewEntryName(item.entry, "worldbook", formatContext);
            const authorOverride = authorEntries?.[item.entry.key];
            return (
              <button
                key={item.entry.key}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`preview-wb-entry${isSelected ? " is-selected" : ""}${item.enabled ? "" : " is-disabled"}`}
                onClick={() => onSelect(item.entry.key)}
              >
                <div className="preview-wb-entry-top">
                  <strong title={displayName}>{displayName}</strong>
                  <span
                    className={`preview-wb-token${authorOverride ? " is-author" : ""}`}
                    title={
                      authorOverride
                        ? `作者标注：${formatAuthorEntryTokenChip(authorOverride)}（静态参考约 ${NUM_FMT.format(item.tokenEstimate.tokens)} tokens）`
                        : item.tokenEstimate.isPureDynamic
                          ? "纯动态脚本，实际占用随运行状态变化"
                          : `静态估算约 ${NUM_FMT.format(item.tokenEstimate.tokens)} tokens`
                    }
                  >
                    {authorOverride
                      ? formatAuthorEntryTokenChip(authorOverride)
                      : formatEntryTokenChip(item.tokenEstimate)}
                  </span>
                </div>
                <div className="preview-wb-badges">
                  <span className={`entry-lamp is-${item.lamp.kind}`}>
                    <span className={`entry-lamp-dot is-${item.lamp.kind}`} aria-hidden="true" />
                    {item.lamp.label}
                  </span>
                  <span className={`entry-tag ${item.enabled ? "is-on" : "is-off"}`}>
                    {item.enabled ? "默认开" : "默认关"}
                  </span>
                  {posDetail ? <span className="entry-tag is-pos">{posDetail}</span> : null}
                  {item.tokenEstimate.hasEjs ? <span className="entry-tag is-ejs">EJS</span> : null}
                </div>
              </button>
            );
          })}
        </div>
      ))}
    </>
  );
}

function PreviewReadingPane({
  previewKind,
  entry,
  index,
  total,
  tokenEstimate,
  authorOverride,
  formatContext,
  behaviorOpen,
  onToggleBehavior,
}: {
  previewKind: PreviewKind;
  entry: PreviewEntry | null;
  index: number;
  total: number;
  tokenEstimate: EntryTokenEstimate | null;
  authorOverride?: EntryAuthorTokenEstimateContract;
  formatContext: { projectType: ProjectType; projectTitle: string };
  behaviorOpen: boolean;
  onToggleBehavior: () => void;
}) {
  if (!entry) {
    return (
      <article className="preview-content">
        <div className="preview-modal-state">
          <p className="preview-empty">从左侧选择一条查看内容。</p>
        </div>
      </article>
    );
  }
  const tokenText = authorOverride
    ? ` · 作者标注：${formatAuthorEntryTokenChip(authorOverride)} tokens`
    : tokenEstimate
      ? tokenEstimate.isPureDynamic
        ? " · 纯动态脚本（EJS）"
        : ` · 约 ${NUM_FMT.format(tokenEstimate.tokens)} tokens${tokenEstimate.hasEjs ? "（含 EJS）" : ""}`
      : "";
  const heading =
    previewKind === "worldbook" ? formatPreviewEntryName(entry, previewKind, formatContext) : entry.name || entry.key;

  return (
    <article className="preview-content" key={entry.key}>
      <div className="preview-content-head">
        <div>
          <h4>{heading}</h4>
          <div className="preview-content-head-meta">
            <span className="content-kind-badge" data-kind={previewKind}>
              <PreviewKindIcon kind={previewKind} />
              {PREVIEW_KIND_META[previewKind].label}
            </span>
            <p className="reader-task-position">
              {index + 1} / {total} · {entry.content.length} 字{tokenText}
            </p>
          </div>
        </div>
      </div>
      <div className="preview-content-scroll">
        <BehaviorConfiguration entry={entry} open={behaviorOpen} onToggle={onToggleBehavior} />
        {previewKind === "worldbook" ? <EjsHighlightedContent content={entry.content} /> : <pre>{entry.content}</pre>}
      </div>
    </article>
  );
}

export function ProjectSourcePreview({
  project,
  projectType,
  projectTitle,
  versionLabel,
  loggedIn,
  authorTokenEstimate,
}: {
  project: ProjectSummary;
  projectType?: ProjectType;
  projectTitle?: string;
  versionLabel: string | null;
  loggedIn: boolean;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
}) {
  const resolvedProjectType = projectType ?? project.projectType;
  const resolvedProjectTitle = projectTitle ?? project.title;
  const formatContext = useMemo(
    () => ({
      projectType: resolvedProjectType,
      projectTitle: resolvedProjectTitle,
    }),
    [resolvedProjectType, resolvedProjectTitle],
  );
  const [modalOpen, setModalOpen] = useState(false);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const [previewKind, setPreviewKind] = useState<PreviewKind>(() => defaultPreviewKind(project.entries));
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReload, setPreviewReload] = useState(0);
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewEntryKey, setPreviewEntryKey] = useState<string | null>(null);
  const [mobileReading, setMobileReading] = useState(false);
  const [behaviorOpen, setBehaviorOpen] = useState(false);
  const previews = useRef<Record<string, Promise<PreviewData>>>({});
  const previewRequest = useRef<{ generation: number } | null>(null);

  useEffect(() => {
    let active = true;
    const request = { generation: previewReload };
    previewRequest.current = request;
    setPreviewData(null);
    setPreviewError(null);
    setPreviewLoading(false);
    setPreviewSearch("");
    setPreviewEntryKey(null);
    setMobileReading(false);
    if (!loggedIn) previews.current = {};
    if (!loggedIn || !modalOpen) {
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    const key = JSON.stringify([project.id, project.publishedVersionId, previewKind]);
    let pending = previews.current[key];
    if (!pending) {
      pending = api.projectPreview(project.id, previewKind).then((value) => {
        if (project.publishedVersionId && value.versionId !== project.publishedVersionId) {
          throw new Error(VERSION_DRIFT_ERROR);
        }
        return value;
      });
      previews.current[key] = pending;
      void pending.catch(() => {
        if (previews.current[key] === pending) delete previews.current[key];
      });
    }
    pending
      .then((value) => {
        if (!active || previewRequest.current !== request) return;
        setPreviewData(value);
        setPreviewLoading(false);
      })
      .catch((reason) => {
        if (!active || previewRequest.current !== request) return;
        setPreviewLoading(false);
        setPreviewError(formatUserError(reason));
      });
    return () => {
      active = false;
    };
  }, [previewKind, previewReload, project.id, project.publishedVersionId, loggedIn, modalOpen]);

  const totalEntries = project.entries.worldbook + project.entries.regex + project.entries.start;
  const formattedVersion = versionLabel ? `v${versionLabel.replace(/^v/i, "")}` : null;

  const openPreview = (kind: PreviewKind, opener: HTMLButtonElement) => {
    previewOpener.current = opener;
    setPreviewKind(kind);
    setMobileReading(false);
    setModalOpen(true);
  };

  const handleTabChange = (kind: PreviewKind) => {
    setPreviewKind(kind);
    setMobileReading(false);
  };

  const handleOpenChange = (open: boolean) => {
    setModalOpen(open);
    if (!open) setMobileReading(false);
  };

  const totalLoaded = previewData?.entries.length ?? 0;
  const filteredEntries = useMemo(() => {
    const query = previewSearch.trim().toLocaleLowerCase();
    return (previewData?.entries ?? []).filter((entry) => {
      if (!query) return true;
      const formattedName = formatPreviewEntryName(entry, previewKind, formatContext);
      return `${formattedName} ${entry.name} ${entry.key}`.toLocaleLowerCase().includes(query);
    });
  }, [previewData, previewSearch, previewKind, formatContext]);

  const worldbookGroups = useMemo(
    () => (previewKind === "worldbook" ? buildWorldbookGroups(filteredEntries) : []),
    [previewKind, filteredEntries],
  );

  const orderedEntries = useMemo(
    () =>
      previewKind === "worldbook" ? worldbookGroups.flatMap((g) => g.items.map((item) => item.entry)) : filteredEntries,
    [previewKind, worldbookGroups, filteredEntries],
  );

  const selectedPreview = orderedEntries.find((entry) => entry.key === previewEntryKey) ?? orderedEntries[0] ?? null;
  const selectedPreviewIndex = selectedPreview
    ? orderedEntries.findIndex((entry) => entry.key === selectedPreview.key)
    : -1;
  const selectedTokenEstimate = useMemo(
    () =>
      previewKind === "worldbook" && selectedPreview ? estimateWorldbookEntryTokens(selectedPreview.content) : null,
    [previewKind, selectedPreview],
  );

  return (
    <section className="detail-section preview-section">
      <div className="detail-section-head">
        <h3>
          <Layers aria-hidden="true" />
          <span>条目内容预览</span>
        </h3>
        {formattedVersion ? <span className="detail-section-badge">{formattedVersion}</span> : null}
      </div>

      <div className="preview-trigger-grid">
        {PREVIEW_KINDS.map((kind) => {
          const count = project.entries[kind];
          const meta = PREVIEW_KIND_META[kind];
          if (!loggedIn) {
            return (
              <div
                key={kind}
                data-kind={kind}
                className={`preview-trigger-item is-readonly${count === 0 ? " is-empty" : ""}`}
              >
                <span className="preview-trigger-icon">
                  <PreviewKindIcon kind={kind} />
                </span>
                <span className="preview-trigger-info">
                  <strong>{meta.label}</strong>
                  <span>{count > 0 ? `${count} ${meta.unit}` : "暂无"}</span>
                </span>
              </div>
            );
          }
          return (
            <button
              key={kind}
              type="button"
              data-kind={kind}
              className={`preview-trigger-item${count === 0 ? " is-empty" : ""}`}
              disabled={count === 0}
              onClick={(event) => openPreview(kind, event.currentTarget)}
            >
              <span className="preview-trigger-icon">
                <PreviewKindIcon kind={kind} />
              </span>
              <span className="preview-trigger-info">
                <strong>{meta.label}</strong>
                <span>{count > 0 ? `${count} ${meta.unit}` : "暂无"}</span>
              </span>
              {count > 0 ? <span className="preview-trigger-action">查看</span> : null}
            </button>
          );
        })}
      </div>

      {!loggedIn ? (
        <p className="detail-state preview-trigger-note">登录后可在线翻阅世界书、正则与开局设定条目。</p>
      ) : totalEntries === 0 ? (
        <p className="detail-state preview-trigger-note">当前版本暂无可预览条目。</p>
      ) : (
        <div className="preview-trigger-footer">
          <button
            type="button"
            className="preview-open-btn"
            onClick={(event) =>
              openPreview(
                project.entries[previewKind] > 0 ? previewKind : defaultPreviewKind(project.entries),
                event.currentTarget,
              )
            }
          >
            <Maximize2 aria-hidden="true" />
            <span>打开内容预览窗口</span>
          </button>
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={handleOpenChange}>
        <DialogContent
          className="preview-modal mobile-sheet"
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            previewOpener.current?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader className={`preview-modal-header${mobileReading ? " is-mobile-reading" : ""}`}>
            <div className="preview-modal-topbar">
              <button type="button" className="preview-mobile-back" onClick={() => setMobileReading(false)}>
                <ArrowLeft aria-hidden="true" />
                <span>返回条目列表</span>
              </button>
              <div className="preview-modal-title-group">
                <DialogTitle className="preview-modal-title">{project.title} · 条目预览</DialogTitle>
                {formattedVersion ? <span className="detail-section-badge">{formattedVersion}</span> : null}
              </div>
            </div>
            <DialogDescription className="sr-only">浏览作品的世界书、正则与开局设定条目内容</DialogDescription>
            <div className="preview-modal-tabs" role="tablist" aria-label="内容类型">
              {PREVIEW_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  data-kind={kind}
                  aria-selected={previewKind === kind}
                  className={previewKind === kind ? "preview-modal-tab is-active" : "preview-modal-tab"}
                  onClick={() => handleTabChange(kind)}
                >
                  <PreviewKindIcon kind={kind} />
                  <span>{`${PREVIEW_KIND_META[kind].label}（${project.entries[kind]}）`}</span>
                </button>
              ))}
            </div>
          </DialogHeader>

          <div className="preview-modal-body">
            {previewLoading ? (
              <div className="preview-modal-state">
                <p className="detail-state">正在读取{PREVIEW_KIND_META[previewKind].label}条目…</p>
              </div>
            ) : previewError ? (
              <div className="preview-modal-state">
                <div className="detail-state detail-state-error" role="alert">
                  <p>{previewError}</p>
                  {previewError === VERSION_DRIFT_ERROR ? (
                    <button type="button" onClick={() => setModalOpen(false)}>
                      关闭预览
                    </button>
                  ) : (
                    <button type="button" onClick={() => setPreviewReload((value) => value + 1)}>
                      <RefreshCcw aria-hidden="true" />
                      重试
                    </button>
                  )}
                </div>
              </div>
            ) : previewData ? (
              <div className={`preview-browser${mobileReading ? " is-mobile-reading" : ""}`}>
                <div className="preview-sidebar-pane">
                  <div className="preview-sidebar-controls">
                    <label className="preview-search">
                      <span className="sr-only">搜索条目</span>
                      <input
                        type="search"
                        value={previewSearch}
                        placeholder="筛选条目名称…"
                        onChange={(event) => setPreviewSearch(event.target.value)}
                      />
                    </label>
                    <div className="preview-sidebar-meta">
                      {previewKind === "worldbook" ? (
                        <span className="preview-order-hint">按插入位置与顺序排列</span>
                      ) : null}
                      <span className="preview-count-label">
                        {previewSearch.trim() ? `${orderedEntries.length} / ${totalLoaded} 条` : `共 ${totalLoaded} 条`}
                      </span>
                    </div>
                  </div>
                  <div className="preview-entry-list" role="listbox" aria-label="条目列表">
                    {previewKind === "worldbook" ? (
                      <WorldbookEntryList
                        groups={worldbookGroups}
                        selectedKey={selectedPreview?.key ?? null}
                        searchQuery={previewSearch}
                        formatContext={formatContext}
                        authorEntries={authorTokenEstimate?.entries}
                        onSelect={(key) => {
                          setPreviewEntryKey(key);
                          setMobileReading(true);
                        }}
                      />
                    ) : orderedEntries.length ? (
                      orderedEntries.map((entry) => (
                        <button
                          key={entry.key}
                          type="button"
                          role="option"
                          aria-selected={selectedPreview?.key === entry.key}
                          className={selectedPreview?.key === entry.key ? "is-selected" : ""}
                          onClick={() => {
                            setPreviewEntryKey(entry.key);
                            setMobileReading(true);
                          }}
                        >
                          <strong>{entry.name || "未命名条目"}</strong>
                          <span>{entry.content.length} 字</span>
                        </button>
                      ))
                    ) : (
                      <p className="preview-empty">{previewSearch.trim() ? "没有匹配的条目。" : "暂无条目。"}</p>
                    )}
                  </div>
                </div>

                <PreviewReadingPane
                  previewKind={previewKind}
                  entry={selectedPreview}
                  index={selectedPreviewIndex}
                  total={orderedEntries.length}
                  tokenEstimate={selectedTokenEstimate}
                  authorOverride={selectedPreview ? authorTokenEstimate?.entries?.[selectedPreview.key] : undefined}
                  formatContext={formatContext}
                  behaviorOpen={behaviorOpen}
                  onToggleBehavior={() => setBehaviorOpen((prev) => !prev)}
                />
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
