import { ArrowLeft } from "lucide-react";
import {
  Activity,
  Component,
  type Dispatch,
  type ErrorInfo,
  lazy,
  type ReactNode,
  type SetStateAction,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "../components/ui/button";
import { DiagnosticDetails } from "../components/ui/diagnostic-details";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { InstallInstanceChoice } from "../features/installed/InstallInstanceChoice";
import type { useHostConnection } from "../features/installed/useHostConnection";
import type { useInstalledProjects } from "../features/installed/useInstalledProjects";
import type { NotificationAction } from "../features/notifications/notificationModel";
import type { useInboxNotifications } from "../features/notifications/useInboxNotifications";
import { DiscordLinkPrompt, type DiscordPromptTarget } from "../features/policy/DiscordLinkPrompt";
import type { PolicyQuizDraft } from "../features/policy/PolicyGateDialog";
import type { useSiteChangelogUnread } from "../features/policy/siteChangelogUnread";
import { formatExceptionDiagnostic } from "../lib/api-errors";
import { reportWebDiagnostic } from "../lib/web-diagnostics";
import type { useWorkshopSession } from "./useWorkshopSession";

const PolicyGateDialogContent = lazy(() =>
  import("./WorkshopDeferredDialogs").then((module) => ({ default: module.PolicyGateDialogContent })),
);
const WorkshopFaqDialogContent = lazy(() =>
  import("./WorkshopDeferredDialogs").then((module) => ({ default: module.WorkshopFaqDialogContent })),
);
const WorkshopMigrationGuideDialogContent = lazy(() =>
  import("./WorkshopDeferredDialogs").then((module) => ({
    default: module.WorkshopMigrationGuideDialogContent,
  })),
);
const InstallDialogContent = lazy(() =>
  import("./WorkshopDeferredDialogs").then((module) => ({ default: module.InstallDialogContent })),
);
const InboxDialogContent = lazy(() =>
  import("./WorkshopDeferredDialogs").then((module) => ({ default: module.InboxDialogContent })),
);
const SubmissionTokenDialog = lazy(() =>
  import("../features/account/SubmissionTokenDialog").then((module) => ({
    default: module.SubmissionTokenDialog,
  })),
);

const EMPTY_POLICY_DRAFT: PolicyQuizDraft = {
  agreed: false,
  answers: {},
  incorrectIds: [],
  submitError: null,
};

const TABBABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

function findFirstVisibleTabbable(container: HTMLElement, exclude: HTMLElement | null): HTMLElement | null {
  for (const element of container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)) {
    if (element === exclude || element.closest("[hidden], [inert]")) continue;
    if (element.tabIndex < 0) continue;
    if (element.getClientRects().length > 0) return element;
  }
  return null;
}

function DeferredDialogFallback({
  title,
  mobileBack,
  suspendedRef,
}: {
  title: string;
  mobileBack?: { onBack: () => void };
  suspendedRef: { current: boolean };
}) {
  useLayoutEffect(() => {
    suspendedRef.current = true;
  }, [suspendedRef]);

  return (
    <>
      <DialogHeader
        className={mobileBack ? "flex flex-col gap-2 max-sheet:px-4 max-sheet:pt-3.5 max-sheet:pb-3" : undefined}
      >
        {mobileBack ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              className="mobile-sheet-back hidden min-h-10 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-sm text-ink max-sheet:inline-flex [&_svg]:size-4"
              onClick={mobileBack.onBack}
            >
              <ArrowLeft aria-hidden="true" />
              <span>返回</span>
            </button>
            <DialogTitle>正在加载</DialogTitle>
          </div>
        ) : (
          <DialogTitle>正在加载</DialogTitle>
        )}
        <DialogDescription>正在准备弹窗内容…</DialogDescription>
      </DialogHeader>
      <div className="px-5 py-6 text-sm text-muted" role="status" aria-live="polite">
        正在加载{title}…
      </div>
    </>
  );
}

function LazyContentFocusSync({
  contentRef,
  suspendedRef,
}: {
  contentRef: { current: HTMLDivElement | null };
  suspendedRef: { current: boolean };
}) {
  useLayoutEffect(() => {
    if (!suspendedRef.current) return;
    suspendedRef.current = false;
    const content = contentRef.current;
    if (!content) return;
    const closeButton = content.querySelector<HTMLElement>(":scope > button.close");
    const active = document.activeElement;
    // Only hand off focus if it remained on the shell surface, trailing close button,
    // or fell to body when a focused fallback control unmounted.
    if (active !== content && active !== closeButton && active !== document.body && active !== null) return;
    const first = findFirstVisibleTabbable(content, closeButton);
    if (first && first !== active) first.focus({ preventScroll: true });
  }, [contentRef, suspendedRef]);

  return null;
}

