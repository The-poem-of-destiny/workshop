import { BookOpen, Layers, Regex } from "lucide-react";
import { lazy, useCallback, useEffect, useId, useState } from "react";
import type { ProjectSummary } from "../../api";
import { DeferredView } from "../../components/DeferredView";
import { handleTabListKeyDown, TabButton } from "../../components/ui/tabs";
import { useDirtyRevision, useReportDirtyState } from "../../hooks/useReportDirtyState";
import { ManualContentWorkspace } from "./ManualContent";
import type { InstalledWorkspaceCommand, InstalledWorkspaceTab, useInstallation } from "./useInstallation";

const Installed = lazy(() => import("./Installed").then((module) => ({ default: module.Installed })));
const WorldbookManager = lazy(() =>
  import("../worldbook-manager/WorldbookManager").then((module) => ({ default: module.WorldbookManager })),
);

const INSTALLED_SUB_TABS: ReadonlyArray<{ id: InstalledWorkspaceTab; label: string }> = [
  { id: "mods", label: "工坊模组" },
  { id: "worldbooks", label: "世界书条目" },
  { id: "regexes", label: "角色正则" },
];

function initialTab(): InstalledWorkspaceTab {
  if (import.meta.env.DEV) {
    const params = new URLSearchParams(location.search);
    const debugTab = params.get("debug-tab");
    if (debugTab === "worldbooks" || debugTab === "regexes") return debugTab;
    if (params.get("debug-view") === "worldbook") return "worldbooks";
  }
  return "mods";
}

export function InstalledWorkspace({
  state: { command, onClearCommand, manager, panel },
  onDirtyChange,
  onOpenProject,
  onSearchWorkshop,
  onReinstall,
  isMobile,
}: {
  state: ReturnType<typeof useInstallation>["workspace"];
  onDirtyChange: (dirty: boolean) => void;
  onOpenProject: (project: ProjectSummary) => void;
  onSearchWorkshop: (query: string) => void;
  onReinstall: () => void;
  isMobile: boolean;
}) {
  const [target, setTarget] = useState<InstalledWorkspaceCommand | { tab: InstalledWorkspaceTab }>(
    () => command ?? { tab: initialTab() },
  );
  const activeTab = target.tab;
  const pending = "jump" in target && target.jump ? target : null;
  const [visited, setVisited] = useState([activeTab]);
  if (!visited.includes(activeTab)) setVisited([...visited, activeTab]);
  const [worldbookDirty, setWorldbookDirty] = useDirtyRevision();
  const [regexDirty, setRegexDirty] = useDirtyRevision();
  const tabIdPrefix = useId();

  // Keep a lazy jump local to this visit. A late dismissal cannot consume a newer target.
  useEffect(() => {
    if (!command) return;
    if (command !== target) setTarget(command);
    onClearCommand();
  }, [command, onClearCommand, target]);
  const clearJump = useCallback(
    () => setTarget((current) => (current === pending ? { tab: current.tab } : current)),
    [pending],
  );
  function selectTab(tab: InstalledWorkspaceTab) {
    if (tab !== activeTab) setTarget({ tab });
  }
  useReportDirtyState(Boolean(worldbookDirty || regexDirty), onDirtyChange, [worldbookDirty, regexDirty]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div
        role="tablist"
        aria-label="已安装与本地管理"
        className="flex flex-wrap items-center gap-2 border-b border-border pb-2.5"
      >
        {INSTALLED_SUB_TABS.map((tab) => {
          const Icon = tab.id === "mods" ? BookOpen : tab.id === "worldbooks" ? Layers : Regex;
          const dirty = tab.id === "worldbooks" ? worldbookDirty : tab.id === "regexes" ? regexDirty : false;
          return (
            <TabButton
              key={tab.id}
              id={`${tabIdPrefix}-${tab.id}`}
              panelId={`${tabIdPrefix}-panel-${tab.id}`}
              active={activeTab === tab.id}
              variant="pill"
              onClick={() => selectTab(tab.id)}
              onKeyDown={(event) =>
                handleTabListKeyDown(event, INSTALLED_SUB_TABS, activeTab, selectTab, "horizontal", tabIdPrefix)
              }
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
              {dirty ? (
                <>
                  <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                  <span className="sr-only">有未保存改动</span>
                </>
              ) : null}
            </TabButton>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`${tabIdPrefix}-panel-mods`}
        aria-labelledby={`${tabIdPrefix}-mods`}
        hidden={activeTab !== "mods"}
      >
        <DeferredView title="已安装">
          <Installed
            {...panel}
            onOpen={(item) => {
              if (item.project) onOpenProject(item.project);
            }}
            onSearchWorkshop={onSearchWorkshop}
            onReinstall={onReinstall}
          />
          {import.meta.env.VITE_WORKSHOP_MANUAL_ASSOCIATION === "1" ? <ManualContentWorkspace /> : null}
        </DeferredView>
      </div>

      {(["worldbooks", "regexes"] as const).map((tab) => {
        const books = tab === "worldbooks";
        return (
          <div
            role="tabpanel"
            key={tab}
            id={`${tabIdPrefix}-panel-${tab}`}
            aria-labelledby={`${tabIdPrefix}-${tab}`}
            hidden={activeTab !== tab}
          >
            {visited.includes(tab) && (
              <DeferredView title={books ? "世界书条目管理" : "角色正则管理"}>
                <WorldbookManager
                  {...manager}
                  activeTab={tab}
                  command={pending?.tab === tab ? pending : null}
                  onClearCommand={clearJump}
                  isMobile={isMobile}
                  onDirtyChange={books ? setWorldbookDirty : setRegexDirty}
                />
              </DeferredView>
            )}
          </div>
        );
      })}
    </div>
  );
}
