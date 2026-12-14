import type { InstallFileSet, InstallInstance, InstallProject } from "@workshop/contracts";
import type { InstallBridge, InstallCompletion } from "../../lib/install-bridge";
import { confirmBatchPreview } from "./batchQueue";

type BatchUpdateResult =
  | { status: "succeeded"; result: InstallCompletion }
  | { status: "skipped"; detail: string }
  | { status: "cancelled" };

export async function updateBatchItem(
  instance: InstallInstance,
  load: () => Promise<{ project: InstallProject; files: InstallFileSet }>,
  bridge: Pick<InstallBridge, "preview" | "cancel" | "confirm">,
  isCancelled: () => boolean,
): Promise<BatchUpdateResult> {
  if (instance.state !== "clean") {
    return {
      status: "skipped",
      detail: instance.state === "localChanged" ? "有本地修改，请单独核对后更新。" : "无法核对原始内容，请单独更新。",
    };
  }
  const { project, files } = await load();
  if (isCancelled()) return { status: "cancelled" };
  if (files.worldbook && !instance.location.worldbook) {
    return { status: "skipped", detail: "新版本需要选择世界书，请单独更新。" };
  }

  const usesCharacter = Boolean(files.regex || files.start);
  if (usesCharacter && !instance.location.character) {
    return { status: "skipped", detail: "新版本需要指定角色卡，请在目标角色卡中单独更新。" };
  }

  // The host rescans during preview. Never rely on the earlier list alone to authorize a write.
  const preview = await bridge.preview({ action: "update", instanceId: instance.instanceId, project, files });
  const cancelled = isCancelled();
  if (
    cancelled ||
    preview.action !== "update" ||
    preview.instanceId !== instance.instanceId ||
    preview.instance?.state !== "clean" ||
    preview.instance.instanceId !== instance.instanceId ||
    preview.instance.projectId !== instance.projectId ||
    preview.instance.version !== instance.version ||
    preview.instance.location.worldbook !== instance.location.worldbook ||
    preview.instance.location.character !== instance.location.character ||
    (files.worldbook && preview.target.worldbook !== instance.location.worldbook) ||
    (usesCharacter && preview.target.character !== instance.location.character) ||
    preview.playerChanges.length > 0
  ) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return cancelled
      ? { status: "cancelled" }
      : { status: "skipped", detail: "安装状态已变化或有本地修改，请单独核对后更新。" };
  }
  return { status: "succeeded", result: await confirmBatchPreview(bridge, preview) };
}
