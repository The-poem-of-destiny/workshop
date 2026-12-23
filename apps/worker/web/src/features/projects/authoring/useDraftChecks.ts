import type { VariableUsage } from "@workshop/domain";
import { useEffect, useMemo, useState } from "react";
import { type AuthorProject, formatUserError } from "../../../api";
import { isCheckerAbortError } from "../../../lib/checkerWorkerClient";
import type { useSavedEntries } from "./CurrentVersionEntries";
import { collectCheckerFiles, type LocalCheck, runLocalCheck } from "./checker";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

interface DraftCheckOutcome {
  check: LocalCheck | null;
  variablePreview: VariableDeclarationPreview | null;
}

export function useDraftChecks(
  entry: AuthorProject,
  context: { workingVersionId: string | null; rowVersion: number; readOnly: boolean; syncing?: boolean },
  assets: ReturnType<typeof useDraftAssetSelection>,
  inventory: ReturnType<typeof useSavedEntries>,
  usage: VariableUsage,
): DraftCheckOutcome {
  const editable = !context.readOnly && Boolean(context.workingVersionId);
  const changed =
    entry.workingVersionId !== context.workingVersionId ||
    entry.rowVersion !== context.rowVersion ||
    inventory.provenance === "changed";
  const loading = inventory.loading || assets.parsingAssets > 0 || Boolean(context.syncing && changed);
  const fileError = Boolean(assets.worldbookError || assets.startError || assets.regexError);
  const saved = inventory.verifiedFiles;
  const worldbook = assets.worldbookUploaded ? null : assets.worldbook;
  const regex = assets.regexUploaded ? null : assets.regexAssets;
  const start = assets.startUploaded ? null : assets.startAsset;
  const { worldbook: books, start: starts, regex: rules } = entry.project.entries;

  const projectId = entry.project.id;
  const versionKey = `${projectId}:${context.workingVersionId ?? ""}`;
  const job = useMemo(() => {
    if (!editable || loading || changed || fileError || !saved) return null;
    return { projectId, versionKey, saved, books, starts, rules, worldbook, regex, start, usage };
  }, [
    editable,
    projectId,
    versionKey,
    loading,
    changed,
    fileError,
    saved,
    books,
    starts,
    rules,
    worldbook,
    regex,
    start,
    usage,
  ]);

  const [computed, setComputed] = useState<{
    projectId: string;
    versionKey: string;
    job: NonNullable<typeof job>;
    result: DraftCheckOutcome;
  } | null>(null);

  useEffect(() => {
    if (!job) return;
    const controller = new AbortController();
    const draft = { saved: job.saved, expectedCounts: { worldbook: job.books, start: job.starts, regex: job.rules } };
    const pending = collectCheckerFiles(job.worldbook, job.regex ?? [], job.start);
    void runLocalCheck(pending, job.usage, draft, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          setComputed({ projectId: job.projectId, versionKey: job.versionKey, job, result });
        }
      },
      (reason: unknown) => {
        if (controller.signal.aborted || isCheckerAbortError(reason)) return;
        setComputed({
          projectId: job.projectId,
          versionKey: job.versionKey,
          job,
          result: {
            check: null,
            variablePreview: {
              status: "incomplete",
              message: formatUserError(reason),
              retryable: true,
            },
          },
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [job]);

  return useMemo((): DraftCheckOutcome => {
    if (!editable) return { check: null, variablePreview: null };
    // Keep the previous check panel mounted across same-project revision switches (e.g. copy-on-write
    // entry deletion) while the new revision loads and re-checks, avoiding layout collapse.
    const staleCheck = computed && computed.projectId === projectId ? computed.result.check : null;
    if (loading) return { check: staleCheck, variablePreview: { status: "loading" } };
    if (changed || fileError || !saved) {
      return {
        check: null,
        variablePreview: {
          status: "incomplete",
          message: changed
            ? "项目内容已在别处更新。请保留这里未保存的修改，重新打开项目核对最新版本。"
            : fileError
              ? "请先在「版本更新与文件」重新选择读取失败的文件。"
              : "暂时无法读取已保存文件，请重新检查。",
          retryable: !fileError,
        },
      };
    }
    if (computed && computed.job === job) return computed.result;
    return { check: staleCheck, variablePreview: { status: "loading" } };
  }, [editable, projectId, loading, changed, fileError, saved, computed, job]);
}
