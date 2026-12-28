import { clsx } from "clsx";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, subscribeSessionChange } from "./api";
import { DeferredBoundary, DeferredView } from "./components/DeferredView";
import { IntroSplash } from "./components/IntroSplash";
import { TurnstileDialog } from "./components/TurnstileDialog";
import { ConfirmProvider } from "./components/ui/confirm-dialog";
import { DiagnosticDetails } from "./components/ui/diagnostic-details";
import { InlineErrorBanner, RequestIdBadge } from "./components/ui/error-state";
import { ToastViewport } from "./components/ui/toast";
import { useMediaQuery } from "./components/ui/use-sheet-pull-dismiss";
import { Discovery } from "./features/catalogue/Discovery";
import { useCatalogue } from "./features/catalogue/useCatalogue";
import { type HomeLoadState, useWorkshopHome } from "./features/catalogue/useWorkshopHome";
import { WorkshopCatalogue } from "./features/catalogue/WorkshopCatalogue";
import { InstalledWorkspace } from "./features/installed/InstalledWorkspace";
import { ManualContentProvider } from "./features/installed/ManualContent";
import { type HostContext, useHostConnection } from "./features/installed/useHostConnection";
import { useInstallation } from "./features/installed/useInstallation";
import { BannedAccountView } from "./features/policy/BannedAccountView";
import type { DiscordPromptTarget } from "./features/policy/DiscordLinkPrompt";
import { useSiteChangelogUnread } from "./features/policy/siteChangelogUnread";
import { useCoverWrites } from "./features/projects/authoring/useCoverWrites";
import { useDetailExitState } from "./features/projects/useDetailExitState";
import { useProjectInteractions } from "./features/projects/useProjectInteractions";
import { usePublishedDetail } from "./features/projects/usePublishedDetail";
import { useRelationAccount, useSubscribedProjects } from "./features/subscriptions/subscriptionUpdates";
import { type ExternalUrlOpenResult, type InstallBridge, isTauriHostOrigin } from "./lib/install-bridge";
import { ExternalUrlContext } from "./lib/WorkshopLink";
import { webBuildHostOrigin } from "./lib/web-build";
import { useInboxNavigation } from "./shell/useInboxNavigation";
import { useProjectNavigation } from "./shell/useProjectNavigation";
import { useHomeErrorSync, useWorkshopFeedback } from "./shell/useWorkshopFeedback";
import { useWorkshopNavigation } from "./shell/useWorkshopNavigation";
import { useWorkshopSession } from "./shell/useWorkshopSession";
import { WorkshopGlobalDialogs } from "./shell/WorkshopGlobalDialogs";
import { WorkshopHeader } from "./shell/WorkshopHeader";
import { WorkshopMessages } from "./shell/WorkshopMessages";
import { WorkshopSidebar } from "./shell/WorkshopSidebar";
import { canShowView, viewAccess } from "./shell/workshopPage";

const CreateProject = lazy(() =>
  import("./features/projects/CreateProject").then((module) => ({ default: module.CreateProject })),
);
const MyProjects = lazy(() =>
  import("./features/projects/MyProjects").then((module) => ({ default: module.MyProjects })),
);
const ReviewWorkbench = lazy(() =>
  import("./features/review/ReviewWorkbench").then((module) => ({ default: module.ReviewWorkbench })),
);
const AdminTools = lazy(() => import("./features/admin/AdminTools").then((module) => ({ default: module.AdminTools })));
const OfficialToolbox = lazy(() =>
  import("./features/toolbox/OfficialToolbox").then((module) => ({ default: module.OfficialToolbox })),
);
const Subscriptions = lazy(() =>
  import("./features/subscriptions/Subscriptions").then((module) => ({ default: module.Subscriptions })),
);
const CollectionsDirectory = lazy(() =>
  import("./features/collections/CollectionsDirectory").then((module) => ({ default: module.CollectionsDirectory })),
);

// Cover receipts survive workspace changes, but not leaving the normal site.
function WorkspaceLifetime({ render }: { render: (writes: ReturnType<typeof useCoverWrites>) => ReactNode }) {
  return render(useCoverWrites());
}

/** Single toggle to enable or disable the desktop viewport longcat scrollbar site-wide. */
const ENABLE_LONGCAT_SCROLLBAR = true;
const LongcatViewportScrollbar = lazy(() =>
  import("./components/ui/longcat-scrollbar").then((module) => ({ default: module.LongcatViewportScrollbar })),
);

