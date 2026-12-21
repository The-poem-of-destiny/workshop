import type { ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import type { InstalledItem } from "./Installed";
import { hasPublishedUpdate, isInstalledVersionCurrent, isInstalledVersionUnknown } from "./version-match";

function describeInstanceChoice(item: InstalledItem): string {
  const parts: string[] = [];
  if (item.instance.location.worldbook) parts.push(`世界书「${item.instance.location.worldbook}」`);
  if (item.instance.location.character) parts.push(`角色卡「${item.instance.location.character}」`);
  const locationText = parts.length > 0 ? parts.join(" · ") : "当前位置";
  const currentLabel = item.project?.versionLabel ? `v${item.project.versionLabel.replace(/^v/i, "")}` : "当前线上版本";
  const versionText = isInstalledVersionCurrent(item.instance, item.project)
    ? currentLabel
    : hasPublishedUpdate(item.instance, item.project)
      ? `待更新（线上最新 ${currentLabel}）`
      : isInstalledVersionUnknown(item.instance)
        ? "本地版本未知"
        : "本地已装版本";
  return `${locationText} · ${versionText}`;
}

export function InstallInstanceChoice({
  instanceChoice,
  setInstanceChoice,
  installing,
  installBlock,
  prepareInstall,
  instanceOperation,
  installedItems,
}: {
  instanceChoice: { project: ProjectSummary; action: "update" | "uninstall" } | null;
  setInstanceChoice: (value: { project: ProjectSummary; action: "update" | "uninstall" } | null) => void;
  installing: boolean;
  installBlock: string | null;
  prepareInstall: (project: ProjectSummary, action?: "install" | "update", instanceId?: string) => Promise<void>;
  instanceOperation: (item: InstalledItem, action: "uninstall" | "migrate") => void;
  installedItems: InstalledItem[];
}) {
  return (
    <Dialog
      open={instanceChoice !== null}
      onOpenChange={(open) => {
        if (!open && !installing) setInstanceChoice(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>选择要操作的位置</DialogTitle>
          <DialogDescription>每次操作只针对你选择的位置，不会自动改动其他位置。</DialogDescription>
        </DialogHeader>
        {installBlock ? <p role="status">{installBlock}</p> : null}
        {installedItems
          .filter((item) => item.instance.projectId === instanceChoice?.project.id)
          .map((item) => (
            <Button
              key={item.instance.instanceId}
              variant="secondary"
              disabled={installing || Boolean(installBlock)}
              onClick={() => {
                if (!instanceChoice) return;
                if (instanceChoice.action === "uninstall") instanceOperation(item, "uninstall");
                else void prepareInstall(instanceChoice.project, "update", item.instance.instanceId);
              }}
            >
              {instanceChoice?.action === "uninstall"
                ? "卸载"
                : isInstalledVersionUnknown(item.instance)
                  ? "应用当前版"
                  : "更新"}
              ：{describeInstanceChoice(item)}
            </Button>
          ))}
        <Button variant="ghost" disabled={installing} onClick={() => setInstanceChoice(null)}>
          取消
        </Button>
      </DialogContent>
    </Dialog>
  );
}
