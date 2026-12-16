import type { AuthorCollection, AuthorProject, AuthorSubmission } from "../../../api";
import { ProjectCollectionsField } from "../CollectionsManager";
import type { EditorRefresh } from "./draftWrite";
import { EDITOR_CARD_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ProjectDangerZone, type VisibilityRecovery } from "./ProjectDangerZone";
import { SubmissionHistory } from "./SubmissionHistory";

export function ProjectManageTab({
  onMembershipDirtyChange,
  canAuthor,
  entry,
  collections,
  rowVersion,
  busy,
  visibilityRecovery,
  visibilityOpen,
  setVisibilityOpen,
  submissions,
  submissionError,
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
  rowVersion: number;
  busy: boolean;
  visibilityRecovery: VisibilityRecovery;
  visibilityOpen: boolean;
  setVisibilityOpen: (open: boolean) => void;
  submissions: AuthorSubmission[];
  submissionError: string | null;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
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

      <div id="editor-sec-collections" className="grid grid-cols-1 gap-5 lg:grid-cols-2 items-start">
        <div className={EDITOR_CARD_CLASS}>
          <ProjectCollectionsField
            key={entry.project.id}
            onDirtyChange={onMembershipDirtyChange}
            canAuthor={canAuthor}
            projectId={entry.project.id}
            initialCollectionIds={entry.collectionIds ?? []}
            collections={collections}
            busy={busy}
            setBusy={setBusy}
            onSaved={onRefresh}
            onReloadMemberships={onReloadMemberships}
            onNotice={onNotice}
            onError={onError}
          />
        </div>
        <div className={EDITOR_CARD_CLASS}>
          <SubmissionHistory items={submissions} error={submissionError} busy={busy} onWithdraw={onWithdraw} />
        </div>
      </div>

      <div id="editor-sec-danger">
        <ProjectDangerZone
          visibilityRecovery={visibilityRecovery}
          visibilityOpen={visibilityOpen}
          setVisibilityOpen={setVisibilityOpen}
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
