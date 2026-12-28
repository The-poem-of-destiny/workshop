import type { ProjectType } from "@workshop/domain";
import type { ReactNode } from "react";
import { AssetPicker, type AssetRows } from "./AssetPicker";
import { CheckPanel } from "./CheckPanel";
import { CurrentVersionEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS } from "./EditorWorkspaceChrome";
import type { EditorWriteState } from "./editorState";
import type { SavedEntries } from "./useSavedEntries";

export function ProjectFilesSection({
  inventory,
  projectTitle,
  projectType,
  metadataUnsaved,
  writeState,
  frozen,
  readOnlyReason,
  dirty,
  assets,
  writes,
  check,
  checkPending = false,
  tokenPreview,
  onDelete,
  onOpenVariables,
  onOpenReadiness,
  onNotice,
}: AssetRows & {
  inventory: SavedEntries | null;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  writeState: EditorWriteState;
  frozen: boolean;
  readOnlyReason?: string | null;
  dirty: boolean;
  check: LocalCheck | null;
  checkPending?: boolean;
  tokenPreview?: ReactNode;
  onDelete: (kind: "worldbook" | "regex" | "start", key: string) => Promise<void>;
  onOpenVariables: () => void;
  onOpenReadiness?: () => void;
  onNotice: (message: string) => void;
}) {
  return (
    <div id="editor-sec-files" tabIndex={-1} className={`flex flex-col gap-5 ${EDITOR_SCROLL_MARGIN_CLASS}`}>
      {!frozen && inventory ? (
        <section className={EDITOR_CARD_CLASS}>
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-[15px] font-semibold text-ink">内容文件与本地预检</h3>
            <p className="m-0 text-xs text-muted">自检包含新选文件和草稿中保留的文件。保存后只替换同类文件。</p>
          </div>
          <AssetPicker
            assets={assets}
            writes={writes}
            projectTitle={projectTitle}
            projectType={projectType}
            metadataUnsaved={metadataUnsaved}
            savedRegexCount={inventory.entries.filter((entry) => entry.kind === "regex").length}
            busy={writeState.disabled}
          />
          {tokenPreview}
        </section>
      ) : frozen && readOnlyReason ? (
        <section className={EDITOR_CARD_CLASS}>
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-[15px] font-semibold text-ink">内容文件（当前只读）</h3>
            <p className="m-0 text-xs leading-[1.6] text-muted">{readOnlyReason}</p>
          </div>
        </section>
      ) : null}

      {check ? (
        <CheckPanel
          check={check}
          onOpenVariables={onOpenVariables}
          onOpenReadiness={onOpenReadiness}
          onNotice={onNotice}
        />
      ) : null}

      {inventory ? (
        <CurrentVersionEntries
          inventory={inventory}
          metadataUnsaved={metadataUnsaved}
          writeState={writeState}
          checkPending={checkPending}
          frozen={frozen}
          dirty={dirty}
          onDelete={onDelete}
        />
      ) : null}
    </div>
  );
}
