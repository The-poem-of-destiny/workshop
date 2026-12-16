import { PRESET_TAG_GROUPS, type ProjectType } from "@workshop/domain";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import {
  ApiError,
  api,
  formatApiErrorMessage,
  formatUserError,
  getSessionGeneration,
  type ProjectSummary,
} from "./api";
import { IntroSplash } from "./components/IntroSplash";
import { TurnstileDialog } from "./components/TurnstileDialog";
import { useCatalogue } from "./features/catalogue/useCatalogue";
import { WorkshopCatalogue } from "./features/catalogue/WorkshopCatalogue";
import { type HostContext, useHostConnection } from "./features/installed/useHostConnection";
import { useInstalledProjects } from "./features/installed/useInstalledProjects";
import { BannedAccountView } from "./features/policy/BannedAccountView";
import type { DiscordPromptTarget } from "./features/policy/DiscordLinkPrompt";
import { Discovery } from "./features/projects/Discovery";
import type { DiscoveryPool } from "./features/projects/ProjectCard";
import { ProjectDetail } from "./features/projects/ProjectDetail";
import { useProjectInteractions } from "./features/projects/useProjectInteractions";
import { usePublishedDetail } from "./features/projects/usePublishedDetail";
import type { InstallBridge } from "./lib/install-bridge";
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

function buildDiscoveryPoolById(home: HomeLoadState): Map<string, DiscoveryPool> {
  const map = new Map<string, DiscoveryPool>();
  if (home.status === "ready" && home.data.discovery.ok) {
    for (const item of home.data.discovery.data.items) map.set(item.id, item.pool);
  }
  return map;
}

function useSubscribedProjects(me: unknown, view: string, refresh: (id: string) => Promise<void>) {
  const session = getSessionGeneration();
  const [subscriptionOverrides, setSubscriptionOverrides] = useState<Record<string, boolean>>({});
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!me) {
      setSubscribedIds(new Set());
      return;
    }
    let active = true;
    api
      .subscriptions()
      .then((result) => {
        if (active) setSubscribedIds(new Set(result.items.map((item) => item.id)));
      })
      .catch(() => {
        // Non-blocking: card bookmark ribbons are decorative enhancements.
      });
    return () => {
      active = false;
    };
  }, [me]);
  const previousView = useRef(view);
  useEffect(() => {
    if (previousView.current !== view) {
      previousView.current = view;
      setSubscriptionOverrides({});
    }
  }, [view]);
  const onSubscriptionChange = useCallback(
    (projectId: string, subscribed: boolean): void => {
      if (session !== getSessionGeneration()) return;
      void refresh(projectId);
      setSubscribedIds((previous) => {
        const next = new Set(previous);
        if (subscribed) next.add(projectId);
        else next.delete(projectId);
        return next;
      });
      if (view === "subs") setSubscriptionOverrides((previous) => ({ ...previous, [projectId]: subscribed }));
    },
    [refresh, session, view],
  );
  return { subscriptionOverrides, subscribedIds, onSubscriptionChange };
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
  const openerRef = useRef<((url: string) => Promise<boolean>) | null>(null);
  const openExternalUrl = useCallback(
    async (url: string): Promise<boolean> => (await openerRef.current?.(url)) ?? false,
    [],
  );
  const bindHostBridge = (bridge: InstallBridge | null, context: HostContext | null): boolean => {
    const supported = Boolean(bridge && context?.canOpenExternalUrl);
    openerRef.current = supported && bridge ? async (url: string) => (await bridge.openExternalUrl(url)).opened : null;
    return supported;
  };
  return { openExternalUrl, bindHostBridge };
}

