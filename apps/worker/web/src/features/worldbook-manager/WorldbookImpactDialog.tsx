import type { IndentAttachWarning, WorldbookToggleImpact } from "@workshop/domain/worldbook-tree";
import type { UserFacingError } from "../../api";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { formatRelationModeLabel, type LinkedToggleSuggestion, worldbookEntryKey } from "./worldbookManagerModel";

export interface PendingImpactModalState {
  impact: WorldbookToggleImpact;
  brokenIndents: IndentAttachWarning[];
  suggestions: LinkedToggleSuggestion[];
}

export function WorldbookImpactDialog({
  impactModal,
  checkedSuggestions,
  saving,
  error,
  onToggleSuggestion,
  onClose,
  onConfirm,
}: {
  impactModal: PendingImpactModalState | null;
  checkedSuggestions: ReadonlySet<string>;
  saving: boolean;
  error: UserFacingError | null;
  onToggleSuggestion: (key: string, checked: boolean) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={impactModal !== null} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent mobileSheet layout="stack" heightLimit="workflow" maxWidth="max-w-[600px]">
        {impactModal ? (
          <>
            <DialogHeader>
              <DialogTitle>保存前安全确认</DialogTitle>
              <DialogDescription>本次开关调整涉及核心保护或关联条目，请核对后再保存。</DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-3 px-5 py-4 text-compact">
              {error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-warning bg-warning/10 p-3 text-xs text-warning [overflow-wrap:anywhere]"
                >
                  <p className="m-0 font-medium">{error.message}</p>
                  <DiagnosticDetails detail={error.detail} tone="warning" />
                </div>
              ) : null}

              {impactModal.impact.protectedCoreDisabled.length > 0 ? (
                <div className="rounded-lg border border-danger-border bg-danger-soft p-3 text-xs text-danger">
                  <strong>即将关闭 {impactModal.impact.protectedCoreDisabled.length} 条本体核心保护条目</strong>
                  <p className="mt-1 mb-1.5 text-ink/90">
                    关闭核心变量、世界主设定或控制条目可能导致游玩异常，请确认这是你的预期操作：
                  </p>
                  <ul className="m-0 list-disc pl-4 text-ink">
                    {impactModal.impact.protectedCoreDisabled.map((item) => (
                      <li key={worldbookEntryKey(item.bookName, item.uid)}>
                        {item.name}（{item.bookName}）
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {impactModal.impact.multiCoreEnabled.length >= 2 ? (
                <div className="rounded-lg border border-warning/45 bg-warning/10 p-3 text-xs text-warning">
                  <strong>保存后将同时启用 {impactModal.impact.multiCoreEnabled.length} 个系统核心</strong>
                  <ul className="mt-1 mb-0 list-disc pl-4 text-ink">
                    {impactModal.impact.multiCoreEnabled.map((item) => (
                      <li key={worldbookEntryKey(item.bookName, item.uid)}>
                        {item.name}（{item.bookName}）
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {impactModal.impact.notices.length > 0 ? (
                <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-muted/70 p-3 text-xs">
                  <strong className="text-ink">关系声明提醒（{impactModal.impact.notices.length} 项）</strong>
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-muted">
                    {impactModal.impact.notices.map((notice) => (
                      <li
                        key={`${notice.kind}:${notice.sourceEntry.bookName}:${notice.sourceEntry.uid}:${notice.targetSpec}:${notice.targetEntry?.uid ?? ""}`}
                        className="leading-relaxed"
                      >
                        {notice.kind === "conflict" || notice.kind === "override" ? (
                          <>
                            <Badge
                              tone={notice.kind === "override" ? "warning" : "danger"}
                              size="xs"
                              className="mr-1.5"
                            >
                              {formatRelationModeLabel(notice.kind)}
                            </Badge>
                            「{notice.sourceEntry.name}」与「{notice.targetEntry?.name ?? notice.targetSpec}」
                            {notice.reason ? `：${notice.reason}` : ""}
                          </>
                        ) : notice.kind === "missing_dependency" ? (
                          <>
                            <Badge tone="warning" size="xs" className="mr-1.5">
                              缺少前置
                            </Badge>
                            「{notice.sourceEntry.name}」依赖「{notice.targetEntry?.name ?? notice.targetSpec}」
                            {notice.reason ? `：${notice.reason}` : ""}
                          </>
                        ) : (
                          <>
                            <Badge tone="warning" size="xs" className="mr-1.5">
                              影响依赖项
                            </Badge>
                            关闭「{notice.targetEntry?.name ?? notice.targetSpec}」会影响已启用的「
                            {notice.sourceEntry.name}」
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {impactModal.brokenIndents.length > 0 ? (
                <div className="rounded-lg border border-warning/45 bg-warning/10 p-3 text-xs text-warning">
                  <strong>关闭上级条目将影响 {impactModal.brokenIndents.length} 条已启用的挂靠子条目</strong>
                  <ul className="mt-1 mb-0 list-disc pl-4 text-ink">
                    {impactModal.brokenIndents.map((warn) => (
                      <li key={`${warn.bookName}-${warn.childUid}`}>
                        「{warn.childName}」（挂靠于「{warn.parentName}」）
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {impactModal.suggestions.length > 0 ? (
                <fieldset className="m-0 flex flex-col gap-2 rounded-lg border border-accent/35 bg-accent/6 p-3">
                  <legend className="px-1 text-xs font-semibold text-accent-strong">可选联动调整</legend>
                  {impactModal.suggestions.map((item) => (
                    <label key={item.key} className="flex cursor-pointer items-start gap-2 text-xs text-ink">
                      <input
                        type="checkbox"
                        className="mt-0.5 shrink-0 accent-[var(--accent)]"
                        disabled={saving}
                        checked={checkedSuggestions.has(item.key)}
                        onChange={(event) => onToggleSuggestion(item.key, event.target.checked)}
                      />
                      <span>
                        {item.label}（{item.bookName}）
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
                返回修改
              </Button>
              <Button
                type="button"
                variant={impactModal.impact.protectedCoreDisabled.length > 0 ? "destructive" : "default"}
                disabled={saving}
                onClick={onConfirm}
              >
                {saving ? "保存中…" : error ? "重试保存" : "确认保存"}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
