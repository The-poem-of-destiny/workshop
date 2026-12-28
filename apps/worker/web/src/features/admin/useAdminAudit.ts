import { type AuditAction, isAuditAction } from "@workshop/domain";
import { useState } from "react";
import { type AdminAuditEvent, api, withErrorPrefix } from "../../api";
import { useLatestRead } from "../../hooks/useLatestRead";

type AuditQuery = { action: AuditAction | ""; cursor?: string };

export function useAdminAudit() {
  const [audit, setAudit] = useState<AdminAuditEvent[]>([]);
  const [auditAction, setAuditAction] = useState<AuditAction | "">("");
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const { state, run } = useLatestRead(
    { input: { action: "" } },
    ({ action, cursor }: AuditQuery) => {
      if (!cursor) {
        setAudit([]);
        setAuditCursor(null);
      }
      return api.auditEvents({ action: action || undefined, cursor });
    },
    (result, { cursor }) => {
      setAudit((previous) => (cursor ? [...previous, ...result.items] : result.items));
      setAuditCursor(result.nextCursor);
    },
  );
  return {
    auditBusy: state.stage === "busy" && !state.input.cursor,
    refreshAudit: () => run({ action: auditAction }),
    loadNextPage: () => run({ action: auditAction, cursor: auditCursor ?? undefined }),
    auditAction,
    changeAuditAction(action: string) {
      if (action !== "" && !isAuditAction(action)) throw new Error(`Invalid audit action: ${action}`);
      setAuditAction(action);
      void run({ action });
    },
    audit,
    auditCursor,
    auditLoadingMore: state.stage === "busy" && !!state.input.cursor,
    auditError: state.stage === "failed" ? withErrorPrefix("审计日志加载失败：", state.cause) : null,
  };
}