export function App() {
  const [selected, setSelected] = useState<ProjectSummary | null>(null);
  const [newlyCreatedProjectId, setNewlyCreatedProjectId] = useState<string | null>(null);
  const [helpDialog, setHelpDialog] = useState<"faq" | "migration" | null>(null);
  const [discordPrompt, setDiscordPrompt] = useState<DiscordPromptTarget | null>(null);
  const detailOpener = useRef<HTMLElement | null>(null);
  const savedScrollYRef = useRef<number | null>(null);
  const [errorState, setErrorState] = useState<{ message: string; detail: string | null } | null>(null);
  const setError = useCallback((message: string | null, detail: string | null = null) => {
    setErrorState(message ? { message, detail } : null);
  }, []);
  const error = errorState?.message ?? null;
  const errorDetail = errorState?.detail ?? null;
  const [notice, setNotice] = useState<string | null>(null);
  const [authorFeedbackHost, setAuthorFeedbackHost] = useState<HTMLDivElement | null>(null);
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
    openExternalUrl,
  });
  const isBanned = Boolean(me?.banned);
  const enabled = view === "browse" && !isBanned;
  const { home, site, communityInviteUrl, refresh, onPublication } = useWorkshopHome(enabled);
  const catalogue = useCatalogueWithTagPrune(useCatalogue({ enabled, setError, home, refresh }));
  const { addTags, setProjectTypes, setAuthor, setCollection, clearFilters, hasFilters } = catalogue;
  const {
    installationState,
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
  } = useHostConnection({ embedded, me, login, setError, setNotice, hasUnsavedChanges: nav.hasUnsavedChanges });
  const canHostOpenExternalUrl = bindHostBridge(bridge, context);
  const { installedUpdateCount, installedItems, installedLoading, installedPending, reloadInstalledProjects } =
    useInstalledProjects(context, view === "installed");
  const [avatarFailed, setAvatarFailed] = useAvatarFailure(me?.avatarUrl);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const published = usePublishedDetail(isBanned ? undefined : selected?.id);
  const interactions = useProjectInteractions(
    me ? published.detail?.id : undefined,
    published.detail?.publishedVersionId,
    catalogue.updateCounts,
  );
  const { subscriptionOverrides, subscribedIds, onSubscriptionChange } = useSubscribedProjects(
    isBanned ? null : me,
    view,
    interactions.refresh,
  );
  const refreshSession = useEffectEvent(() => void refreshMe());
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
  useEffect(() => {
    refreshSession();
  }, []);
  const discoveryPoolById = useMemo(() => buildDiscoveryPoolById(home), [home]);
  const inspectInstall = () => {
    if (!setView("installed")) return;
    savedScrollYRef.current = null;
    setSelected(null);
    setInstallTarget(null);
    prepareInstallInspection();
  };
  const handleEditProject = useCallback(
    (project: ProjectSummary) => {
      setNewlyCreatedProjectId(project.id);
      setView("projects");
    },
    [setView],
  );
  // Keep preview and shell dialog feedback above the editor while it remains mounted.
  const actionDialogOpen =
    selected || policyDialogOpen || discordPrompt || helpDialog || installTarget || instanceChoice;
  const authorFeedbackTarget = actionDialogOpen ? null : authorFeedbackHost;

  const installedAvailable = embedded || Boolean(context?.connected);
  const reviewer = me?.role === "reviewer" || me?.role === "owner";
  const openProjectDetail = useCallback((project: ProjectSummary | null) => {
    if (project) {
      savedScrollYRef.current = window.scrollY;
    }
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
      savedScrollYRef.current = null;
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
        avatarFailed={avatarFailed}
        setAvatarFailed={setAvatarFailed}
        logout={() => {
          if (confirmLeave()) logout();
        }}
        login={login}
        reviewer={reviewer}
        installedAvailable={installedAvailable}
        installedUpdateCount={installedUpdateCount}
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
          />
        ) : null}

        <main className="workshop-main" inert={isMobile && sidebarOpen}>
          <WorkshopMessages
            authorFeedbackHost={authorFeedbackTarget}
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
            notice={notice}
            setNotice={setNotice}
          />

          {view === "browse" && !hasFilters ? (
            <div className="discovery-stage">
              <Discovery
                home={home}
                onOpen={(project, opener) => {
                  detailOpener.current = opener;
                  openCatalogueDetail(project);
                }}
                onAuthor={(value) => browseWith(() => setAuthor(value))}
              />
            </div>
          ) : null}

          <WorkshopWorkspaces
            authorFeedbackRef={setAuthorFeedbackHost}
            view={view}
            onDirtyChange={onDirtyChange}
            me={me}
            canAuthor={canAuthor}
            communityInviteUrl={communityInviteUrl}
            setNewlyCreatedProjectId={setNewlyCreatedProjectId}
            setView={setView}
            setError={setError}
            setNotice={setNotice}
            newlyCreatedProjectId={newlyCreatedProjectId}
            subscriptionOverrides={subscriptionOverrides}
            onSubscriptionChange={onSubscriptionChange}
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
            installing={installing || installTarget !== null || converting}
            inspectInstall={inspectInstall}
            rescanInstalls={rescanInstalls}
            reloadInstalledProjects={reloadInstalledProjects}
            prepareInstall={prepareInstall}
            instanceOperation={instanceOperation}
            onPublication={onPublication}
            onOpenCollection={(value) => browseWith(() => setCollection(value))}
            onOpenAuthor={(value) => browseWith(() => setAuthor(value))}
          >
            <WorkshopCatalogue
              catalogue={catalogue}
              isMobile={isMobile}
              onOpenMobileFilters={() => setSidebarOpen(true)}
              me={me}
              discoveryPoolById={discoveryPoolById}
              subscribedIds={subscribedIds}
              onSubscriptionChange={onSubscriptionChange}
              installationState={installationState}
              installing={installing || installTarget !== null}
              onInstall={install}
              installGuidance={!selected && !installedAvailable && window.top === window ? installBlock : null}
              onUpdate={requestUpdate}
              onUninstall={requestUninstall}
              onLogin={login}
              onEditProject={handleEditProject}
              setError={setError}
              setNotice={setNotice}
              blockSuccessToast={Boolean(
                sidebarOpen || actionDialogOpen || error || sessionError || loginFallback || notice,
              )}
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
              onSubscriptionChange={onSubscriptionChange}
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

      <IntroSplash blocked={policyDialogOpen} />
      <TurnstileDialog />
    </div>
  );
}