function ViewportScrollbar() {
  const desktop = useMediaQuery("(hover: hover) and (pointer: fine) and (min-width: 769px)");
  if (!desktop) return null;
  return (
    <DeferredBoundary title="滚动条" fallback={() => null}>
      <Suspense fallback={null}>
        <LongcatViewportScrollbar />
      </Suspense>
    </DeferredBoundary>
  );
}

const ProjectDetail = lazy(() =>
  import("./features/projects/ProjectDetail").then((module) => ({ default: module.ProjectDetail })),
);

function StatusNotice({
  title,
  body,
  detail,
  requestId,
  reset,
}: {
  title: string;
  body: string;
  detail?: string | null;
  requestId?: string | null;
  reset?: boolean;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!reset) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [reset]);
  const hms = reset ? new Date(864e5 - (Date.now() % 864e5)).toISOString().slice(11, 19).split(":") : null;
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-6" role="status">
      <section className="grid w-[min(560px,100%)] gap-3 rounded-xl border border-border-strong bg-surface px-6.5 py-7 shadow-[0_18px_48px_rgba(0,0,0,0.35)]">
        <h1 className="m-0 text-heading text-ink">{title}</h1>
        <p className="m-0 text-base leading-relaxed text-muted">{body}</p>
        {hms && (
          <p className="m-0 text-base tabular-nums text-accent-strong">
            {`距离下次额度刷新还有 ${hms[0]} 小时 ${hms[1]} 分 ${hms[2]} 秒（北京时间 08:00）`}
          </p>
        )}
        <RequestIdBadge requestId={requestId} tone="danger" />
        {detail && <DiagnosticDetails detail={detail} tone="danger" />}
      </section>
    </main>
  );
}

function useExternalUrlOpener(setNotice: (message: string) => void) {
  const openerRef = useRef<((url: string) => Promise<ExternalUrlOpenResult>) | null>(null);
  const openExternalUrl = useCallback(
    async (url: string): Promise<ExternalUrlOpenResult> => (await openerRef.current?.(url)) ?? "unsupported",
    [],
  );
  const bindHostBridge = (
    bridge: InstallBridge | null,
    context: HostContext | null,
    hostOrigin: string | null,
  ): boolean => {
    const nativeSupported = Boolean(bridge && context?.canOpenExternalUrl);
    const tauriHost = isTauriHostOrigin(hostOrigin);
    if (nativeSupported && bridge) {
      openerRef.current = async (url: string) => {
        try {
          return (await bridge.openExternalUrl(url)).opened ? "opened" : "failed";
        } catch {
          return "failed";
        }
      };
    } else if (tauriHost) {
      // Never fall back to iframe window.open inside TauriTavern, even before cw:context arrives.
      openerRef.current = async () => "failed";
    } else {
      openerRef.current = null;
    }
    return nativeSupported || tauriHost;
  };
  async function openLink(url: string) {
    const result = await openExternalUrl(url);
    if (result !== "opened") setNotice("无法打开外部链接，请长按或右键复制链接后在浏览器中打开。");
    return result;
  }
  return { openExternalUrl, bindHostBridge, openLink };
}

function renderUnavailableNotice(home: HomeLoadState, installedAvailable: boolean) {
  if (home.status !== "error" || !(home.error instanceof ApiError) || home.error.status !== 503) return null;
  if (home.error.code === "maintenance") {
    return <StatusNotice title="工坊维护中" body="请稍后刷新页面再试。" requestId={home.error.requestId} />;
  }
  if (home.error.code === "quota_exceeded" && !installedAvailable) {
    const quotaDetail = typeof home.error.details === "string" ? home.error.details : null;
    return (
      <StatusNotice
        title="今日云端额度已用完"
        body={home.error.message}
        detail={quotaDetail}
        requestId={home.error.requestId}
        reset
      />
    );
  }
  return null;
}

function MobileSidebarBackdrop({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      className="fixed inset-0 z-[55] cursor-default border-0 bg-black/55 lg:hidden"
      tabIndex={-1}
      aria-label="关闭导航与筛选"
      onClick={onClose}
    />
  );
}

function withManualContent(
  host: Pick<ReturnType<typeof useHostConnection>, "bridge" | "context">,
  children: ReactNode,
) {
  return import.meta.env.VITE_WORKSHOP_MANUAL_ASSOCIATION === "1" ? (
    <ManualContentProvider bridge={host.bridge} context={host.context}>
      {children}
    </ManualContentProvider>
  ) : (
    children
  );
}

