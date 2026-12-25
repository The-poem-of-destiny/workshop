import { PRESET_TAG_GROUPS, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import { lazy, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  api,
  formatEmbeddedApiError,
  formatUserErrorDetail,
  getSessionGeneration,
  type HomeResponse,
  type ProjectSummary,
  type ReportError,
  type UserFacingError,
} from "./api";
import { IntroSplash } from "./components/IntroSplash";
import { TurnstileDialog } from "./components/TurnstileDialog";
import { ConfirmProvider } from "./components/ui/confirm-dialog";
import { DiagnosticDetails } from "./components/ui/diagnostic-details";
import { RequestIdBadge } from "./components/ui/error-state";
import { ToastViewport, useToastQueue } from "./components/ui/toast";
import { useCatalogue } from "./features/catalogue/useCatalogue";
import { WorkshopCatalogue } from "./features/catalogue/WorkshopCatalogue";
import type { InstalledWorkspaceCommand, InstalledWorkspaceTab } from "./features/installed/InstalledWorkspace";
import { ManualContentProvider } from "./features/installed/ManualContent";
import { type HostContext, useHostConnection } from "./features/installed/useHostConnection";
import { useInstalledProjects } from "./features/installed/useInstalledProjects";
import type { NotificationAction } from "./features/notifications/notificationModel";
import { useInboxNotifications } from "./features/notifications/useInboxNotifications";
import { BannedAccountView } from "./features/policy/BannedAccountView";
import type { DiscordPromptTarget } from "./features/policy/DiscordLinkPrompt";
import { useSiteChangelogUnread } from "./features/policy/siteChangelogUnread";
import type { EditorTabId } from "./features/projects/authoring/editorState";
import { Discovery } from "./features/projects/Discovery";
import { hasEditorialPlacement } from "./features/projects/discoveryPresentation";
import type { DiscoveryPool } from "./features/projects/ProjectCard";
import { useSubscribedProjects } from "./features/projects/subscriptionUpdates";
import { type DetailExitState, useDetailExitState } from "./features/projects/useDetailExitState";
import { useDiscoveryPresentationTime } from "./features/projects/useDiscoveryPresentationTime";
import { useProjectInteractions } from "./features/projects/useProjectInteractions";
import { usePublishedDetail } from "./features/projects/usePublishedDetail";
import type { WorldbookInitialProjectFilter } from "./features/worldbook-manager/WorldbookManager";
import { type ExternalUrlOpenResult, type InstallBridge, isTauriHostOrigin } from "./lib/install-bridge";
import { ExternalUrlContext } from "./lib/WorkshopLink";
import { webBuildHostOrigin } from "./lib/web-build";
import { useCatalogueDetailHistory } from "./shell/useCatalogueDetailHistory";
import { type HomeLoadState, useWorkshopHome } from "./shell/useWorkshopHome";
import { useWorkshopNavigation } from "./shell/useWorkshopNavigation";
import { useWorkshopSession } from "./shell/useWorkshopSession";
import { WorkshopGlobalDialogs } from "./shell/WorkshopGlobalDialogs";
import { WorkshopHeader } from "./shell/WorkshopHeader";
import { WorkshopMessages } from "./shell/WorkshopMessages";
import { WorkshopSidebar } from "./shell/WorkshopSidebar";
import { DeferredView, WorkshopWorkspaces } from "./shell/WorkshopWorkspaces";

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

function useHomeErrorSync(home: HomeLoadState, setError: ReportError) {
  useEffect(() => {
    if (home.status === "error") {
      setError(formatUserErrorDetail(home.error));
    } else if (home.status === "ready" && !home.data.site.ok) {
      setError(formatEmbeddedApiError(home.data.site.error));
    }
  }, [home, setError]);
}

function useAppFeedback() {
  const [errorState, setErrorState] = useState<UserFacingError | null>(null);
  const setError = useCallback<ReportError>((error, detail = null, requestId = null) => {
    if (error === null) {
      setErrorState(null);
    } else if (typeof error === "string") {
      setErrorState(error ? { message: error, detail, ...(requestId ? { requestId } : {}) } : null);
    } else {
      setErrorState(error.message ? error : null);
    }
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
    errorRequestId: errorState?.requestId ?? null,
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
          window.scrollTo({ top: savedY, behavior: "auto" });
        }
      });
    }
  }, [discordPrompt]);
  return { selected, setSelected, clearSavedScroll, openProjectDetail, closeProjectDetail };
}

