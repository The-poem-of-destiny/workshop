import { GallerySection } from "./GallerySection";
import { ImagePicker } from "./ImagePicker";
import type { usePendingImage } from "./usePendingImage";

export function ProjectVisualsSection({
  canAuthor = true,
  projectId,
  rowVersion,
  busy,
  frozen,
  archived = false,
  coverUrl,
  cover,
  posX,
  posY,
  zoom,
  onCropChange,
  onUploadCover,
  onReadSavedCover,
  setBusy,
  onRowVersionChange,
  onRefresh,
  onNotice,
  onError,
  onPendingChange,
}: {
  canAuthor?: boolean;
  projectId: string;
  rowVersion: number;
  busy: boolean;
  frozen: boolean;
  archived?: boolean;
  coverUrl: string | null;
  cover: ReturnType<typeof usePendingImage>;
  posX: number;
  posY: number;
  zoom: number;
  onCropChange: (next: { posX: number; posY: number; zoom: number }) => void;
  onUploadCover: () => void;
  onReadSavedCover?: () => Promise<void>;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onPendingChange: (hasPending: boolean) => void;
}) {
  return (
    <section id="editor-sec-visuals" tabIndex={-1} className="workspace-section authoring-section authoring-card">
      <div className="authoring-card-head">
        <h3>③ 封面构图与详情展示图</h3>
        <p className="field-hint">上传并调整 16:9 作品封面与最多两张详情展示图。</p>
      </div>
      <div className="editor-visuals-grid">
        <div className="editor-cover-column">
          <h4>作品卡片封面（16:9 实时裁切预览）</h4>
          {frozen ? (
            <p className="field-hint">
              {archived
                ? "作品已归档，如需更换封面或调整构图，请先在下方取消归档。"
                : "当前版本已冻结，如需更换封面或调整构图，请先点击「新建版本」。"}
            </p>
          ) : null}
          <ImagePicker
            id="cover-file"
            label="选择封面"
            uploadLabel={coverUrl ? "更新封面" : "上传封面"}
            hint={
              frozen
                ? "支持 JPEG / PNG / WebP（≤1 MiB，宽高 ≤4096px）。"
                : cover.pending
                  ? "上传时会一起保存新封面和构图。取消选择不会更改原图。"
                  : "支持 JPEG / PNG / WebP（≤1 MiB，宽高 ≤4096px）。调整当前封面的构图后，请点「保存草稿资料」。"
            }
            disabled={busy || frozen}
            currentUrl={coverUrl}
            currentAlt="当前封面"
            pending={cover.pending}
            checking={cover.checking}
            error={cover.error}
            crop={{
              posX,
              posY,
              zoom,
              onChange: onCropChange,
            }}
            onPick={(file) => void cover.pick(file)}
            onClear={cover.clear}
            onUpload={onUploadCover}
          />
          {onReadSavedCover ? (
            <div className="field-hint">
              <p>上次上传未收到确认。如有冲突，先核对已保存的封面，不必重新上传。</p>
              <button type="button" disabled={busy} onClick={() => void onReadSavedCover()}>
                读取最新封面
              </button>
            </div>
          ) : null}
        </div>
        <div className="editor-gallery-column">
          <GallerySection
            canAuthor={canAuthor && !archived}
            projectId={projectId}
            rowVersion={rowVersion}
            busy={busy}
            setBusy={setBusy}
            onRowVersionChange={onRowVersionChange}
            onRefresh={onRefresh}
            onNotice={onNotice}
            onError={onError}
            onPendingChange={onPendingChange}
          />
        </div>
      </div>
    </section>
  );
}
