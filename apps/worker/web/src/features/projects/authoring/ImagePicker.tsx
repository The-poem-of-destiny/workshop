import { clsx } from "clsx";
import { ImageIcon, Move, RotateCcw } from "lucide-react";
import { type PointerEvent, useRef } from "react";
import { FieldError, FieldHint } from "../../../components/ui/field";
import { computeCoverDragPosition, projectCoverStyle } from "../projectCoverStyle";
import { IMAGE_ACCEPT } from "./imageCompression";
import { formatBytes } from "./preview";
import type { PendingImage } from "./usePendingImage";

export interface CoverCropState {
  posX: number;
  posY: number;
  zoom: number;
  onChange: (next: { posX: number; posY: number; zoom: number }) => void;
}

/** Cover & gallery picker: supports live 16:9 (with centered 4:3 mobile safe-area guide) drag-to-crop + zoom preview when `crop` is provided. */
export function ImagePicker({
  id,
  label,
  hint,
  uploadLabel,
  uploadDisabled,
  disabled,
  clearDisabled = disabled,
  currentUrl,
  currentAlt,
  emptyLabel = "暂未上传图片",
  pending,
  checking,
  error,
  crop,
  fullWidth = false,
  onPick,
  onClear,
  onUpload,
}: {
  id: string;
  label: string;
  hint: string;
  uploadLabel?: string;
  uploadDisabled?: boolean;
  disabled: boolean;
  clearDisabled?: boolean;
  currentUrl: string | null;
  currentAlt: string;
  emptyLabel?: string;
  pending: PendingImage | null;
  checking: boolean;
  error: string | null;
  crop?: CoverCropState;
  fullWidth?: boolean;
  onPick: (file: File | undefined) => void;
  onClear: () => void;
  onUpload?: () => void;
}) {
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const displayUrl = pending?.url ?? currentUrl;
  const maxFrameClass = fullWidth ? "max-w-full" : "max-w-[440px]";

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
    const { posX, posY } = computeCoverDragPosition({
      originX: drag.originX,
      originY: drag.originY,
      deltaX: event.clientX - drag.startX,
      deltaY: event.clientY - drag.startY,
      zoom: crop.zoom,
      frameWidth: rect.width,
      frameHeight: rect.height,
      naturalWidth: pending?.width ?? imgRef.current?.naturalWidth ?? 0,
      naturalHeight: pending?.height ?? imgRef.current?.naturalHeight ?? 0,
    });
    crop.onChange({ posX, posY, zoom: crop.zoom });
  }

  function endDrag(): void {
    dragRef.current = null;
  }

  return (
    <div className={clsx("image-picker grid min-w-0 gap-2.5", crop && "image-picker-cover")}>
      <div className="grid min-w-0 gap-2">
        {displayUrl ? (
          <figure className="m-0 grid gap-1.5">
            <div
              className={clsx(
                "relative aspect-video w-full overflow-hidden rounded-lg border border-border-strong bg-[#101218]",
                maxFrameClass,
                crop && !disabled && "cursor-grab touch-none active:cursor-grabbing",
              )}
              onPointerDown={beginDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <img
                ref={imgRef}
                src={displayUrl}
                alt={pending ? "待上传预览" : currentAlt}
                draggable={false}
                className={clsx("block size-full select-none", crop ? "object-cover" : "object-contain")}
                style={
                  crop
                    ? projectCoverStyle({
                        coverPositionX: crop.posX,
                        coverPositionY: crop.posY,
                        coverZoom: crop.zoom,
                      })
                    : undefined
                }
              />
              {crop ? (
                <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                  <div className="absolute inset-y-0 left-0 w-[12.5%] bg-black/30" />
                  <div className="absolute inset-y-0 left-[12.5%] right-[12.5%] border-x border-dashed border-accent-strong/85">
                    <span className="absolute top-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-bg/75 px-1.5 py-0.5 text-[10px] font-medium leading-none text-accent-strong">
                      移动端 4:3 安全区
                    </span>
                  </div>
                  <div className="absolute inset-y-0 right-0 w-[12.5%] bg-black/30" />
                  <span className="absolute top-1.5 left-1.5 whitespace-nowrap rounded bg-bg/78 px-1.5 py-0.5 text-[10px] leading-none text-muted">
                    PC 16:9
                  </span>
                  {!disabled ? (
                    <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded bg-bg/85 px-1.5 py-0.5 text-[10px] leading-none text-ink">
                      <Move className="size-3" />
                      拖拽调整焦点
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            <figcaption className="text-compact text-muted">
              {pending
                ? pending.compression
                  ? `已自动压缩：${formatBytes(pending.compression.originalBytes, "iec")} (${pending.compression.originalWidth}×${pending.compression.originalHeight}) → ${formatBytes(pending.file.size, "iec")} (${pending.width}×${pending.height} · ${pending.compression.outputFormat.toUpperCase()})`
                  : `待上传：${pending.file.name}（${pending.width}×${pending.height} · ${formatBytes(pending.file.size, "iec")}）`
                : "当前已保存图片"}
            </figcaption>
          </figure>
        ) : (
          <div
            className={clsx(
              "relative flex aspect-video w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-lg border border-dashed border-border-strong bg-surface-muted text-compact text-dim",
              maxFrameClass,
            )}
          >
            {crop ? (
              <div
                className="pointer-events-none absolute inset-y-0 left-[12.5%] right-[12.5%] border-x border-dashed border-accent-strong/30"
                aria-hidden="true"
              />
            ) : null}
            <ImageIcon className="size-6 opacity-55" aria-hidden="true" />
            <span>{emptyLabel}</span>
          </div>
        )}
      </div>

      {crop && displayUrl ? (
        <div
          className={clsx(
            "flex flex-wrap items-end gap-x-3.5 gap-y-2.5 rounded-lg border border-border bg-surface-muted px-2.5 py-2",
            maxFrameClass,
          )}
        >
          <label className="flex flex-[1_1_180px] flex-wrap items-center gap-x-2.5 text-compact text-muted">
            <span className="flex-none tabular-nums">画面缩放 {crop.zoom.toFixed(2)}×</span>
            <input
              type="range"
              className="m-0 min-h-11 min-w-0 flex-auto accent-[var(--accent)]"
              min="1"
              max="3"
              step="0.05"
              value={crop.zoom}
              disabled={disabled}
              onChange={(event) =>
                crop.onChange({ posX: crop.posX, posY: crop.posY, zoom: Number(event.target.value) })
              }
            />
          </label>
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-compact font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-45 [&_svg]:size-3.5"
            disabled={disabled || (crop.posX === 50 && crop.posY === 50 && crop.zoom === 1)}
            onClick={() => crop.onChange({ posX: 50, posY: 50, zoom: 1 })}
          >
            <RotateCcw aria-hidden="true" />
            居中重置
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <label
          className="relative inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-border-strong bg-surface-raised px-3.5 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/16 has-[input:disabled]:opacity-60"
          htmlFor={id}
        >
          {pending ? "重新选择" : label}
          <input
            id={id}
            type="file"
            className="pointer-events-none absolute size-px opacity-0"
            accept={IMAGE_ACCEPT}
            disabled={disabled}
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
                ? "inline-flex h-9 items-center justify-center rounded-md border border-accent bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-45"
                : "inline-flex h-9 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-3.5 text-xs font-medium text-ink transition-colors disabled:opacity-45"
            }
            onClick={onUpload}
            disabled={disabled || uploadDisabled || !pending}
          >
            {uploadLabel}
          </button>
        ) : null}
        {pending || checking ? (
          <button
            type="button"
            onClick={onClear}
            disabled={clearDisabled}
            className="inline-flex h-9 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-3.5 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-45"
          >
            取消选择
          </button>
        ) : null}
      </div>
      {checking ? (
        <p className="m-0 text-compact text-muted" role="status">
          正在读取并处理图片…
        </p>
      ) : null}
      {error ? <FieldError role="alert">{error}</FieldError> : null}
      <FieldHint>{hint}</FieldHint>
    </div>
  );
}
