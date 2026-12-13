import { formatWorldbookEntryName, type ProjectType } from "@workshop/domain";
import { ArrowLeft, BookOpen, Code2, Compass, Layers, Maximize2, RefreshCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, formatUserError, type ProjectPreview, type ProjectPreviewKind, type ProjectSummary } from "../../api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { BehaviorConfiguration } from "./BehaviorConfiguration";
import { EjsHighlightedContent } from "./EjsHighlightedContent";
import "../../styles/task-workspaces.css";

type PreviewKind = ProjectPreviewKind;
type PreviewData = ProjectPreview;
type PreviewEntrySort = "default" | "name" | "length" | "order";

const PREVIEW_KINDS: readonly PreviewKind[] = ["worldbook", "regex", "start"];
const VERSION_DRIFT_ERROR = "项目版本已更新，请重新打开项目详情。";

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
  entry: PreviewData["entries"][number],
  kind: PreviewKind,
  context: { projectType: ProjectType; projectTitle: string },
): string {
  if (kind === "worldbook") {
    return formatWorldbookEntryName({ name: entry.name }, context);
  }
  return entry.name || "未命名条目";
}

function sortPreviewEntries(
  entries: PreviewData["entries"],
  sort: PreviewEntrySort,
  kind: PreviewKind,
  context: { projectType: ProjectType; projectTitle: string },
): PreviewData["entries"] {
  if (sort === "default") return entries;
  return [...entries].sort((a, b) => {
    if (sort === "name") {
      return formatPreviewEntryName(a, kind, context).localeCompare(formatPreviewEntryName(b, kind, context), "zh-CN", {
        numeric: true,
      });
    }
    if (sort === "length") {
      return b.content.length - a.content.length;
    }
    const orderA =
      a.behavior?.kind === "worldbook" ? (a.behavior.order ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
    const orderB =
      b.behavior?.kind === "worldbook" ? (b.behavior.order ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });
}

export function ProjectSourcePreview({
  project,
  projectType,
  projectTitle,
  versionLabel,
  loggedIn,
}: {
  project: ProjectSummary;
  projectType?: ProjectType;
  projectTitle?: string;
  versionLabel: string | null;
  loggedIn: boolean;
}) {
  const formatContext = {
    projectType: projectType ?? project.projectType,
    projectTitle: projectTitle ?? project.title,
  };
  const [modalOpen, setModalOpen] = useState(false);
  const [previewKind, setPreviewKind] = useState<PreviewKind>(() => defaultPreviewKind(project.entries));
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReload, setPreviewReload] = useState(0);
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewSort, setPreviewSort] = useState<PreviewEntrySort>("default");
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
        setPreviewEntryKey(value.entries[0]?.key ?? null);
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

  const openPreview = (kind: PreviewKind) => {
    setPreviewKind(kind);
    if (kind !== "worldbook" && previewSort === "order") setPreviewSort("default");
    setMobileReading(false);
    setModalOpen(true);
  };

  const handleTabChange = (kind: PreviewKind) => {
    setPreviewKind(kind);
    if (kind !== "worldbook" && previewSort === "order") setPreviewSort("default");
    setMobileReading(false);
  };

  const handleOpenChange = (open: boolean) => {
    setModalOpen(open);
    if (!open) setMobileReading(false);
  };

  const totalLoaded = previewData?.entries.length ?? 0;
  const filteredEntries = (previewData?.entries ?? []).filter((entry) => {
    const query = previewSearch.trim().toLocaleLowerCase();
    if (!query) return true;
    const formattedName = formatPreviewEntryName(entry, previewKind, formatContext);
    return `${formattedName} ${entry.name} ${entry.key}`.toLocaleLowerCase().includes(query);
  });
  const previewEntries = sortPreviewEntries(filteredEntries, previewSort, previewKind, formatContext);
  const selectedPreview = previewEntries.find((entry) => entry.key === previewEntryKey) ?? previewEntries[0] ?? null;
  const selectedPreviewIndex = selectedPreview
    ? previewEntries.findIndex((entry) => entry.key === selectedPreview.key)
    : -1;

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
              onClick={() => openPreview(kind)}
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
            onClick={() =>
              openPreview(project.entries[previewKind] > 0 ? previewKind : defaultPreviewKind(project.entries))
            }
          >
            <Maximize2 aria-hidden="true" />
            <span>打开内容预览窗口</span>
          </button>
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="preview-modal mobile-sheet" aria-modal="true">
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
                      <select
                        className="preview-sort-select"
                        aria-label="条目排序"
                        value={previewSort}
                        onChange={(event) => setPreviewSort(event.target.value as PreviewEntrySort)}
                      >
                        <option value="default">默认顺序</option>
                        <option value="name">按名称</option>
                        <option value="length">按字数</option>
                        {previewKind === "worldbook" ? <option value="order">按插入顺序</option> : null}
                      </select>
                      <span className="preview-count-label">
                        {previewSearch.trim() ? `${previewEntries.length} / ${totalLoaded} 条` : `共 ${totalLoaded} 条`}
                      </span>
                    </div>
                  </div>
                  <div className="preview-entry-list" role="listbox" aria-label="条目列表">
                    {previewEntries.length ? (
                      previewEntries.map((entry) => {
                        const displayName = formatPreviewEntryName(entry, previewKind, formatContext);
                        return (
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
                            <strong title={displayName}>{displayName}</strong>
                            <span>{entry.content.length} 字</span>
                          </button>
                        );
                      })
                    ) : (
                      <p className="preview-empty">{previewSearch.trim() ? "没有匹配的条目。" : "暂无条目。"}</p>
                    )}
                  </div>
                </div>

                <article className="preview-content" key={selectedPreview?.key}>
                  {selectedPreview ? (
                    <>
                      <div className="preview-content-head">
                        <div>
                          <h4>
                            {previewKind === "worldbook"
                              ? formatPreviewEntryName(selectedPreview, previewKind, formatContext)
                              : selectedPreview.name || selectedPreview.key}
                          </h4>
                          <div className="preview-content-head-meta">
                            <span className="content-kind-badge" data-kind={previewKind}>
                              <PreviewKindIcon kind={previewKind} />
                              {PREVIEW_KIND_META[previewKind].label}
                            </span>
                            <p className="reader-task-position">
                              {selectedPreviewIndex + 1} / {previewEntries.length} · {selectedPreview.content.length} 字
                            </p>
                          </div>
                        </div>
                      </div>
                      <div className="preview-content-scroll">
                        <BehaviorConfiguration
                          entry={selectedPreview}
                          open={behaviorOpen}
                          onToggle={() => setBehaviorOpen((prev) => !prev)}
                        />
                        {previewKind === "worldbook" ? (
                          <EjsHighlightedContent content={selectedPreview.content} />
                        ) : (
                          <pre>{selectedPreview.content}</pre>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="preview-modal-state">
                      <p className="preview-empty">从左侧选择一条查看内容。</p>
                    </div>
                  )}
                </article>
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
