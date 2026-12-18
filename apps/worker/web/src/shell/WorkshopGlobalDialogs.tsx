import { ArrowLeft } from "lucide-react";
import { Activity, Component, lazy, type ReactNode, Suspense, useRef } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { InstallInstanceChoice } from "../features/installed/InstallInstanceChoice";
import type { useHostConnection } from "../features/installed/useHostConnection";
import type { useInstalledProjects } from "../features/installed/useInstalledProjects";
import { DiscordLinkPrompt, type DiscordPromptTarget } from "../features/policy/DiscordLinkPrompt";
import type { useSiteChangelogUnread } from "../features/policy/siteChangelogUnread";
import type { useWorkshopSession } from "./useWorkshopSession";

const PolicyGateDialogContent = lazy(() =>
  import("../features/policy/PolicyGateDialog").then((module) => ({ default: module.PolicyGateDialogContent })),
);
const WorkshopFaqDialogContent = lazy(() =>
  import("../features/policy/WorkshopFaqDialog").then((module) => ({ default: module.WorkshopFaqDialogContent })),
);
const WorkshopMigrationGuideDialogContent = lazy(() =>
  import("../features/policy/WorkshopMigrationGuideDialog").then((module) => ({
    default: module.WorkshopMigrationGuideDialogContent,
  })),
);
const InstallDialogContent = lazy(() =>
  import("../features/installed/InstallDialog").then((module) => ({ default: module.InstallDialogContent })),
);

class DeferredDialogBody extends Component<
  {
    title: string;
    onClose: () => void;
    mobileBack?: { onBack: () => void };
    children: ReactNode;
  },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <>
          <DialogHeader className={this.props.mobileBack ? "policy-dialog-header" : undefined}>
            {this.props.mobileBack ? (
              <div className="detail-header-top">
                <button type="button" className="mobile-sheet-back" onClick={this.props.mobileBack.onBack}>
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
          <div className="px-5 py-4 text-sm text-[var(--muted)]" role="alert">
            弹窗模块加载失败，请刷新页面后重试。
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
            <Button type="button" variant="secondary" onClick={this.props.onClose}>
              关闭
            </Button>
            <Button type="button" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
          </div>
        </>
      );
    }
    return (
      <Suspense
        fallback={
          <>
            <DialogHeader className={this.props.mobileBack ? "policy-dialog-header" : undefined}>
              {this.props.mobileBack ? (
                <div className="detail-header-top">
                  <button type="button" className="mobile-sheet-back" onClick={this.props.mobileBack.onBack}>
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
            <div className="px-5 py-6 text-sm text-[var(--muted)]" role="status" aria-live="polite">
              正在加载{this.props.title}…
            </div>
          </>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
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
  changelog,
  communityInviteUrl,
  me,
  installTarget,
  setInstallTarget,
  bridge,
  context,
  installBlock,
  completeInstall,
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
  setDiscordPrompt: (target: DiscordPromptTarget | null) => void;
  helpDialog: "faq" | "migration" | null;
  setHelpDialog: (dialog: "faq" | "migration" | null) => void;
  changelog: ReturnType<typeof useSiteChangelogUnread>;
  communityInviteUrl: string;
  me: ReturnType<typeof useWorkshopSession>["me"];
  installTarget: ReturnType<typeof useHostConnection>["installTarget"];
  setInstallTarget: ReturnType<typeof useHostConnection>["setInstallTarget"];
  bridge: ReturnType<typeof useHostConnection>["bridge"];
  context: ReturnType<typeof useHostConnection>["context"];
  installBlock: string | null;
  completeInstall: ReturnType<typeof useHostConnection>["completeInstall"];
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
  const installDialogControlRef = useRef<{ busy: boolean; requestClose: (() => void) | null }>({
    busy: false,
    requestClose: null,
  });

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
          className={
            policyRequiresQuiz ? "policy-dialog mobile-sheet policy-dialog-wide" : "policy-dialog mobile-sheet"
          }
          maxWidth={policyRequiresQuiz ? "max-w-[980px]" : "max-w-[660px]"}
        >
          {policyDialogOpen ? (
            <DeferredDialogBody
              title="政策与须知"
              mobileBack={{ onBack: policyOnBack ?? closePolicyAndFaq }}
              onClose={policyOnBack ?? closePolicyAndFaq}
            >
              <PolicyGateDialogContent
                onClose={closePolicyAndFaq}
                onBack={policyOnBack}
                submittingRef={policySubmittingRef}
                pendingUser={pendingPolicyUser}
                policyState={policyState}
                onCompleted={(policy) => {
                  setFaqOpen(false);
                  completePolicy(policy);
                }}
                onLogout={logout}
              />
            </DeferredDialogBody>
          ) : null}
        </DialogContent>
      </Dialog>

      <DiscordLinkPrompt
        target={discordPrompt}
        communityInviteUrl={communityInviteUrl}
        onClose={() => setDiscordPrompt(null)}
      />

      {migrationGuideOpen ? (
        <Dialog open onOpenChange={setMigrationGuideOpen}>
          <DialogContent
            className="faq-dialog migration-guide-dialog mobile-sheet"
            maxWidth="max-w-[600px]"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusGuideButton();
            }}
          >
            <DeferredDialogBody title="换站与兼容过渡指南" onClose={() => setMigrationGuideOpen(false)}>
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
              className="faq-dialog mobile-sheet"
              maxWidth="max-w-[600px]"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!faqPolicyLink.current) focusHelpButton();
              }}
            >
              <DeferredDialogBody title="帮助与更新日志" onClose={() => setFaqOpen(false)}>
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
            className="install-dialog mobile-sheet"
            onEscapeKeyDown={(event) => {
              if (installDialogControlRef.current.busy) event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (installDialogControlRef.current.busy) event.preventDefault();
            }}
          >
            <DeferredDialogBody title="安装向导" onClose={() => setInstallTarget(null)}>
              <InstallDialogContent
                projectTitle={installTarget.title}
                intent={installTarget.intent}
                scan={context?.installationScan ?? null}
                bridge={bridge}
                installBlock={installBlock}
                worldbooks={context?.worldbooks ?? null}
                characterName={context?.characterName ?? null}
                onCompleted={completeInstall}
                onInspect={inspectInstall}
                onClose={() => setInstallTarget(null)}
                dialogControlRef={installDialogControlRef}
              />
            </DeferredDialogBody>
          </DialogContent>
        </Dialog>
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
