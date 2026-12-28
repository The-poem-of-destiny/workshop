import { ArrowLeft } from "lucide-react";
import {
  Activity,
  type ComponentProps,
  type Dispatch,
  lazy,
  type ReactNode,
  type SetStateAction,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { DeferredBoundary } from "../components/DeferredView";
import { Button } from "../components/ui/button";
import { DiagnosticDetails } from "../components/ui/diagnostic-details";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { InstallInstanceChoice } from "../features/installed/InstallInstanceChoice";
import type { useInstallation } from "../features/installed/useInstallation";
import type { NotificationAction } from "../features/notifications/notificationModel";
import type { useInboxNotifications } from "../features/notifications/useInboxNotifications";
import { DiscordLinkPrompt, type DiscordPromptTarget } from "../features/policy/DiscordLinkPrompt";
import type { PolicyQuizDraft } from "../features/policy/PolicyGateDialog";
import type { useSiteChangelogUnread } from "../features/policy/siteChangelogUnread";
import { getSessionGeneration } from "../lib/session";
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

function DeferredHeader({
  title,
  description,
  mobileBack,
}: {
  title: string;
  description: string;
  mobileBack?: () => void;
}) {
  return (
    <DialogHeader
      className={mobileBack ? "flex flex-col gap-2 max-sheet:px-4 max-sheet:pt-3.5 max-sheet:pb-3" : undefined}
    >
      {mobileBack ? (
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            className="mobile-sheet-back hidden min-h-10 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-sm text-ink max-sheet:inline-flex [&_svg]:size-4"
            onClick={mobileBack}
          >
            <ArrowLeft aria-hidden="true" />
            <span>返回</span>
          </button>
          <DialogTitle>{title}</DialogTitle>
        </div>
      ) : (
        <DialogTitle>{title}</DialogTitle>
      )}
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
  );
}

function DeferredDialogFallback({
  title,
  mobileBack,
  suspendedRef,
}: {
  title: string;
  mobileBack?: () => void;
  suspendedRef: { current: boolean };
}) {
  useLayoutEffect(() => {
    suspendedRef.current = true;
  }, [suspendedRef]);

  return (
    <>
      <DeferredHeader title="正在加载" description="正在准备弹窗内容…" mobileBack={mobileBack} />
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

function DeferredDialogErrorBoundary(props: {
  title: string;
  onClose: () => void;
  mobileBack?: () => void;
  returnFocusSelector?: string;
  wrapInDialog?: boolean;
  children: ReactNode;
}) {
  return (
    <DeferredBoundary
      title={props.title}
      fallback={(detail) => {
        const content = (
          <>
            <DeferredHeader
              title={props.title + "暂时无法显示"}
              description="请检查网络连接后刷新页面重试。"
              mobileBack={props.mobileBack}
            />
            <div className="px-5 py-4 text-sm text-muted" role="alert">
              <p className="m-0">弹窗模块加载失败，请刷新页面后重试。</p>
              <DiagnosticDetails detail={detail} tone="danger" />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
              <Button type="button" variant="secondary" onClick={props.onClose}>
                关闭
              </Button>
              <Button type="button" onClick={() => window.location.reload()}>
                刷新页面
              </Button>
            </div>
          </>
        );
        if (props.wrapInDialog) {
          return (
            <Dialog open onOpenChange={(open) => !open && props.onClose()}>
              <DialogContent
                mobileSheet
                layout="stack"
                heightLimit="workflow"
                compactGutter
                maxWidth="max-w-[560px]"
                onCloseAutoFocus={
                  props.returnFocusSelector
                    ? (event) => {
                        event.preventDefault();
                        document.querySelector<HTMLElement>(props.returnFocusSelector ?? "")?.focus({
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
      }}
    >
      {props.children}
    </DeferredBoundary>
  );
}

function PendingDialog({
  title,
  onClose,
  mobileBack,
  children,
  ...dialog
}: ComponentProps<typeof DialogContent> & {
  title: string;
  onClose: () => void;
  mobileBack?: boolean;
}) {
  const back = mobileBack ? onClose : undefined;
  const contentRef = useRef<HTMLDivElement>(null);
  const suspendedRef = useRef(false);
  return (
    <DialogContent ref={contentRef} {...dialog}>
      <DeferredDialogErrorBoundary title={title} onClose={onClose} mobileBack={back}>
        <Suspense fallback={<DeferredDialogFallback title={title} mobileBack={back} suspendedRef={suspendedRef} />}>
          {children}
          <LazyContentFocusSync contentRef={contentRef} suspendedRef={suspendedRef} />
        </Suspense>
      </DeferredDialogErrorBoundary>
    </DialogContent>
  );
}

export function WorkshopGlobalDialogs({
  accountIsCurrent,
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
  installation: { install, choice },
}: {
  accountIsCurrent?: () => boolean;
  policyDialogOpen: boolean;
  setPolicyDialogOpen: (open: boolean) => void;
  pendingPolicyUser: ReturnType<typeof useWorkshopSession>["pendingPolicyUser"];
  policyState: ReturnType<typeof useWorkshopSession>["policyState"];
  completePolicy: ReturnType<typeof useWorkshopSession>["completePolicy"];
  logout: () => void;
  discordPrompt: DiscordPromptTarget | null;
  setDiscordPrompt: Dispatch<SetStateAction<DiscordPromptTarget | null>>;
  helpDialog: "faq" | "migration" | null;
  setHelpDialog: (dialog: "faq" | "migration" | null) => void;
  setInboxOpen: (open: boolean) => void;
  tokenDialogOpen: boolean;
  tokenDialogReturnFocusSelector?: string;
  onCloseSubmissionToken: () => void;
  inbox: ReturnType<typeof useInboxNotifications>["dialog"] | null;
  isReviewer: boolean;
  onInboxNavigate: (action: NotificationAction) => void;
  changelog: ReturnType<typeof useSiteChangelogUnread>;
  communityInviteUrl: string;
  me: ReturnType<typeof useWorkshopSession>["me"];
  installation: ReturnType<typeof useInstallation>["dialogs"];
}) {
  const faqOpen = helpDialog === "faq";
  const migrationGuideOpen = helpDialog === "migration";
  const setFaqOpen = (open: boolean) => setHelpDialog(open ? "faq" : null);
  const setMigrationGuideOpen = (open: boolean) => setHelpDialog(open ? "migration" : null);
  const faqPolicyLink = useRef<HTMLButtonElement>(null);
  const policySubmittingRef = useRef(false);
  const [policyDraft, setPolicyDraft] = useState<PolicyQuizDraft>(EMPTY_POLICY_DRAFT);
  const policyScope =
    pendingPolicyUser && JSON.stringify([getSessionGeneration(), pendingPolicyUser.id, policyState?.currentVersion]);
  const [draftScope, setDraftScope] = useState(policyScope);
  if (draftScope !== policyScope) {
    setDraftScope(policyScope);
    setPolicyDraft(EMPTY_POLICY_DRAFT);
  }

  const policyRequiresQuiz = Boolean(pendingPolicyUser);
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
        <PendingDialog
          title="政策与须知"
          mobileBack
          onClose={policyOnBack ?? closePolicyAndFaq}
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
            <PolicyGateDialogContent
              accountIsCurrent={accountIsCurrent}
              key={policyScope}
              onClose={closePolicyAndFaq}
              onBack={policyOnBack}
              submittingRef={policySubmittingRef}
              draft={policyDraft}
              setDraft={setPolicyDraft}
              pendingUser={pendingPolicyUser}
              policyState={policyState}
              onCompleted={(policy) => {
                if (completePolicy(policy)) setFaqOpen(false);
              }}
              onLogout={logout}
            />
          ) : null}
        </PendingDialog>
      </Dialog>

      <DiscordLinkPrompt
        target={discordPrompt}
        communityInviteUrl={communityInviteUrl}
        onClose={() => setDiscordPrompt((current) => (current === discordPrompt ? null : current))}
      />

      {migrationGuideOpen ? (
        <Dialog open onOpenChange={setMigrationGuideOpen}>
          <PendingDialog
            title="换站与兼容过渡指南"
            onClose={() => setMigrationGuideOpen(false)}
            mobileSheet
            className="grid-rows-[auto_auto_minmax(0,1fr)_auto]"
            maxWidth="max-w-[600px]"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusGuideButton();
            }}
          >
            <WorkshopMigrationGuideDialogContent
              onClose={() => setMigrationGuideOpen(false)}
              communityInviteUrl={communityInviteUrl}
              onOpenFaq={() => setFaqOpen(true)}
            />
          </PendingDialog>
        </Dialog>
      ) : null}

      {/* Preserve expanded answers and scroll without keeping a second focus trap active. */}
      {faqOpen ? (
        <Activity mode={policyDialogOpen ? "hidden" : "visible"}>
          <Dialog open onOpenChange={setFaqOpen}>
            <PendingDialog
              title="帮助与更新日志"
              onClose={() => setFaqOpen(false)}
              mobileSheet
              className="grid-rows-[auto_minmax(0,1fr)_auto]"
              maxWidth="max-w-[600px]"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!faqPolicyLink.current) focusHelpButton();
              }}
            >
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
            </PendingDialog>
          </Dialog>
        </Activity>
      ) : null}

      {inbox ? (
        <Dialog open onOpenChange={setInboxOpen}>
          <PendingDialog
            title="收件箱"
            onClose={() => setInboxOpen(false)}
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
            <InboxDialogContent
              dialog={inbox}
              isReviewer={isReviewer}
              onNavigate={onInboxNavigate}
              onClose={() => setInboxOpen(false)}
            />
          </PendingDialog>
        </Dialog>
      ) : null}

      {me && install ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (open) return;
            install.onClose();
          }}
        >
          <PendingDialog
            title="安装向导"
            onClose={install.onClose}
            mobileSheet
            layout="stack"
            heightLimit="workflow"
            compactGutter
            maxWidth="max-w-[960px]"
            onEscapeKeyDown={(event) => {
              if (install.busy) event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (install.busy) event.preventDefault();
            }}
          >
            <InstallDialogContent key={install.sessionKey} {...install} />
          </PendingDialog>
        </Dialog>
      ) : null}
      {me && !me.banned && accountIsCurrent && tokenDialogOpen ? (
        <DeferredDialogErrorBoundary
          key={getSessionGeneration()}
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
              accountIsCurrent={accountIsCurrent}
              onClose={onCloseSubmissionToken}
              returnFocusSelector={tokenDialogReturnFocusSelector}
            />
          </Suspense>
        </DeferredDialogErrorBoundary>
      ) : null}
      <InstallInstanceChoice {...choice} instanceChoice={me ? choice.instanceChoice : null} />
    </>
  );
}