function WorkshopApp() {
  const [helpDialog, setHelpDialog] = useState<"faq" | "migration" | null>(null);
  const changelog = useSiteChangelogUnread();
  const [discordPrompt, setDiscordPrompt] = useState<DiscordPromptTarget | null>(null);
  const { error, setError, toasts, pushToast, dismissToast, dismissToastByKey, setNotice } = useWorkshopFeedback();
  const params = new URLSearchParams(location.search);
  const embedded = params.get("embed") === "1";
  const hostToolbar = embedded && params.get("hostToolbar") === "1";
  const shellClass = "shell min-h-screen w-full bg-transparent";
  const { readDetailExitState, reportDetailExitState } = useDetailExitState();
  const standalone = !embedded && window.top === window;
  const nav = useWorkshopNavigation(standalone, readDetailExitState, setNotice);
  const direct = nav.detail?.direct;
  const {
    view,
    onDirtyChange,
    requestLogout,
    setView,
    resetAuthView,
    setSidebarOpen,
    isMobile,
    sidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    drawerToggle,
  } = nav;
  const { openExternalUrl, bindHostBridge, openLink } = useExternalUrlOpener(setNotice);
  const {
    accountIsCurrent,
    identity,
    me,
    canAuthor,
    unreadNotificationsCount,
    unreadNotificationsByKind,
    pendingPolicyUser,
    policyState,
    policyDialogOpen,
    setPolicyDialogOpen,
    completePolicy,
    policyReceipt,
    authInviteHint,
    loginError,
    dismissLoginError,
    logout: endSession,
    login,
    loginFallback,
    cancelLogin,
    refreshMe,
    sessionError,
  } = useWorkshopSession({
    dismissToast,
    embedded,
    setNotice,
    resetAuthView,
    openExternalUrl,
  });
  const logout = () => void requestLogout(endSession);
  const isBanned = Boolean(me?.banned);
  const [openSkill, setOpenSkill] = useState(false);
  const [tokenTarget, setTokenTarget] = useState<{ current: () => boolean; selector?: string } | null>(null);
  const userId = isBanned ? undefined : me?.id;
  useEffect(() => {
    if (tokenTarget && (!userId || tokenTarget.current !== accountIsCurrent)) setTokenTarget(null);
  }, [userId, tokenTarget, accountIsCurrent]);
  useEffect(() => {
    if (view !== "toolbox") setOpenSkill(false);
  }, [view]);
  const openSubmissionToken = (selector?: string) => {
    if (userId && accountIsCurrent?.()) setTokenTarget({ current: accountIsCurrent, selector });
  };
  const openAgentSkill = () => void setView("toolbox", () => setOpenSkill(true));
  const enabled = view === "browse" && !isBanned && !direct;
  const {
    home,
    discoverySnapshot,
    discoveryNow,
    discoveryPoolById,
    announcement,
    communityInviteUrl,
    refresh,
    onPublication,
  } = useWorkshopHome(enabled);
  const catalogue = useCatalogue({
    query: nav.query,
    setQuery: nav.setQuery,
    onReady: nav.onCatalogueReady,
    enabled,
    setError,
    home,
    refresh,
  });
  const { addTags, setProjectTypes, setAuthor, setCollection, clearFilters, hasFilters } = catalogue;
  const host = useHostConnection({
    embedded,
    me,
    login,
    setError,
    pushToast,
    dismissToastByKey,
    hasUnsavedChanges: nav.hasUnsavedChanges,
  });
  const canHostOpenExternalUrl = bindHostBridge(host.bridge, host.context, host.hostOrigin);
  const installation = useInstallation({ host, embedded, visible: view === "installed", setView });
  const { installedAvailable, installedUpdateCount } = installation;
  const detail = useProjectNavigation({
    navigation: nav,
    scope: JSON.stringify([view, catalogue.queryKey, me?.id, me?.role, isBanned]),
    setError,
  });
  const { selected, openProject } = detail;
  const published = usePublishedDetail(isBanned ? undefined : selected?.id, selected?.initial);
  const relationAccount = useRelationAccount(isBanned ? undefined : me?.id, identity?.current);
  const interactions = useProjectInteractions(
    published.detail?.id,
    published.detail?.publishedVersionId,
    catalogue.updateCounts,
    relationAccount,
  );
  const subscriptions = useSubscribedProjects(
    relationAccount,
    interactions.confirmRelation,
    published.detail ?? selected?.summary ?? null,
  );
  useHomeErrorSync(home, setError);
  const reviewer = me?.role === "reviewer" || me?.role === "owner";
  // Keep the workspace during verification. A rejected role or failed identity lookup falls back to public browsing.
  useEffect(() => {
    if (pendingPolicyUser || (!me && sessionError) || (me && !reviewer && viewAccess[view] === "reviewer"))
      resetAuthView("revoked");
  }, [me, pendingPolicyUser, resetAuthView, reviewer, sessionError, view]);
  const browseWith = (apply?: () => void, mode: "replace" | "refine" = "replace"): void => {
    void setView("browse", () => {
      detail.cancelLookup();
      if (mode === "replace" || view !== "browse") clearFilters();
      apply?.();
    });
  };
  const { inboxOpen, setInboxOpen, inbox, handleInboxNavigate } = useInboxNavigation({
    identity,
    unreadNotificationsCount,
    unreadNotificationsByKind,
    policyReceipt,
    reviewer,
    detail,
    setView,
    openAuthorProject: nav.openAuthorProject,
    setNotice,
    readDetailExitState,
  });

  const unavailableNotice = renderUnavailableNotice(home, installedAvailable);
  if (unavailableNotice) return unavailableNotice;

  const logoutProgress = (
    <dialog
      ref={nav.logoutProgress}
      aria-label="正在退出登录"
      closedby="none"
      onCancel={(event) => event.preventDefault()}
      className="m-auto rounded-xl border border-border-strong bg-surface px-5 py-3 text-base text-ink shadow-md backdrop:bg-black/55"
    >
      <span role="status">正在退出登录…</span>
    </dialog>
  );

  if (me?.banned && identity) {
    return (
      <div className={`${shellClass} authenticated`}>
        {logoutProgress}
        {loginError && <InlineErrorBanner error={loginError} onDismiss={dismissLoginError} />}
        <BannedAccountView key={identity.generation} accountIsCurrent={identity.current} user={me} onLogout={logout} />
      </div>
    );
  }

  function reportSuccess(message: string) {
    setNotice(message);
    setError(null);
  }

  const routes = {
    view,
    signedIn: Boolean(identity),
    reviewer,
    installedAvailable,
    installedUpdateCount,
    subscriptionUpdateCount: subscriptions.updatedSubscriptionIds.size,
  };

  function renderWorkspace(coverWrites: ReturnType<typeof useCoverWrites>) {
    const target = canShowView(view, routes) || (view === "installed" && import.meta.env.DEV) ? view : "browse";
    if (target === "toolbox") {
      return (
        <DeferredView title="官方工具">
          <OfficialToolbox
            openSkill={openSkill}
            canManageToken={!!userId}
            onOpenSubmissionToken={userId ? () => openSubmissionToken() : undefined}
          />
        </DeferredView>
      );
    }
    if (target === "collections") {
      return (
        <DeferredView key="collections" title="合集目录">
          <CollectionsDirectory
            onOpenCollection={(value) => browseWith(() => setCollection(value))}
            onOpenAuthor={(value) => browseWith(() => setAuthor(value))}
            onError={setError}
          />
        </DeferredView>
      );
    }
    if (target === "create" && identity) {
      return (
        <DeferredView key="create" title="新建项目">
          <CreateProject
            key={identity.generation}
            uploadCoverFile={coverWrites.upload}
            authorId={identity.user.id}
            accountIsCurrent={identity.current}
            canAuthor={canAuthor}
            communityInviteUrl={communityInviteUrl}
            onDirtyChange={onDirtyChange}
            onCreated={(id) => {
              if (identity.current()) nav.openAuthorProject(id);
            }}
            onCancel={() => void setView("projects")}
            onOpenAgentSkill={openAgentSkill}
            onOpenSubmissionToken={userId ? () => openSubmissionToken() : undefined}
            onError={setError}
            onNotice={setNotice}
          />
        </DeferredView>
      );
    }
    return target === "projects" && identity ? (
      <DeferredView key="projects" title="我的项目">
        <MyProjects
          key={identity.generation}
          accountIsCurrent={identity.current}
          coverWrites={coverWrites}
          canAuthor={canAuthor}
          communityInviteUrl={communityInviteUrl}
          onDirtyChange={onDirtyChange}
          initialSelection={nav.editorRequest}
          onInitialSelectionConsumed={nav.consumeEditorRequest}
          onPublication={onPublication}
          onPendingSubmissionResolved={() => void inbox.refreshUnread(true)}
          onCreate={() => void setView("create")}
          onOpenAgentSkill={openAgentSkill}
          onPreview={openProject}
          onError={setError}
          onNotice={reportSuccess}
        />
      </DeferredView>
    ) : target === "subs" && identity ? (
      <DeferredView key="subs" title="我的订阅">
        <Subscriptions
          key={identity.generation}
          subscriptions={subscriptions}
          {...installation.subscriptions}
          onOpen={openProject}
          onError={setError}
        />
      </DeferredView>
    ) : target === "admin" && identity ? (
      <DeferredView key="admin" title="审核面板">
        <ReviewWorkbench
          key={identity.generation}
          accountIsCurrent={identity.current}
          onOpenProject={detail.openProjectById}
          onDirtyChange={onDirtyChange}
          onError={setError}
          onNotice={reportSuccess}
        />
      </DeferredView>
    ) : target === "tools" && identity ? (
      <DeferredView key="tools" title="管理工具">
        <AdminTools
          key={identity.generation}
          accountIsCurrent={identity.current}
          actor={identity.user}
          onOpenProject={detail.openProjectById}
          onError={setError}
          onNotice={reportSuccess}
        />
      </DeferredView>
    ) : target === "installed" ? (
      <InstalledWorkspace
        key="installed"
        state={installation.workspace}
        onDirtyChange={onDirtyChange}
        onOpenProject={openProject}
        onSearchWorkshop={(query) => browseWith(() => catalogue.setSearch(query))}
        onReinstall={() => void setView("browse")}
        isMobile={isMobile}
      />
    ) : (
      <WorkshopCatalogue
        accountIsCurrent={identity?.current}
        catalogue={catalogue}
        isMobile={isMobile}
        onOpenMobileFilters={() => setSidebarOpen(true)}
        me={me}
        discoveryPoolById={discoveryPoolById}
        subscriptions={subscriptions}
        {...installation.projectActions}
        installGuidance={!selected && !installedAvailable && window.top === window ? host.installBlock : null}
        onLogin={login}
        onEditProject={(project) => void nav.openAuthorProject(project.id, "profile")}
        setError={setError}
        pushToast={pushToast}
        onOpenProject={(project, trigger) => openProject(project, trigger, "catalogue")}
        onDiscordPrompt={setDiscordPrompt}
      />
    );
  }

  const collapsedDesktop = sidebarCollapsed || view !== "browse";
  const shell = (
    <div className={`${shellClass}${me ? " authenticated" : ""}`}>
      {!direct ? (
        <>
          <WorkshopHeader
            {...nav}
            {...catalogue}
            onBrandHome={() => browseWith()}
            connectionStatus={host.connectionStatus}
            connectionLabel={host.connectionLabel}
            connectionTitle={host.connectionTitle}
            embedded={embedded}
            hostToolbar={hostToolbar}
            hostBuildStamp={Boolean(webBuildHostOrigin())}
            me={me}
            unreadNotificationsCount={inbox.badgeUnreadCount}
            onOpenInbox={() => setInboxOpen(true)}
            onOpenSubmissionToken={openSubmissionToken}
            pendingPolicyUser={pendingPolicyUser}
            onOpenPolicy={() => setPolicyDialogOpen(true)}
            onOpenHelpDialog={setHelpDialog}
            hasUnreadChangelog={changelog.hasUnread}
            logout={logout}
            login={login}
            routes={routes}
            onToggleDesktopSidebar={() => setSidebarCollapsed((prev) => !prev)}
          />

          {sidebarOpen ? (
            <MobileSidebarBackdrop
              onClose={() => {
                setSidebarOpen(false);
                drawerToggle.current?.focus();
              }}
            />
          ) : null}
        </>
      ) : null}
      <div
        className={clsx(
          "min-w-0 pr-[max(0px,calc(var(--longcat-viewport-main-gutter,0px)_-_max(0px,(100vw_-_2320px)_/_2)))] lg:mx-auto lg:grid lg:w-full lg:max-w-[2320px] lg:items-start",
          direct || collapsedDesktop
            ? "lg:grid-cols-[minmax(0,1fr)]"
            : "lg:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]",
        )}
      >
        {!direct && (view === "browse" || isMobile) ? (
          <WorkshopSidebar
            {...nav}
            {...catalogue}
            collapsedDesktop={collapsedDesktop}
            onCollapseDesktop={() => setSidebarCollapsed(true)}
            routes={routes}
          />
        ) : null}

        <main
          className="w-full min-w-0 [--workshop-main-pt:14px] [--workshop-main-px:14px] [--workshop-main-pb:32px] max-[820px]:[--workshop-main-pt:12px] max-[820px]:[--workshop-main-px:12px] max-[820px]:[--workshop-main-pb:28px] max-sm:[--workshop-main-pt:10px] max-sm:[--workshop-main-px:10px] max-sm:[--workshop-main-pb:28px] lg:[--workshop-main-pt:24px] lg:[--workshop-main-px:clamp(20px,1.6vw,32px)] lg:[--workshop-main-pb:56px] min-[1600px]:[--workshop-main-pt:28px] min-[1600px]:[--workshop-main-pb:64px] pt-[var(--workshop-main-pt)] px-[var(--workshop-main-px)] pb-[var(--workshop-main-pb)]"
          inert={sidebarOpen}
        >
          <WorkshopMessages
            announcement={announcement}
            communityInviteUrl={communityInviteUrl}
            view={view}
            error={loginError ?? error}
            dismissError={loginError ? dismissLoginError : () => setError(null)}
            authInviteHint={Boolean(loginError && authInviteHint)}
            pendingPolicyUser={pendingPolicyUser}
            onOpenPolicy={() => setPolicyDialogOpen(true)}
            sessionError={sessionError}
            retrySession={() => void refreshMe()}
            cancelLogin={cancelLogin}
            loginFallback={loginFallback}
            setNotice={setNotice}
          />

          {!direct && view === "browse" && !hasFilters ? (
            <div className="discovery-stage mb-8 max-sm:mb-3">
              <Discovery
                homeStatus={home.status}
                snapshot={discoverySnapshot}
                now={discoveryNow}
                onOpen={openProject}
                onAuthor={(value) => browseWith(() => setAuthor(value))}
              />
            </div>
          ) : null}

          {!direct ? <WorkspaceLifetime render={renderWorkspace} /> : null}

          {selected ? (
            <DeferredView key="project-detail" title="项目详情">
              <ProjectDetail
                key={selected.id}
                surface={direct ? "page" : standalone ? "overlay" : "embedded"}
                published={published}
                interactions={interactions}
                onClose={() => detail.leave()}
                reportDetailExitState={reportDetailExitState}
                {...installation.projectActions}
                onAuthor={(value) => browseWith(() => setAuthor(value))}
                onCollection={(value) => browseWith(() => setCollection(value))}
                onDiscordPrompt={setDiscordPrompt}
                onTag={(value) => browseWith(() => addTags([value]), "refine")}
                onProjectType={(value) => browseWith(() => setProjectTypes([value]))}
                onLogin={login}
                installedWorldbook={installation.installedWorldbook(selected.id)}
                onError={setError}
                relations={subscriptions}
                installationScan={host.context?.installationScan ?? null}
                currentUser={me}
                installBlock={host.installBlock}
                opener={detail.opener}
              />
            </DeferredView>
          ) : null}
        </main>
      </div>

      <WorkshopGlobalDialogs
        accountIsCurrent={accountIsCurrent}
        policyDialogOpen={policyDialogOpen}
        setPolicyDialogOpen={setPolicyDialogOpen}
        pendingPolicyUser={pendingPolicyUser}
        policyState={policyState}
        completePolicy={completePolicy}
        logout={logout}
        discordPrompt={discordPrompt}
        setDiscordPrompt={setDiscordPrompt}
        helpDialog={helpDialog}
        setHelpDialog={setHelpDialog}
        setInboxOpen={setInboxOpen}
        inbox={inboxOpen ? inbox.dialog : null}
        tokenDialogOpen={!!tokenTarget && tokenTarget.current === accountIsCurrent}
        tokenDialogReturnFocusSelector={tokenTarget?.selector}
        onCloseSubmissionToken={() => setTokenTarget(null)}
        isReviewer={reviewer}
        onInboxNavigate={handleInboxNavigate}
        changelog={changelog}
        communityInviteUrl={communityInviteUrl}
        me={me}
        installation={installation.dialogs}
      />

      {logoutProgress}
      {ENABLE_LONGCAT_SCROLLBAR && <ViewportScrollbar />}
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      {!direct ? <IntroSplash blocked={policyDialogOpen} /> : null}
      <TurnstileDialog />
    </div>
  );

  return withManualContent(
    host,
    <ExternalUrlContext.Provider value={canHostOpenExternalUrl ? openLink : null}>{shell}</ExternalUrlContext.Provider>,
  );
}

export function App() {
  return (
    <ConfirmProvider subscribeReset={subscribeSessionChange}>
      <WorkshopApp />
    </ConfirmProvider>
  );
}
