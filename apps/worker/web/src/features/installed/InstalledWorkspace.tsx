import type { InstallUnmanagedGroup } from "@workshop/contracts";
import { BookOpen, Layers, Regex } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { lazy, useCallback, useEffect, useId, useRef, useState } from "react";
import { handleTabListKeyDown, TabButton } from "../../components/ui/tabs";
import type {
  RegexInitialFilter,
  WorldbookInitialProjectFilter,
  WorldbookManagerTabId,
} from "../worldbook-manager/WorldbookManager";
import type { useHostConnection } from "./useHostConnection";
import type { useInstalledProjects } from "./useInstalledProjects";

const WorldbookManager = lazy(() =>
  import("../worldbook-manager/WorldbookManager").then((module) => ({ default: module.WorldbookManager })),
);

export type InstalledWorkspaceTab = "mods" | WorldbookManagerTabId;

export interface InstalledWorkspaceCommand {
  tab: InstalledWorkspaceTab;
  projectFilter?: WorldbookInitialProjectFilter;
  regexFilter?: RegexInitialFilter;
  nonce: number;
}

export function useInstalledWorkspaceCommands({
  setView,
  clearSavedScroll,
  setSelected,
  setInstallTarget,
  prepareInstallInspection,
}: {
  setView: (view: "installed") => Promise<boolean>;
  clearSavedScroll: () => void;
  setSelected: (project: null) => void;
  setInstallTarget: (target: null) => void;
  prepareInstallInspection: () => void;
}) {
  const [installedCommand, setInstalledCommand] = useState<InstalledWorkspaceCommand | null>(null);
  const installedCommandNonceRef = useRef(0);
  const issueInstalledCommand = useCallback(
    (
      tab: InstalledWorkspaceTab,
      filters?: {
        projectFilter?: Omit<WorldbookInitialProjectFilter, "nonce">;
        regexFilter?: Omit<RegexInitialFilter, "nonce">;
      },
    ) => {
      installedCommandNonceRef.current += 1;
      const nonce = installedCommandNonceRef.current;
      setInstalledCommand({
        tab,
        ...(filters?.projectFilter ? { projectFilter: { ...filters.projectFilter, nonce } } : {}),
        ...(filters?.regexFilter ? { regexFilter: { ...filters.regexFilter, nonce } } : {}),
        nonce,
      });
    },
    [],
  );
  const clearInstalledCommand = useCallback(() => {
    setInstalledCommand(null);
  }, []);
  const inspectInstall = () => {
    void setView("installed").then((moved) => {
      if (!moved) return;
      clearSavedScroll();
      setSelected(null);
      setInstallTarget(null);
      prepareInstallInspection();
      issueInstalledCommand("mods");
    });
  };
  const openWorldbookManager = useCallback(() => {
    void setView("installed").then((moved) => {
      if (!moved) return;
      clearSavedScroll();
      setSelected(null);
      issueInstalledCommand("worldbooks");
    });
  }, [clearSavedScroll, issueInstalledCommand, setSelected, setView]);
  const openWorldbookEntriesForItem = useCallback(
    (item: {
      instance: { projectId: string; location: { worldbook: string | null } };
      project?: { title?: string } | null;
    }) => {
      void setView("installed").then((moved) => {
        if (!moved) return;
        clearSavedScroll();
        setSelected(null);
        issueInstalledCommand("worldbooks", {
          projectFilter: {
            projectId: item.instance.projectId,
            projectTitle: item.project?.title,
            worldbook: item.instance.location.worldbook,
          },
        });
      });
    },
    [clearSavedScroll, issueInstalledCommand, setSelected, setView],
  );
  const openUnmanagedGroup = useCallback(
    (group: InstallUnmanagedGroup) => {
      void setView("installed").then((moved) => {
        if (!moved) return;
        clearSavedScroll();
        setSelected(null);
        if (group.kind === "worldbook") {
          issueInstalledCommand("worldbooks", {
            projectFilter: {
              worldbook: group.location.worldbook,
              origin: "workshop",
              search: group.groupName ?? "[工坊]",
            },
          });
        } else {
          issueInstalledCommand("regexes", {
            regexFilter: {
              search: group.groupName ?? "[工坊]",
              workshopOnly: true,
            },
          });
        }
      });
    },
    [clearSavedScroll, issueInstalledCommand, setSelected, setView],
  );
  return {
    installedCommand,
    clearInstalledCommand,
    inspectInstall,
    openWorldbookManager,
    openWorldbookEntriesForItem,
    openUnmanagedGroup,
  };
}

const INSTALLED_SUB_TABS: ReadonlyArray<{ id: InstalledWorkspaceTab; label: string }> = [
  { id: "mods", label: "工坊模组" },
  { id: "worldbooks", label: "世界书条目" },
  { id: "regexes", label: "角色正则" },
];

const NOOP = () => undefined;

function resolveInitialInstalledSubTab(command: InstalledWorkspaceCommand | null): InstalledWorkspaceTab {
  if (command) return command.tab;
  if (import.meta.env.DEV) {
    const params = new URLSearchParams(location.search);
    const debugTab = params.get("debug-tab");
    if (debugTab === "worldbooks" || debugTab === "regexes") return debugTab;
    if (params.get("debug-view") === "worldbook") return "worldbooks";
  }
  return "mods";
}

