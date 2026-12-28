import { clsx } from "clsx";
import { RefreshCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ProjectDetail, ProjectSummary } from "../../api";
import { ImageLightbox, type ImageLightboxItem, MediaNavArrows } from "../../components/ui/image-lightbox";
import { useHorizontalSwipe } from "../../components/ui/use-horizontal-swipe";
import { DETAIL_SUBTLE_BTN_CLASS } from "./detailStyles";
import { projectCoverStyle } from "./projectCoverStyle";
import { ProjectTypeIcon } from "./projectTypeIcons";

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

  const mediaItems = useMemo(() => {
    const items: (ImageLightboxItem & { cover: boolean })[] = [];
    function append(slot: number, url: string, cover: boolean) {
      const label = cover ? "封面" : `项目图片 ${slot + 1}`;
      items.push({ id: `${slot}-${url}`, url, cover, label, alt: `${project.title} ${label}` });
    }
    if (project.coverUrl) append(-1, project.coverUrl, true);
    for (const { slot, url } of (gallery ?? [])
      .filter((item) => item.url.trim())
      .sort((a, b) => a.slot - b.slot)
      .slice(0, 2))
      append(slot, url, false);
    return items;
  }, [gallery, project.coverUrl, project.title]);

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

  const activeMediaLabel = activeMedia?.label ?? "";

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
                "relative flex size-full min-h-0 min-w-0 items-center justify-center overflow-hidden border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-strong disabled:cursor-default",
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
                  "block size-full select-none transition-opacity duration-150",
                  activeMedia.cover ? "object-cover" : "object-contain",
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
          <MediaNavArrows
            className="size-8.5 border-border-strong bg-black/50 hover:bg-black/75 [&_svg]:size-4.5"
            onPrev={() => changeMedia(-1)}
            onNext={() => changeMedia(1)}
          />
        ) : null}
      </div>
      {mediaItems.length > 1 ? (
        <fieldset className="m-0 flex min-w-0 gap-2 overflow-x-auto border-0 p-0" aria-label="项目图片">
          {mediaItems.map((item, index) => (
            <button
              className={clsx(
                "grid h-12.5 w-22 flex-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md border bg-bg p-0",
                index === selectedMedia ? "border-accent ring-1 ring-accent" : "border-border",
              )}
              key={item.id}
              type="button"
              aria-label={`${item.label} 查看`}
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
        items={mediaItems}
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
