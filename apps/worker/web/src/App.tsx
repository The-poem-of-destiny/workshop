import { PRESET_TAG_GROUPS, type ProjectType } from "@workshop/domain";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { ApiError, formatApiErrorMessage, formatUserError, type HomeResponse, type ProjectSummary } from "./api";
import { IntroSplash } from "./components/IntroSplash";
import { TurnstileDialog } from "./components/TurnstileDialog";
import { ToastViewport, useToastQueue } from "./components/ui/toast";
import { useCatalogue } from "./features/catalogue/useCatalogue";
import { WorkshopCatalogue } from "./features/catalogue/WorkshopCatalogue";
import { type HostContext, useHostConnection } from "./features/installed/useHostConnection";
import { useInstalledProjects } from "./features/installed/useInstalledProjects";
import { BannedAccountView } from "./features/policy/BannedAccountView";
import type { DiscordPromptTarget } from "./features/policy/DiscordLinkPrompt";
import { useSiteChangelogUnread } from "./features/policy/siteChangelogUnread";
import { useAuthorReviewNotifications } from "./features/projects/authorReviewNotifications";
import { Discovery } from "./features/projects/Discovery";
import { hasEditorialPlacement } from "./features/projects/discoveryPresentation";
import type { DiscoveryPool } from "./features/projects/ProjectCard";
import { ProjectDetail } from "./features/projects/ProjectDetail";
import { useSubscribedProjects } from "./features/projects/subscriptionUpdates";
import { useDiscoveryPresentationTime } from "./features/projects/useDiscoveryPresentationTime";
import { useProjectInteractions } from "./features/projects/useProjectInteractions";
import { usePublishedDetail } from "./features/projects/usePublishedDetail";
import { type ExternalUrlOpenResult, type InstallBridge, isTauriHostOrigin } from "./lib/install-bridge";
import { useCatalogueDetailHistory } from "./shell/useCatalogueDetailHistory";
import { type HomeLoadState, useWorkshopHome } from "./shell/useWorkshopHome";
import { useWorkshopNavigation } from "./shell/useWorkshopNavigation";
import { useWorkshopSession } from "./shell/useWorkshopSession";
import { WorkshopGlobalDialogs } from "./shell/WorkshopGlobalDialogs";
import { WorkshopHeader } from "./shell/WorkshopHeader";
import { WorkshopMessages } from "./shell/WorkshopMessages";
import { WorkshopSidebar } from "./shell/WorkshopSidebar";
import { WorkshopWorkspaces } from "./shell/WorkshopWorkspaces";

function StatusNotice({
  title,
  body,
  detail,
  reset,
}: {
  title: string;
  body: string;
  detail?: string | null;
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
    <main className="status-notice-page" role="status">
      <section className="status-notice-card">
        <h1>{title}</h1>
        <p>{body}</p>
        {hms && (
          <p className="status-notice-countdown">
            {`距离下次额度刷新还有 ${hms[0]} 小时 ${hms[1]} 分 ${hms[2]} 秒（北京时间 08:00）`}
          </p>
        )}
        {detail && (
          <details className="status-notice-detail">
            <summary>错误详情</summary>
            <code>{detail}</code>
          </details>
        )}
      </section>
    </main>
  );
}

function useAvatarFailure(avatarUrl: string | null | undefined) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const previousAvatar = useRef(avatarUrl);
  useEffect(() => {
    if (previousAvatar.current !== avatarUrl) {
      previousAvatar.current = avatarUrl;
      setAvatarFailed(false);
    }
  }, [avatarUrl]);
  return [avatarFailed, setAvatarFailed] as const;
}

function useDiscoveryPoolById(discovery: HomeResponse["discovery"] | undefined) {
  const items = discovery?.ok ? discovery.data.items : null;
  const now = useDiscoveryPresentationTime(items ?? []);
  const discoveryPoolById = new Map<string, DiscoveryPool | null>(
    items?.map((item) => [
      item.id,
      item.pool === "recommended" && !hasEditorialPlacement(item, now) ? null : item.pool,
    ]),
  );
  return { discoveryPoolById, discoveryNow: now };
}

