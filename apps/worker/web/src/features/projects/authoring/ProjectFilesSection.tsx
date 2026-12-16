import type { ProjectType } from "@workshop/domain";
import { AssetPicker } from "./AssetPicker";
import { CheckPanel } from "./CheckPanel";
import { CurrentVersionEntries, type useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import { EDITOR_CARD_CLASS } from "./EditorWorkspaceChrome";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";

export function ProjectFilesSection({
  inventory,
  projectTitle,
  projectType,
  metadataUnsaved,
  busy,
  frozen,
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
    <div id="editor-sec-files" tabIndex={-1} className="flex flex-col gap-5">
      {!frozen && inventory ? (
        <section className={EDITOR_CARD_CLASS}>
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-[15px] font-semibold text-[var(--text)]">上传或替换内容文件</h3>
            <p className="m-0 text-xs text-[var(--muted)]">
              上传区固定在已保存列表上方，批量导入多条正则时也不会被列表顶走。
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
            onRemoveStart={onRemoveStart}
            onUploadWorldbook={onUploadWorldbook}
            onUploadRegex={onUploadRegex}
            onUploadStart={onUploadStart}
          />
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
