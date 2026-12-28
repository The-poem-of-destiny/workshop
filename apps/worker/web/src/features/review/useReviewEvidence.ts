import { useState } from "react";
import { api, formatUserError } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { copyToClipboard } from "../../lib/clipboard";
import { downloadFile, downloadMarkdown } from "../../lib/download";

import { buildReviewMarkdown, reviewMarkdownFileName } from "./export-markdown";
import { loadSubmissionSource } from "./source-files";
import type { useReviewDecision } from "./useReviewDecision";
import type { useReviewQueue } from "./useReviewQueue";

type EvidenceKind = "worldbook" | "regex" | "start" | "cover";

type ReviewEvidenceOptions = Pick<
  ReturnType<typeof useReviewQueue> & ReturnType<typeof useReviewDecision>,
  "detail" | "selectedId" | "report" | "diff" | "trimmedReason"
> & { onError: (message: string) => void; onNotice: (message: string) => void };
export function useReviewEvidence({
  detail,
  selectedId,
  report,
  diff,
  trimmedReason,
  onError,
  onNotice,
}: ReviewEvidenceOptions) {
  const [exporting, setExporting] = useState(false);
  const [downloadKind, setDownloadKind] = useState<EvidenceKind | null>(null);
  const exportGuard = useSessionRequestGuard();
  const downloadGuard = useSessionRequestGuard();

  async function exportMarkdown(): Promise<void> {
    if (!detail || !selectedId) return;
    const request = exportGuard.begin();
    setExporting(true);
    try {
      const sourceKinds = (["worldbook", "regex", "start"] as const).filter((kind) =>
        detail.assets.some((asset) => asset.kind === kind),
      );
      const sources = await Promise.all(sourceKinds.map((kind) => loadSubmissionSource(selectedId, kind)));
      if (!request.isCurrent()) return;
      const markdown = buildReviewMarkdown({ detail, report, diff, sources, reason: trimmedReason });
      downloadMarkdown(reviewMarkdownFileName(detail), markdown);
      const copied = await copyToClipboard(markdown, request.isCurrent);
      if (!request.isCurrent()) return;
      onNotice(
        copied
          ? "已下载复核 Markdown，并复制到剪贴板。"
          : "已下载复核 Markdown；浏览器拒绝剪贴板写入，请使用下载的文件。",
      );
    } catch (value) {
      if (request.isCurrent()) onError(formatUserError(value));
    } finally {
      if (request.isCurrent()) setExporting(false);
    }
  }

  async function download(kind: EvidenceKind): Promise<void> {
    if (!selectedId) return;
    const request = downloadGuard.begin();
    setDownloadKind(kind);
    try {
      const blob = await api.adminFile(selectedId, kind);
      if (!request.isCurrent()) return;
      downloadFile(`${selectedId}-${kind}`, blob);
    } catch (value) {
      if (request.isCurrent()) onError(formatUserError(value));
    } finally {
      if (request.isCurrent()) setDownloadKind(null);
    }
  }
  return { exporting, exportMarkdown, downloadKind, download };
}
