import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, RefreshCcw } from "lucide-react";
import { type Dispatch, type SetStateAction, useEffect, useMemo, useState } from "react";
import type { ProjectDetail, ProjectSummary } from "../../api";
import { DETAIL_SUBTLE_BTN_CLASS } from "./detailStyles";
import { projectCoverStyle } from "./projectCoverStyle";
import { ProjectTypeIcon } from "./projectTypeIcons";

type MediaItem = { slot: number; url: string; cover: boolean };

const MEDIA_NAV_CLASS =
  "absolute top-1/2 grid size-8.5 -translate-y-1/2 place-items-center rounded-full border border-border-strong bg-black/50 text-ink hover:bg-black/75 [&_svg]:size-4.5";

export function ProjectMedia({
  project,
  gallery,
  selectedMedia,
  setSelectedMedia,
}: {
  project: ProjectSummary;
  gallery: ProjectDetail["gallery"] | undefined;
  selectedMedia: number;
  setSelectedMedia: Dispatch<SetStateAction<number>>;
}) {
  const [imageStatus, setImageStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [imageRetry, setImageRetry] = useState(0);
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(() => new Set());
  const mediaItems = useMemo<MediaItem[]>(() => {
    const extras = (gallery ?? [])
      .filter((item) => item.url.trim())
      .sort((a, b) => a.slot - b.slot)
      .slice(0, 2)
      .map((item) => ({ slot: item.slot, url: item.url, cover: false }));
    return [...(project.coverUrl ? [{ slot: -1, url: project.coverUrl, cover: true }] : []), ...extras];
  }, [gallery, project.coverUrl]);
  const activeMedia = mediaItems[selectedMedia];
  useEffect(() => {
    if (selectedMedia >= mediaItems.length) setSelectedMedia(Math.max(0, mediaItems.length - 1));
  }, [mediaItems.length, selectedMedia, setSelectedMedia]);
  const activeMediaUrl = activeMedia?.url;
  useEffect(() => {
    setImageStatus(activeMediaUrl ? "loading" : "loaded");
    setImageRetry(0);
  }, [activeMediaUrl]);

  const changeMedia = (offset: number): void => {
    if (mediaItems.length < 2) return;
    setSelectedMedia((current) => (current + offset + mediaItems.length) % mediaItems.length);
  };
  return (
    <section className="col-start-1 row-start-1 flex min-w-0 flex-col gap-2.5" aria-label="项目封面与图片">
      <div className="media-stage relative grid aspect-video min-h-0 min-w-0 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-lg border border-border bg-bg">
        {activeMedia ? (
          <>
            <img
              key={`${activeMedia.url}-${imageRetry}`}
              src={activeMedia.url}
              alt={`${project.title}${activeMedia.cover ? " 封面" : " 项目图片"}`}
              className={clsx(
                "size-full object-contain transition-opacity duration-150",
                imageStatus === "loaded" ? "opacity-100" : "opacity-0",
              )}
              style={activeMedia.cover ? projectCoverStyle(project) : undefined}
              onLoad={() => setImageStatus("loaded")}
              onError={() => setImageStatus("failed")}
            />
            {imageStatus === "loading" ? (
              <p className="absolute inset-0 m-0 grid place-items-center p-5 text-center text-sm leading-relaxed text-muted">
                正在加载图片…
              </p>
            ) : null}
            {imageStatus === "failed" ? (
              <div
                className="absolute inset-0 grid place-content-center place-items-center gap-2.5 p-5 text-center text-sm text-muted"
                role="alert"
              >
                <p className="m-0">图片加载失败</p>
                <button
                  type="button"
                  className={DETAIL_SUBTLE_BTN_CLASS}
                  onClick={() => setImageRetry((value) => value + 1)}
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
              aria-label="上一张图片"
              onClick={() => changeMedia(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <button
              className={`${MEDIA_NAV_CLASS} right-3`}
              type="button"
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
              {failedThumbs.has(item.url) ? (
                <span className="text-xs text-muted">图片</span>
              ) : (
                <img
                  src={item.url}
                  alt=""
                  className="size-full object-cover"
                  style={item.cover ? projectCoverStyle(project) : undefined}
                  onError={() =>
                    setFailedThumbs((current) => {
                      const next = new Set(current);
                      next.add(item.url);
                      return next;
                    })
                  }
                />
              )}
            </button>
          ))}
        </fieldset>
      ) : null}
    </section>
  );
}
