import type { InstallUnmanagedGroup } from "@workshop/contracts";
import { useCallback, useMemo, useState } from "react";
import type { ProjectSummary } from "../../api";
import { displayWorldbookName } from "../../lib/worldbookNames";
import type {
  RegexInitialFilter,
  WorldbookInitialProjectFilter,
  WorldbookManagerTabId,
} from "../worldbook-manager/WorldbookManager";
import type { BatchInstallOptions, BatchUpdateOptions } from "./batchQueue";
import type { InstalledItem } from "./installedStats";
import type { useHostConnection } from "./useHostConnection";
import { useInstalledProjects } from "./useInstalledProjects";
import { buildWorldbookGroups } from "./worldbookTarget";

export type InstalledWorkspaceTab = "mods" | WorldbookManagerTabId;

export type InstalledWorkspaceCommand =
  | { tab: "mods" }
  | { tab: "worldbooks"; jump?: WorldbookInitialProjectFilter }
  | { tab: "regexes"; jump: RegexInitialFilter };

function useInstalledWorkspaceCommands({
  setView,
  closeInstall,
  prepareInstallInspection,
}: {
  setView: (view: "installed") => Promise<boolean>;
  closeInstall?: () => void;
  prepareInstallInspection: () => void;
}) {
  const [command, setCommand] = useState<InstalledWorkspaceCommand | null>(null);
  const onClearCommand = useCallback(() => setCommand((active) => (active === command ? null : active)), [command]);

  async function openTab(destination: InstalledWorkspaceCommand) {
    if (!(await setView("installed"))) return;
    if (destination.tab === "mods") {
      closeInstall?.();
      prepareInstallInspection();
    }
    setCommand(destination);
  }

  return {
    command,
    onClearCommand,
    inspectInstall: () => void openTab({ tab: "mods" }),
    openWorldbookManager: () => void openTab({ tab: "worldbooks" }),
    openWorldbookEntriesForItem({ instance, project }: InstalledItem) {
      void openTab({
        tab: "worldbooks",
        jump: {
          projectId: instance.projectId,
          projectTitle: project?.title,
          worldbook: instance.location.worldbook,
        },
      });
    },
    openUnmanagedGroup(group: InstallUnmanagedGroup) {
      const search = group.groupName ?? "";
      if (group.kind === "worldbook") {
        void openTab({ tab: "worldbooks", jump: { worldbook: group.location.worldbook, origin: "workshop", search } });
      } else {
        void openTab({ tab: "regexes", jump: { search, workshopOnly: true } });
      }
    },
  };
}

function formatHostContextError(rawError: string | undefined): { message: string | null; detail: string | null } {
  if (!rawError) return { message: null, detail: null };
  if (/[\u4e00-\u9fff]/.test(rawError)) return { message: rawError, detail: null };
  return {
    message: "无法连接 SillyTavern，请确认酒馆内的工坊脚本正在运行并重新打开工坊。",
    detail: rawError,
  };
}

