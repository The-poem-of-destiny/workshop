import { Activity, useRef } from "react";
import { InstallDialog } from "../features/installed/InstallDialog";
import { InstallInstanceChoice } from "../features/installed/InstallInstanceChoice";
import type { useHostConnection } from "../features/installed/useHostConnection";
import type { useInstalledProjects } from "../features/installed/useInstalledProjects";
import { DiscordLinkPrompt, type DiscordPromptTarget } from "../features/policy/DiscordLinkPrompt";
import { PolicyGateDialog } from "../features/policy/PolicyGateDialog";
import type { useSiteChangelogUnread } from "../features/policy/siteChangelog";
import { WorkshopFaqDialog } from "../features/policy/WorkshopFaqDialog";
import { WorkshopMigrationGuideDialog } from "../features/policy/WorkshopMigrationGuideDialog";
import type { useWorkshopSession } from "./useWorkshopSession";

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
      <PolicyGateDialog
        open={policyDialogOpen}
        onOpenChange={(open) => {
          setPolicyDialogOpen(open);
          if (!open) setFaqOpen(false);
        }}
        onBack={faqOpen ? () => setPolicyDialogOpen(false) : undefined}
        onCloseAutoFocus={(event) => {
          const link = faqPolicyLink.current;
          if (!link) return;
          event.preventDefault();
          faqPolicyLink.current = null;
          if (link.isConnected) link.focus({ preventScroll: true });
          else focusHelpButton();
        }}
        pendingUser={pendingPolicyUser}
        policyState={policyState}
        onCompleted={(policy) => {
          setFaqOpen(false);
          completePolicy(policy);
        }}
        onLogout={logout}
      />

      <DiscordLinkPrompt
        target={discordPrompt}
        communityInviteUrl={communityInviteUrl}
        onClose={() => setDiscordPrompt(null)}
      />

      {migrationGuideOpen ? (
        <WorkshopMigrationGuideDialog
          onOpenChange={setMigrationGuideOpen}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusGuideButton();
          }}
          communityInviteUrl={communityInviteUrl}
          onOpenFaq={() => setFaqOpen(true)}
        />
      ) : null}

      {/* Preserve expanded answers and scroll without keeping a second focus trap active. */}
      {faqOpen ? (
        <Activity mode={policyDialogOpen ? "hidden" : "visible"}>
          <WorkshopFaqDialog
            onOpenChange={setFaqOpen}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (!faqPolicyLink.current) focusHelpButton();
            }}
            communityInviteUrl={communityInviteUrl}
            hasUnreadChangelog={changelog.hasUnread}
            onReadChangelog={changelog.markRead}
            onOpenPolicy={(opener) => {
              faqPolicyLink.current = opener;
              setPolicyDialogOpen(true);
            }}
          />
        </Activity>
      ) : null}

      {me && installTarget && bridge ? (
        <InstallDialog
          open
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
        />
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
