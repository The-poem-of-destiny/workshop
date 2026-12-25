import type { ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import type { InstalledItem } from "./Installed";
import { installedCopyLabel } from "./installReview";
import { hasPublishedUpdate, isInstalledVersionCurrent, isInstalledVersionUnknown } from "./version-match";

function describeInstanceChoice(item: InstalledItem, project: ProjectSummary): string {
  const currentLabel = project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "当前线上版本";
  const versionText = isInstalledVersionCurrent(item.instance, project)
    ? currentLabel
    : hasPublishedUpdate(item.instance, project)
      ? `待更新（线上最新 ${currentLabel}）`
      : isInstalledVersionUnknown(item.instance)
        ? "本地版本未知"
        : "本地已装版本";
  return `${installedCopyLabel(item.instance)} · ${versionText}`;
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
      <DialogContent layout="stack" heightLimit="workflow" maxWidth="max-w-[600px]">
        <DialogHeader>
          <DialogTitle>选择已安装的副本</DialogTitle>
          <DialogDescription>
            {instanceChoice?.action === "uninstall"
              ? "选一份已安装的内容，下一步核对要移除的条目。"
              : "选一份已安装的内容，下一步核对整个新版会改动哪些条目。"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2 px-5 py-3">
          {installBlock ? <p role="status">{installBlock}</p> : null}
          {installedItems
            .filter((item) => item.instance.projectId === instanceChoice?.project.id)
            .map((item) => (
              <Button
                key={item.instance.instanceId}
                variant="secondary"
                className="h-auto min-h-10 justify-start whitespace-normal py-2 text-left [overflow-wrap:anywhere]"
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
                ：{instanceChoice && describeInstanceChoice(item, instanceChoice.project)}
              </Button>
            ))}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={installing} onClick={() => setInstanceChoice(null)}>
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
