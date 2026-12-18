import type { ReactNode } from "react";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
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
  readOnlyReason,
  coverUrl,
  cover,
  coverError,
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
  readOnlyReason?: string | null;
  coverUrl: string | null;
  cover: ReturnType<typeof usePendingImage>;
  coverError?: ReactNode;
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
  const galleryDisabledReason = archived
    ? "作品已归档，暂不可上传或移除展示图；取消归档后可继续修改。"
    : !canAuthor
      ? "当前账号暂未加入社区服务器，无法上传或移除展示图。"
      : null;

  return (
    <div id="editor-sec-visuals" tabIndex={-1} className={`flex flex-col gap-5 ${EDITOR_SCROLL_MARGIN_CLASS}`}>
      <EditorSectionHeader
        title="封面与详情展示图"
        description="支持直接上传最大 20 MiB 高清原图；超过 1 MiB 时自动在浏览器压缩为高清 WebP。封面随草稿保存，展示图上传后立即生效。"
      />

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        <section className={`${EDITOR_CARD_CLASS} xl:col-span-7`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">16:9 作品卡片封面</h4>
            <span className="rounded-full border border-white/[0.16] bg-[var(--surface-raised)] px-[9px] py-[2px] text-[11px] text-[var(--muted)]">
              随草稿保存
            </span>
          </div>

          {frozen ? (
            <p className="m-0 rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-xs leading-[1.55] text-[var(--muted)]">
              {readOnlyReason ?? "当前版本已冻结，如需更换封面或调整构图，请先点击顶栏「新建版本」。"}
            </p>
          ) : null}

          {coverError}

          <ImagePicker
            id="cover-file"
            label="选择封面"
            uploadLabel={coverUrl ? "更新封面" : "上传封面"}
            hint={
              frozen
                ? "支持 JPEG / PNG / WebP（≤20 MiB，超过 1 MiB 自动压缩）。"
                : cover.pending
                  ? "可直接点击「更新封面/上传封面」立即保存，或点顶栏「保存草稿」随资料一起保存。"
                  : "支持 JPEG / PNG / WebP（≤20 MiB，超过 1 MiB 自动压缩）。拖动调整构图后点顶栏「保存草稿」生效。"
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
            <div className="flex flex-col gap-2 rounded-lg border border-[var(--warning)]/35 bg-[var(--warning)]/10 p-3 text-xs text-[var(--warning)]">
              <p className="m-0">上次上传未收到确认。如有冲突，先核对已保存的封面，不必重新上传。</p>
              <div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onReadSavedCover()}
                  className="inline-flex h-8 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-xs text-[var(--text)]"
                >
                  读取最新封面
                </button>
              </div>
            </div>
          ) : null}
        </section>

        <section className={`${EDITOR_CARD_CLASS} xl:col-span-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">详情展示图</h4>
            <span className="rounded-full border border-[rgba(230,186,101,0.45)] bg-[rgba(230,186,101,0.13)] px-[9px] py-[2px] text-[11px] text-[var(--warning)]">
              上传立即生效
            </span>
          </div>
          <div className="min-w-0">
            <GallerySection
              canAuthor={canAuthor && !archived}
              disabledReason={galleryDisabledReason}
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
        </section>
      </div>
    </div>
  );
}
