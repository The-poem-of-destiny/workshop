import { AlertTriangle, BookOpen } from "lucide-react";
import { useId } from "react";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";
import type { HostContext } from "../installed/useHostConnection";
import type { InstalledWorkspaceCommand } from "../installed/useInstallation";
import { type RegexInitialFilter, RegexManagerTab } from "./RegexManagerTab";
import { type WorldbookInitialProjectFilter, WorldbookTreeTab } from "./WorldbookTreeTab";

export type WorldbookManagerTabId = "worldbooks" | "regexes";

export type { RegexInitialFilter, WorldbookInitialProjectFilter };

export function WorldbookManager({
  activeTab,
  context,
  bridge,
  supported,
  projectTitleMap,
  command,
  onClearCommand,
  isMobile,
  onDirtyChange,
  onHostMutated,
  onReconnect,
}: {
  activeTab: WorldbookManagerTabId;
  context: HostContext | null;
  bridge: WorldbookBridge | null;
  supported: boolean;
  projectTitleMap: ReadonlyMap<string, string>;
  command: InstalledWorkspaceCommand | null;
  onClearCommand: () => void;
  isMobile: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onHostMutated: (uncertain: boolean) => void;
  onReconnect: () => void;
}) {
  const titleId = useId();

  const connected = Boolean(context?.connected);
  // Keep loaded drafts and receipts mounted. A failed probe revokes access
  // to the host until a compatible connection answers again.
  const activeBridge = supported ? bridge : null;
  const heading = activeTab === "regexes" ? "角色正则管理" : "世界书条目管理";
  const subtitle =
    activeTab === "regexes"
      ? "查看并批量开关当前角色卡的局部正则，全局正则仅只读展示；所有读写均在本地酒馆完成，不上传服务器。"
      : "按语义层级浏览并批量开关多本世界书条目；所有读写均在本地酒馆完成，不上传服务器。";

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby={titleId}>
      <header className="flex flex-col gap-1.5">
        <h1 id={titleId} className="m-0 text-heading font-semibold text-ink">
          {heading}
        </h1>
        <p className="m-0 text-compact text-muted">{subtitle}</p>
      </header>

      {!connected && bridge && context && !context.duplicateHost ? (
        <Alert role="status" tone="warning" className="flex flex-wrap items-center justify-between gap-2">
          <span>酒馆连接中断。已加载的内容暂时只读，未保存的改动仍保留在本页。</span>
          <Button type="button" size="sm" variant="secondary" onClick={() => onReconnect()}>
            重新连接
          </Button>
        </Alert>
      ) : !connected ? (
        <div className="flex flex-col items-center gap-2 rounded-[10px] border border-dashed border-border bg-surface/60 px-5 py-10 text-center text-muted">
          <BookOpen className="size-8 text-dim" aria-hidden="true" />
          <p className="m-0 text-sm font-medium text-ink">尚未连接到 SillyTavern 酒馆</p>
          <p className="m-0 max-w-md text-xs leading-relaxed text-muted">
            请从 SillyTavern 角色卡内的「命定创意工坊」入口打开本页面，连接后即可查看并开关本地世界书与角色正则。
          </p>
        </div>
      ) : !activeBridge ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-[10px] border border-warning/45 bg-warning/10 p-4 text-compact text-warning"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div className="flex min-w-0 flex-col gap-1">
            <strong className="text-ink">当前酒馆工坊脚本版本暂不支持「世界书条目与角色正则」管理</strong>
            <p className="m-0 text-xs leading-relaxed text-muted">
              请先更新角色卡内置或官方最新版本的工坊客户端脚本，然后重新打开创意工坊。原有浏览、扫描与安装功能不受影响。
            </p>
          </div>
        </div>
      ) : null}

      {activeTab === "worldbooks" ? (
        <WorldbookTreeTab
          bridge={activeBridge}
          worldbooks={context?.worldbooks ?? null}
          projectTitleMap={projectTitleMap}
          initialProjectFilter={command?.tab === "worldbooks" ? (command.jump ?? null) : null}
          onClearInitialProjectFilter={onClearCommand}
          isMobile={isMobile}
          onDirtyChange={onDirtyChange}
          onHostMutated={onHostMutated}
        />
      ) : (
        <RegexManagerTab
          bridge={activeBridge}
          onReconnect={onReconnect}
          characterName={context?.characterName ?? null}
          characterAvatar={context?.characterAvatar}
          projectTitleMap={projectTitleMap}
          initialFilter={command?.tab === "regexes" ? command.jump : null}
          onClearInitialFilter={onClearCommand}
          onDirtyChange={onDirtyChange}
          onHostMutated={onHostMutated}
        />
      )}
    </section>
  );
}
