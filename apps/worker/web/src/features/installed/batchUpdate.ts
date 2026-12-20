import type { InstallFileSet, InstallInstance, InstallProject } from "@workshop/contracts";
import type { InstallBridge } from "../../lib/install-bridge";
import { type BatchStep, confirmBatchPreview } from "./batchQueue";
import { formatLocationLabel, localChangeRisk, matchesInstallIntent } from "./installReview";

export async function updateBatchItem(
  instance: InstallInstance,
  load: () => Promise<{ project: InstallProject; files: InstallFileSet }>,
  bridge: Pick<InstallBridge, "preview" | "cancel" | "confirm">,
  isCancelled: () => boolean,
): Promise<BatchStep> {
  const skip = (reason: string) => ({
    status: "skipped" as const,
    detail: `${formatLocationLabel(instance.location)}：${reason}，请单独更新。`,
  });
  if (instance.state !== "clean") return skip(instance.state === "localChanged" ? "有本地修改" : "无法核对原始内容");
  const { project, files } = await load();
  if (isCancelled()) return { status: "cancelled" };
  if (files.worldbook && !instance.location.worldbook) {
    return skip("新版本需要选择世界书");
  }

  const usesCharacter = Boolean(files.regex || files.start);
  if (usesCharacter && !instance.location.character) {
    return skip("新版本需要指定角色卡");
  }

  // The host rescans during preview. Never rely on the earlier list alone to authorize a write.
  const intent = { action: "update" as const, instanceId: instance.instanceId, project, files };
  const preview = await bridge.preview(intent);
  const cancelled = isCancelled();
  const risk = localChangeRisk(preview);
  if (
    cancelled ||
    risk ||
    !matchesInstallIntent(intent, preview) ||
    preview.bindingCharacter !== undefined ||
    !preview.instance ||
    preview.instance.projectId !== instance.projectId ||
    preview.instance.version !== instance.version ||
    preview.instance.location.worldbook !== instance.location.worldbook ||
    preview.instance.location.character !== instance.location.character ||
    preview.target.worldbook !== (files.worldbook ? instance.location.worldbook : null) ||
    preview.target.character !== (usesCharacter ? instance.location.character : null)
  ) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return cancelled
      ? { status: "cancelled" }
      : skip(risk === "unknown" ? "无法核对原始内容" : risk ? "有本地修改" : "安装状态已变化");
  }
  return confirmBatchPreview(bridge, preview);
}
