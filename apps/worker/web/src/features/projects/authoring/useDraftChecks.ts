import type { VariableUsage } from "@workshop/domain";
import { useMemo } from "react";
import type { AuthorProject } from "../../../api";
import type { useSavedEntries } from "./CurrentVersionEntries";
import { collectCheckerFiles, type LocalCheck, runLocalCheck } from "./checker";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

export function useDraftChecks(
  entry: AuthorProject,
  context: { workingVersionId: string | null; rowVersion: number; readOnly: boolean; projectType: string | null },
  assets: ReturnType<typeof useDraftAssetSelection>,
  inventory: ReturnType<typeof useSavedEntries>,
  usage: VariableUsage,
) {
  const editable = !context.readOnly && Boolean(context.workingVersionId);
  const changed =
    entry.workingVersionId !== context.workingVersionId ||
    entry.rowVersion !== context.rowVersion ||
    inventory.provenance === "changed";
  const loading = inventory.loading || assets.parsingAssets > 0;
  const fileError = Boolean(assets.worldbookError || assets.startError || assets.regexError);
  const saved = inventory.verifiedFiles;
  const worldbook = assets.worldbookUploaded ? null : assets.worldbook;
  const regex = assets.regexUploaded ? null : assets.regexAssets;
  const start = assets.startUploaded ? null : assets.startAsset;
  const { worldbook: books, start: starts, regex: rules } = entry.project.entries;
  return useMemo((): { check: LocalCheck | null; variablePreview: VariableDeclarationPreview | null } => {
    if (!editable) return { check: null, variablePreview: null };
    if (loading) return { check: null, variablePreview: { status: "loading" } };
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
    const draft = { saved, expectedCounts: { worldbook: books, start: starts, regex: rules } };
    const pending = collectCheckerFiles(worldbook, regex ?? [], start);
    return runLocalCheck(pending, usage, draft, context.projectType);
  }, [
    editable,
    changed,
    loading,
    fileError,
    saved,
    books,
    starts,
    rules,
    worldbook,
    regex,
    start,
    usage,
    context.projectType,
  ]);
}
