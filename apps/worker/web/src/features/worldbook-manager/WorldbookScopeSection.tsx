import type {
  WorldbookManagerBindingRole,
  WorldbookManagerEntrySummary,
  WorldbookManagerSnapshot,
} from "@workshop/contracts";
import { resolveEffectiveWorldbookRoles } from "@workshop/domain";
import type { IndentAttachWarning } from "@workshop/domain/worldbook-tree";
import { clsx } from "clsx";
import { AlertTriangle, RefreshCcw, ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import type { UserFacingError } from "../../api";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import type { HostWorldbooks } from "../installed/scanScope";
import { BINDING_ROLE_LABELS } from "./worldbookManagerModel";

export function WorldbookScopeSection({
  snapshot,
  effectiveBindings,
  availableBooks,
  effectiveBooks,
  selectedBooks,
  loading,
  saving,
  onSelectEffective,
  onSelectAll,
  onToggleBook,
  onLoad,
}: {
  snapshot: WorldbookManagerSnapshot | null;
  effectiveBindings: HostWorldbooks | null | undefined;
  availableBooks: string[];
  effectiveBooks: string[];
  selectedBooks: string[];
  loading: boolean;
  saving: boolean;
  onSelectEffective: () => void;
  onSelectAll: () => void;
  onToggleBook: (name: string) => void;
  onLoad: () => void;
}) {
  const [bookSearch, setBookSearch] = useState("");
  const bindingRoles = useMemo(() => resolveEffectiveWorldbookRoles(effectiveBindings), [effectiveBindings]);
  const filteredBookPicker = useMemo(() => {
    const q = bookSearch.trim().toLowerCase();
    return q ? availableBooks.filter((name) => name.toLowerCase().includes(q)) : availableBooks;
  }, [availableBooks, bookSearch]);

  return (
    <section className="rounded-[10px] border border-border bg-surface p-4 text-compact" aria-label="世界书选择范围">
      <details open={!snapshot}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-ink [&::-webkit-details-marker]:hidden">
          <span className="font-semibold">
            世界书范围（已选 {selectedBooks.length} / {availableBooks.length} 本）
          </span>
          <span className="text-xs text-muted">
            {snapshot
              ? `当前已载入 ${snapshot.books.length} 本 · ${snapshot.entries.length} 条`
              : "点击下方按钮按需加载"}
          </span>
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={loading || saving}
              onClick={onSelectEffective}
            >
              当前生效世界书（{effectiveBooks.length}）
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={loading || saving || availableBooks.length === 0}
              onClick={onSelectAll}
            >
              全部世界书（{availableBooks.length}）
            </Button>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={loading || saving || selectedBooks.length === 0}
              onClick={onLoad}
            >
              <RefreshCcw
                aria-hidden="true"
                className={clsx("size-3.5", loading && "animate-spin motion-reduce:animate-none")}
              />
              {loading ? "加载中…" : snapshot ? "刷新所选世界书" : "加载所选世界书"}
            </Button>
          </div>

          {availableBooks.length > 8 ? (
            <input
              type="search"
              className="w-[min(320px,100%)] rounded-md border border-border bg-bg px-2.5 py-1.5 text-compact text-ink"
              value={bookSearch}
              onChange={(event) => setBookSearch(event.target.value)}
              placeholder="筛选世界书名称…"
              aria-label="筛选世界书名称"
            />
          ) : null}

          {availableBooks.length > 0 ? (
            <div className="grid max-h-52 grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-2 overflow-y-auto p-0.5">
              {filteredBookPicker.map((name) => {
                const checked = selectedBooks.includes(name);
                const roles: WorldbookManagerBindingRole[] = bindingRoles.get(name) ?? ["available"];
                return (
                  <label
                    key={name}
                    className={clsx(
                      "flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-ink transition-colors",
                      checked ? "border-accent bg-accent-soft" : "border-border bg-surface-muted/40",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="accent-[var(--accent)]"
                      checked={checked}
                      disabled={loading || saving}
                      onChange={() => onToggleBook(name)}
                    />
                    <span className="min-w-0 flex-1 truncate text-xs">{name}</span>
                    <span className="flex shrink-0 flex-wrap gap-1">
                      {roles.map((role) => (
                        <span
                          key={role}
                          className={clsx(
                            "rounded-full border px-1.5 py-px text-[10px]",
                            role === "available"
                              ? "border-border text-dim"
                              : "border-accent/40 bg-accent/10 text-accent-strong",
                          )}
                        >
                          {BINDING_ROLE_LABELS[role]}
                        </span>
                      ))}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="m-0 text-xs text-muted">当前酒馆中暂无可读取的世界书。</p>
          )}
        </div>
      </details>
    </section>
  );
}

export function WorldbookStatusBanners({
  error,
  saveNotice,
  snapshot,
  multiCoreWarnings,
  indentWarnings,
}: {
  error: UserFacingError | null;
  saveNotice: string | null;
  snapshot: WorldbookManagerSnapshot | null;
  multiCoreWarnings: readonly WorldbookManagerEntrySummary[];
  indentWarnings: readonly IndentAttachWarning[];
}) {
  return (
    <>
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-warning p-3 text-compact text-warning [overflow-wrap:anywhere]"
        >
          <p className="m-0">{error.message}</p>
          <DiagnosticDetails detail={error.detail} tone="warning" />
        </div>
      ) : null}

      {saveNotice ? (
        <div
          role="status"
          className="rounded-lg border border-[#6ab57e]/40 bg-[#6ab57e]/10 px-3 py-2 text-compact text-[#a8d8b5]"
        >
          {saveNotice}
        </div>
      ) : null}

      {snapshot && snapshot.failures.length > 0 ? (
        <div role="alert" className="rounded-lg border border-warning/45 bg-warning/10 p-3 text-xs text-warning">
          <strong>部分世界书读取失败</strong>
          <ul className="mt-1 mb-0 list-disc pl-4">
            {snapshot.failures.map((item) => (
              <li key={`${item.location}\0${item.reason}`}>
                {item.location}：{item.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {snapshot && multiCoreWarnings.length >= 2 ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-soft p-3 text-xs text-danger"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <strong>检测到 {multiCoreWarnings.length} 个系统核心条目同时启用</strong>
            <p className="mt-0.5 mb-0 text-ink/90">
              通常仅建议启用一个核心系统条目，避免规则互相冲突：
              {multiCoreWarnings.map((item) => `「${item.name}」(${item.bookName})`).join("、")}
            </p>
          </div>
        </div>
      ) : null}

      {snapshot && indentWarnings.length > 0 ? (
        <details className="rounded-lg border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning">
          <summary className="flex cursor-pointer items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>发现 {indentWarnings.length} 条挂靠子条目处于启用状态，但其上级条目已关闭</span>
          </summary>
          <ul className="mt-2 mb-0 list-disc space-y-1 pl-5 text-ink/90">
            {indentWarnings.map((warn) => (
              <li key={`${warn.bookName}-${warn.childUid}-${warn.parentUid}`}>
                「{warn.childName}」（{warn.bookName}）挂靠在已关闭的「{warn.parentName}」之下
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
