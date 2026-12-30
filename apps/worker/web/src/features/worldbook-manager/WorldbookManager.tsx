import { AlertTriangle, BookOpen } from "lucide-react";
import { useId, useMemo } from "react";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";
import type { InstalledItem } from "../installed/Installed";
import type { HostContext } from "../installed/useHostConnection";
import { type RegexInitialFilter, RegexManagerTab } from "./RegexManagerTab";
import { type WorldbookInitialProjectFilter, WorldbookTreeTab } from "./WorldbookTreeTab";

export type WorldbookManagerTabId = "worldbooks" | "regexes";

export type { RegexInitialFilter, WorldbookInitialProjectFilter };

export function WorldbookManager({
  activeTab,
  context,
  bridge,
  supported,
  installedItems,
  initialProjectFilter,
  onClearInitialProjectFilter,
  initialRegexFilter,
  onClearInitialRegexFilter,
  isMobile,
  onDirtyChange,
  onHostMutated,
}: {
  activeTab: WorldbookManagerTabId;
  context: HostContext | null;
  bridge: WorldbookBridge | null;
  supported: boolean;
  installedItems: InstalledItem[];
  initialProjectFilter: WorldbookInitialProjectFilter | null;
  onClearInitialProjectFilter: () => void;
  initialRegexFilter?: RegexInitialFilter | null;
  onClearInitialRegexFilter?: () => void;
  isMobile: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onHostMutated: () => void;
}) {
  const titleId = useId();

  const projectTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < installedItems.length; i += 1) {
      const item = installedItems[i]!;
      if (item.project?.title) {
        map.set(item.instance.projectId, item.project.title);
      }
    }
    return map;
  }, [installedItems]);

  const connected = Boolean(context?.connected);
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

      {!connected ? (
        <div className="flex flex-col items-center gap-2 rounded-[10px] border border-dashed border-border bg-surface/60 px-5 py-10 text-center text-muted">
          <BookOpen className="size-8 text-dim" aria-hidden="true" />
          <p className="m-0 text-sm font-medium text-ink">尚未连接到 SillyTavern 酒馆</p>
          <p className="m-0 max-w-md text-xs leading-relaxed text-muted">
            请从 SillyTavern 角色卡内的「命定创意工坊」入口打开本页面，连接后即可查看并开关本地世界书与角色正则。
          </p>
        </div>
      ) : !supported || !bridge ? (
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
      ) : activeTab === "worldbooks" ? (
        <WorldbookTreeTab
          bridge={bridge}
          worldbooks={context?.worldbooks ?? null}
          installedItems={installedItems}
          projectTitleMap={projectTitleMap}
          initialProjectFilter={initialProjectFilter}
          onClearInitialProjectFilter={onClearInitialProjectFilter}
          isMobile={isMobile}
          onDirtyChange={onDirtyChange}
          onHostMutated={onHostMutated}
        />
      ) : (
        <RegexManagerTab
          bridge={bridge}
          characterName={context?.characterName ?? null}
          projectTitleMap={projectTitleMap}
          initialFilter={initialRegexFilter ?? null}
          onClearInitialFilter={onClearInitialRegexFilter}
          onDirtyChange={onDirtyChange}
          onHostMutated={onHostMutated}
        />
      )}
    </section>
  );
}
