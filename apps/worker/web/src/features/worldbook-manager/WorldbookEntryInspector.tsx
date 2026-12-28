import type { WorldbookManagerEntryDetail, WorldbookManagerEntrySummary } from "@workshop/contracts";
import { resolveEffectiveRelations } from "@workshop/domain/destined-meta";
import { parseWorldbookEntrySegments } from "@workshop/domain/worldbook-tree";
import { AlertTriangle, BookOpen, RefreshCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { formatUserError } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Markdown } from "../../lib/markdown";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";
import type { NameLabels } from "../../lib/worldbookNames";
import {
  formatEntryReadError,
  formatPositionLabel,
  formatRelationModeLabel,
  formatSecondaryLogicLabel,
  formatStrategyLabel,
  formatTokenCountShort,
  ORIGIN_LABELS,
  worldbookEntryIdentity,
} from "./worldbookManagerModel";

export interface EntryInspectorProps {
  entry: WorldbookManagerEntrySummary | null;
  bookLabels: NameLabels;
  bridge: WorldbookBridge | null;
  projectTitleMap: ReadonlyMap<string, string>;
  mobile: boolean;
  onEntryChanged: () => void;
  onClose: () => void;
}

function deduplicateKeys(values: readonly string[]): Array<{ value: string; key: string }> {
  const counts = new Map<string, number>();
  return values.map((value) => {
    const seen = counts.get(value) ?? 0;
    counts.set(value, seen + 1);
    return { value, key: seen === 0 ? value : `${value}\0${seen}` };
  });
}

