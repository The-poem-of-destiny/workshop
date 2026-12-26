import type { InstallUnmanagedGroup } from "@workshop/contracts";
import type { ErrorInfo, ReactNode, RefObject } from "react";
import { Component, lazy, Suspense } from "react";
import { api, formatUserErrorDetail, type ProjectDetail, type ProjectSummary, type ReportError } from "../api";
import { Button } from "../components/ui/button";
import { DiagnosticDetails } from "../components/ui/diagnostic-details";
import type { InstalledItem } from "../features/installed/Installed";
import { InstalledWorkspace, type InstalledWorkspaceCommand } from "../features/installed/InstalledWorkspace";
import { ManualContentWorkspace } from "../features/installed/ManualContent";
import type { useHostConnection } from "../features/installed/useHostConnection";
import { ensureBatchLogin, runBatchInstall, runBatchUpdate } from "../features/installed/useHostMutations";
import type { useInstalledProjects } from "../features/installed/useInstalledProjects";
import type { EditorTabId } from "../features/projects/authoring/editorState";
import { useCoverWrites } from "../features/projects/authoring/useCoverWrites";
import type { useSubscribedProjects } from "../features/projects/subscriptionUpdates";
import { formatExceptionDiagnostic } from "../lib/api-errors";
import { reportWebDiagnostic } from "../lib/web-diagnostics";
import type { useWorkshopNavigation } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

const CreateProject = lazy(() =>
  import("../features/projects/CreateProject").then((module) => ({ default: module.CreateProject })),
);
const MyProjects = lazy(() =>
  import("../features/projects/MyProjects").then((module) => ({ default: module.MyProjects })),
);
const ReviewWorkbench = lazy(() =>
  import("../features/review/ReviewWorkbench").then((module) => ({ default: module.ReviewWorkbench })),
);
const AdminTools = lazy(() =>
  import("../features/admin/AdminTools").then((module) => ({ default: module.AdminTools })),
);
const OfficialToolbox = lazy(() =>
  import("../features/toolbox/OfficialToolbox").then((module) => ({ default: module.OfficialToolbox })),
);
const Installed = lazy(() =>
  import("../features/installed/Installed").then((module) => ({ default: module.Installed })),
);
const Subscriptions = lazy(() =>
  import("../features/projects/Subscriptions").then((module) => ({ default: module.Subscriptions })),
);
const CollectionsDirectory = lazy(() =>
  import("../features/projects/CollectionsDirectory").then((module) => ({ default: module.CollectionsDirectory })),
);

export class DeferredView extends Component<
  { title: string; children: ReactNode },
  { failed: boolean; detail: string | null }