function useInboxNavigation({
  me,
  unreadNotificationsCount,
  unreadNotificationsByKind,
  completePolicy,
  reviewer,
  selected,
  detailOpener,
  setView,
  setSelected,
  setInitialProjectSelection,
  setNotice,
  setError,
  leaveCatalogueDetail,
  openCatalogueDetail,
  readDetailExitState,
}: {
  me: ReturnType<typeof useWorkshopSession>["me"];
  unreadNotificationsCount: number;
  unreadNotificationsByKind: ReturnType<typeof useWorkshopSession>["unreadNotificationsByKind"];
  completePolicy: ReturnType<typeof useWorkshopSession>["completePolicy"];
  reviewer: boolean;
  selected: ProjectSummary | null;
  detailOpener: { current: HTMLElement | null };
  setView: ReturnType<typeof useWorkshopNavigation>["setView"];
  setSelected: (project: ProjectSummary | null) => void;
  setInitialProjectSelection: (selection: { id: string; tab: EditorTabId; nonce: number } | null) => void;
  setNotice: (message: string | null) => void;
  setError: ReportError;
  leaveCatalogueDetail: (finish?: () => void) => void;
  openCatalogueDetail: (project: ProjectSummary | null) => void;
  readDetailExitState: () => DetailExitState;
}) {
  const [inboxOpen, setInboxOpen] = useState(false);
  const [policyCompletedSeq, setPolicyCompletedSeq] = useState(0);
  const inbox = useInboxNotifications({
    me,
    initialUnreadCount: unreadNotificationsCount,
    initialUnreadByKind: unreadNotificationsByKind,
    policyCompletedSeq,
    open: inboxOpen,
  });
  const handleCompletePolicy = useCallback(
    (nextPolicy: Parameters<typeof completePolicy>[0]) => {
      completePolicy(nextPolicy);
      setPolicyCompletedSeq((count) => count + 1);
    },
    [completePolicy],
  );
  useEffect(() => {
    if (!me || me.banned) {
      setInboxOpen(false);
      setPolicyCompletedSeq(0);
    }
  }, [me]);
  const selectionNonceRef = useRef(0);
  const projectLookupSeqRef = useRef(0);

  const setInboxOpenSafe = useCallback((open: boolean) => {
    if (!open) projectLookupSeqRef.current += 1;
    setInboxOpen(open);
  }, []);

  useEffect(
    () => () => {
      projectLookupSeqRef.current += 1;
    },
    [],
  );

  const openAuthorProject = useCallback(
    async (projectId: string, tab: EditorTabId = "release"): Promise<boolean> => {
      if (!(await setView("projects"))) return false;
      selectionNonceRef.current += 1;
      setInitialProjectSelection({ id: projectId, tab, nonce: selectionNonceRef.current });
      return true;
    },
    [setInitialProjectSelection, setView],
  );

  const editProject = useCallback(
    (project: ProjectSummary) => {
      void setView("projects").then((moved) => {
        if (!moved) return;
        selectionNonceRef.current += 1;
        setInitialProjectSelection({ id: project.id, tab: "profile", nonce: selectionNonceRef.current });
      });
    },
    [setInitialProjectSelection, setView],
  );

  const detailSaving = () => {
    if (!selected || readDetailExitState() !== "saving") return false;
    setNotice("请等待当前项目详情保存完成后再跳转。");
    return true;
  };

  const transitionFromInbox = (apply: () => void): void => {
    if (detailSaving()) return;
    if (!selected) {
      apply();
      return;
    }
    const seq = ++projectLookupSeqRef.current;
    const session = getSessionGeneration();
    setInboxOpen(false);
    requestAnimationFrame(() => {
      if (seq !== projectLookupSeqRef.current || session !== getSessionGeneration()) return;
      leaveCatalogueDetail(apply);
    });
  };

  const handleInboxNavigate = (action: NotificationAction): void => {
    if (action.kind === "author_project") {
      transitionFromInbox(() => {
        void openAuthorProject(action.projectId, action.tab).then((moved) => {
          if (moved) {
            setSelected(null);
            setInboxOpen(false);
          }
        });
      });
      return;
    }
    if (action.kind === "author_projects") {
      transitionFromInbox(() => {
        void setView("projects").then((moved) => {
          if (moved) {
            setSelected(null);
            setInboxOpen(false);
          }
        });
      });
      return;
    }
    if (action.kind === "review_workbench") {
      if (!reviewer) return;
      transitionFromInbox(() => {
        void setView("admin").then((moved) => {
          if (moved) {
            setSelected(null);
            setInboxOpen(false);
          }
        });
      });
      return;
    }
    if (detailSaving()) return;
    const seq = ++projectLookupSeqRef.current;
    const session = getSessionGeneration();
    void api
      .project(action.projectId)
      .then((detail) => {
        if (seq !== projectLookupSeqRef.current || session !== getSessionGeneration()) return;
        setInboxOpen(false);
        requestAnimationFrame(() => {
          if (seq !== projectLookupSeqRef.current || session !== getSessionGeneration()) return;
          leaveCatalogueDetail(() => {
            detailOpener.current = null;
            openCatalogueDetail(detail);
          });
        });
      })
      .catch((reason) => {
        if (seq !== projectLookupSeqRef.current || session !== getSessionGeneration()) return;
        if (reason instanceof ApiError && reason.status === 404) {
          setNotice("该项目当前未公开或已删除，可在「我的项目」中查看。");
          return;
        }
        setError(formatUserErrorDetail(reason));
      });
  };

  return {
    inboxOpen,
    setInboxOpen: setInboxOpenSafe,
    inbox,
    handleCompletePolicy,
    handleEditProject: editProject,
    handleInboxNavigate,
  };
}

