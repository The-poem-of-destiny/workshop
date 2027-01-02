import type { ProjectType } from "@workshop/domain";
import { AssetPicker, type AssetPickerSelection, type AssetPickerWrites } from "./AssetPicker";
import { CurrentVersionEntries, type useSavedEntries } from "./CurrentVersionEntries";
import { EDITOR_SCROLL_MARGIN_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";

export function ProjectFilesSection({
  kind,
  needsFiles,
  missingContent,
  inventory,
  projectTitle,
  projectType,
  metadataUnsaved,
  busy,
  frozen,
  readOnlyReason,
  dirty,
  galleryPending,
  assets,
  writes,
  checkPending = false,
  onDelete,
}: {
  kind: "worldbook" | "regex" | "start";
  needsFiles: boolean;
  missingContent: boolean;
  inventory: ReturnType<typeof useSavedEntries> | null;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  busy: boolean;
  frozen: boolean;
  readOnlyReason?: string | null;
  dirty: boolean;
  galleryPending: boolean;
  assets: AssetPickerSelection;
  writes: AssetPickerWrites;
  checkPending?: boolean;
  onDelete: (kind: "worldbook" | "regex" | "start", key: string) => Promise<void>;
}) {
  const title = { worldbook: "世界书", regex: "正则", start: "开局设定" }[kind];
  return (
    <div
      id={`editor-sec-${kind}`}
      tabIndex={-1}
      className={`flex flex-col gap-3 lg:gap-4 ${EDITOR_SCROLL_MARGIN_CLASS}`}
    >
      <EditorSectionHeader
        title={title}
        scopeLabel={frozen ? "只读" : missingContent ? "三类文件至少选一种" : undefined}
      />
      {!frozen && inventory ? (
        <section className="flex flex-col gap-3">
          <AssetPicker
            kind={kind}
            needsFiles={needsFiles}
            assets={assets}
            writes={writes}
            projectTitle={projectTitle}
            projectType={projectType}
            metadataUnsaved={metadataUnsaved}
            savedWorldbook={inventory.verifiedFiles?.worldbook}
            savedRegex={inventory.verifiedFiles?.regex}
            savedStart={inventory.verifiedFiles?.start}
            savedRegexCount={inventory.entries.filter((entry) => entry.kind === "regex").length}
            busy={busy || frozen}
          />
        </section>
      ) : frozen && readOnlyReason ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-[15px] font-semibold text-ink">内容文件（当前只读）</h3>
            <p className="m-0 text-xs leading-[1.6] text-muted">{readOnlyReason}</p>
          </div>
        </section>
      ) : null}

      {inventory ? (
        <CurrentVersionEntries
          kind={kind}
          inventory={inventory}
          metadataUnsaved={metadataUnsaved}
          busy={busy}
          checkPending={checkPending}
          frozen={frozen}
          dirty={dirty}
          galleryPending={galleryPending}
          onDelete={onDelete}
        />
      ) : null}
    </div>
  );
}