export function InstalledWorkspace({
  command,
  onClearCommand,
  onDirtyChange,
  DeferredWrapper,
  installedPanel,
  context,
  worldbookBridge,
  worldbookManagerSupported,
  installedItems,
  isMobile,
  onHostMutated,
}: {
  command: InstalledWorkspaceCommand | null;
  onClearCommand: () => void;
  onDirtyChange: (dirty: boolean) => void;
  DeferredWrapper: ComponentType<{ title: string; children: ReactNode }>;
  installedPanel: ReactNode;
  context: ReturnType<typeof useHostConnection>["context"];
  worldbookBridge: ReturnType<typeof useHostConnection>["worldbookBridge"];
  worldbookManagerSupported: boolean;
  installedItems: ReturnType<typeof useInstalledProjects>["installedItems"];
  isMobile: boolean;
  onHostMutated: () => void;
}) {
  const [activeTab, setActiveTab] = useState<InstalledWorkspaceTab>(() => resolveInitialInstalledSubTab(command));
  const [hasVisitedWorldbooks, setHasVisitedWorldbooks] = useState(
    () => resolveInitialInstalledSubTab(command) === "worldbooks",
  );
  const [hasVisitedRegexes, setHasVisitedRegexes] = useState(
    () => resolveInitialInstalledSubTab(command) === "regexes",
  );
  const [pendingProjectFilter, setPendingProjectFilter] = useState<WorldbookInitialProjectFilter | null>(
    () => command?.projectFilter ?? null,
  );
  const [pendingRegexFilter, setPendingRegexFilter] = useState<RegexInitialFilter | null>(
    () => command?.regexFilter ?? null,
  );
  const [worldbookDirty, setWorldbookDirty] = useState(false);
  const [regexDirty, setRegexDirty] = useState(false);
  const consumedNonceRef = useRef<number | null>(null);
  const tabIdPrefix = useId();

  const selectTab = useCallback((next: InstalledWorkspaceTab) => {
    setActiveTab(next);
    if (next === "worldbooks") {
      setHasVisitedWorldbooks(true);
      setPendingRegexFilter(null);
    } else {
      setPendingProjectFilter(null);
      if (next === "regexes") {
        setHasVisitedRegexes(true);
      } else {
        setPendingRegexFilter(null);
      }
    }
  }, []);

  useEffect(() => {
    if (!command || command.nonce === consumedNonceRef.current) return;
    consumedNonceRef.current = command.nonce;
    setActiveTab(command.tab);
    if (command.tab === "worldbooks") {
      setHasVisitedWorldbooks(true);
      setPendingProjectFilter(command.projectFilter ?? null);
      setPendingRegexFilter(null);
    } else if (command.tab === "regexes") {
      setHasVisitedRegexes(true);
      setPendingRegexFilter(command.regexFilter ?? null);
      setPendingProjectFilter(null);
    } else {
      setPendingProjectFilter(null);
      setPendingRegexFilter(null);
    }
    onClearCommand();
  }, [command, onClearCommand]);

  useEffect(() => {
    onDirtyChange(worldbookDirty || regexDirty);
  }, [worldbookDirty, regexDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const clearPendingProjectFilter = useCallback(() => {
    setPendingProjectFilter(null);
  }, []);

  const clearPendingRegexFilter = useCallback(() => {
    setPendingRegexFilter(null);
  }, []);

  const handleWorldbookDirtyChange = useCallback((dirty: boolean) => {
    setWorldbookDirty(dirty);
  }, []);

  const handleRegexDirtyChange = useCallback((dirty: boolean) => {
    setRegexDirty(dirty);
  }, []);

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
        {installedPanel}
      </div>

      <div
        role="tabpanel"
        id={`${tabIdPrefix}-panel-worldbooks`}
        aria-labelledby={`${tabIdPrefix}-worldbooks`}
        hidden={activeTab !== "worldbooks"}
      >
        {hasVisitedWorldbooks ? (
          <DeferredWrapper title="世界书条目管理">
            <WorldbookManager
              activeTab="worldbooks"
              context={context}
              bridge={worldbookBridge}
              supported={worldbookManagerSupported}
              installedItems={installedItems}
              initialProjectFilter={pendingProjectFilter}
              onClearInitialProjectFilter={clearPendingProjectFilter}
              isMobile={isMobile}
              onDirtyChange={handleWorldbookDirtyChange}
              onHostMutated={onHostMutated}
            />
          </DeferredWrapper>
        ) : null}
      </div>

      <div
        role="tabpanel"
        id={`${tabIdPrefix}-panel-regexes`}
        aria-labelledby={`${tabIdPrefix}-regexes`}
        hidden={activeTab !== "regexes"}
      >
        {hasVisitedRegexes ? (
          <DeferredWrapper title="角色正则管理">
            <WorldbookManager
              activeTab="regexes"
              context={context}
              bridge={worldbookBridge}
              supported={worldbookManagerSupported}
              installedItems={installedItems}
              initialProjectFilter={null}
              onClearInitialProjectFilter={NOOP}
              initialRegexFilter={pendingRegexFilter}
              onClearInitialRegexFilter={clearPendingRegexFilter}
              isMobile={isMobile}
              onDirtyChange={handleRegexDirtyChange}
              onHostMutated={onHostMutated}
            />
          </DeferredWrapper>
        ) : null}
      </div>
    </div>
  );
}
