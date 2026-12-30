import type {
  AuthorCollection,
  AuthorProject,
  AuthorSubmission,
  ReportRequiredError,
  UserFacingError,
} from "../../../api";
import { ProjectCollectionsField } from "../CollectionsManager";
import type { EditorRefresh } from "./draftWrite";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ProjectDangerZone, type VisibilityRecovery } from "./ProjectDangerZone";
import { SubmissionHistory } from "./SubmissionHistory";

const MANAGE_BOUNDED_CARD_CLASS = `${EDITOR_CARD_CLASS} max-h-[360px] min-h-0 overflow-hidden`;

export function ProjectManageTab({
  onMembershipDirtyChange,
  canAuthor,
  entry,
  collections,
  collectionsError = null,
  collectionsLoading = false,
  rowVersion,
  busy,
  visibilityRecovery,
  visibilityOpen,
  setVisibilityOpen,
  dangerOpen,
  onDangerOpenChange,
  submissions,
  submissionsLoading = false,
  submissionError,
  onRetrySubmissions,
  setBusy,
  onRowVersionChange,
  onRefresh,
  onReloadMemberships,
  onNotice,
  onError,
  onWithdraw,
}: {
  canAuthor: boolean;
  entry: AuthorProject;
  collections: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  collectionsLoading?: boolean;
  rowVersion: number;
  busy: boolean;
  visibilityRecovery: VisibilityRecovery;
  visibilityOpen: boolean;
  setVisibilityOpen: (open: boolean) => void;
  dangerOpen?: boolean;
  onDangerOpenChange?: (open: boolean) => void;
  submissions: AuthorSubmission[];
  submissionsLoading?: boolean;
  submissionError: UserFacingError | null;
  onRetrySubmissions?: () => void;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: ReportRequiredError;
  onMembershipDirtyChange: (dirty: boolean) => void;
  onWithdraw: (submission: AuthorSubmission) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="合集、记录与项目管理"
        scopeLabel="操作后立即生效"
        scopeTone="live"
        description="本页属于项目级设置，与左侧草稿内容完全隔离；保存或确认后立即生效，无需走版本送审。"
      />

      <div
        id="editor-sec-collections"
        className={`grid grid-cols-1 gap-5 xl:grid-cols-2 xl:items-stretch ${EDITOR_SCROLL_MARGIN_CLASS}`}
      >
        <div className={MANAGE_BOUNDED_CARD_CLASS}>
          <ProjectCollectionsField
            key={entry.project.id}
            onDirtyChange={onMembershipDirtyChange}
            canAuthor={canAuthor}
            projectId={entry.project.id}
            initialCollectionIds={entry.collectionIds ?? []}
            collections={collections}
            collectionsError={collectionsError}
            collectionsLoading={collectionsLoading}
            busy={busy}
            setBusy={setBusy}
            onSaved={(collectionIds) => onRefresh({ membership: entry.project.id, collectionIds })}
            onReloadMemberships={onReloadMemberships}
            onNotice={onNotice}
            onError={onError}
          />
        </div>
        <div className={MANAGE_BOUNDED_CARD_CLASS}>
          <SubmissionHistory
            items={submissions}
            loading={submissionsLoading}
            error={submissionError}
            busy={busy}
            onRetry={onRetrySubmissions}
            onWithdraw={onWithdraw}
          />
        </div>
      </div>

      <div id="editor-sec-danger" tabIndex={-1} className={EDITOR_SCROLL_MARGIN_CLASS}>
        <ProjectDangerZone
          visibilityRecovery={visibilityRecovery}
          visibilityOpen={visibilityOpen}
          setVisibilityOpen={setVisibilityOpen}
          open={dangerOpen}
          onOpenChange={onDangerOpenChange}
          canAuthor={canAuthor}
          entry={entry}
          rowVersion={rowVersion}
          busy={busy}
          setBusy={setBusy}
          onRowVersionChange={onRowVersionChange}
          onRefresh={onRefresh}
          onNotice={onNotice}
          onError={onError}
        />
      </div>
    </div>
  );
}