function useAgentToolControls(
  me: ReturnType<typeof useWorkshopSession>["me"],
  view: ReturnType<typeof useWorkshopNavigation>["view"],
  setView: ReturnType<typeof useWorkshopNavigation>["setView"],
) {
  const [initialToolSelection, setInitialToolSelection] = useState<{ id: string; nonce: number } | null>(null);
  const toolNonceRef = useRef(0);
  const [tokenDialogState, setTokenDialogState] = useState<{
    open: boolean;
    userId: string | null;
    returnFocusSelector?: string;
  }>({ open: false, userId: null });
  const currentUserId = me?.id ?? null;
  const isBanned = Boolean(me?.banned);

  useEffect(() => {
    void currentUserId;
    void isBanned;
    setTokenDialogState({ open: false, userId: null });
  }, [currentUserId, isBanned]);

  useEffect(() => {
    if (view !== "toolbox") setInitialToolSelection(null);
  }, [view]);

  const openSubmissionTokenDialog = useCallback(
    (returnFocusSelector?: string) => {
      if (!currentUserId || isBanned) return;
      setTokenDialogState({ open: true, userId: currentUserId, returnFocusSelector });
    },
    [currentUserId, isBanned],
  );
  const closeSubmissionTokenDialog = useCallback(() => {
    setTokenDialogState({ open: false, userId: null });
  }, []);
  const clearInitialToolSelection = useCallback(() => {
    setInitialToolSelection(null);
  }, []);
  const openAgentSkillTool = useCallback(() => {
    void setView("toolbox").then((moved) => {
      if (!moved) return;
      toolNonceRef.current += 1;
      setInitialToolSelection({ id: "agent-skill", nonce: toolNonceRef.current });
    });
  }, [setView]);

  const tokenDialogOpen =
    tokenDialogState.open && Boolean(currentUserId) && !isBanned && tokenDialogState.userId === currentUserId;

  return {
    initialToolSelection,
    clearInitialToolSelection,
    tokenDialogOpen,
    tokenDialogReturnFocusSelector: tokenDialogState.returnFocusSelector,
    openSubmissionTokenDialog,
    closeSubmissionTokenDialog,
    openAgentSkillTool,
  };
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

function useInstalledWorkspaceCommands({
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
    (tab: InstalledWorkspaceTab, projectFilter?: Omit<WorldbookInitialProjectFilter, "nonce">) => {
      installedCommandNonceRef.current += 1;
      const nonce = installedCommandNonceRef.current;
      setInstalledCommand({
        tab,
        ...(projectFilter ? { projectFilter: { ...projectFilter, nonce } } : {}),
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
          projectId: item.instance.projectId,
          projectTitle: item.project?.title,
          worldbook: item.instance.location.worldbook,
        });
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
  };
}

function WorkshopApp() {
  const [initialProjectSelection, setInitialProjectSelection] = useState<{
    id: string;
    tab: EditorTabId;
    nonce: number;
  } | null>(null);
  const [helpDialog, setHelpDialog] = useState<"faq" | "migration" | null>(null);
  const changelog = useSiteChangelogUnread();
  const [discordPrompt, setDiscordPrompt] = useState<DiscordPromptTarget | null>(null);
  const detailOpener = useRef<HTMLElement | null>(null);
  const { selected, setSelected, clearSavedScroll, openProjectDetail, closeProjectDetail } =
    useSelectedProjectDetail(discordPrompt);
  const {
    error,
    errorDetail,
    errorRequestId,
    setError,
    toasts,
    pushToast,
    dismissToast,
    dismissToastByKey,
    setNotice,
  } = useAppFeedback();
  const params = new URLSearchParams(location.search);
  const embedded = params.get("embed") === "1";
  const hostToolbar = embedded && params.get("hostToolbar") === "1";
  const shellClass = "shell min-h-screen w-full bg-transparent";
  const nav = useWorkshopNavigation();
  const { readDetailExitState, reportDetailExitState } = useDetailExitState();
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
  const { openExternalUrl, bindHostBridge, openLink } = useExternalUrlOpener(setNotice);
  const {
    me,
    canAuthor,
    unreadNotificationsCount,
    unreadNotificationsByKind,
    pendingPolicyUser,
    policyState,
    policyDialogOpen,
    setPolicyDialogOpen,
    completePolicy,
    authInviteHint,
    loginError,
    dismissLoginError,
    logout,
    login,
    loginFallback,
    cancelLogin,
    refreshMe,
    sessionError,
  } = useWorkshopSession({
    embedded,
    setNotice,
    setView,
    resetAuthView,
    openExternalUrl,
  });
  const isBanned = Boolean(me?.banned);
  const agentTools = useAgentToolControls(me, view, setView);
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
    hasUnsavedChanges: () => nav.hasUnsavedChanges() || readDetailExitState() !== "clean",
  });
  const canHostOpenExternalUrl = bindHostBridge(host.bridge, host.context, host.hostOrigin);
  const { installedUpdateCount, installedItems, installedLoading, installedPending, reloadInstalledProjects } =
    useInstalledProjects(host.context, view === "installed");
  const [avatarFailed, setAvatarFailed] = useAvatarFailure(me?.avatarUrl);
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
  useHomeErrorSync(home, setError);
  const { discoveryPoolById, discoveryNow } = useDiscoveryPoolById(discoverySnapshot.discovery);
  const { installedCommand, clearInstalledCommand, inspectInstall, openWorldbookManager, openWorldbookEntriesForItem } =
    useInstalledWorkspaceCommands({
      setView,
      clearSavedScroll,
      setSelected,
      setInstallTarget: host.setInstallTarget,
      prepareInstallInspection: host.prepareInstallInspection,
    });

  const installedAvailable = embedded || Boolean(host.context?.connected);
  const reviewer = me?.role === "reviewer" || me?.role === "owner";
  const { openCatalogueDetail, leaveCatalogueDetail } = useCatalogueDetailHistory({
    standalone: !embedded && window.top === window,
    detailId: selected?.id ?? null,
    readDetailExitState,
    onSaving: () => setNotice("正在保存评分或推荐，请稍等。"),
    scope: JSON.stringify([view, catalogue.queryKey, me?.id, me?.role, isBanned]),
    opener: detailOpener,
    open: openProjectDetail,
    close: closeProjectDetail,
  });
  const browseWith = (apply?: () => void, mode: "replace" | "refine" = "replace"): void => {
    leaveCatalogueDetail(() => {
      const leavingView = view;
      void setView("browse").then((moved) => {
        if (!moved) return;
        clearSavedScroll();
        if (mode === "replace" || leavingView !== "browse") clearFilters();
        apply?.();
        setSelected(null);
      });
    });
  };
  const { inboxOpen, setInboxOpen, inbox, handleCompletePolicy, handleEditProject, handleInboxNavigate } =
    useInboxNavigation({
      me,
      unreadNotificationsCount,
      unreadNotificationsByKind,
      completePolicy,
      reviewer,
      selected,
      detailOpener,
      setView,
      setSelected,
      setInitialProjectSelection,
      setNotice,
      setError,
      leaveCatalogueDetail,
      openCatalogueDetail,
      readDetailExitState,
    });

  const unavailableNotice = renderUnavailableNotice(home, installedAvailable);
  if (unavailableNotice) return unavailableNotice;

  if (me?.banned) {
    return (
      <div className={`${shellClass} authenticated`}>
        <BannedAccountView user={me} onLogout={logout} />
      </div>
    );
  }

  const shell = (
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
        hostBuildStamp={Boolean(webBuildHostOrigin())}
        me={me}
        unreadNotificationsCount={inbox.badgeUnreadCount}
        onOpenInbox={() => setInboxOpen(true)}
        onOpenSubmissionToken={agentTools.openSubmissionTokenDialog}
        pendingPolicyUser={pendingPolicyUser}
        onOpenPolicy={() => setPolicyDialogOpen(true)}
        onOpenHelpDialog={setHelpDialog}
        hasUnreadChangelog={changelog.hasUnread}
        avatarFailed={avatarFailed}
        setAvatarFailed={setAvatarFailed}
        logout={() => {
          void confirmLeave().then((ok) => {
            if (ok) logout();
          });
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
        <MobileSidebarBackdrop
          onClose={() => {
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
            error={loginError?.message ?? error}
            errorDetail={loginError ? loginError.detail : errorDetail}
            errorRequestId={loginError ? loginError.requestId : errorRequestId}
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
            initialToolSelection={agentTools.initialToolSelection}
            onClearInitialToolSelection={agentTools.clearInitialToolSelection}
            onOpenAgentSkill={agentTools.openAgentSkillTool}
            onOpenSubmissionToken={() => agentTools.openSubmissionTokenDialog()}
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
            worldbookBridge={host.worldbookBridge}
            worldbookManagerSupported={host.worldbookManagerSupported}
            installedCommand={installedCommand}
            onClearInstalledCommand={clearInstalledCommand}
            onOpenWorldbookEntries={openWorldbookEntriesForItem}
            onHostMutated={host.markHostMutated}
            isMobile={isMobile}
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
            onPendingSubmissionResolved={() => void inbox.refreshUnread(true)}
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
              subscriptionMutations={subscriptions}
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
            <DeferredView key="project-detail" title="项目详情">
              <ProjectDetail
                key={`${selected.id}:${me?.id ?? "anonymous"}:${me?.role ?? ""}`}
                published={published}
                interactions={interactions}
                onClose={() => leaveCatalogueDetail()}
                reportDetailExitState={reportDetailExitState}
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
                subscriptionMutations={subscriptions}
                installationState={host.installationState}
                installationScan={host.context?.installationScan ?? null}
                loggedIn={Boolean(me)}
                currentUser={me}
                installing={host.installing || host.installTarget !== null}
                installBlock={host.installBlock}
                opener={detailOpener}
              />
            </DeferredView>
          ) : null}
        </main>
      </div>

      <WorkshopGlobalDialogs
        policyDialogOpen={policyDialogOpen}
        setPolicyDialogOpen={setPolicyDialogOpen}
        pendingPolicyUser={pendingPolicyUser}
        policyState={policyState}
        completePolicy={handleCompletePolicy}
        logout={logout}
        discordPrompt={discordPrompt}
        setDiscordPrompt={setDiscordPrompt}
        helpDialog={helpDialog}
        setHelpDialog={setHelpDialog}
        inboxOpen={inboxOpen}
        setInboxOpen={setInboxOpen}
        inbox={inbox}
        tokenDialogOpen={agentTools.tokenDialogOpen}
        tokenDialogReturnFocusSelector={agentTools.tokenDialogReturnFocusSelector}
        onCloseSubmissionToken={agentTools.closeSubmissionTokenDialog}
        isReviewer={reviewer}
        onInboxNavigate={handleInboxNavigate}
        changelog={changelog}
        communityInviteUrl={communityInviteUrl}
        me={me}
        installTarget={host.installTarget}
        setInstallTarget={host.setInstallTarget}
        bridge={host.bridge}
        context={host.context}
        installBlock={host.installBlock}
        completeInstall={host.completeInstall}
        onHostMutated={host.markHostMutated}
        onOpenWorldbookManager={host.worldbookManagerSupported ? openWorldbookManager : undefined}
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

  return withManualContent(
    host,
    <ExternalUrlContext.Provider value={canHostOpenExternalUrl ? openLink : null}>{shell}</ExternalUrlContext.Provider>,
  );
}

export function App() {
  return (
    <ConfirmProvider>
      <WorkshopApp />
    </ConfirmProvider>
  );
}
