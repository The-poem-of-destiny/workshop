import type { ProjectType } from "@workshop/domain";
import { AssetPicker, type AssetPickerSelection, type AssetPickerWrites } from "./AssetPicker";
import { CheckPanel } from "./CheckPanel";
import { CurrentVersionEntries, type useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS } from "./EditorWorkspaceChrome";

export function ProjectFilesSection({
  inventory,
  projectTitle,
  projectType,
  metadataUnsaved,
  busy,
  frozen,
  readOnlyReason,
  dirty,
  assets,
  writes,
  check,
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
  assets: AssetPickerSelection;
  writes: AssetPickerWrites;
  check: LocalCheck | null;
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
            <h3 className="m-0 text-[15px] font-semibold text-ink">内容文件与本地预检</h3>
            <p className="m-0 text-xs text-muted">
              选好文件后自动本地预检，可点行内「保存」单独落盘，或点顶栏「保存草稿」一并保存；保存后仅替换当前草稿中同类文件。
            </p>
          </div>
          <AssetPicker
            assets={assets}
            writes={writes}
            projectTitle={projectTitle}
            projectType={projectType}
            metadataUnsaved={metadataUnsaved}
            busy={busy || frozen}
          />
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
          worldbook={assets.worldbook}
          regexAssets={assets.regexAssets}
          startAsset={assets.startAsset}
          savedAssets={inventory?.rawAssets ?? null}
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
