import { clsx } from "clsx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { getSessionGeneration, subscribeSessionChange } from "../../api";
import { REVIEW_BTN_SECONDARY } from "./reviewStyles";
import { entryExcerpt, loadSubmissionSource, locateEntry, type SourceFile, type SourceTarget } from "./source-files";

const SOURCE_STATE_CLASS =
  "mb-0 mt-3 rounded-md border border-dashed border-border px-3 py-2.5 text-compact text-muted";

export function SourcePanel({
  submissionId,
  kind,
  target,
}: {
  submissionId: string;
  kind: "worldbook" | "regex" | "start";
  target: SourceTarget;
}) {
  const [file, setFile] = useState<SourceFile | null>(null);
  const [expanded, setExpanded] = useState(false);
  const sessionGeneration = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);

  useEffect(() => {
    let cancelled = false;
    setFile(null);
    setExpanded(false);
    void loadSubmissionSource(submissionId, kind).then((next) => {
      if (!cancelled && sessionGeneration === getSessionGeneration()) setFile(next);
    });
    return () => {
      cancelled = true;
    };
  }, [submissionId, kind, sessionGeneration]);

  if (!file) {
    return (
      <p className={SOURCE_STATE_CLASS} role="status">
        正在读取提交源码...
      </p>
    );
  }
  if (file.error && file.entries.length === 0) {
    return <p className={SOURCE_STATE_CLASS}>源码不可用：{file.error}</p>;
  }
  const entry = locateEntry(file, target);
  if (!entry) {
    return <p className={SOURCE_STATE_CLASS}>未能定位条目，请下载原始文件核对。</p>;
  }
  const excerpt = entryExcerpt(entry, target.line);
  const all = entry.content.replace(/\r\n?/g, "\n").split("\n");
  const window = expanded ? { start: 0, lines: all } : { start: excerpt.start, lines: excerpt.lines };
  const targetLine = target.line === null ? null : Math.min(Math.max(target.line, 1), excerpt.total);
  const collapsible = excerpt.total > excerpt.lines.length;

  return (
    <div className="mt-3 overflow-hidden rounded-md border border-border bg-surface-raised">
      <div className="flex items-start justify-between gap-2.5 border-b border-border bg-surface-muted px-3 py-2.5">
        <div>
          <strong className="block text-compact text-ink">{entry.name}</strong>
          <span className="mt-0.5 block text-xs text-muted">
            {kind === "worldbook" ? "世界书" : kind === "regex" ? "正则" : "开局设定"} · 条目 {entry.key}
            {entry.uid === null || String(entry.uid) === entry.key ? "" : ` · 编号 ${entry.uid}`} · 共 {excerpt.total}{" "}
            行
          </span>
        </div>
        {collapsible ? (
          <button className={REVIEW_BTN_SECONDARY} type="button" onClick={() => setExpanded(!expanded)}>
            {expanded ? "只看目标附近" : "展开整个条目"}
          </button>
        ) : null}
      </div>
      <div className="max-h-85 overflow-auto py-2">
        {window.lines.map((line, index) => {
          const number = window.start + index + 1;
          const isTarget = targetLine !== null && number === targetLine;
          return (
            <div
              className={clsx(
                "grid grid-cols-[minmax(52px,4.4ch)_minmax(0,1fr)] font-mono text-xs leading-relaxed",
                isTarget && "bg-accent-soft border-l-2 border-l-accent",
              )}
              key={number}
            >
              <span className="select-none pr-2.5 text-right text-dim">{number}</span>
              <code className="pr-3 text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">{line || " "}</code>
            </div>
          );
        })}
      </div>
      {collapsible && !expanded ? (
        <p className="m-0 border-t border-border px-3 py-1.5 text-xs leading-normal text-dim">
          只显示目标行附近的内容（第 {excerpt.start + 1}–{excerpt.end} 行 / 共 {excerpt.total} 行）。
        </p>
      ) : null}
    </div>
  );
}
