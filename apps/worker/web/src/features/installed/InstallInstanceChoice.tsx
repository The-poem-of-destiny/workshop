import type { InstallInstance } from "@workshop/contracts";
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
import { installedCopyChoices } from "./installReview";

export function InstallInstanceChoice({
  instanceChoice,
  setInstanceChoice,
  installing,
  installBlock,
  begin,
  copiesFor,
}: {
  instanceChoice: { project: ProjectSummary; action: "update" | "uninstall" } | null;
  setInstanceChoice: (value: { project: ProjectSummary; action: "update" | "uninstall" } | null) => void;
  installing: boolean;
  installBlock: string | null;
  begin: (action: "uninstall" | "update", project: ProjectSummary, source: InstallInstance) => Promise<void>;
  copiesFor: (projectId: string) => readonly InstallInstance[];
}) {
  const choices = instanceChoice
    ? installedCopyChoices(copiesFor(instanceChoice.project.id), instanceChoice.project)
    : [];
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
          {choices.map(({ instance, versionState, label }) => (
            <Button
              key={instance.instanceId}
              variant="secondary"
              className="h-auto! min-h-10 shrink-0 justify-start! py-2 text-left"
              disabled={installing || Boolean(installBlock)}
              onClick={() => {
                if (!instanceChoice) return;
                void begin(instanceChoice.action, instanceChoice.project, instance);
              }}
            >
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                {instanceChoice?.action === "uninstall" ? "卸载" : versionState === "unknown" ? "应用当前版" : "更新"}：
                {label}
              </span>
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