function useCatalogueWithTagPrune(rawCatalogue: ReturnType<typeof useCatalogue>) {
  const {
    setProjectTypes: rawSetProjectTypes,
    setIncludeContained: rawSetIncludeContained,
    removeTag,
    tags,
    projectTypes,
  } = rawCatalogue;

  const pruneOutOfScopePresetTags = useCallback(
    (nextTypes: readonly ProjectType[]) => {
      if (nextTypes.length === 0 || tags.length === 0) return;
      const nextSet = new Set(nextTypes);
      for (const tag of tags) {
        const matchingGroups = PRESET_TAG_GROUPS.filter((group) => group.tags.includes(tag));
        if (matchingGroups.length === 0) continue;
        const allowed = matchingGroups.some(
          (group) => group.projectTypes.length === 0 || group.projectTypes.some((type) => nextSet.has(type)),
        );
        if (!allowed) removeTag(tag);
      }
    },
    [tags, removeTag],
  );

  const setProjectTypes = useCallback(
    (values: readonly ProjectType[]) => {
      rawSetProjectTypes(values);
      pruneOutOfScopePresetTags(values);
    },
    [rawSetProjectTypes, pruneOutOfScopePresetTags],
  );

  const setIncludeContained = useCallback(
    (value: boolean) => {
      rawSetIncludeContained(value);
      if (!value && projectTypes.length > 1) {
        pruneOutOfScopePresetTags(projectTypes.slice(0, 1));
      }
    },
    [rawSetIncludeContained, projectTypes, pruneOutOfScopePresetTags],
  );

  return useMemo(
    () => ({
      ...rawCatalogue,
      setProjectTypes,
      setIncludeContained,
    }),
    [rawCatalogue, setProjectTypes, setIncludeContained],
  );
}

function formatInstalledWorldbook(context: HostContext | null, projectId: string): string | null {
  return (
    context?.installationScan?.instances
      .filter((instance) => instance.projectId === projectId)
      .map(
        (instance) =>
          instance.location.worldbook ??
          (instance.location.character ? `角色卡「${instance.location.character}」` : "当前角色卡"),
      )
      .join("、") || null
  );
}

function useExternalUrlOpener() {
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
  return { openExternalUrl, bindHostBridge };
}

function useHomeErrorSync(home: HomeLoadState, setError: (message: string | null, detail?: string | null) => void) {
  useEffect(() => {
    if (home.status === "error") {
      const detail =
        home.error instanceof ApiError && typeof home.error.details === "string" ? home.error.details : null;
      setError(
        home.error instanceof Error ? formatUserError(home.error) : "服务暂时繁忙，请稍后刷新页面再试。",
        detail,
      );
    } else if (home.status === "ready" && !home.data.site.ok) {
      const siteErr = home.data.site.error;
      const detail = typeof siteErr.details === "string" ? siteErr.details : null;
      setError(formatApiErrorMessage(500, siteErr.code, siteErr.message, siteErr.details), detail);
    }
  }, [home, setError]);
}

function useAppFeedback() {
  const [errorState, setErrorState] = useState<{ message: string; detail: string | null } | null>(null);
  const setError = useCallback((message: string | null, detail: string | null = null) => {
    setErrorState(message ? { message, detail } : null);
  }, []);
  const { toasts, pushToast, dismissToast, dismissToastByKey, clearToasts } = useToastQueue();
  const setNotice = useCallback(
    (message: string | null) => {
      if (message === null) {
        clearToasts();
        return;
      }
      pushToast({ message, tone: "info" });
    },
    [clearToasts, pushToast],
  );
  return {
    error: errorState?.message ?? null,
    errorDetail: errorState?.detail ?? null,
    setError,
    toasts,
    pushToast,
    dismissToast,
    dismissToastByKey,
    setNotice,
  };
}

function useSelectedProjectDetail(discordPrompt: DiscordPromptTarget | null) {
  const [selected, setSelected] = useState<ProjectSummary | null>(null);
  const savedScrollYRef = useRef<number | null>(null);
  const clearSavedScroll = useCallback(() => {
    savedScrollYRef.current = null;
  }, []);
  const openProjectDetail = useCallback((project: ProjectSummary | null) => {
    if (project) savedScrollYRef.current = window.scrollY;
    setSelected(project);
  }, []);
  const closeProjectDetail = useCallback(() => {
    if (discordPrompt) return;
    setSelected(null);
    const savedY = savedScrollYRef.current;
    savedScrollYRef.current = null;
    if (savedY !== null) {
      requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - savedY) > 2) {
          window.scrollTo({ top: savedY, behavior: "instant" as ScrollBehavior });
        }
      });
    }
  }, [discordPrompt]);
  return { selected, setSelected, clearSavedScroll, openProjectDetail, closeProjectDetail };
}

