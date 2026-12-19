import { clsx } from "clsx";
import { Bookmark, BookOpen, Code2, Compass, Download, ThumbsUp } from "lucide-react";
import { type Ref, useEffect, useMemo, useState } from "react";
import { type AuthorProject, api } from "../../api";
import { Badge, projectTypeBadgeClass } from "../../components/ui/badge";
import { DraftRowActions } from "./authoring/DraftRowActions";
import { contentKindBadgeClass } from "./detailStyles";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";

export type Progress = "review" | "approved" | "rejected" | "draft" | "withdrawn" | "superseded";
export type Visibility = "public" | "hidden";

export const PROGRESS_LABELS: Record<Progress, string> = {
  draft: "草稿",
  review: "审核中",
  approved: "已通过",
  rejected: "已退回",
  withdrawn: "已撤回",
  superseded: "已被取代",
};

const STATUS_PILL_CLASSES: Record<Progress | Visibility | "archived", string> = {
  public: "bg-emerald-400/15 text-[#b7dfa8]",
  approved: "bg-teal-400/15 text-[#96ddd6]",
  review: "bg-warning/15 text-warning",
  rejected: "bg-danger/15 text-danger",
  draft: "bg-surface-hover text-muted",
  withdrawn: "bg-surface-hover text-muted",
  superseded: "bg-surface-hover text-muted",
  hidden: "bg-slate-400/15 text-slate-300",
  archived: "bg-accent/15 text-accent-strong",
};

export function projectState({ project, latestSubmission: submission, workingVersionId }: AuthorProject) {
  const status = submission?.status;
  const review: Progress | null =
    status === "checking" || status === "pending"
      ? "review"
      : status === "superseded" && submission?.withdrawnAt
        ? "withdrawn"
        : (status ?? null);
  const draft = Boolean(
    workingVersionId &&
      !project.archivedAt &&
      workingVersionId !== project.publishedVersionId &&
      workingVersionId !== submission?.versionId,
  );
  const visibility: Visibility = project.publishedVersionId && project.visibility === "public" ? "public" : "hidden";
  const progress: Progress[] = [];
  if (draft) progress.push("draft");
  if (review) progress.push(review);
  return { progress, draft, visibility };
}

export function ProjectBadges({ entry }: { entry: AuthorProject }) {
  const { progress, draft, visibility } = projectState(entry);
  const previousPublic = visibility === "public" && entry.project.publishedVersionId !== entry.workingVersionId;
  const pillBase = "flex-none rounded-full px-2 py-0.5 text-xs font-medium";
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      {progress.map((key) => (
        <span key={key} className={`${pillBase} ${STATUS_PILL_CLASSES[key]}`}>
          {draft && key !== "draft" ? "上次" : ""}
          {PROGRESS_LABELS[key]}
        </span>
      ))}
      <span className={`${pillBase} ${STATUS_PILL_CLASSES[visibility]}`}>
        {visibility === "hidden" ? "未公开" : previousPublic ? "旧版公开" : "公开展示"}
      </span>
      {entry.project.archivedAt ? <span className={`${pillBase} ${STATUS_PILL_CLASSES.archived}`}>已归档</span> : null}
    </span>
  );
}