class DeferredDialogErrorBoundary extends Component<
  {
    title: string;
    onClose: () => void;
    mobileBack?: { onBack: () => void };
    wrapInDialog?: boolean;
    returnFocusSelector?: string;
    children: ReactNode;
  },
  { failed: boolean; detail: string | null }
> {
  override state: { failed: boolean; detail: string | null } = { failed: false, detail: null };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, detail: formatExceptionDiagnostic(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[命定创意工坊] 弹窗「${this.props.title}」异常`, error, info.componentStack);
    reportWebDiagnostic("error", error);
  }

  override render() {
    if (this.state.failed) {
      const content = (
        <>
          <DialogHeader
            className={
              this.props.mobileBack ? "flex flex-col gap-2 max-sheet:px-4 max-sheet:pt-3.5 max-sheet:pb-3" : undefined
            }
          >
            {this.props.mobileBack ? (
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  className="mobile-sheet-back hidden min-h-10 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-sm text-ink max-sheet:inline-flex [&_svg]:size-4"
                  onClick={this.props.mobileBack.onBack}
                >
                  <ArrowLeft aria-hidden="true" />
                  <span>返回</span>
                </button>
                <DialogTitle>{this.props.title}暂时无法显示</DialogTitle>
              </div>
            ) : (
              <DialogTitle>{this.props.title}暂时无法显示</DialogTitle>
            )}
            <DialogDescription>请检查网络连接后刷新页面重试。</DialogDescription>
          </DialogHeader>
          <div className="px-5 py-4 text-sm text-muted" role="alert">
            <p className="m-0">弹窗模块加载失败，请刷新页面后重试。</p>
            <DiagnosticDetails detail={this.state.detail} tone="danger" />
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
            <Button type="button" variant="secondary" onClick={this.props.onClose}>
              关闭
            </Button>
            <Button type="button" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
          </div>
        </>
      );
      if (this.props.wrapInDialog) {
        return (
          <Dialog open onOpenChange={(open) => !open && this.props.onClose()}>
            <DialogContent
              mobileSheet
              layout="stack"
              heightLimit="workflow"
              compactGutter
              maxWidth="max-w-[560px]"
              onCloseAutoFocus={
                this.props.returnFocusSelector
                  ? (event) => {
                      event.preventDefault();
                      document.querySelector<HTMLElement>(this.props.returnFocusSelector ?? "")?.focus({
                        preventScroll: true,
                      });
                    }
                  : undefined
              }
            >
              {content}
            </DialogContent>
          </Dialog>
        );
      }
      return content;
    }
    return this.props.children;
  }
}

function DeferredDialogBody({
  title,
  onClose,
  mobileBack,
  contentRef,
  children,
}: {
  title: string;
  onClose: () => void;
  mobileBack?: { onBack: () => void };
  contentRef: { current: HTMLDivElement | null };
  children: ReactNode;
}) {
  const suspendedRef = useRef(false);
  return (
    <DeferredDialogErrorBoundary title={title} onClose={onClose} mobileBack={mobileBack}>
      <Suspense fallback={<DeferredDialogFallback title={title} mobileBack={mobileBack} suspendedRef={suspendedRef} />}>
        {children}
        <LazyContentFocusSync contentRef={contentRef} suspendedRef={suspendedRef} />
      </Suspense>
    </DeferredDialogErrorBoundary>
  );
}

export function WorkshopGlobalDialogs({
  policyDialogOpen,
  setPolicyDialogOpen,
  pendingPolicyUser,
  policyState,
  completePolicy,
  logout,
  discordPrompt,
  setDiscordPrompt,
  helpDialog,
  setHelpDialog,
  inboxOpen,
  setInboxOpen,
  inbox,
  tokenDialogOpen,
  tokenDialogReturnFocusSelector,
  onCloseSubmissionToken,
  isReviewer,
  onInboxNavigate,
  changelog,
  communityInviteUrl,
  me,
  installTarget,
  setInstallTarget,
  bridge,
  context,
  installBlock,
  completeInstall,
  onHostMutated,
  onOpenWorldbookManager,
  inspectInstall,
  instanceChoice,
  setInstanceChoice,
  installing,
  prepareInstall,
  instanceOperation,
  installedItems,
}: {
  policyDialogOpen: boolean;
  setPolicyDialogOpen: (open: boolean) => void;
  pendingPolicyUser: ReturnType<typeof useWorkshopSession>["pendingPolicyUser"];
  policyState: ReturnType<typeof useWorkshopSession>["policyState"];
  completePolicy: ReturnType<typeof useWorkshopSession>["completePolicy"];
  logout: ReturnType<typeof useWorkshopSession>["logout"];
  discordPrompt: DiscordPromptTarget | null;
  setDiscordPrompt: Dispatch<SetStateAction<DiscordPromptTarget | null>>;
  helpDialog: "faq" | "migration" | null;
  setHelpDialog: (dialog: "faq" | "migration" | null) => void;
  inboxOpen: boolean;
  setInboxOpen: (open: boolean) => void;
  tokenDialogOpen: boolean;
  tokenDialogReturnFocusSelector?: string;
  onCloseSubmissionToken: () => void;
  inbox: ReturnType<typeof useInboxNotifications>;
  isReviewer: boolean;
  onInboxNavigate: (action: NotificationAction) => void;
  changelog: ReturnType<typeof useSiteChangelogUnread>;
  communityInviteUrl: string;
  me: ReturnType<typeof useWorkshopSession>["me"];
  installTarget: ReturnType<typeof useHostConnection>["installTarget"];
  setInstallTarget: ReturnType<typeof useHostConnection>["setInstallTarget"];
  bridge: ReturnType<typeof useHostConnection>["bridge"];
  context: ReturnType<typeof useHostConnection>["context"];
  installBlock: string | null;
  completeInstall: ReturnType<typeof useHostConnection>["completeInstall"];
  onHostMutated: () => void;
  onOpenWorldbookManager?: () => void;
  inspectInstall: () => void;
  instanceChoice: ReturnType<typeof useHostConnection>["instanceChoice"];
  setInstanceChoice: ReturnType<typeof useHostConnection>["setInstanceChoice"];
  installing: ReturnType<typeof useHostConnection>["installing"];
  prepareInstall: ReturnType<typeof useHostConnection>["prepareInstall"];
  instanceOperation: ReturnType<typeof useHostConnection>["instanceOperation"];
  installedItems: ReturnType<typeof useInstalledProjects>["installedItems"];
}) {
  const faqOpen = helpDialog === "faq";
  const migrationGuideOpen = helpDialog === "migration";
  const setFaqOpen = (open: boolean) => setHelpDialog(open ? "faq" : null);
  const setMigrationGuideOpen = (open: boolean) => setHelpDialog(open ? "migration" : null);
  const faqPolicyLink = useRef<HTMLButtonElement>(null);
  const policySubmittingRef = useRef(false);
  const policyContentRef = useRef<HTMLDivElement>(null);
  const migrationContentRef = useRef<HTMLDivElement>(null);
  const faqContentRef = useRef<HTMLDivElement>(null);
  const inboxContentRef = useRef<HTMLDivElement>(null);
  const installContentRef = useRef<HTMLDivElement>(null);
  const installDialogControlRef = useRef<{ busy: boolean; requestClose: (() => void) | null }>({
    busy: false,
    requestClose: null,
  });

  const [policyDraft, setPolicyDraft] = useState<PolicyQuizDraft>(EMPTY_POLICY_DRAFT);
  const projectTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of installedItems) {
      if (item.project?.title) {
        map.set(item.instance.projectId, item.project.title);
      }
    }
    return map;
  }, [installedItems]);
  const pendingPolicyUserId = pendingPolicyUser?.id ?? null;
  const previousPendingUserId = useRef<string | null>(pendingPolicyUserId);
  useEffect(() => {
    if (previousPendingUserId.current !== pendingPolicyUserId) {
      previousPendingUserId.current = pendingPolicyUserId;
      setPolicyDraft(EMPTY_POLICY_DRAFT);
    }
  }, [pendingPolicyUserId]);

  const policyRequiresQuiz = Boolean(pendingPolicyUser && !policyState?.accepted);
  const closePolicyAndFaq = () => {
    setPolicyDialogOpen(false);
    setFaqOpen(false);
  };
  const policyOnBack = faqOpen ? () => setPolicyDialogOpen(false) : undefined;

  function focusHelpButton() {
    document.querySelector<HTMLButtonElement>(".header-help-button:not(.header-guide-button)")?.focus({
      preventScroll: true,
    });
  }

  function focusGuideButton() {
    document.querySelector<HTMLButtonElement>(".header-guide-button")?.focus({ preventScroll: true });
  }

  function focusAccountButton() {
    document.querySelector<HTMLButtonElement>('[data-account-trigger="true"]')?.focus({ preventScroll: true });
  }

  return (
    <>
      <Dialog
        open={policyDialogOpen}
        onOpenChange={(open) => {
          if (policySubmittingRef.current) return;
          setPolicyDialogOpen(open);
          if (!open) setFaqOpen(false);
        }}
      >
        <DialogContent
          ref={policyContentRef}
          onEscapeKeyDown={(event) => {
            if (!policyOnBack) return;
            event.preventDefault();
            if (!policySubmittingRef.current) policyOnBack();
          }}
          onCloseAutoFocus={(event) => {
            const link = faqPolicyLink.current;
            if (!link) return;
            event.preventDefault();
            faqPolicyLink.current = null;
            if (link.isConnected) link.focus({ preventScroll: true });
            else focusHelpButton();
          }}
          mobileSheet
          heightLimit="detail"
          className="grid-rows-[auto_minmax(0,1fr)_auto]"
          maxWidth={policyRequiresQuiz ? "max-w-[980px]" : "max-w-[660px]"}
        >
          {policyDialogOpen ? (
            <DeferredDialogBody
              title="政策与须知"
              contentRef={policyContentRef}
              mobileBack={{ onBack: policyOnBack ?? closePolicyAndFaq }}
              onClose={policyOnBack ?? closePolicyAndFaq}
            >
              <PolicyGateDialogContent
                onClose={closePolicyAndFaq}
                onBack={policyOnBack}
                submittingRef={policySubmittingRef}
                draft={policyDraft}
                setDraft={setPolicyDraft}
                pendingUser={pendingPolicyUser}
                policyState={policyState}
                onCompleted={(policy) => {
                  setPolicyDraft(EMPTY_POLICY_DRAFT);
                  setFaqOpen(false);
                  completePolicy(policy);
                }}
                onLogout={() => {
                  setPolicyDraft(EMPTY_POLICY_DRAFT);
                  logout();
                }}
              />
            </DeferredDialogBody>
          ) : null}
        </DialogContent>
      </Dialog>

      <DiscordLinkPrompt
        target={discordPrompt}
        communityInviteUrl={communityInviteUrl}
        onClose={() => setDiscordPrompt((current) => (current === discordPrompt ? null : current))}
      />

      {migrationGuideOpen ? (
        <Dialog open onOpenChange={setMigrationGuideOpen}>
          <DialogContent
            ref={migrationContentRef}
            mobileSheet
            className="grid-rows-[auto_auto_minmax(0,1fr)_auto]"
            maxWidth="max-w-[600px]"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusGuideButton();
            }}
          >
            <DeferredDialogBody
              title="换站与兼容过渡指南"
              contentRef={migrationContentRef}
              onClose={() => setMigrationGuideOpen(false)}
            >
              <WorkshopMigrationGuideDialogContent
                onClose={() => setMigrationGuideOpen(false)}
                communityInviteUrl={communityInviteUrl}
                onOpenFaq={() => setFaqOpen(true)}
              />
            </DeferredDialogBody>
          </DialogContent>
        </Dialog>
      ) : null}

      {/* Preserve expanded answers and scroll without keeping a second focus trap active. */}
      {faqOpen ? (
        <Activity mode={policyDialogOpen ? "hidden" : "visible"}>
          <Dialog open onOpenChange={setFaqOpen}>
            <DialogContent
              ref={faqContentRef}
              mobileSheet
              className="grid-rows-[auto_minmax(0,1fr)_auto]"
              maxWidth="max-w-[600px]"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!faqPolicyLink.current) focusHelpButton();
              }}
            >
              <DeferredDialogBody title="帮助与更新日志" contentRef={faqContentRef} onClose={() => setFaqOpen(false)}>
                <WorkshopFaqDialogContent
                  onClose={() => setFaqOpen(false)}
                  communityInviteUrl={communityInviteUrl}
                  hasUnreadChangelog={changelog.hasUnread}
                  onReadChangelog={changelog.markRead}
                  onOpenPolicy={(opener) => {
                    faqPolicyLink.current = opener;
                    setPolicyDialogOpen(true);
                  }}
                />
              </DeferredDialogBody>
            </DialogContent>
          </Dialog>
        </Activity>
      ) : null}

      {me && inboxOpen ? (
        <Dialog open onOpenChange={setInboxOpen}>
          <DialogContent
            ref={inboxContentRef}
            mobileSheet="dismissible"
            onSheetDismiss={() => setInboxOpen(false)}
            layout="stack"
            heightLimit="workflow"
            maxWidth="max-w-[600px]"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusAccountButton();
            }}
          >
            <DeferredDialogBody title="收件箱" contentRef={inboxContentRef} onClose={() => setInboxOpen(false)}>
              <InboxDialogContent
                items={inbox.items}
                unreadCount={inbox.unreadCount}
                unreadByKind={inbox.unreadByKind}
                mutedDotCategories={inbox.mutedDotCategories}
                filter={inbox.filter}
                category={inbox.category}
                onFilterChange={inbox.setFilter}
                onCategoryChange={inbox.setCategory}
                onToggleMutedDotCategory={inbox.toggleMutedDotCategory}
                onResetMutedDotCategories={inbox.resetMutedDotCategories}
                loading={inbox.loading}
                loadingMore={inbox.loadingMore}
                markingAll={inbox.markingAll}
                error={inbox.error}
                hasMore={inbox.nextCursor !== null}
                isReviewer={isReviewer}
                onReload={inbox.reload}
                onLoadMore={inbox.loadMore}
                onMarkRead={(id) => void inbox.markRead(id)}
                onMarkManyRead={(ids) => void inbox.markManyRead(ids)}
                onMarkAllRead={() => void inbox.markAllRead()}
                onNavigate={onInboxNavigate}
                onClose={() => setInboxOpen(false)}
              />
            </DeferredDialogBody>
          </DialogContent>
        </Dialog>
      ) : null}

      {me && installTarget && bridge ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (open) return;
            if (installDialogControlRef.current.requestClose) installDialogControlRef.current.requestClose();
            else setInstallTarget(null);
          }}
        >
          <DialogContent
            ref={installContentRef}
            mobileSheet
            layout="stack"
            heightLimit="workflow"
            compactGutter
            maxWidth="max-w-[960px]"
            onEscapeKeyDown={(event) => {
              if (installDialogControlRef.current.busy) event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (installDialogControlRef.current.busy) event.preventDefault();
            }}
          >
            <DeferredDialogBody title="安装向导" contentRef={installContentRef} onClose={() => setInstallTarget(null)}>
              <InstallDialogContent
                projectTitle={installTarget.title}
                intent={installTarget.intent}
                scan={context?.installationScan ?? null}
                bridge={bridge}
                projectRequirements={installTarget.requirements}
                projectTitleMap={projectTitleMap}
                installBlock={installBlock}
                worldbooks={context?.worldbooks ?? null}
                characterName={context?.characterName ?? null}
                onCompleted={completeInstall}
                onHostMutated={onHostMutated}
                onOpenWorldbookManager={onOpenWorldbookManager}
                onInspect={inspectInstall}
                onClose={() => setInstallTarget(null)}
                dialogControlRef={installDialogControlRef}
              />
            </DeferredDialogBody>
          </DialogContent>
        </Dialog>
      ) : null}
      {me && !me.banned && tokenDialogOpen ? (
        <DeferredDialogErrorBoundary
          key={me.id}
          title="投稿令牌"
          onClose={onCloseSubmissionToken}
          wrapInDialog
          returnFocusSelector={tokenDialogReturnFocusSelector}
        >
          <Suspense
            fallback={
              <Dialog open onOpenChange={(open) => !open && onCloseSubmissionToken()}>
                <DialogContent mobileSheet layout="stack" heightLimit="workflow" compactGutter maxWidth="max-w-[560px]">
                  <DialogHeader>
                    <DialogTitle>投稿令牌</DialogTitle>
                    <DialogDescription>正在准备弹窗内容…</DialogDescription>
                  </DialogHeader>
                  <div className="px-5 py-6 text-sm text-muted" role="status" aria-live="polite">
                    正在加载投稿令牌…
                  </div>
                </DialogContent>
              </Dialog>
            }
          >
            <SubmissionTokenDialog
              open={tokenDialogOpen}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) onCloseSubmissionToken();
              }}
              returnFocusSelector={tokenDialogReturnFocusSelector}
            />
          </Suspense>
        </DeferredDialogErrorBoundary>
      ) : null}
      <InstallInstanceChoice
        instanceChoice={me ? instanceChoice : null}
        setInstanceChoice={setInstanceChoice}
        installing={installing}
        installBlock={installBlock}
        prepareInstall={prepareInstall}
        instanceOperation={instanceOperation}
        installedItems={installedItems}
      />
    </>
  );
}