export function App() {
  const [initialProjectSelection, setInitialProjectSelection] = useState<{
    id: string;
    tab: "profile" | "release";
  } | null>(null);
  const [helpDialog, setHelpDialog] = useState<"faq" | "migration" | null>(null);
  const changelog = useSiteChangelogUnread();
  const [discordPrompt, setDiscordPrompt] = useState<DiscordPromptTarget | null>(null);
  const detailOpener = useRef<HTMLElement | null>(null);
  const { selected, setSelected, clearSavedScroll, openProjectDetail, closeProjectDetail } =
    useSelectedProjectDetail(discordPrompt);
  const { error, errorDetail, setError, toasts, pushToast, dismissToast, dismissToastByKey, setNotice } =
    useAppFeedback();
  const params = new URLSearchParams(location.search);
  const embedded = params.get("embed") === "1";
  const shellClass = embedded
    ? params.get("hostToolbar") === "1"
      ? "shell embedded host-toolbar"
      : "shell embedded"
    : "shell";
  const nav = useWorkshopNavigation();
  const {
    view,
    onDirtyChange,
    confirmLeave,
    setView,
    resetAuthView,
    setSidebarOpen,
    isMobile,
    sidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    drawerToggle,
  } = nav;
  const { openExternalUrl, bindHostBridge } = useExternalUrlOpener();
  const {
    me,
    canAuthor,
    pendingPolicyUser,
    policyState,
    policyDialogOpen,
    setPolicyDialogOpen,
    completePolicy,
    authInviteHint,
    clearAuthInviteHint,
    logout,
    login,
    loginFallback,
    refreshMe,
    sessionError,
  } = useWorkshopSession({
    embedded,
    setError,
    setNotice,
    setView,
    resetAuthView,
    openExternalUrl,
  });
  const isBanned = Boolean(me?.banned);
  const enabled = view === "browse" && !isBanned;
  const { home, discoverySnapshot, site, communityInviteUrl, refresh, onPublication } = useWorkshopHome(enabled);
  const catalogue = useCatalogueWithTagPrune(useCatalogue({ enabled, setError, home, refresh }));
  const { addTags, setProjectTypes, setAuthor, setCollection, clearFilters, hasFilters } = catalogue;
  const {
    installationState,
    hostOrigin,
    context,
    connectionStatus,
    connectionLabel,
    connectionTitle,
    installBlock,
    bridge,
    scanning,
    converting,
    conversionReceipt,
    convertLegacy,
    repairing,
    repairReceipt,
    repairAmbiguous,
    installing,
    rescanInstalls,
    prepareInstall,
    requestUninstall,
    requestUpdate,
    install,
    installTarget,
    setInstallTarget,
    instanceChoice,
    setInstanceChoice,
    instanceOperation,
    completeInstall,
    prepareInstallInspection,
  } = useHostConnection({
    embedded,
    me,
    login,
    setError,
    pushToast,
    dismissToastByKey,
    hasUnsavedChanges: nav.hasUnsavedChanges,
  });
  const canHostOpenExternalUrl = bindHostBridge(bridge, context, hostOrigin);
  const { installedUpdateCount, installedItems, installedLoading, installedPending, reloadInstalledProjects } =
    useInstalledProjects(context, view === "installed");
  const [avatarFailed, setAvatarFailed] = useAvatarFailure(me?.avatarUrl);
  const handleOpenAuthorProject = useCallback(
    (projectId: string) => {
      if (!setView("projects")) return;
      setSelected(null);
      setInitialProjectSelection({ id: projectId, tab: "release" });
    },
    [setSelected, setView],
  );
  const { syncAuthorProjects } = useAuthorReviewNotifications({
    me,
    pushToast,
    onOpenProject: handleOpenAuthorProject,
  });
  const published = usePublishedDetail(isBanned ? undefined : selected?.id);
  const interactions = useProjectInteractions(
    me ? published.detail?.id : undefined,
    published.detail?.publishedVersionId,
    catalogue.updateCounts,
  );
  const subscriptions = useSubscribedProjects(
    isBanned ? null : me,
    view,
    interactions.refresh,
    selected ? (published.detail?.id === selected.id ? published.detail : selected) : null,
  );
  const refreshSession = useEffectEvent(() => void refreshMe());
  useHomeErrorSync(home, setError);
  useEffect(() => {
    refreshSession();
  }, []);
  const { discoveryPoolById, discoveryNow } = useDiscoveryPoolById(discoverySnapshot.discovery);
  const inspectInstall = () => {
    if (!setView("installed")) return;
    clearSavedScroll();
    setSelected(null);
    setInstallTarget(null);
    prepareInstallInspection();
  };
  const handleEditProject = useCallback(
    (project: ProjectSummary) => {
      setInitialProjectSelection({ id: project.id, tab: "profile" });
      setView("projects");
    },
    [setView],
  );

  const installedAvailable = embedded || Boolean(context?.connected);
  const reviewer = me?.role === "reviewer" || me?.role === "owner";
  const { openCatalogueDetail, leaveCatalogueDetail } = useCatalogueDetailHistory({
    standalone: !embedded && window.top === window,
    guardDirectClose: view === "subs" && selected !== null,
    scope: JSON.stringify([view, catalogue.queryKey, me?.id, me?.role, isBanned]),
    opener: detailOpener,
    open: openProjectDetail,
    close: closeProjectDetail,
  });
  const browseWith = (apply?: () => void, mode: "replace" | "refine" = "replace"): void => {
    leaveCatalogueDetail(() => {
      if (!setView("browse")) return;
      clearSavedScroll();
      if (mode === "replace" || view !== "browse") clearFilters();
      apply?.();
      setSelected(null);
    });
  };

  if (home.status === "error" && home.error instanceof ApiError && home.error.status === 503) {
    if (home.error.code === "maintenance") {
      return <StatusNotice title="工坊维护中" body="请稍后刷新页面再试。" />;
    }
    if (home.error.code === "quota_exceeded" && !installedAvailable) {
      const quotaDetail = typeof home.error.details === "string" ? home.error.details : null;
      return <StatusNotice title="今日云端额度已用完" body={home.error.message} detail={quotaDetail} reset />;
    }
  }

  if (me?.banned) {
    return (
      <div className={`${shellClass} authenticated`}>
        <BannedAccountView user={me} onLogout={logout} />
      </div>
    );
  }

  return (
    <div className={`${shellClass}${me ? " authenticated" : ""}`}>
      <WorkshopHeader
        {...nav}
        {...catalogue}
        onBrandHome={() => browseWith()}
        connectionStatus={connectionStatus}
        connectionLabel={connectionLabel}
        connectionTitle={connectionTitle}
        embedded={embedded}
        me={me}
        pendingPolicyUser={pendingPolicyUser}
        onOpenPolicy={() => setPolicyDialogOpen(true)}
        onOpenHelpDialog={setHelpDialog}
        hasUnreadChangelog={changelog.hasUnread}
        avatarFailed={avatarFailed}
        setAvatarFailed={setAvatarFailed}
        logout={() => {
          if (confirmLeave()) logout();
        }}
        login={login}
        reviewer={reviewer}
        installedAvailable={installedAvailable}
        installedUpdateCount={installedUpdateCount}
        subscriptionUpdateCount={subscriptions.updatedSubscriptionIds.size}
        showDesktopSidebar={view === "browse"}
        sidebarCollapsed={sidebarCollapsed}
        onToggleDesktopSidebar={() => setSidebarCollapsed((prev) => !prev)}
      />

      {isMobile && sidebarOpen ? (
        <button
          type="button"
          className="sidebar-scrim"
          tabIndex={-1}
          aria-label="关闭导航与筛选"
          onClick={() => {
            setSidebarOpen(false);
            drawerToggle.current?.focus();
          }}
        />
      ) : null}

      <div className={`shell-body${sidebarCollapsed || view !== "browse" ? " sidebar-collapsed" : ""}`}>
        {view === "browse" || isMobile ? (
          <WorkshopSidebar
            {...nav}
            {...catalogue}
            onCollapseDesktop={() => setSidebarCollapsed(true)}
            me={me}
            reviewer={reviewer}
            installedAvailable={installedAvailable}
            installedUpdateCount={installedUpdateCount}
            subscriptionUpdateCount={subscriptions.updatedSubscriptionIds.size}
          />
        ) : null}

        <main className="workshop-main" inert={isMobile && sidebarOpen}>
          <WorkshopMessages
            site={site}
            view={view}
            error={error}
            errorDetail={errorDetail}
            setError={setError}
            authInviteHint={authInviteHint}
            clearAuthInviteHint={clearAuthInviteHint}
            pendingPolicyUser={pendingPolicyUser}
            onOpenPolicy={() => setPolicyDialogOpen(true)}
            sessionError={sessionError}
            retrySession={() => void refreshMe()}
            loginFallback={loginFallback}
            onOpenLoginFallback={canHostOpenExternalUrl ? openExternalUrl : undefined}
            setNotice={setNotice}
          />

          {view === "browse" && !hasFilters ? (
            <div className="discovery-stage">
              <Discovery
                homeStatus={home.status}
                snapshot={discoverySnapshot}
                now={discoveryNow}
                onOpen={(project, opener) => {
                  detailOpener.current = opener;
                  openCatalogueDetail(project);
                }}
                onAuthor={(value) => browseWith(() => setAuthor(value))}
              />
            </div>
          ) : null}

          <WorkshopWorkspaces
            view={view}
            onDirtyChange={onDirtyChange}
            me={me}
            canAuthor={canAuthor}
            communityInviteUrl={communityInviteUrl}
            initialProjectSelection={initialProjectSelection}
            setInitialProjectSelection={setInitialProjectSelection}
            setView={setView}
            setError={setError}
            setNotice={setNotice}
            subscriptions={subscriptions}
            detailOpener={detailOpener}
            setSelected={openProjectDetail}
            reviewer={reviewer}
            installedAvailable={installedAvailable}
            installedItems={installedItems}
            context={context}
            installBlock={installBlock}
            installedLoading={installedLoading}
            installedPending={installedPending}
            embedded={embedded}
            scanning={scanning}
            converting={converting}
            conversionReceipt={conversionReceipt}
            convertLegacy={convertLegacy}
            repairing={repairing}
            repairReceipt={repairReceipt}
            repairAmbiguous={repairAmbiguous}
            installing={installing || installTarget !== null || converting || repairing}
            inspectInstall={inspectInstall}
            rescanInstalls={rescanInstalls}
            reloadInstalledProjects={reloadInstalledProjects}
            prepareInstall={prepareInstall}
            instanceOperation={instanceOperation}
            onPublication={onPublication}
            onProjectsLoaded={syncAuthorProjects}
            onOpenCollection={(value) => browseWith(() => setCollection(value))}
            onOpenAuthor={(value) => browseWith(() => setAuthor(value))}
          >
            <WorkshopCatalogue
              catalogue={catalogue}
              isMobile={isMobile}
              onOpenMobileFilters={() => setSidebarOpen(true)}
              me={me}
              discoveryPoolById={discoveryPoolById}
              subscribedIds={subscriptions.subscribedIds}
              subscriptionRead={subscriptions.readStatus}
              reloadSubscriptions={subscriptions.loadSubscriptions}
              onSubscriptionChange={subscriptions.onSubscriptionChange}
              installationState={installationState}
              installing={installing || installTarget !== null}
              onInstall={install}
              installGuidance={!selected && !installedAvailable && window.top === window ? installBlock : null}
              onUpdate={requestUpdate}
              onUninstall={requestUninstall}
              onLogin={login}
              onEditProject={handleEditProject}
              setError={setError}
              pushToast={pushToast}
              detailOpener={detailOpener}
              setSelected={openCatalogueDetail}
              onDiscordPrompt={setDiscordPrompt}
            />
          </WorkshopWorkspaces>

          {selected ? (
            <ProjectDetail
              key={`${selected.id}:${me?.id ?? "anonymous"}:${me?.role ?? ""}`}
              published={published}
              interactions={interactions}
              onClose={() => leaveCatalogueDetail()}
              onInstall={install}
              onUpdate={requestUpdate}
              onUninstall={requestUninstall}
              onAuthor={(value) => browseWith(() => setAuthor(value))}
              onCollection={(value) => browseWith(() => setCollection(value))}
              onDiscordPrompt={setDiscordPrompt}
              onTag={(value) => browseWith(() => addTags([value]), "refine")}
              onProjectType={(value) => browseWith(() => setProjectTypes([value]))}
              onLogin={login}
              installedWorldbook={formatInstalledWorldbook(context, selected.id)}
              onError={setError}
              onSubscriptionChange={subscriptions.onSubscriptionChange}
              installationState={installationState}
              loggedIn={Boolean(me)}
              currentUser={me}
              installing={installing || installTarget !== null}
              installBlock={installBlock}
              opener={detailOpener}
            />
          ) : null}
        </main>
      </div>

      <WorkshopGlobalDialogs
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
        changelog={changelog}
        communityInviteUrl={communityInviteUrl}
        me={me}
        installTarget={installTarget}
        setInstallTarget={setInstallTarget}
        bridge={bridge}
        context={context}
        installBlock={installBlock}
        completeInstall={completeInstall}
        inspectInstall={inspectInstall}
        instanceChoice={instanceChoice}
        setInstanceChoice={setInstanceChoice}
        installing={installing}
        prepareInstall={prepareInstall}
        instanceOperation={instanceOperation}
        installedItems={installedItems}
      />

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <IntroSplash blocked={policyDialogOpen} />
      <TurnstileDialog />
    </div>
  );
}
