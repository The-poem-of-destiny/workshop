import type { ProjectType } from "@workshop/domain";
import { AssetPicker } from "./AssetPicker";
import { CheckPanel } from "./CheckPanel";
import { CurrentVersionEntries, type useSavedEntries } from "./CurrentVersionEntries";
import type { runLocalCheck } from "./checker";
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
  check: ReturnType<typeof runLocalCheck>;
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
    <section id="editor-sec-files" tabIndex={-1} className="workspace-section authoring-section authoring-card">
      <div className="authoring-card-head">
        <h3>④ 内容文件与本地预检</h3>
      </div>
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
      {!frozen && inventory ? (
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
    </section>
  );
}
