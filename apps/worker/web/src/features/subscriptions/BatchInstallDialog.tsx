import { clsx } from "clsx";
import { useState } from "react";
import type { ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import { BatchTaskDialog, type useBatchTask } from "../installed/BatchResults";
import {
  BATCH_ITEM_ROW_CLASS,
  BATCH_LIST_CLASS,
  INSTALL_LEGEND_CLASS,
  INSTALL_OPTION_CLASS,
  INSTALL_TARGETS_CLASS,
} from "../installed/installDialogStyles";
import type { useInstallation } from "../installed/useInstallation";
import { WorldbookTargetFields } from "../installed/WorldbookTargetFields";
import { resolveWorldbookTarget } from "../installed/worldbookTarget";
import { idsOf, selectedSubscriptions } from "./subscriptionList";

export function BatchInstallDialog({
  subscribedItems,
  visible,
  task,
  install,
}: {
  subscribedItems: ProjectSummary[];
  visible: ProjectSummary[];
  task: ReturnType<typeof useBatchTask>;
  install: ReturnType<typeof useInstallation>["subscriptions"];
}) {
  const { bookGroups, characterName, installBlock, onBatchInstall, onInspect } = install;
  const [selectedIds, setSelectedIds] = useState(() => idsOf(visible));
  const [targetName, setTargetName] = useState(bookGroups.primary ?? bookGroups.available[0] ?? "");
  const [create, setCreate] = useState(false);
  const [allowOverwriteAnomalies, setAllowOverwrite] = useState(false);
  const choice = resolveWorldbookTarget(targetName, create, bookGroups, characterName, "batch");
  const selected = selectedSubscriptions(subscribedItems, selectedIds);
  const selectedCount = selected.length;

  function onStart() {
    if (installBlock || !selectedCount) return;
    void task.start(selectedCount, selected[0]!.title, (options) =>
      onBatchInstall(selected, { ...options, ...choice.options, allowOverwriteAnomalies }),
    );
  }
  return (
    <BatchTaskDialog
      task={task}
      action="安装"
      title="一键批量安装订阅项目"
      runningDescription="正在依次下载并安装已选项目，请勿关闭酒馆或切换角色卡。"
      prepareDescription="选择要安装的项目与目标世界书，系统将按顺序自动装入酒馆。"
      canStart={selectedCount > 0 && !installBlock}
      total={selectedCount}
      onStart={onStart}
      onInspect={onInspect}
    >
      <fieldset className={INSTALL_TARGETS_CLASS}>
        <legend className={INSTALL_LEGEND_CLASS}>目标世界书（用于包含世界书条目的项目）</legend>
        <WorldbookTargetFields
          choice={choice}
          onCreateChange={setCreate}
          onTargetChange={setTargetName}
          bookGroups={bookGroups}
          activeCharacter={characterName}
        />
      </fieldset>

      <label
        className={clsx(
          INSTALL_OPTION_CLASS,
          "cursor-pointer rounded-lg border px-3 py-2.5 transition-colors",
          allowOverwriteAnomalies ? "border-warning/45 bg-warning/8" : "border-border bg-surface/60",
        )}
      >
        <input
          type="checkbox"
          checked={allowOverwriteAnomalies}
          onChange={(event) => setAllowOverwrite(event.target.checked)}
        />
        <span>目标位置已有同作品内容或残留时，清理旧内容并覆盖安装</span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2 text-compact">
        <strong>
          选择项目（已选 {selectedCount} / {subscribedItems.length}）
        </strong>
        <div className="flex gap-1.5">
          <Button type="button" size="sm" variant="secondary" onClick={() => setSelectedIds(idsOf(subscribedItems))}>
            全选（{subscribedItems.length}）
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
            清空
          </Button>
        </div>
      </div>
      <ul className={BATCH_LIST_CLASS}>
        {subscribedItems.map((project) => (
          <li key={project.id} className={BATCH_ITEM_ROW_CLASS}>
            <label className="inline-flex min-w-0 cursor-pointer items-center gap-2 [&_input]:accent-[var(--accent)]">
              <input
                type="checkbox"
                checked={selectedIds.has(project.id)}
                onChange={() =>
                  setSelectedIds((current) => {
                    const next = new Set(current);
                    if (!next.delete(project.id)) next.add(project.id);
                    return next;
                  })
                }
              />
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{project.title}</span>
            </label>
            <span className="text-xs text-dim">
              {project.author.name}
              {project.includedTypes.length ? ` · ${project.includedTypes.join("、")}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </BatchTaskDialog>
  );
}