// The shell owns navigation and the connection. Each surface gets only its own
// commands. In particular, the subscription list cannot choose a host character.
export function useInstallation({
  host,
  embedded,
  visible,
  setView,
}: {
  host: ReturnType<typeof useHostConnection>;
  embedded: boolean;
  visible: boolean;
  setView: (view: "installed") => Promise<boolean>;
}) {
  const { context, installBlock, installTarget, worldbookManagerSupported } = host;
  const { installedItems, installedUpdateCount, installedLoading, reloadInstalledProjects } = useInstalledProjects(
    context,
    visible,
  );
  const commands = useInstalledWorkspaceCommands({
    setView,
    closeInstall: installTarget?.onClose,
    prepareInstallInspection: host.prepareInstallInspection,
  });
  const projectTitleMap = useMemo(() => {
    const titles = new Map<string, string>();
    for (const item of installedItems) {
      if (item.project?.title) titles.set(item.instance.projectId, item.project.title);
    }
    return titles;
  }, [installedItems]);
  const hostError = formatHostContextError(context?.error);
  const scan = context?.installationScan ?? null;
  const worldbooks = context?.worldbooks;
  const bookGroups = useMemo(
    () => buildWorldbookGroups(worldbooks, scan?.scope.worldbooks),
    [worldbooks, scan?.scope.worldbooks],
  );
  const selection = {
    characterName: context?.characterName ?? null,
    installBlock,
    onInspect: commands.inspectInstall,
  };
  const batchCharacter = context?.characterName ? (context.characterAvatar ?? null) : null;
  const changingCharacter =
    scan && context?.characterAvatar !== undefined && context.characterAvatar !== scan.scope.character;
  const installedAvailable = embedded || Boolean(context?.connected);
  const mutating = host.installing;
  const { runBatchInstall, runBatchUpdate, ensureBatchLogin } = host.batchActions;
  return {
    installedAvailable,
    installedUpdateCount,
    installedWorldbook: (id: string) =>
      host
        .copiesFor(id)
        .map(
          ({ location }) =>
            displayWorldbookName(location.worldbook) ||
            (location.character ? `角色卡「${location.character}」` : "当前角色卡"),
        )
        .join("、") || null,
    projectActions: {
      installationState: host.installationState,
      installing: mutating,
      onInstall: (project: ProjectSummary) => void host.begin("install", project),
      onUpdate: (project: ProjectSummary) => void host.begin("update", project),
      onUninstall: (project: ProjectSummary) => void host.begin("uninstall", project),
    },
    subscriptions: {
      bookGroups,
      ...selection,
      batchCharacter,
      installBlock: installBlock ?? (changingCharacter ? "角色卡已变化，请等待酒馆同步或重新打开工坊。" : null),
      installedAvailable,
      installing: mutating,
      onBatchInstall: (projects: ProjectSummary[], options: BatchInstallOptions) =>
        runBatchInstall(projects, {
          ...options,
          targetCharacter: batchCharacter,
        }),
    },
    workspace: {
      command: commands.command,
      onClearCommand: commands.onClearCommand,
      manager: {
        context,
        bridge: host.worldbookBridge,
        supported: worldbookManagerSupported,
        projectTitleMap,
        onReconnect: host.requestHostContext,
        onHostMutated: host.markHostMutated,
      },
      panel: {
        worldbooks,
        ...selection,
        items: installedItems,
        scan,
        error: hostError.message,
        errorDetail: hostError.detail,
        loading: installedLoading || (embedded && context === null),
        scanning: host.scanning,
        converting: host.converting,
        conversionReceipt: host.conversionReceipt,
        onConvertLegacy: host.convertLegacy,
        repairing: host.repairing,
        repairReceipt: host.repairReceipt,
        onRepairAmbiguous: host.repairAmbiguous,
        mutating,
        onScan: host.rescanInstalls,
        onRetry: () => {
          reloadInstalledProjects();
          if (scan) void host.rescanInstalls(scan.scope.worldbooks);
        },
        onOpenWorldbookEntries: worldbookManagerSupported ? commands.openWorldbookEntriesForItem : undefined,
        onOpenUnmanagedGroup: worldbookManagerSupported ? commands.openUnmanagedGroup : undefined,
        onUpdate: (item: InstalledItem) => {
          if (item.project) void host.begin("update", item.project, item.instance);
        },
        onUninstall: (item: InstalledItem) => void host.begin("uninstall", item.project, item.instance),
        onMigrate: (item: InstalledItem) => void host.begin("migrate", item.project, item.instance),
        onBeforeBatchUpdate: ensureBatchLogin,
        onBatchUpdate: (items: InstalledItem[], options: BatchUpdateOptions) =>
          runBatchUpdate(items, options, bookGroups.receiptTitle),
      },
    },
    dialogs: {
      install: installTarget
        ? {
            ...installTarget,
            bookGroups,
            ...selection,
            scan,
            projectTitleMap,
            onOpenWorldbookManager: worldbookManagerSupported ? commands.openWorldbookManager : undefined,
          }
        : null,
      choice: {
        instanceChoice: host.instanceChoice,
        setInstanceChoice: host.setInstanceChoice,
        installing: host.installing,
        installBlock,
        begin: host.begin,
        copiesFor: host.copiesFor,
      },
    },
  };
}
