import type { ProjectType } from "@workshop/domain";
import { AssetPicker } from "./AssetPicker";
import { CheckPanel } from "./CheckPanel";
import { CurrentVersionEntries, type useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS } from "./EditorWorkspaceChrome";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";

export function ProjectFilesSection({
  inventory,
  projectTitle,
  projectType,
  metadataUnsaved,
  busy,
  frozen,
  readOnlyReason,
  dirty,
  worldbook,
  regexAssets,
  startAsset,
  worldbookError,
  regexError,
  startError,
  worldbookUploaded,
  regexUploaded,
  startUploaded,
  check,
  onPickWorldbook,
  onPickRegex,
  onPickStart,
  onRemoveWorldbook,
  onRemoveRegex,
  onClearAllRegex,
  onRemoveStart,
  onUploadWorldbook,
  onUploadRegex,
  onUploadStart,
  onDelete,
  onOpenVariables,
  onNotice,
  onError,
}: {
  inventory: ReturnType<typeof useSavedEntries> | null;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  busy: boolean;
  frozen: boolean;
  readOnlyReason?: string | null;
  dirty: boolean;
  worldbook: ReturnType<typeof useDraftAssetSelection>["worldbook"];
  regexAssets: ReturnType<typeof useDraftAssetSelection>["regexAssets"];
  startAsset: ReturnType<typeof useDraftAssetSelection>["startAsset"];
  worldbookError: string | null;
  regexError: string | null;
  startError: string | null;
  worldbookUploaded: boolean;
  regexUploaded: boolean;
  startUploaded: boolean;
  check: LocalCheck | null;
  onPickWorldbook: ReturnType<typeof useDraftAssetSelection>["pickWorldbook"];
  onPickRegex: ReturnType<typeof useDraftAssetSelection>["pickRegex"];
  onPickStart: ReturnType<typeof useDraftAssetSelection>["pickStart"];
  onRemoveWorldbook: () => void;
  onRemoveRegex: (index: number) => void;
  onClearAllRegex: () => void;
  onRemoveStart: () => void;
  onUploadWorldbook: () => void;
  onUploadRegex: () => void;
  onUploadStart: () => void;
  onDelete: (kind: "worldbook" | "regex" | "start", key: string) => Promise<void>;
  onOpenVariables: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  return (
    <div id="editor-sec-files" tabIndex={-1} className={`flex flex-col gap-5 ${EDITOR_SCROLL_MARGIN_CLASS}`}>
      {!frozen && inventory ? (
        <section className={EDITOR_CARD_CLASS}>
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-[15px] font-semibold text-[var(--text)]">内容文件与本地预检</h3>
            <p className="m-0 text-xs text-[var(--muted)]">
              选好文件后自动本地预检，可点行内「保存」单独落盘，或点顶栏「保存草稿」一并保存；保存后仅替换当前草稿中同类文件。
            </p>
          </div>
          <AssetPicker
            worldbook={worldbook}
            regexAssets={regexAssets}
            startAsset={startAsset}
            worldbookError={worldbookError}
            regexError={regexError}
            startError={startError}
            worldbookUploaded={worldbookUploaded}
            regexUploaded={regexUploaded}
            startUploaded={startUploaded}
            projectTitle={projectTitle}
            projectType={projectType}
            metadataUnsaved={metadataUnsaved}
            busy={busy || frozen}
            onPickWorldbook={onPickWorldbook}
            onPickRegex={onPickRegex}
            onPickStart={onPickStart}
            onRemoveWorldbook={onRemoveWorldbook}
            onRemoveRegex={onRemoveRegex}
            onClearAllRegex={onClearAllRegex}
            onRemoveStart={onRemoveStart}
            onUploadWorldbook={onUploadWorldbook}
            onUploadRegex={onUploadRegex}
            onUploadStart={onUploadStart}
          />
        </section>
      ) : frozen && readOnlyReason ? (
        <section className={EDITOR_CARD_CLASS}>
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-[15px] font-semibold text-[var(--text)]">内容文件（当前只读）</h3>
            <p className="m-0 text-xs leading-[1.6] text-[var(--muted)]">{readOnlyReason}</p>
          </div>
        </section>
      ) : null}

      {check ? (
        <CheckPanel
          check={check}
          worldbook={worldbook}
          regexAssets={regexAssets}
          startAsset={startAsset}
          onOpenVariables={onOpenVariables}
          onNotice={onNotice}
          onError={onError}
        />
      ) : null}

      {inventory ? (
        <CurrentVersionEntries
          inventory={inventory}
          metadataUnsaved={metadataUnsaved}
          busy={busy}
          frozen={frozen}
          dirty={dirty}
          onDelete={onDelete}
        />
      ) : null}
    </div>
  );
}