> {
  override state: { failed: boolean; detail: string | null } = { failed: false, detail: null };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, detail: formatExceptionDiagnostic(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[命定创意工坊] ${this.props.title}加载异常`, error, info.componentStack);
    reportWebDiagnostic("error", error);
  }

  override render() {
    if (this.state.failed) {
      return (
        <section
          className="grid justify-items-start gap-2.5 rounded-lg border border-border bg-surface p-4 shadow-md"
          role="alert"
        >
          <h2 className="m-0 text-base font-semibold text-ink">{this.props.title}暂时无法显示</h2>
          <p className="m-0 text-sm leading-[1.55] text-muted">
            请检查网络连接后刷新页面重试，或通过侧栏返回其他页面。
          </p>
          <DiagnosticDetails detail={this.state.detail} tone="danger" className="w-full" />
          <Button type="button" onClick={() => window.location.reload()}>
            刷新页面
          </Button>
        </section>
      );
    }
    return (
      <Suspense
        fallback={
          <section
            className="rounded-lg border border-border bg-surface p-4 text-sm text-muted shadow-md"
            role="status"
            aria-live="polite"
          >
            正在加载{this.props.title}…
          </section>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
function formatHostContextError(rawError: string | undefined): { message: string | null; detail: string | null } {
  if (!rawError) return { message: null, detail: null };
  if (/[\u4e00-\u9fff]/.test(rawError)) return { message: rawError, detail: null };
  return {
    message: "无法连接 SillyTavern，请确认酒馆内的工坊脚本正在运行并重新打开工坊。",
    detail: rawError,
  };
}

export function WorkshopWorkspaces({
  view,
  onDirtyChange,
  me,
  canAuthor,
  communityInviteUrl,
  initialProjectSelection,
  setInitialProjectSelection,
  initialToolSelection,
  onClearInitialToolSelection,
  onOpenAgentSkill,
  onOpenSubmissionToken,
  setView,
  setError,
  setNotice,
  subscriptions,
  detailOpener,
  setSelected,
  onOpenPrefetchedProject,
  reviewer,
  installedAvailable,
  installedItems,
  context,
  worldbookBridge,
  worldbookManagerSupported,
  installedCommand,
  onClearInstalledCommand,
  onOpenWorldbookEntries,
  onOpenUnmanagedGroup,
  onSearchWorkshop,
  onHostMutated,
  isMobile,
  installBlock,
  installedLoading,
  installedPending,
  embedded,
  scanning,
  converting,
  conversionReceipt,
  convertLegacy,
  repairing,
  repairReceipt,
  repairAmbiguous,
  installing,
  inspectInstall,
  rescanInstalls,
  reloadInstalledProjects,
  prepareInstall,
  instanceOperation,
  onPublication,
  onPendingSubmissionResolved,
  onOpenCollection,
  onOpenAuthor,
  children,
}: {
  view: ReturnType<typeof useWorkshopNavigation>["view"];
  onDirtyChange: (dirty: boolean) => void;
  me: ReturnType<typeof useWorkshopSession>["me"];
  canAuthor: boolean;
  communityInviteUrl?: string | null;
  initialProjectSelection: { id: string; tab: EditorTabId; nonce: number } | null;
  setInitialProjectSelection: (selection: { id: string; tab: EditorTabId; nonce: number } | null) => void;
  initialToolSelection: { id: string; nonce: number } | null;
  onClearInitialToolSelection: () => void;
  onOpenAgentSkill: () => void;
  onOpenSubmissionToken: () => void;
  setView: ReturnType<typeof useWorkshopNavigation>["setView"];
  setError: ReportError;
  setNotice: (message: string | null) => void;
  subscriptions: ReturnType<typeof useSubscribedProjects>;
  detailOpener: RefObject<HTMLElement | null>;
  setSelected: (project: ProjectSummary | null) => void;
  onOpenPrefetchedProject: (detail: ProjectDetail) => void;
  reviewer: boolean;
  installedAvailable: boolean;
  installedItems: ReturnType<typeof useInstalledProjects>["installedItems"];
  context: ReturnType<typeof useHostConnection>["context"];
  worldbookBridge: ReturnType<typeof useHostConnection>["worldbookBridge"];
  worldbookManagerSupported: boolean;
  installedCommand: InstalledWorkspaceCommand | null;
  onClearInstalledCommand: () => void;
  onOpenWorldbookEntries: (item: InstalledItem) => void;
  onOpenUnmanagedGroup: (group: InstallUnmanagedGroup) => void;
  onSearchWorkshop: (query: string) => void;
  onHostMutated: () => void;
  isMobile: boolean;
  installBlock: string | null;
  installedLoading: ReturnType<typeof useInstalledProjects>["installedLoading"];
  installedPending: ReturnType<typeof useInstalledProjects>["installedPending"];
  embedded: boolean;
  scanning: ReturnType<typeof useHostConnection>["scanning"];
  converting: boolean;
  conversionReceipt: ReturnType<typeof useHostConnection>["conversionReceipt"];
  convertLegacy: (worldbooks: string[]) => Promise<void>;
  repairing: boolean;
  repairReceipt: ReturnType<typeof useHostConnection>["repairReceipt"];
  repairAmbiguous: (worldbooks: string[], repairIds: string[]) => Promise<void>;
  installing: ReturnType<typeof useHostConnection>["installing"];
  inspectInstall: () => void;
  rescanInstalls: ReturnType<typeof useHostConnection>["rescanInstalls"];
  reloadInstalledProjects: ReturnType<typeof useInstalledProjects>["reloadInstalledProjects"];
  prepareInstall: (project: ProjectSummary, action?: "install" | "update", instanceId?: string) => Promise<void>;
  instanceOperation: (item: InstalledItem, action: "uninstall" | "migrate") => void;
  onPublication: () => void;
  onPendingSubmissionResolved?: () => void;
  onOpenCollection: (collection: { id: string; title: string }) => void;
  onOpenAuthor: (author: { id: string; name: string }) => void;
  children: ReactNode;
}) {
  const coverWrites = useCoverWrites();
  const openProjectById = (projectId: string) => {
    void api
      .project(projectId)
      .then((detail) => {
        detailOpener.current = null;
        onOpenPrefetchedProject(detail);
      })
      .catch((reason) => setError(formatUserErrorDetail(reason)));
  };
  const hostContextError = formatHostContextError(context?.error);
  const canManageSubmissionToken = Boolean(me && !me.banned);
  if (view === "toolbox") {
    return (
      <DeferredView title="官方工具">
        <OfficialToolbox
          initialToolId={initialToolSelection?.id ?? null}
          initialToolNonce={initialToolSelection?.nonce ?? 0}
          onInitialToolConsumed={onClearInitialToolSelection}
          canManageToken={canManageSubmissionToken}
          onOpenSubmissionToken={canManageSubmissionToken ? onOpenSubmissionToken : undefined}
        />
      </DeferredView>
    );
  }
  if (view === "collections") {
    return (
      <DeferredView key="collections" title="合集目录">
        <CollectionsDirectory onOpenCollection={onOpenCollection} onOpenAuthor={onOpenAuthor} onError={setError} />
      </DeferredView>
    );
  }
  if (view === "create" && me) {
    return (
      <DeferredView key="create" title="新建项目">
        <CreateProject
          key={me.id}
          authorId={me.id}
          canAuthor={canAuthor}
          communityInviteUrl={communityInviteUrl}
          onDirtyChange={onDirtyChange}
          onCreated={(projectId) => {
            onDirtyChange(false);
            setInitialProjectSelection({ id: projectId, tab: "release", nonce: Date.now() });
            void setView("projects");
          }}
          onCancel={() => void setView("projects")}
          onOpenAgentSkill={onOpenAgentSkill}
          onOpenSubmissionToken={canManageSubmissionToken ? onOpenSubmissionToken : undefined}
          onError={setError}
          onNotice={setNotice}
        />
      </DeferredView>
    );
  }
  return view === "projects" && me ? (
    <DeferredView key="projects" title="我的项目">
      <MyProjects
        coverWrites={coverWrites}
        canAuthor={canAuthor}
        communityInviteUrl={communityInviteUrl}
        onDirtyChange={onDirtyChange}
        initialSelectedId={initialProjectSelection?.id ?? null}
        initialSelectedTab={initialProjectSelection?.tab}
        initialSelectedNonce={initialProjectSelection?.nonce}
        onInitialSelectionConsumed={() => setInitialProjectSelection(null)}
        onPublication={onPublication}
        onPendingSubmissionResolved={onPendingSubmissionResolved}
        onCreate={() => void setView("create")}
        onOpenAgentSkill={onOpenAgentSkill}
        onPreview={(project, opener) => {
          detailOpener.current = opener;
          setSelected(project);
        }}
        onError={setError}
        onNotice={(message) => {
          setNotice(message);
          setError(null);
        }}
      />
    </DeferredView>
  ) : view === "subs" && me ? (
    <DeferredView key="subs" title="我的订阅">
      <Subscriptions
        subscriptionOverrides={subscriptions.subscriptionOverrides}
        updatedIds={subscriptions.updatedSubscriptionIds}
        loadSubscriptions={subscriptions.loadSubscriptions}
        onMarkSeen={subscriptions.markSubscriptionSeen}
        onMarkAllSeen={subscriptions.markAllSubscriptionsSeen}
        subscriptionMutations={subscriptions}
        installedAvailable={installedAvailable}
        installBlock={installBlock}
        worldbooks={context?.worldbooks ?? null}
        characterName={context?.characterName ?? null}
        installing={installing}
        onInspect={inspectInstall}
        onBatchInstall={(projects, options) =>
          runBatchInstall(projects, {
            ...options,
            targetCharacter: context?.characterName ? (context.characterAvatar ?? null) : null,
          })
        }
        onOpen={(project, opener) => {
          detailOpener.current = opener;
          setSelected(project);
        }}
        onError={setError}
      />
    </DeferredView>
  ) : view === "admin" && reviewer ? (
    <DeferredView key="admin" title="审核面板">
      <ReviewWorkbench
        onOpenProject={openProjectById}
        onDirtyChange={onDirtyChange}
        onError={setError}
        onNotice={(message) => {
          setNotice(message);
          setError(null);
        }}
      />
    </DeferredView>
  ) : view === "tools" && reviewer && me ? (
    <DeferredView key="tools" title="管理工具">
      <AdminTools
        canManageRoles={me.role === "owner"}
        currentUserId={me.id}
        currentUserRole={me.role}
        onOpenProject={openProjectById}
        onError={setError}
        onNotice={(message) => {
          setNotice(message);
          setError(null);
        }}
      />
    </DeferredView>
  ) : view === "installed" && (installedAvailable || import.meta.env.DEV) ? (
    <InstalledWorkspace
      key="installed"
      command={installedCommand}
      onClearCommand={onClearInstalledCommand}
      onDirtyChange={onDirtyChange}
      DeferredWrapper={DeferredView}
      context={context}
      worldbookBridge={worldbookBridge}
      worldbookManagerSupported={worldbookManagerSupported}
      installedItems={installedItems}
      isMobile={isMobile}
      onHostMutated={onHostMutated}
      installedPanel={
        <DeferredView title="已安装">
          <Installed
            items={installedItems}
            scan={context?.installationScan ?? null}
            worldbooks={context?.worldbooks ?? null}
            characterName={context?.characterName ?? null}
            installBlock={installBlock}
            error={hostContextError.message}
            errorDetail={hostContextError.detail}
            loading={installedLoading || installedPending || (embedded && context === null)}
            scanning={scanning}
            converting={converting}
            conversionReceipt={conversionReceipt}
            onConvertLegacy={convertLegacy}
            repairing={repairing}
            repairReceipt={repairReceipt}
            onRepairAmbiguous={repairAmbiguous}
            mutating={installing}
            onScan={rescanInstalls}
            onRetry={() => {
              reloadInstalledProjects();
              if (context?.installationScan) {
                void rescanInstalls(context.installationScan.scope.worldbooks);
              }
            }}
            onOpen={(item) => {
              if (!item.project) return;
              detailOpener.current = null;
              setSelected(item.project);
            }}
            onOpenWorldbookEntries={worldbookManagerSupported ? onOpenWorldbookEntries : undefined}
            onOpenUnmanagedGroup={worldbookManagerSupported ? onOpenUnmanagedGroup : undefined}
            onSearchWorkshop={onSearchWorkshop}
            onUpdate={(item) => {
              if (!item.project) return;
              void prepareInstall(item.project, "update", item.instance.instanceId);
            }}
            onUninstall={(item) => instanceOperation(item, "uninstall")}
            onMigrate={(item) => instanceOperation(item, "migrate")}
            onReinstall={() => void setView("browse")}
            onInspect={inspectInstall}
            onBeforeBatchUpdate={ensureBatchLogin}
            onBatchUpdate={runBatchUpdate}
          />
          {import.meta.env.VITE_WORKSHOP_MANUAL_ASSOCIATION === "1" ? <ManualContentWorkspace /> : null}
        </DeferredView>
      }
    />
  ) : (
    children
  );
}