export function usePrivateCoverUrls(items: readonly AuthorProject[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = useMemo(
    () =>
      items
        .map(({ project }) => project.coverUrl)
        .filter(Boolean)
        .join("\n"),
    [items],
  );

  useEffect(() => {
    let active = true;
    const created: string[] = [];
    if (!key) {
      setUrls({});
      return;
    }
    void Promise.all(
      key.split("\n").map(async (source) => {
        try {
          const blob = await api.authorCover(source);
          const objectUrl = URL.createObjectURL(blob);
          created.push(objectUrl);
          return [source, objectUrl] as const;
        } catch {
          return null;
        }
      }),
    ).then((pairs) => {
      if (!active) {
        for (const url of created) URL.revokeObjectURL(url);
        return;
      }
      const next: Record<string, string> = {};
      for (const pair of pairs) {
        if (pair) next[pair[0]] = pair[1];
      }
      setUrls(next);
    });
    return () => {
      active = false;
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [key]);

  return urls;
}

export function AuthorProjectRow({
  item,
  cover,
  coverUrl,
  rowRef,
  selected,
  onCoverError,
  onRemoved,
  onRefreshed,
}: {
  item: AuthorProject;
  cover: { uploading: boolean; status: string | null; activate: () => void };
  coverUrl: string | null | undefined;
  rowRef?: Ref<HTMLButtonElement>;
  selected: boolean;
  onCoverError: () => void;
  onRemoved: (id: string, receipt: "deleted" | "absent") => void;
  onRefreshed: (entry: AuthorProject) => void;
}) {
  const p = item.project;
  return (
    <div className={item.canDeleteUnsubmittedDraft ? "grid grid-cols-[minmax(0,1fr)_auto] gap-2" : undefined}>
      <button
        ref={rowRef}
        type="button"
        className={clsx(
          "workspace-project-row grid w-full min-w-0 grid-cols-[96px_minmax(0,1fr)_auto] items-center justify-between gap-x-4 gap-y-3.5 rounded-lg border px-4 py-3.5 text-left transition-colors hover:border-border-strong hover:bg-surface-raised max-[900px]:grid-cols-[84px_minmax(0,1fr)] max-[900px]:gap-x-3 max-[900px]:gap-y-2",
          selected ? "selected border-accent-border bg-surface-raised" : "border-border bg-surface",
        )}
        aria-disabled={cover.uploading || undefined}
        onClick={cover.activate}
      >
        <span
          className="grid aspect-video w-24 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md border border-border bg-surface-muted text-dim max-[900px]:row-span-2 max-[900px]:w-21"
          aria-hidden="true"
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
              onError={onCoverError}
              style={projectCoverStyle(p)}
            />
          ) : (
            <BookOpen className="size-4.5 opacity-55" />
          )}
        </span>
        <span className="grid min-w-0 flex-auto gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <strong className="block truncate text-compact text-ink">{p.title}</strong>
            <ProjectBadges entry={item} />
            {cover.status ? <small className="block text-xs text-muted">{cover.status}</small> : null}
          </span>
          <small className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
            <span className={projectTypeBadgeClass(p.projectType)} data-type={p.projectType}>
              {p.projectType}
            </span>
            {p.includedTypes.map((type) => (
              <Badge key={type} tone="muted">
                {type}
              </Badge>
            ))}
            {p.versionLabel ? (
              <span className="text-xs tabular-nums text-dim [overflow-wrap:anywhere]">
                v{p.versionLabel.replace(/^v/i, "")}
              </span>
            ) : null}
            {p.updatedAt ? <span className="whitespace-nowrap">更新 {projectDate(p.updatedAt).full}</span> : null}
          </small>
        </span>
        <span
          className="flex flex-col items-end gap-1.5 text-compact tabular-nums text-muted max-[900px]:col-start-2 max-[900px]:flex-row max-[900px]:flex-wrap max-[900px]:items-center max-[900px]:justify-start max-[900px]:gap-x-2.5 max-[900px]:gap-y-1"
          aria-hidden="true"
        >
          <span className="flex flex-wrap items-center justify-end gap-1.5 whitespace-nowrap text-dim">
            <span className={contentKindBadgeClass("worldbook")} data-kind="worldbook">
              <BookOpen />
              世界书 {p.entries.worldbook}
            </span>
            {p.entries.regex > 0 ? (
              <span className={contentKindBadgeClass("regex")} data-kind="regex">
                <Code2 />
                正则 {p.entries.regex}
              </span>
            ) : null}
            {p.entries.start > 0 ? (
              <span className={contentKindBadgeClass("start")} data-kind="start">
                <Compass />
                开局 {p.entries.start}
              </span>
            ) : null}
          </span>
          {p.publishedVersionId ? (
            <span className="inline-flex items-center gap-2.5 [&_svg]:size-3 [&_svg]:opacity-80">
              <span className="inline-flex items-center gap-1">
                <Download />
                {p.counts.downloads}
              </span>
              <span className="inline-flex items-center gap-1">
                <ThumbsUp />
                {p.counts.likes}
              </span>
              <span className="inline-flex items-center gap-1">
                <Bookmark />
                {p.counts.subscriptions}
              </span>
            </span>
          ) : null}
        </span>
      </button>
      {item.canDeleteUnsubmittedDraft ? (
        <DraftRowActions
          entry={item}
          disabled={Boolean(cover.status)}
          onRemoved={onRemoved}
          onRefreshed={onRefreshed}
        />
      ) : null}
    </div>
  );
}
