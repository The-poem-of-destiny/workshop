import type { EntryAuthorTokenEstimateContract } from "@workshop/contracts";
import type { EntryTokenEstimate, ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import { BookOpen, Code2, Compass } from "lucide-react";
import { LongcatScrollArea } from "../../components/ui/longcat-scrollbar";
import { useHorizontalSwipe } from "../../components/ui/use-horizontal-swipe";
import { BehaviorConfiguration } from "./BehaviorConfiguration";
import { contentKindBadgeClass } from "./detailStyles";
import { EjsHighlightedContent } from "./EjsHighlightedContent";
import {
  formatAuthorEntryTokenChip,
  formatEntryTokenChip,
  formatPreviewEntryName,
  PREVIEW_KIND_META,
  PREVIEW_NUM_FMT,
  type PreviewEntry,
  type PreviewKind,
  positionDetailLabel,
  type WorldbookGroup,
} from "./worldbookPreview";

const LAMP_CLASSES = {
  constant: "bg-sky-500/15 text-sky-300",
  selective: "bg-emerald-500/15 text-emerald-300",
  vectorized: "bg-violet-500/15 text-violet-300",
} as const;

const LAMP_DOT_CLASSES = {
  constant: "bg-[#4b9eff]",
  selective: "bg-[#45c486]",
  vectorized: "bg-[#b584ff]",
} as const;

const ENTRY_CHIP_BASE =
  "inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-px text-[11px] leading-snug";

export const PREVIEW_ENTRY_BTN_BASE =
  "block w-full border-0 border-b border-l-2 border-b-border border-l-transparent bg-transparent px-3 py-2.5 text-left last:border-b-0 hover:bg-white/5";

export function PreviewKindIcon({ kind }: { kind: PreviewKind }) {
  if (kind === "worldbook") return <BookOpen aria-hidden="true" />;
  if (kind === "regex") return <Code2 aria-hidden="true" />;
  return <Compass aria-hidden="true" />;
}

export function WorldbookEntryList({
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
    return <p className="m-0 p-3 text-compact text-muted">{searchQuery.trim() ? "没有匹配的条目。" : "暂无条目。"}</p>;
  }
  return (
    <>
      {groups.map((group) => (
        <div key={group.meta.key} className="border-t border-border-strong first:border-t-0">
          <div className="sticky top-0 z-[1] border-b border-border bg-surface px-3 pb-1.5 pt-2">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink">
              <span>{group.meta.label}</span>
              <span className="font-normal tabular-nums text-dim">{group.items.length} 条</span>
            </div>
            <p className="mb-0 mt-0.5 text-[11px] leading-tight text-dim">{group.meta.hint}</p>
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
                className={clsx(
                  PREVIEW_ENTRY_BTN_BASE,
                  isSelected && "border-l-accent bg-accent-soft text-ink",
                  !item.enabled && (isSelected ? "opacity-90" : "opacity-60"),
                )}
                onClick={() => onSelect(item.entry.key)}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <strong className="block min-w-0 flex-1 truncate text-sm text-ink" title={displayName}>
                    {displayName}
                  </strong>
                  <span
                    className={clsx(
                      "flex-none text-[11px] tabular-nums",
                      authorOverride ? "font-semibold text-accent-strong" : "text-muted",
                    )}
                    title={
                      authorOverride
                        ? `作者标注：${formatAuthorEntryTokenChip(authorOverride)}（静态参考约 ${PREVIEW_NUM_FMT.format(item.tokenEstimate.tokens)} tokens）`
                        : item.tokenEstimate.isPureDynamic
                          ? "纯动态脚本，实际占用随运行状态变化"
                          : `静态估算约 ${PREVIEW_NUM_FMT.format(item.tokenEstimate.tokens)} tokens`
                    }
                  >
                    {authorOverride
                      ? formatAuthorEntryTokenChip(authorOverride)
                      : formatEntryTokenChip(item.tokenEstimate)}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <span className={clsx(ENTRY_CHIP_BASE, LAMP_CLASSES[item.lamp.kind])}>
                    <span
                      className={clsx(
                        "inline-block size-[7px] flex-none rounded-full",
                        LAMP_DOT_CLASSES[item.lamp.kind],
                      )}
                      aria-hidden="true"
                    />
                    {item.lamp.label}
                  </span>
                  <span
                    className={clsx(
                      ENTRY_CHIP_BASE,
                      item.enabled ? "bg-white/5 text-muted" : "bg-danger-soft text-danger",
                    )}
                  >
                    {item.enabled ? "默认开" : "默认关"}
                  </span>
                  {posDetail ? (
                    <span className={`${ENTRY_CHIP_BASE} bg-white/5 tabular-nums text-dim`}>{posDetail}</span>
                  ) : null}
                  {item.tokenEstimate.hasEjs ? (
                    <span className={`${ENTRY_CHIP_BASE} bg-warning/15 font-semibold text-warning`}>EJS</span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      ))}
    </>
  );
}

export function PreviewReadingPane({
  previewKind,
  entry,
  index,
  total,
  tokenEstimate,
  authorOverride,
  formatContext,
  behaviorOpen,
  onToggleBehavior,
  mobileHidden,
  mobileReading = false,
  onMobileBack,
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
  mobileHidden: boolean;
  mobileReading?: boolean;
  onMobileBack?: () => void;
}) {
  const swipeBack = useHorizontalSwipe({
    enabled: Boolean(mobileReading && onMobileBack),
    onPrev: () => onMobileBack?.(),
    maxOffset: 160,
    respectHorizontalScroll: true,
  });
  const dragX = swipeBack.dragging && swipeBack.dragOffset > 0 ? swipeBack.dragOffset : 0;

  const containerClass = clsx(
    "flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-bg",
    mobileReading && "touch-pan-y",
    !swipeBack.dragging && "transition-transform duration-180 ease-out",
    mobileHidden && "max-preview:hidden",
  );
  if (!entry) {
    return (
      <article className={containerClass}>
        <div className="grid flex-1 place-items-center p-6">
          <p className="m-0 p-3 text-compact text-muted">从左侧选择一条查看内容。</p>
        </div>
      </article>
    );
  }
  const tokenText = authorOverride
    ? ` · 作者标注：${formatAuthorEntryTokenChip(authorOverride)} tokens`
    : tokenEstimate
      ? tokenEstimate.isPureDynamic
        ? " · 纯动态脚本（EJS）"
        : ` · 约 ${PREVIEW_NUM_FMT.format(tokenEstimate.tokens)} tokens${tokenEstimate.hasEjs ? "（含 EJS）" : ""}`
      : "";
  const heading =
    previewKind === "worldbook" ? formatPreviewEntryName(entry, previewKind, formatContext) : entry.name || entry.key;

  return (
    <article
      className={containerClass}
      style={dragX > 0 ? { transform: `translate3d(${dragX}px, 0, 0)` } : undefined}
      key={entry.key}
      {...(mobileReading ? swipeBack.handlers : {})}
    >
      <div className="flex flex-none items-start justify-between gap-2 border-b border-border bg-surface px-5 pb-3 pt-3.5 max-preview:px-3.5 max-preview:py-3">
        <div>
          <h4 className="mb-0.5 mt-0 text-base text-ink [overflow-wrap:anywhere]">{heading}</h4>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className={contentKindBadgeClass(previewKind)} data-kind={previewKind}>
              <PreviewKindIcon kind={previewKind} />
              {PREVIEW_KIND_META[previewKind].label}
            </span>
            <p className="mb-0 mt-0.5 text-compact text-dim">
              {index + 1} / {total} · {entry.content.length} 字{tokenText}
            </p>
          </div>
        </div>
      </div>
      <LongcatScrollArea
        className="min-h-0 min-w-0 flex-1"
        viewportClassName="overscroll-contain px-5 pb-6 pt-3.5 max-preview:px-3.5 max-preview:pt-3 max-preview:pb-[calc(20px_+_env(safe-area-inset-bottom))]"
        scrollbarLabel="条目正文滚动条"
      >
        <BehaviorConfiguration entry={entry} open={behaviorOpen} onToggle={onToggleBehavior} />
        {previewKind === "worldbook" ? (
          <EjsHighlightedContent content={entry.content} />
        ) : (
          <pre className="m-0 whitespace-pre-wrap font-inherit text-sm leading-[1.74] text-ink/95 [overflow-wrap:anywhere]">
            {entry.content}
          </pre>
        )}
      </LongcatScrollArea>
    </article>
  );
}