function EntryPreview({
  summary,
  bridge,
  bookLabels,
  projectTitleMap,
  onEntryChanged,
}: Pick<EntryInspectorProps, "bridge" | "bookLabels" | "projectTitleMap" | "onEntryChanged"> & {
  summary: WorldbookManagerEntrySummary;
}) {
  const [detail, setDetail] = useState<WorldbookManagerEntryDetail | "changed" | { error: string } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const { bookName, uid } = summary;
  const identity = worldbookEntryIdentity(summary);

  useEffect(() => {
    void reloadNonce;
    setDetail(null);
    if (!bridge) return;
    let cancelled = false;
    void bridge
      .readEntry(bookName, uid)
      .then((next) => {
        if (cancelled) return;
        if (worldbookEntryIdentity(next) !== identity) {
          onEntryChanged();
          setDetail("changed");
          return;
        }
        setDetail(next);
      })
      .catch((reason) => {
        if (!cancelled)
          setDetail({ error: `读取条目详情失败：${formatEntryReadError(formatUserError(reason), bookName, uid)}` });
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, bookName, uid, identity, onEntryChanged, reloadNonce]);

  if (detail === "changed") {
    return (
      <Alert role="alert" tone="warning">
        原条目已变化，无法核实详情。请关闭详情，刷新所选世界书后重新核对。
      </Alert>
    );
  }

  return (
    <EntryDetailBody
      summary={summary}
      detail={detail && "error" in detail ? null : detail}
      bookLabels={bookLabels}
      loading={Boolean(bridge && !detail)}
      error={detail && "error" in detail ? detail.error : null}
      projectTitleMap={projectTitleMap}
      onRetry={() => setReloadNonce((n) => n + 1)}
    />
  );
}

function EntryDetailBody({
  summary,
  detail,
  bookLabels,
  loading,
  error,
  projectTitleMap,
  onRetry,
}: {
  summary: WorldbookManagerEntrySummary;
  detail: WorldbookManagerEntryDetail | null;
  bookLabels: NameLabels;
  loading: boolean;
  error: string | null;
  projectTitleMap: ReadonlyMap<string, string>;
  onRetry: () => void;
}) {
  const item = detail ?? summary;
  const meta = item.destinedMeta;
  const trimmedAuthor = meta?.author?.trim();
  const author = trimmedAuthor ? trimmedAuthor : null;
  const description = meta?.description?.trim() ? meta.description : null;
  const parsed = parseWorldbookEntrySegments(item.name, { workshopProjectId: item.workshopProjectId });
  const relations = resolveEffectiveRelations(item.name, meta);
  const projectLabel = item.workshopProjectId
    ? (projectTitleMap.get(item.workshopProjectId) ?? "已安装工坊模组")
    : null;
  const hasBehaviorControls =
    item.probability != null || item.sticky != null || item.cooldown != null || item.delay != null;

  return (
    <div className="flex min-w-0 flex-col gap-3.5 text-compact [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={summary.enabled ? "success" : "muted"} size="xs">
          {summary.enabled ? "已启用" : "已关闭"}
        </Badge>
        <Badge tone={item.strategyType === "constant" ? "worldbook" : "accent"} size="xs">
          {formatStrategyLabel(item.strategyType)}
        </Badge>
        <Badge tone="neutral" size="xs">
          {ORIGIN_LABELS[parsed.originKind]}
        </Badge>
        <Badge tone="muted" size="xs" className="max-w-full !whitespace-normal">
          世界书：{bookLabels.display(item.bookName)}
        </Badge>
        {parsed.isProtectedCore ? (
          <Badge tone="warning" size="xs">
            核心保护条目
          </Badge>
        ) : null}
      </div>

      <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-border bg-surface-muted/70 p-3 text-xs max-sm:grid-cols-1">
        <div>
          <dt className="text-dim">插入位置</dt>
          <dd className="m-0 mt-0.5 text-ink">
            {formatPositionLabel(item.positionType, item.role, item.depth, detail?.outletName)}
          </dd>
        </div>
        <div>
          <dt className="text-dim">插入顺序 / 静态占用</dt>
          <dd className="m-0 mt-0.5 text-ink tabular-nums">
            顺序 {item.order} · 约 {formatTokenCountShort(item.tokenEstimate)} token
          </dd>
        </div>
        {author ? (
          <div className="col-span-full min-w-0">
            <dt className="text-dim">作者</dt>
            <dd className="m-0 mt-0.5 break-words text-ink">{author}</dd>
          </div>
        ) : null}
        {projectLabel ? (
          <div className="col-span-full">
            <dt className="text-dim">所属工坊模组</dt>
            <dd className="m-0 mt-0.5 text-accent-strong">{projectLabel}</dd>
          </div>
        ) : null}
        {hasBehaviorControls ? (
          <div className="col-span-full flex flex-wrap gap-x-3 gap-y-1 text-muted tabular-nums">
            {item.probability != null ? <span>触发概率：{item.probability}%</span> : null}
            {item.sticky != null && item.sticky > 0 ? <span>黏性回合：{item.sticky}</span> : null}
            {item.cooldown != null && item.cooldown > 0 ? <span>冷却回合：{item.cooldown}</span> : null}
            {item.delay != null && item.delay > 0 ? <span>延迟回合：{item.delay}</span> : null}
          </div>
        ) : null}
        {detail ? (
          <div className="col-span-full flex flex-wrap gap-x-3 gap-y-1 text-muted">
            <span>防被递归触发：{detail.recursion.preventIncoming ? "是" : "否"}</span>
            <span>防触发其他条目：{detail.recursion.preventOutgoing ? "是" : "否"}</span>
            {detail.recursion.delayUntil != null && detail.recursion.delayUntil > 0 ? (
              <span>递归延迟层数：{detail.recursion.delayUntil}</span>
            ) : null}
          </div>
        ) : null}
      </dl>

      {item.keys.length > 0 || item.secondaryKeys.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted/50 p-3 text-xs">
          {item.keys.length > 0 ? (
            <div>
              <span className="text-dim">主要关键词</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {deduplicateKeys(item.keys).map(({ value, key }) => (
                  <span key={key} className="rounded border border-border bg-surface px-1.5 py-0.5 text-ink">
                    {value}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {item.secondaryKeys.length > 0 ? (
            <div>
              <span className="text-dim">辅助关键词（{formatSecondaryLogicLabel(item.secondaryLogic)}）</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {deduplicateKeys(item.secondaryKeys).map(({ value, key }) => (
                  <span key={key} className="rounded border border-border bg-surface px-1.5 py-0.5 text-muted">
                    {value}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {relations.dependencies.length > 0 || relations.conflicts.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-accent/25 bg-accent/6 p-3 text-xs">
          <strong className="text-accent-strong">关系声明</strong>
          {relations.dependencies.length > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="text-dim">前置依赖</span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {relations.dependencies.map((dep) => (
                  <li key={`dep:${dep.kind}:${dep.target}:${dep.match ?? ""}`} className="text-ink">
                    <Badge tone={dep.kind === "regex" ? "regex" : "worldbook"} size="xs" className="mr-1.5">
                      {dep.kind === "regex" ? "正则" : "世界书"}
                    </Badge>
                    <span>{dep.target}</span>
                    {dep.reason ? <span className="text-muted"> — {dep.reason}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {relations.conflicts.length > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="text-dim">互斥 / 覆盖替代</span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {relations.conflicts.map((conflict) => (
                  <li
                    key={`conf:${conflict.mode}:${conflict.kind}:${conflict.target}:${conflict.match ?? ""}`}
                    className="text-ink"
                  >
                    <Badge tone={conflict.mode === "override" ? "warning" : "danger"} size="xs" className="mr-1.5">
                      {formatRelationModeLabel(conflict.mode)}
                    </Badge>
                    <span>{conflict.target}</span>
                    {conflict.reason ? <span className="text-muted"> — {conflict.reason}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {item.destinedMetaError ? (
        <div className="flex items-start gap-2 rounded-lg border border-warning/45 bg-warning/10 p-2.5 text-xs text-warning">
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>条目说明元信息格式存在异常，部分展示或关联校验可能未生效（不影响条目正常开关）。</span>
        </div>
      ) : null}

      {description ? (
        <section aria-label="条目介绍" className="flex flex-col gap-1.5">
          <strong className="text-xs text-muted">条目介绍</strong>
          <div className="min-w-0 rounded-lg border border-border bg-surface-muted/50 px-3 py-2.5">
            <Markdown text={description} className="text-compact leading-relaxed text-ink" />
          </div>
        </section>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <strong className="text-xs text-muted">正文内容（只读预览）</strong>
          {detail ? <span className="text-xs text-dim tabular-nums">{detail.content.length} 字符</span> : null}
        </div>
        {loading ? (
          <p
            className="m-0 rounded-lg border border-border bg-surface-muted/60 px-3 py-5 text-center text-xs text-muted"
            role="status"
          >
            正在从酒馆读取完整正文…
          </p>
        ) : error ? (
          <div
            className="flex flex-col items-start gap-2 rounded-lg border border-danger-border bg-danger-soft p-3 text-xs text-danger"
            role="alert"
          >
            <p className="m-0">{error}</p>
            <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
              <RefreshCcw aria-hidden="true" className="size-3.5" />
              重新读取
            </Button>
          </div>
        ) : detail ? (
          <pre className="m-0 max-h-[380px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-bg p-3 font-mono text-xs leading-relaxed text-ink [overflow-wrap:anywhere]">
            {detail.content || "（该条目正文为空）"}
          </pre>
        ) : null}
      </div>
    </div>
  );
}

export function WorldbookEntryInspector({
  entry,
  bookLabels,
  bridge,
  projectTitleMap,
  mobile,
  onEntryChanged,
  onClose,
}: EntryInspectorProps) {
  const body = entry ? (
    <EntryPreview
      key={worldbookEntryIdentity(entry)}
      summary={entry}
      onEntryChanged={onEntryChanged}
      bridge={bridge}
      bookLabels={bookLabels}
      projectTitleMap={projectTitleMap}
    />
  ) : null;

  if (mobile) {
    return (
      <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent mobileSheet layout="stack" heightLimit="detail" maxWidth="max-w-[660px]">
          {entry ? (
            <>
              <DialogHeader>
                <DialogTitle className="break-words">{entry.name || "未命名条目"}</DialogTitle>
                <DialogDescription>只读条目详情 · 如需编辑内容请前往 SillyTavern 世界书面板</DialogDescription>
              </DialogHeader>
              <DialogBody className="px-5 py-4">{body}</DialogBody>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <aside
      aria-label="条目详情"
      className="sticky top-[calc(var(--header-height)_+_16px)] flex max-h-[calc(100dvh_-_var(--header-height)_-_32px)] min-w-0 flex-col overflow-hidden rounded-[10px] border border-border bg-surface"
    >
      {entry ? (
        <>
          <header className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="m-0 break-words text-sm font-semibold text-ink">{entry.name || "未命名条目"}</h3>
              <p className="mt-0.5 mb-0 text-xs text-dim">只读详情 · 仅展示当前酒馆中的条目状态</p>
            </div>
            <button
              type="button"
              className="grid size-7 shrink-0 place-items-center rounded-md border border-transparent text-muted hover:bg-surface-hover hover:text-ink"
              aria-label="关闭条目详情"
              onClick={onClose}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{body}</div>
        </>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 px-5 py-12 text-center text-muted">
          <BookOpen className="size-7 text-dim" aria-hidden="true" />
          <p className="m-0 text-sm text-ink">点击左侧任意条目查看详情</p>
          <p className="m-0 text-xs leading-relaxed text-muted">
            按需从酒馆加载完整正文、关键词、触发设置与关系声明，不占用初始加载时间。
          </p>
        </div>
      )}
    </aside>
  );
}
