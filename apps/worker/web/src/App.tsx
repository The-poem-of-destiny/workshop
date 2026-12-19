import { PRESET_TAG_GROUPS, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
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
    <main className="grid min-h-dvh place-items-center px-4 py-6" role="status">
      <section className="grid w-[min(560px,100%)] gap-3 rounded-xl border border-border-strong bg-surface px-6.5 py-7 shadow-[0_18px_48px_rgba(0,0,0,0.35)]">
        <h1 className="m-0 text-heading text-ink">{title}</h1>
        <p className="m-0 text-base leading-relaxed text-muted">{body}</p>
        {hms && (
          <p className="m-0 text-base tabular-nums text-accent-strong">
            {`距离下次额度刷新还有 ${hms[0]} 小时 ${hms[1]} 分 ${hms[2]} 秒（北京时间 08:00）`}
          </p>
        )}
        {detail && (
          <details className="mt-1 rounded-lg border border-border bg-surface-muted px-3 py-2.5 text-compact text-muted">
            <summary className="cursor-pointer text-ink">错误详情</summary>
            <code className="mt-2 block whitespace-pre-wrap text-danger [overflow-wrap:anywhere]">{detail}</code>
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
  const hostToolbar = embedded && params.get("hostToolbar") === "1";
  const shellClass = clsx(
    "shell min-h-screen w-full bg-transparent",
    embedded && "embedded",
    hostToolbar && "host-toolbar",
  );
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
  const { installedUpdateCount, installedItems, installedLoading, installedPending, reloadInstalledProjects } =
    useInstalledProjects(host.context, view === "installed");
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
    host.setInstallTarget(null);
    host.prepareInstallInspection();
  };
  const handleEditProject = useCallback(
    (project: ProjectSummary) => {
      setInitialProjectSelection({ id: project.id, tab: "profile" });
      setView("projects");
    },
    [setView],
  );

  const installedAvailable = embedded || Boolean(host.context?.connected);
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
        connectionStatus={host.connectionStatus}
        connectionLabel={host.connectionLabel}
        connectionTitle={host.connectionTitle}
        embedded={embedded}
        hostToolbar={hostToolbar}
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
          className="fixed inset-0 z-[55] cursor-default border-0 bg-black/55 lg:hidden"
          tabIndex={-1}
          aria-label="关闭导航与筛选"
          onClick={() => {
            setSidebarOpen(false);
            drawerToggle.current?.focus();
          }}
        />
      ) : null}

      <div
        className={clsx(
          "min-w-0 lg:mx-auto lg:grid lg:w-full lg:max-w-[2320px] lg:items-start",
          sidebarCollapsed || view !== "browse"
            ? "lg:grid-cols-[minmax(0,1fr)]"
            : "lg:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]",
        )}
      >
        {view === "browse" || isMobile ? (
          <WorkshopSidebar
            {...nav}
            {...catalogue}
            collapsedDesktop={sidebarCollapsed || view !== "browse"}
            onCollapseDesktop={() => setSidebarCollapsed(true)}
            me={me}
            reviewer={reviewer}
            installedAvailable={installedAvailable}
            installedUpdateCount={installedUpdateCount}
            subscriptionUpdateCount={subscriptions.updatedSubscriptionIds.size}
          />
        ) : null}

        <main
          className="w-full min-w-0 [--workshop-main-pt:14px] [--workshop-main-px:14px] [--workshop-main-pb:32px] max-[820px]:[--workshop-main-pt:12px] max-[820px]:[--workshop-main-px:12px] max-[820px]:[--workshop-main-pb:28px] max-sm:[--workshop-main-pt:10px] max-sm:[--workshop-main-px:10px] max-sm:[--workshop-main-pb:28px] lg:[--workshop-main-pt:24px] lg:[--workshop-main-px:clamp(20px,1.6vw,32px)] lg:[--workshop-main-pb:56px] min-[1600px]:[--workshop-main-pt:28px] min-[1600px]:[--workshop-main-pb:64px] pt-[var(--workshop-main-pt)] px-[var(--workshop-main-px)] pb-[var(--workshop-main-pb)]"
          inert={isMobile && sidebarOpen}
        >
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
            <div className="discovery-stage mb-8 max-sm:mb-3">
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
            context={host.context}
            installBlock={host.installBlock}
            installedLoading={installedLoading}
            installedPending={installedPending}
            embedded={embedded}
            scanning={host.scanning}
            converting={host.converting}
            conversionReceipt={host.conversionReceipt}
            convertLegacy={host.convertLegacy}
            repairing={host.repairing}
            repairReceipt={host.repairReceipt}
            repairAmbiguous={host.repairAmbiguous}
            installing={host.installing || host.installTarget !== null || host.converting || host.repairing}
            inspectInstall={inspectInstall}
            rescanInstalls={host.rescanInstalls}
            reloadInstalledProjects={reloadInstalledProjects}
            prepareInstall={host.prepareInstall}
            instanceOperation={host.instanceOperation}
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
              installationState={host.installationState}
              installing={host.installing || host.installTarget !== null}
              onInstall={host.install}
              installGuidance={!selected && !installedAvailable && window.top === window ? host.installBlock : null}
              onUpdate={host.requestUpdate}
              onUninstall={host.requestUninstall}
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
              onInstall={host.install}
              onUpdate={host.requestUpdate}
              onUninstall={host.requestUninstall}
              onAuthor={(value) => browseWith(() => setAuthor(value))}
              onCollection={(value) => browseWith(() => setCollection(value))}
              onDiscordPrompt={setDiscordPrompt}
              onTag={(value) => browseWith(() => addTags([value]), "refine")}
              onProjectType={(value) => browseWith(() => setProjectTypes([value]))}
              onLogin={login}
              installedWorldbook={formatInstalledWorldbook(host.context, selected.id)}
              onError={setError}
              onSubscriptionChange={subscriptions.onSubscriptionChange}
              installationState={host.installationState}
              loggedIn={Boolean(me)}
              currentUser={me}
              installing={host.installing || host.installTarget !== null}
              installBlock={host.installBlock}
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
        installTarget={host.installTarget}
        setInstallTarget={host.setInstallTarget}
        bridge={host.bridge}
        context={host.context}
        installBlock={host.installBlock}
        completeInstall={host.completeInstall}
        inspectInstall={inspectInstall}
        instanceChoice={host.instanceChoice}
        setInstanceChoice={host.setInstanceChoice}
        installing={host.installing}
        prepareInstall={host.prepareInstall}
        instanceOperation={host.instanceOperation}
        installedItems={installedItems}
      />

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <IntroSplash blocked={policyDialogOpen} />
      <TurnstileDialog />
    </div>
  );
}
