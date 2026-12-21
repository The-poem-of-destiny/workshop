import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, RefreshCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ProjectDetail, ProjectSummary } from "../../api";
import { ImageLightbox, type ImageLightboxItem } from "../../components/ui/image-lightbox";
import { useHorizontalSwipe } from "../../components/ui/use-horizontal-swipe";
import { DETAIL_SUBTLE_BTN_CLASS } from "./detailStyles";
import { projectCoverStyle } from "./projectCoverStyle";
import { ProjectTypeIcon } from "./projectTypeIcons";

type MediaItem = { slot: number; url: string; cover: boolean };

const MEDIA_NAV_CLASS =
  "pointer-events-none absolute top-1/2 z-[2] grid size-8.5 -translate-y-1/2 place-items-center rounded-full border border-border-strong bg-black/50 text-ink opacity-0 transition duration-150 group-hover/stage:pointer-events-auto group-hover/stage:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 hover:bg-black/75 [@media(hover:none),(pointer:coarse)]:hidden [&_svg]:size-4.5";

function mediaLabel(item: MediaItem): string {
  return item.cover ? "封面" : `项目图片 ${item.slot + 1}`;
}

export function ProjectMedia({
  project,
  gallery,
}: {
  project: ProjectSummary;
  gallery: ProjectDetail["gallery"] | undefined;
}) {
  const [selectedMedia, setSelectedMedia] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [retryState, setRetryState] = useState<{ url: string; count: number }>({ url: "", count: 0 });
  const [loadState, setLoadState] = useState<{ key: string; status: "loaded" | "failed" } | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, true>>({});
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stageImgRef = useRef<HTMLImageElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const mediaItems = useMemo<MediaItem[]>(() => {
    const extras = (gallery ?? [])
      .filter((item) => item.url.trim())
      .sort((a, b) => a.slot - b.slot)
      .slice(0, 2)
      .map((item) => ({ slot: item.slot, url: item.url, cover: false }));
    return [...(project.coverUrl ? [{ slot: -1, url: project.coverUrl, cover: true }] : []), ...extras];
  }, [gallery, project.coverUrl]);

  const lightboxItems = useMemo<ImageLightboxItem[]>(
    () =>
      mediaItems.map((item) => ({
        id: `${item.slot}-${item.url}`,
        url: item.url,
        alt: `${project.title}${item.cover ? " 封面" : ` 项目图片 ${item.slot + 1}`}`,
        label: mediaLabel(item),
      })),
    [mediaItems, project.title],
  );

  const activeMedia = mediaItems[selectedMedia];
  useEffect(() => {
    if (selectedMedia >= mediaItems.length) setSelectedMedia(Math.max(0, mediaItems.length - 1));
  }, [mediaItems.length, selectedMedia]);

  const activeMediaUrl = activeMedia?.url ?? "";
  const imageRetry = retryState.url === activeMediaUrl ? retryState.count : 0;
  const stageImageKey = activeMediaUrl ? `${activeMediaUrl}#${imageRetry}` : "";
  const imageStatus: "loading" | "loaded" | "failed" = !activeMediaUrl
    ? "loaded"
    : loadState?.key === stageImageKey
      ? loadState.status
      : "loading";

  useLayoutEffect(() => {
    const img = stageImgRef.current;
    if (!stageImageKey || !img || !img.isConnected || !img.complete || img.naturalWidth <= 0) return;
    setLoadState((current) =>
      current?.key === stageImageKey && current.status === "loaded"
        ? current
        : { key: stageImageKey, status: "loaded" },
    );
  }, [stageImageKey]);

  const changeMedia = (offset: number): void => {
    if (mediaItems.length < 2) return;
    setSelectedMedia((current) => (current + offset + mediaItems.length) % mediaItems.length);
  };

  const swipe = useHorizontalSwipe({
    enabled: mediaItems.length > 1,
    onPrev: () => changeMedia(-1),
    onNext: () => changeMedia(1),
  });

  const activeMediaLabel = activeMedia ? mediaLabel(activeMedia) : "";

  return (
    <section className="col-start-1 row-start-1 flex min-w-0 flex-col gap-2.5" aria-label="项目封面与图片">
      <div
        ref={stageRef}
        className={clsx(
          "media-stage group/stage relative grid aspect-video min-h-0 min-w-0 select-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-lg border border-border bg-bg",
          mediaItems.length > 1 && "touch-pan-y",
          swipe.dragging && "cursor-grabbing",
        )}
        {...swipe.handlers}
      >
        {activeMedia ? (
          <>
            <button
              ref={triggerRef}
              type="button"
              className={clsx(
                "relative block size-full min-h-0 min-w-0 overflow-hidden border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-strong disabled:cursor-default",
                swipe.dragging ? "cursor-grabbing" : imageStatus === "loaded" ? "cursor-zoom-in" : "cursor-default",
              )}
              style={swipe.dragOffset !== 0 ? { transform: `translateX(${swipe.dragOffset}px)` } : undefined}
              disabled={imageStatus === "failed"}
              aria-label={`查看大图：${activeMediaLabel}`}
              aria-disabled={imageStatus === "loading" || undefined}
              onClick={() => {
                if (swipe.consumeSuppressedClick()) return;
                if (imageStatus === "loaded") setLightboxOpen(true);
              }}
            >
              <img
                ref={stageImgRef}
                key={stageImageKey}
                src={activeMedia.url}
                alt={`${project.title}${activeMedia.cover ? " 封面" : " 项目图片"}`}
                draggable={false}
                className={clsx(
                  "block size-full select-none object-contain transition-opacity duration-150",
                  imageStatus === "loaded" ? "opacity-100" : "opacity-0",
                )}
                style={activeMedia.cover ? projectCoverStyle(project) : undefined}
                onLoad={() => setLoadState({ key: stageImageKey, status: "loaded" })}
                onError={() => setLoadState({ key: stageImageKey, status: "failed" })}
              />
            </button>
            {imageStatus === "loading" ? (
              <p className="pointer-events-none absolute inset-0 m-0 grid place-items-center p-5 text-center text-sm leading-relaxed text-muted">
                正在加载图片…
              </p>
            ) : null}
            {imageStatus === "failed" ? (
              <div
                className="absolute inset-0 z-[1] grid place-content-center place-items-center gap-2.5 bg-bg p-5 text-center text-sm text-muted"
                role="alert"
              >
                <p className="m-0">图片加载失败</p>
                <button
                  type="button"
                  data-swipe-ignore
                  className={DETAIL_SUBTLE_BTN_CLASS}
                  onClick={() => setRetryState({ url: activeMedia.url, count: imageRetry + 1 })}
                >
                  <RefreshCcw aria-hidden="true" />
                  重试
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 bg-[radial-gradient(ellipse_68%_60%_at_50%_35%,rgba(207,169,110,0.12),transparent_72%),linear-gradient(180deg,#161920_0%,#111318_100%)] px-7 py-6 text-center">
            <span
              className="grid size-13 place-items-center rounded-[14px] border border-accent-border bg-accent-soft text-accent [&_svg]:size-6"
              aria-hidden="true"
            >
              <ProjectTypeIcon type={project.projectType} />
            </span>
            {project.projectType ? (
              <span className="inline-flex items-center rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 text-xs tracking-wide text-accent-strong">
                {project.projectType}
              </span>
            ) : null}
            <p className="m-0 line-clamp-2 max-w-[84%] font-serif text-md font-semibold leading-snug text-ink">
              {project.title}
            </p>
            <span className="text-xs text-dim">暂无封面或预览图</span>
          </div>
        )}
        {mediaItems.length > 1 ? (
          <>
            <button
              className={`${MEDIA_NAV_CLASS} left-3`}
              type="button"
              data-swipe-ignore
              aria-label="上一张图片"
              onClick={() => changeMedia(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <button
              className={`${MEDIA_NAV_CLASS} right-3`}
              type="button"
              data-swipe-ignore
              aria-label="下一张图片"
              onClick={() => changeMedia(1)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>
      {mediaItems.length > 1 ? (
        <fieldset className="m-0 flex min-w-0 gap-2 overflow-x-auto border-0 p-0" aria-label="项目图片">
          {mediaItems.map((item, index) => (
            <button
              className={clsx(
                "grid h-12.5 w-18 flex-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md border bg-bg p-0",
                index === selectedMedia ? "border-accent ring-1 ring-accent" : "border-border",
              )}
              key={`${item.slot}-${item.url}`}
              type="button"
              aria-label={`${item.cover ? "封面" : `项目图片 ${item.slot + 1}`} 查看`}
              aria-pressed={index === selectedMedia}
              onClick={() => setSelectedMedia(index)}
            >
              {failedThumbs[item.url] ? (
                <span className="text-xs text-muted">图片</span>
              ) : (
                <img
                  src={item.url}
                  alt=""
                  draggable={false}
                  className="size-full object-cover"
                  style={item.cover ? projectCoverStyle(project) : undefined}
                  onError={() => setFailedThumbs((current) => ({ ...current, [item.url]: true }))}
                />
              )}
            </button>
          ))}
        </fieldset>
      ) : null}
      <ImageLightbox
        open={lightboxOpen}
        items={lightboxItems}
        index={selectedMedia}
        onIndexChange={setSelectedMedia}
        onOpenChange={setLightboxOpen}
        onCloseAutoFocus={(event) => {
          const target =
            triggerRef.current?.isConnected && !triggerRef.current.disabled
              ? triggerRef.current
              : stageRef.current?.querySelector<HTMLElement>("button:not(:disabled)");
          if (!target) return;
          event.preventDefault();
          target.focus({ preventScroll: true });
        }}
      />
    </section>
  );
}
