import { useEffect, useState } from "react";
import { api, formatUserError } from "../../../api";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { ImagePicker } from "./ImagePicker";
import { usePendingImage } from "./usePendingImage";

function useGallerySlots(projectId: string) {
  const [nonce, setNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    projectId: string;
    nonce: number;
    slots: Record<number, string> | null;
  }>();

  useEffect(() => {
    let active = true;
    api
      .projectGallery(projectId)
      .then((res) => {
        if (!active) return;
        const next: Record<number, string> = {};
        for (const item of res.images) next[item.slot] = item.url;
        setSnapshot({ projectId, nonce, slots: next });
      })
      .catch(() => {
        if (active) setSnapshot({ projectId, nonce, slots: null });
      });
    return () => {
      active = false;
    };
  }, [projectId, nonce]);

  const slots = snapshot?.projectId === projectId && snapshot.nonce === nonce ? snapshot.slots : undefined;
  return { slots, reload: () => setNonce((value) => value + 1) };
}

function useGallerySlotPreview(remotePath: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!remotePath) {
      setUrl(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    api
      .galleryImage(remotePath)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [remotePath]);
  return url;
}

export function GallerySection({
  canAuthor = true,
  disabledReason,
  projectId,
  rowVersion,
  busy,
  setBusy,
  onRowVersionChange,
  onRefresh,
  onNotice,
  onError,
  onPendingChange,
}: {
  canAuthor?: boolean;
  disabledReason?: string | null;
  projectId: string;
  rowVersion: number;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onPendingChange?: (hasPending: boolean) => void;
}) {
  const { slots, reload } = useGallerySlots(projectId);
  const [deleteSlot, setDeleteSlot] = useState<number | null>(null);
  const slot0 = usePendingImage();
  const slot1 = usePendingImage();
  const hasPending = Boolean(slot0.pending || slot0.checking || slot1.pending || slot1.checking);

  useEffect(() => {
    onPendingChange?.(hasPending);
    return () => onPendingChange?.(false);
  }, [hasPending, onPendingChange]);

  const url0 = useGallerySlotPreview(slots?.[0] ?? null);
  const url1 = useGallerySlotPreview(slots?.[1] ?? null);

  async function uploadSlot(slot: 0 | 1): Promise<void> {
    if (!canAuthor) return;
    const picker = slot === 0 ? slot0 : slot1;
    if (!picker.pending || busy) return;
    setBusy(true);
    try {
      const result = await api.uploadGalleryImage(projectId, slot, rowVersion, picker.pending.file);
      onRowVersionChange(result.rowVersion);
      picker.clear();
      reload();
      onNotice(`展示图 ${slot + 1} 已上传。`);
      await onRefresh();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteSlot(): Promise<void> {
    if (!canAuthor || deleteSlot === null || busy) return;
    const slot = deleteSlot;
    setBusy(true);
    try {
      const result = await api.deleteGalleryImage(projectId, slot, rowVersion);
      onRowVersionChange(result.rowVersion);
      setDeleteSlot(null);
      reload();
      onNotice(`展示图 ${slot + 1} 已移除。`);
      await onRefresh();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <p className="m-0 text-xs text-muted">
        展示在作品详情页轮播区（最多 2 张），支持 JPEG、PNG 或 WebP（≤20 MiB，超过 1 MiB 自动压缩），上传后立即生效。
      </p>
      {!canAuthor && disabledReason ? (
        <p className="m-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs leading-[1.55] text-muted">
          {disabledReason}
        </p>
      ) : null}
      {slots === null ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-warning">
          展示图列表加载失败，暂时无法确认当前图片。
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={reload}>
            重新加载展示图
          </Button>
        </div>
      ) : null}
      {slots === undefined ? (
        <p role="status" className="m-0 text-xs text-muted">
          正在加载展示图…
        </p>
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3.5">
        {([0, 1] as const).map((slot) => {
          const picker = slot === 0 ? slot0 : slot1;
          const currentUrl = slot === 0 ? url0 : url1;
          const hasRemote = Boolean(slots?.[slot]);
          return (
            <div
              key={slot}
              className="grid min-w-0 gap-2 overflow-hidden rounded-lg border border-border bg-surface-muted p-3"
            >
              <div className="flex items-center justify-between gap-2 text-compact">
                <strong className="text-ink">展示图 {slot + 1}</strong>
                {canAuthor && hasRemote && !picker.pending && !picker.checking ? (
                  <button
                    type="button"
                    className="inline-flex h-7 items-center rounded border border-danger-border bg-danger-soft px-2 text-xs text-danger transition-colors hover:bg-danger-soft-hover disabled:opacity-45"
                    disabled={busy}
                    onClick={() => setDeleteSlot(slot)}
                  >
                    移除当前图片
                  </button>
                ) : null}
              </div>
              <ImagePicker
                id={`gallery-file-${slot}`}
                label={`选择展示图 ${slot + 1}`}
                uploadLabel={hasRemote ? `替换展示图 ${slot + 1}` : `上传展示图 ${slot + 1}`}
                hint="选择后可先预览尺寸，点击上传后立即保存。"
                disabled={busy || !canAuthor || !slots}
                emptyLabel={!slots ? "展示图状态未知" : hasRemote ? "已上传，暂无预览" : undefined}
                currentUrl={currentUrl}
                currentAlt={`当前展示图 ${slot + 1}`}
                pending={picker.pending}
                checking={picker.checking}
                error={picker.error}
                fullWidth
                onPick={(file) => void picker.pick(file)}
                onClear={picker.clear}
                onUpload={() => void uploadSlot(slot)}
              />
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={deleteSlot !== null}
        title="移除展示图"
        description={deleteSlot !== null ? `确定移除展示图 ${deleteSlot + 1} 吗？` : undefined}
        confirmLabel="确认移除"
        danger
        busy={busy}
        onConfirm={() => void confirmDeleteSlot()}
        onCancel={() => setDeleteSlot(null)}
      />
    </section>
  );
}
