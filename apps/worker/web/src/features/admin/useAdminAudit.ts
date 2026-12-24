import { type AuditAction, isAuditAction } from "@workshop/domain";
import { useEffect, useEffectEvent, useState } from "react";
import { type AdminAuditEvent, api, type UserFacingError, withErrorPrefix } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";

export function useAdminAudit() {
  const [audit, setAudit] = useState<AdminAuditEvent[]>([]);
  const [auditAction, setAuditAction] = useState<AuditAction | "">("");
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditError, setAuditError] = useState<UserFacingError | null>(null);
  const guard = useSessionRequestGuard();

  async function loadAudit(action: AuditAction | "", cursor?: string): Promise<void> {
    setAuditError(null);
    const req = guard.begin();
    if (cursor) {
      setAuditLoadingMore(true);
    } else {
      setAuditBusy(true);
      // A fresh first page invalidates pagination from the previous filter result set.
      setAuditCursor(null);
      setAudit([]);
    }
    try {
      const result = await api.auditEvents({ action: action || undefined, cursor });
      if (!req.isCurrent()) return;
      setAudit((previous) => (cursor ? [...previous, ...result.items] : result.items));
      setAuditCursor(result.nextCursor);
    } catch (value) {
      if (!req.isCurrent()) return;
      setAuditError(withErrorPrefix("审计日志加载失败：", value));
    } finally {
      if (req.isCurrent()) {
        setAuditBusy(false);
        setAuditLoadingMore(false);
      }
    }
  }

  const loadInitial = useEffectEvent(() => loadAudit(""));
  useEffect(() => {
    void loadInitial();
  }, []);

  function changeAuditAction(action: string): void {
    if (action !== "" && !isAuditAction(action)) {
      throw new Error(`Invalid audit action: ${action}`);
    }
    const parsed: AuditAction | "" = action;
    setAuditAction(parsed);
    void loadAudit(parsed);
  }
  return { auditBusy, loadAudit, auditAction, changeAuditAction, audit, auditCursor, auditLoadingMore, auditError };
}
