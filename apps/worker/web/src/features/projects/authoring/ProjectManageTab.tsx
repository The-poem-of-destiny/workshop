import type {
  AuthorCollection,
  AuthorProject,
  AuthorSubmission,
  ReportRequiredError,
  UserFacingError,
} from "../../../api";
import { ProjectCollectionsField } from "../../collections/ProjectCollectionsField";
import type { EditorRefresh } from "./draftWrite";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import type { EditorWriteState } from "./editorState";
import { ProjectDangerZone, type VisibilityRecovery } from "./ProjectDangerZone";
import { SubmissionHistory } from "./SubmissionHistory";

export function ProjectManageTab({
  accountIsCurrent,
  onMembershipDirtyChange,
  canAuthor,
  entry,
  collections,
  collectionsError = null,
  collectionsLoading = false,
  rowVersion,
  writeState,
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
  accountIsCurrent: () => boolean;
  canAuthor: boolean;
  entry: AuthorProject;
  collections: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  collectionsLoading?: boolean;
  rowVersion: number;
  writeState: EditorWriteState;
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
        className={`grid grid-cols-1 items-start gap-5 xl:grid-cols-2 ${EDITOR_SCROLL_MARGIN_CLASS}`}
      >
        <div className={EDITOR_CARD_CLASS}>
          <ProjectCollectionsField
            accountIsCurrent={accountIsCurrent}
            key={entry.project.id}
            onDirtyChange={onMembershipDirtyChange}
            canAuthor={canAuthor}
            projectId={entry.project.id}
            initialCollectionIds={entry.collectionIds ?? []}
            collections={collections}
            collectionsError={collectionsError}
            collectionsLoading={collectionsLoading}
            busy={writeState.disabled}
            setBusy={setBusy}
            onSaved={(collectionIds) => onRefresh({ membership: entry.project.id, collectionIds })}
            onReloadMemberships={onReloadMemberships}
            onNotice={onNotice}
            onError={onError}
          />
        </div>
        <div className={EDITOR_CARD_CLASS}>
          <SubmissionHistory
            items={submissions}
            loading={submissionsLoading}
            error={submissionError}
            busy={writeState.disabled}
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
          writeState={writeState}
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
