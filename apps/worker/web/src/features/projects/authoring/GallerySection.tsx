import { useEffect, useRef, useState } from "react";
import { ApiError, api, formatUserError, getSessionGeneration } from "../../../api";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { useReportDirtyState } from "../../../hooks/useReportDirtyState";
import { outcomeUnknown } from "../../../lib/api-errors";
import { noteWrite } from "./draftWrite";
import type { EditorWriteState } from "./editorState";
import { ImagePicker } from "./ImagePicker";
import { usePendingImage } from "./usePendingImage";
import { useSavedImage } from "./useSavedImage";

type GalleryCheck = {
  slot: 0 | 1;
  picker: ReturnType<typeof usePendingImage>;
  previous: string | undefined;
  before: number;
  uncertain: boolean;
  confirm: (version: number) => void;
};

function useGallerySlots(projectId: string, rowVersion: number, paused: boolean) {
  const checking = useRef<GalleryCheck | null>(null);
  const [nonce, setNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    projectId: string;
    nonce: number;
    rowVersion: number;
    conflict?: boolean;
    slots: Record<number, string> | null;
  }>();

  const current =
    snapshot?.projectId === projectId && snapshot.rowVersion === rowVersion && snapshot.nonce === nonce
      ? snapshot
      : undefined;
  useEffect(() => {
    if (paused || current) return;
    const session = getSessionGeneration();
    let active = true;
    api
      .projectGallery(projectId)
      .then(async (res) => {
        if (!active || session !== getSessionGeneration()) return;
        const next: Record<number, string> = {};
        for (const item of res.images) next[item.slot] = item.url;
        const check = checking.current;
        const saved = check && next[check.slot];
        // A rejected write cannot claim another editor's upload, even of the same file.
        const matches =
          check?.uncertain &&
          res.rowVersion === check.before + 1 &&
          saved !== check.previous &&
          (check.picker.pending ? !!saved && (await sameImage(check.picker.pending.file, saved)) : !saved);
        if (!active || session !== getSessionGeneration()) return;
        // A new lock alone cannot authorize overwriting an unseen image. A single
        // gallery write advances the lock by one and changes just this slot.
        if (res.rowVersion !== rowVersion) {
          if (matches && check.before === rowVersion) {
            check.confirm(res.rowVersion);
          } else {
            setSnapshot({ projectId, rowVersion, nonce, slots: null, conflict: true });
            return;
          }
        }
        if (matches && check.picker.isCurrent()) check.picker.clear();
        checking.current = null;
        setSnapshot({ projectId, rowVersion: res.rowVersion, nonce, slots: next });
      })
      .catch(() => {
        if (active) setSnapshot({ projectId, rowVersion, nonce, slots: null });
      });
    return () => {
      active = false;
    };
  }, [projectId, rowVersion, nonce, paused, current]);

  function reload(check?: GalleryCheck) {
    if (check) checking.current = check;
    setNonce((value) => value + 1);
  }
  return { slots: current?.slots, conflict: current?.conflict, reload };
}

function useGalleryPicker(slots: Record<number, string> | null | undefined, slot: 0 | 1) {
  const picker = usePendingImage();
  // A list refresh can advance the project row while the pending preview
  // hides a replacement in this slot. Gallery URLs identify the file contents.
  const [original, setOriginal] = useState<string>();
  const changed = Boolean(slots && (picker.pending || picker.checking) && original !== slots[slot]);
  function select(file: File | undefined) {
    if (!file || !slots || changed) return;
    setOriginal(slots[slot]);
    void picker.pick(file);
  }
  return { ...picker, changed, select };
}

async function sameImage(file: File, url: string) {
  const saved = await api.galleryImage(url);
  if (file.size !== saved.size) return false;
  const local = new Uint8Array(await file.arrayBuffer());
  const remote = new Uint8Array(await saved.arrayBuffer());
  return local.every((byte, i) => byte === remote[i]);
}

