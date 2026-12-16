import type { CheckerFile } from "@workshop/content";
import type { VariableUsage } from "@workshop/domain";
import { useMemo } from "react";
import type { AuthorProject } from "../../../api";
import type { useSavedEntries } from "./CurrentVersionEntries";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import { previewVariableDeclarations, type VariableDeclarationPreview } from "./variableDeclarationPreview";

export function useVariableDeclarationPreview(
  entry: AuthorProject,
  context: { workingVersionId: string | null; rowVersion: number; readOnly: boolean },
  assets: ReturnType<typeof useDraftAssetSelection>,
  inventory: ReturnType<typeof useSavedEntries>,
  usage: VariableUsage,
): VariableDeclarationPreview | null {
  const editable = !context.readOnly && Boolean(context.workingVersionId);
  const revisionAligned =
    entry.workingVersionId === context.workingVersionId && entry.rowVersion === context.rowVersion;
  const loading = inventory.loading || inventory.variableProvenance === "checking" || assets.parsingAssets > 0;
  const revisionChanged = inventory.variableProvenance === "changed";
  const fileError = Boolean(assets.worldbookError || assets.startError);
  const savedFiles = inventory.variableFiles;
  const pendingWorldbook = assets.worldbookUploaded ? null : assets.worldbook;
  const pendingStart = assets.startUploaded ? null : assets.startAsset;
  const { worldbook: savedWorldbookCount, start: savedStartCount } = entry.project.entries;
  return useMemo(() => {
    if (!editable) return null;
    if (loading) return { status: "loading" };
    if (!revisionAligned || revisionChanged) {
      return {
        status: "incomplete",
        message: "项目内容已在别处更新。请保留这里未保存的修改，重新打开项目核对最新版本。",
        retryable: true,
      };
    }
    if (fileError) return { status: "incomplete", message: "请先在「版本更新与文件」重新选择读取失败的文件。" };
    if (!savedFiles) {
      return { status: "incomplete", message: "暂时无法读取已保存文件，请重新检查。", retryable: true };
    }
    const selected: Partial<Record<"worldbook" | "start", CheckerFile>> = {};
    if (pendingWorldbook) {
      selected.worldbook = { type: "worldbook", fileName: pendingWorldbook.file.name, text: pendingWorldbook.text };
    }
    if (pendingStart) {
      selected.start = { type: "start", fileName: pendingStart.file.name, text: pendingStart.text };
    }
    return previewVariableDeclarations(
      {
        saved: savedFiles,
        expectedCounts: { worldbook: savedWorldbookCount, start: savedStartCount },
        selected,
      },
      usage,
    );
  }, [
    editable,
    revisionAligned,
    revisionChanged,
    loading,
    fileError,
    savedFiles,
    savedWorldbookCount,
    savedStartCount,
    pendingWorldbook,
    pendingStart,
    usage,
  ]);
}
