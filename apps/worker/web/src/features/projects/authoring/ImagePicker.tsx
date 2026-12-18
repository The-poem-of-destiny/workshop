import { clsx } from "clsx";
import { ImageIcon, Move, RotateCcw } from "lucide-react";
import { type PointerEvent, useRef } from "react";
import { formatBytes } from "./preview";
import { IMAGE_ACCEPT, type PendingImage } from "./usePendingImage";

export interface CoverCropState {
  posX: number;
  posY: number;
  zoom: number;
  onChange: (next: { posX: number; posY: number; zoom: number }) => void;
}

/** Cover & gallery picker: supports live 16:9 drag-to-crop + zoom preview when `crop` is provided. */
export function ImagePicker({
  id,
  label,
  hint,
  uploadLabel,
  disabled,
  fullWidth = false,
  currentUrl,
  currentAlt,
  pending,
  checking,
  error,
  crop,
  onPick,
  onClear,
  onUpload,
}: {
  id: string;
  label: string;
  hint: string;
  uploadLabel?: string;
  disabled: boolean;
  fullWidth?: boolean;
  currentUrl: string | null;
  currentAlt: string;
  pending: PendingImage | null;
  checking: boolean;
  error: string | null;
  crop?: CoverCropState;
  onPick: (file: File | undefined) => void;
  onClear: () => void;
  onUpload?: () => void;
}) {
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const displayUrl = pending?.url ?? currentUrl;

  function beginDrag(event: PointerEvent<HTMLElement>): void {
    if (!crop || disabled || !displayUrl) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: crop.posX,
      originY: crop.posY,
    };
  }

  function moveDrag(event: PointerEvent<HTMLElement>): void {
    const drag = dragRef.current;
    if (!drag || !crop || disabled) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const sensitivity = 100 / Math.max(1, crop.zoom * 0.85);
    const nextX = Math.round(
      Math.max(0, Math.min(100, drag.originX - ((event.clientX - drag.startX) / rect.width) * sensitivity)),
    );
    const nextY = Math.round(
      Math.max(0, Math.min(100, drag.originY - ((event.clientY - drag.startY) / rect.height) * sensitivity)),
    );
    crop.onChange({ posX: nextX, posY: nextY, zoom: crop.zoom });
  }

  function endDrag(): void {
    dragRef.current = null;
  }

  const maxWidthClass = fullWidth ? "max-w-full" : "max-w-[440px]";

  return (
    <div className={clsx("image-picker grid min-w-0 gap-2.5", crop && "image-picker-cover")}>
      <div className="grid min-w-0 gap-2">
        {displayUrl ? (
          <figure className="m-0 grid gap-1.5">
            <div
              className={clsx(
                "relative aspect-video w-full overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[#101218]",
                maxWidthClass,
                crop && !disabled && "cursor-grab touch-none active:cursor-grabbing",
              )}
              onPointerDown={beginDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <img
                src={displayUrl}
                alt={pending ? "待上传预览" : currentAlt}
                draggable={false}
                className={clsx("block size-full select-none", crop ? "object-cover" : "object-contain")}
                style={
                  crop
                    ? {
                        objectPosition: `${crop.posX}% ${crop.posY}%`,
                        transform: `scale(${crop.zoom})`,
                      }
                    : undefined
                }
              />
              {crop && !disabled ? (
                <span
                  className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-[5px] bg-[rgba(14,16,22,0.82)] px-2 py-[3px] text-xs text-[#efeee9]"
                  aria-hidden="true"
                >
                  <Move className="size-3" />
                  拖拽调整焦点
                </span>
              ) : null}
            </div>
            <figcaption className="text-[13px] text-[var(--muted)]">
              {pending
                ? pending.compression
                  ? `已自动压缩：${formatBytes(pending.compression.originalBytes)} (${pending.compression.originalWidth}×${pending.compression.originalHeight}) → ${formatBytes(pending.file.size)} (${pending.width}×${pending.height} · ${pending.compression.outputFormat.toUpperCase()})`
                  : `待上传：${pending.file.name}（${pending.width}×${pending.height} · ${formatBytes(pending.file.size)}）`
                : "当前已保存图片"}
            </figcaption>
          </figure>
        ) : (
          <div
            className={clsx(
              "flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)] text-[13px] text-[var(--dim)]",
              maxWidthClass,
            )}
          >
            <ImageIcon className="size-6 opacity-55" aria-hidden="true" />
            <span>暂未上传图片</span>
          </div>
        )}
      </div>

      {crop && displayUrl ? (
        <div
          className={clsx(
            "flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[7px] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-2",
            maxWidthClass,
          )}
        >
          <label className="flex min-w-[180px] flex-1 flex-wrap items-center gap-x-2.5 text-[13px] text-[var(--muted)]">
            <span className="shrink-0 tabular-nums">画面缩放 {crop.zoom.toFixed(2)}×</span>
            <input
              type="range"
              min="1"
              max="3"
              step="0.05"
              value={crop.zoom}
              disabled={disabled}
              className="m-0 min-h-9 min-w-0 flex-1 accent-[var(--accent)]"
              onChange={(event) =>
                crop.onChange({ posX: crop.posX, posY: crop.posY, zoom: Number(event.target.value) })
              }
            />
          </label>
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-2.5 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
            disabled={disabled || (crop.posX === 50 && crop.posY === 50 && crop.zoom === 1)}
            onClick={() => crop.onChange({ posX: 50, posY: 50, zoom: 1 })}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            居中重置
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label
          className={clsx(
            "relative inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--text)] transition-colors focus-within:border-[var(--accent)] focus-within:ring-[3px] focus-within:ring-[var(--accent)]/16",
            disabled
              ? "cursor-not-allowed opacity-50"
              : "cursor-pointer hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]",
          )}
          htmlFor={id}
        >
          {pending ? "重新选择" : label}
          <input
            id={id}
            type="file"
            accept={IMAGE_ACCEPT}
            disabled={disabled}
            className="sr-only"
            onChange={(event) => {
              onPick(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        {onUpload ? (
          <button
            type="button"
            className={
              pending
                ? "inline-flex h-9 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
                : "inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--text)] transition-colors disabled:opacity-45"
            }
            onClick={onUpload}
            disabled={disabled || !pending}
          >
            {uploadLabel}
          </button>
        ) : null}
        {pending || checking ? (
          <button
            type="button"
            onClick={onClear}
            disabled={disabled}
            className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-45"
          >
            取消选择
          </button>
        ) : null}
      </div>
      {checking ? (
        <p className="m-0 text-xs text-[var(--muted)]" role="status">
          正在读取并处理图片…
        </p>
      ) : null}
      {error ? (
        <p className="m-0 text-[13px] leading-[1.5] text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
      <p className="m-0 text-[13px] leading-[1.5] text-[var(--dim)]">{hint}</p>
    </div>
  );
}