export function GallerySection({
  canAuthor = true,
  disabledReason,
  projectId,
  rowVersion,
  writeState: { disabled, inFlight },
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
  writeState: EditorWriteState;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onPendingChange: (hasPending: boolean) => void;
}) {
  const [unconfirmed, setUnconfirmed] = useState<GalleryCheck | null>(null);
  const { slots: loaded, conflict, reload } = useGallerySlots(projectId, rowVersion, unconfirmed !== null);
  const slots = unconfirmed === null ? loaded : null;
  const [deletion, setDeletion] = useState<{ slot: 0 | 1; version: number } | null>(null);
  const deleteSlot = deletion?.version === rowVersion && slots?.[deletion.slot] ? deletion.slot : null;
  const slot0 = useGalleryPicker(slots, 0);
  const slot1 = useGalleryPicker(slots, 1);
  const hasPending = Boolean(slot0.pending || slot0.checking || slot1.pending || slot1.checking);

  useReportDirtyState(hasPending, onPendingChange, [
    slot0.pending,
    slot0.checkingVersion,
    slot1.pending,
    slot1.checkingVersion,
  ]);

  const url0 = useSavedImage(slots?.[0] ?? null, api.galleryImage);
  const url1 = useSavedImage(slots?.[1] ?? null, api.galleryImage);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function write(slot: 0 | 1, change: File | "delete") {
    const picker = slot === 0 ? slot0 : slot1;
    if (!canAuthor || disabled || !slots || picker.changed || (change === "delete" && slot !== deleteSlot)) return;
    const session = getSessionGeneration();
    const settle = noteWrite(projectId, rowVersion);
    setBusy(true);
    try {
      const result =
        change === "delete"
          ? await api.deleteGalleryImage(projectId, slot, rowVersion)
          : await api.uploadGalleryImage(projectId, slot, rowVersion, change);
      settle(result.rowVersion);
      if (session !== getSessionGeneration()) return;
      if (mounted.current) {
        onRowVersionChange(result.rowVersion);
        if (change !== "delete") picker.clear();
        setDeletion(null);
        onNotice(`展示图 ${slot + 1} 已${change === "delete" ? "移除" : "上传"}。`);
      }
      // Refresh the list even when the editor has closed. An older row still requires a read on reopen.
      await onRefresh().catch(() => undefined);
    } catch (reason) {
      if (session !== getSessionGeneration()) return;
      const uncertain = outcomeUnknown(reason);
      if (uncertain || (reason instanceof ApiError && reason.status === 412)) {
        setDeletion(null);
        setUnconfirmed({
          slot,
          picker,
          previous: slots[slot],
          before: rowVersion,
          uncertain,
          confirm: (version) => {
            onRowVersionChange(version);
            void onRefresh().catch(() => undefined);
          },
        });
      } else settle();
      if (mounted.current) onError(formatUserError(reason));
    } finally {
      if (mounted.current && session === getSessionGeneration()) setBusy(false);
    }
  }

  async function verify() {
    if (disabled) return;
    if (!conflict) {
      reload(unconfirmed ?? undefined);
      setUnconfirmed(null);
      return;
    }
    const session = getSessionGeneration();
    const active = () => mounted.current && session === getSessionGeneration();
    setBusy(true);
    try {
      await onRefresh();
      if (!active()) return;
      reload();
    } catch (reason) {
      if (active()) onError(formatUserError(reason));
    } finally {
      if (active()) setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <p className="m-0 text-xs text-muted">作品详情页最多轮播 2 张展示图。上传后立即生效。</p>
      {!canAuthor && disabledReason ? (
        <p className="m-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs leading-[1.55] text-muted">
          {disabledReason}
        </p>
      ) : null}
      {slots === null ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-warning">
          {unconfirmed !== null
            ? `展示图 ${unconfirmed.slot + 1} 的保存结果待核对，请先重新加载。`
            : conflict
              ? "项目已更新，请重新加载展示图。如仍不一致，请保留未保存的内容后重新打开项目。"
              : "展示图列表加载失败，暂时无法确认当前图片。"}
          <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={() => void verify()}>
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
                    disabled={disabled}
                    onClick={() => setDeletion({ slot, version: rowVersion })}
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
                disabled={disabled || !canAuthor || !slots || picker.changed}
                clearDisabled={disabled || !canAuthor}
                emptyLabel={!slots ? "展示图状态未知" : hasRemote ? "已上传，暂无预览" : undefined}
                currentUrl={currentUrl}
                currentAlt={`当前展示图 ${slot + 1}`}
                pending={picker.pending}
                checking={picker.checking}
                error={picker.changed ? "此处的展示图已被修改。请取消选择，核对当前图片后再上传。" : picker.error}
                fullWidth
                onPick={picker.select}
                onClear={() => {
                  picker.clear();
                  if (picker.changed) reload();
                }}
                onUpload={() => picker.pending && void write(slot, picker.pending.file)}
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
        busy={inFlight}
        confirmDisabled={disabled}
        onConfirm={() => deleteSlot !== null && void write(deleteSlot, "delete")}
        onCancel={() => setDeletion(null)}
      />
    </section>
  );
}
