import type { ReactNode } from "react";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import type { EditorWriteState } from "./editorState";
import { GallerySection } from "./GallerySection";
import { ImagePicker } from "./ImagePicker";
import { IMAGE_HINT } from "./imageCompression";
import type { usePendingCover } from "./usePendingImage";

export function ProjectVisualsSection({
  canAuthor = true,
  projectId,
  rowVersion,
  writeState,
  frozen,
  archived = false,
  readOnlyReason,
  coverUrl,
  cover,
  coverBlocked,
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
  writeState: EditorWriteState;
  frozen: boolean;
  archived?: boolean;
  readOnlyReason?: string | null;
  coverUrl: string | null;
  cover: ReturnType<typeof usePendingCover>;
  coverBlocked: boolean;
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

  function coverHint() {
    if (frozen) return "当前封面只读。";
    if (onReadSavedCover && writeState.disabled && !coverBlocked) {
      return "请先点击下方「读取最新封面」。确认读取后会清除当前选图和未保存的构图，其他资料会保留。";
    }
    const frame =
      "外框对应 16:9 基准（PC 卡片、列表、详情与发现页），中间 4:3 虚线框为移动端卡片/发现展示区；放大后可全方向拖拽构图";
    return cover.pending
      ? `${frame}。可直接点击「更新封面/上传封面」立即保存，或点顶栏「保存草稿」随资料一起保存。`
      : `${frame}，完成后点击顶栏「保存草稿」生效。`;
  }

  return (
    <div id="editor-sec-visuals" tabIndex={-1} className={`flex flex-col gap-5 ${EDITOR_SCROLL_MARGIN_CLASS}`}>
      <EditorSectionHeader title="封面与详情展示图" description={IMAGE_HINT} />

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        <section className={`${EDITOR_CARD_CLASS} xl:col-span-7`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="m-0 text-[15px] font-semibold text-ink">作品封面（16:9 基准 / 移动端 4:3）</h4>
            <span className="rounded-full border border-white/[0.16] bg-surface-raised px-[9px] py-[2px] text-[11px] text-muted">
              随草稿保存
            </span>
          </div>

          {frozen ? (
            <p className="m-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs leading-[1.55] text-muted">
              {readOnlyReason ?? "当前版本已冻结，如需更换封面或调整构图，请先点击顶栏「新建版本」。"}
            </p>
          ) : null}

          {coverError}

          <ImagePicker
            id="cover-file"
            label="选择封面"
            uploadLabel={coverUrl ? "更新封面" : "上传封面"}
            hint={coverHint()}
            disabled={coverBlocked || frozen}
            uploadDisabled={writeState.disabled}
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
            <div className="flex flex-col gap-2 rounded-lg border border-warning/35 bg-warning/10 p-3 text-xs text-warning">
              <p className="m-0">上次上传未收到确认。如有冲突，先核对已保存的封面，不必重新上传。</p>
              <div>
                <button
                  type="button"
                  disabled={coverBlocked || cover.checking}
                  onClick={() => void onReadSavedCover()}
                  className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface-raised px-3 text-xs text-ink"
                >
                  读取最新封面
                </button>
              </div>
            </div>
          ) : null}
        </section>

        <section className={`${EDITOR_CARD_CLASS} xl:col-span-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="m-0 text-[15px] font-semibold text-ink">详情展示图</h4>
            <span className="rounded-full border border-[rgba(230,186,101,0.45)] bg-[rgba(230,186,101,0.13)] px-[9px] py-[2px] text-[11px] text-warning">
              上传立即生效
            </span>
          </div>
          <div className="min-w-0">
            <GallerySection
              canAuthor={canAuthor && !archived}
              disabledReason={galleryDisabledReason}
              projectId={projectId}
              rowVersion={rowVersion}
              writeState={writeState}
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
