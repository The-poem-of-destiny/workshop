import { ArrowLeft, FolderOpen, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { type AuthorProfileResponse, api, type CollectionSummary } from "../../api";
import { Avatar } from "../../components/ui/avatar";
import type { CatalogueQuery } from "./catalogueQuery";

type Metadata = {
  authorProfile?: AuthorProfileResponse;
  collectionDetail?: CollectionSummary;
  unavailable?: string;
};

// The share URL only carries an ID. Resolve it once for both the banner and
// the active filter, and never reuse metadata from another author or series.
export function useCatalogueScope({ author, collection }: Pick<CatalogueQuery, "author" | "collection">) {
  const [metadata, setMetadata] = useState<Metadata>({});
  const authorId = author?.id;
  const collectionId = collection?.id;
  useEffect(() => {
    let active = true;
    setMetadata({});
    const read = collectionId
      ? api.collection(collectionId).then((collectionDetail) => ({ collectionDetail }))
      : authorId
        ? api.authorProfile(authorId).then((authorProfile) => ({ authorProfile }))
        : null;
    read?.then(
      (result) => {
        if (active) setMetadata(result);
      },
      () => {
        if (active) setMetadata({ unavailable: collectionId ?? authorId });
      },
    );
    return () => {
      active = false;
    };
  }, [authorId, collectionId]);

  const authorProfile = metadata.authorProfile?.author.id === authorId ? metadata.authorProfile : undefined;
  const collectionDetail = metadata.collectionDetail?.id === collectionId ? metadata.collectionDetail : undefined;
  return {
    author: authorProfile?.author ?? author,
    collection: collectionDetail ?? collection,
    authorProfile,
    collectionDetail,
    unavailable:
      metadata.unavailable && metadata.unavailable === (collectionId ?? authorId)
        ? collectionId
          ? "合集暂时不可用"
          : "作者信息暂时不可用"
        : undefined,
  };
}

export function CollectionAuthorBanner({
  author,
  collection,
  authorProfile,
  collectionDetail,
  unavailable,
  total,
  onSelectAuthor,
  onSelectCollection,
  onClearScope,
}: Metadata & {
  author: CatalogueQuery["author"];
  collection: CatalogueQuery["collection"];
  total: number | null;
  onSelectAuthor: (author: { id: string; name: string }) => void;
  onSelectCollection: (collection: { id: string; title: string }) => void;
  onClearScope: () => void;
}) {
  const bannerClass =
    "mb-4.5 rounded-xl border border-accent/28 bg-[linear-gradient(135deg,rgba(200,174,130,0.1),rgba(29,32,39,0.92)_55%)] px-5 py-4.5 shadow-[0_12px_30px_rgba(0,0,0,0.22)] max-sm:p-3.5";
  const backBtnClass =
    "inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.75 text-sm text-ink hover:border-accent hover:bg-accent-soft max-sm:self-start [&_svg]:size-3.75";

  if (collection) {
    const title = unavailable ?? (collection.title || "正在读取合集…");
    const description = collectionDetail?.description?.trim() ?? "";
    const owner = collectionDetail?.author ?? null;
    const collectionCount = unavailable ? null : (collectionDetail?.projectCount ?? total);
    return (
      <section className={bannerClass} aria-label="作品合集展示">
        <div className="flex flex-wrap items-start justify-between gap-3.5 max-sm:flex-col max-sm:items-stretch max-sm:gap-2.5">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <span
              className="grid size-12 flex-none place-items-center overflow-hidden rounded-xl border border-accent/35 bg-surface-raised text-accent-strong"
              aria-hidden="true"
            >
              <FolderOpen />
            </span>
            <div>
              <p className="mb-0.5 mt-0 text-compact text-accent">作品合集</p>
              <h2 className="m-0 text-heading leading-tight">{title}</h2>
              {description ? (
                <p className="mb-0 mt-2 max-w-[78ch] whitespace-pre-line text-base leading-[1.62] text-[#dfddd6]">
                  {description}
                </p>
              ) : null}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-compact text-dim">
                {owner ? (
                  <button
                    type="button"
                    className="border-0 bg-transparent p-0 text-accent-strong underline underline-offset-3"
                    onClick={() => onSelectAuthor(owner)}
                  >
                    作者：{owner.name}（查看作者全部作品）
                  </button>
                ) : null}
                <span>
                  {collectionCount !== null
                    ? `合集公开作品 ${collectionCount} 个 · 可继续使用分类与标签筛选`
                    : "可继续使用分类与标签筛选"}
                </span>
              </div>
            </div>
          </div>
          <button type="button" className={backBtnClass} onClick={onClearScope}>
            <ArrowLeft aria-hidden="true" />
            返回全部作品
          </button>
        </div>
      </section>
    );
  }

  if (author) {
    const displayAuthor = authorProfile?.author ?? { id: author.id, name: author.name, avatarUrl: null };
    const collections = authorProfile?.collections ?? [];
    const authorCount = unavailable ? null : (authorProfile?.projectCount ?? total);
    return (
      <section className={bannerClass} aria-label="作者作品展示">
        <div className="flex flex-wrap items-start justify-between gap-3.5 max-sm:flex-col max-sm:items-stretch max-sm:gap-2.5">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <span
              className="grid size-12 flex-none place-items-center overflow-hidden rounded-full border border-accent/35 bg-surface-raised text-accent-strong"
              aria-hidden="true"
            >
              <Avatar src={displayAuthor.avatarUrl} className="size-full object-cover">
                <UserRound />
              </Avatar>
            </span>
            <div>
              <p className="mb-0.5 mt-0 text-compact text-accent">创作者作品集</p>
              <h2 className="m-0 text-heading leading-tight">
                {unavailable ?? (displayAuthor.name || "正在读取作者…")}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-compact text-dim">
                {authorCount !== null ? <span>共 {authorCount} 个公开发布作品</span> : null}
                <span>可叠加使用分类、标签与搜索筛选该作者的作品</span>
              </div>
            </div>
          </div>
          <button type="button" className={backBtnClass} onClick={onClearScope}>
            <ArrowLeft aria-hidden="true" />
            返回全部作品
          </button>
        </div>
        {collections.length > 0 ? (
          <div className="mt-3.5 flex flex-col gap-2.5 border-t border-border pt-3.5">
            <span className="text-compact text-muted">作者的系列合集：</span>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] gap-2.5">
              {collections.map((item) => {
                const desc = item.description.trim();
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="flex flex-col items-start gap-1.25 rounded-lg border border-accent/28 bg-accent/8 px-3 py-2.5 text-left text-ink transition-colors hover:border-accent/52 hover:bg-accent/16"
                    onClick={() => onSelectCollection({ id: item.id, title: item.title })}
                  >
                    <span className="flex w-full min-w-0 items-center gap-1.5 text-sm font-medium text-accent-strong">
                      <FolderOpen className="size-3.5 flex-none" aria-hidden="true" />
                      <span className="min-w-0 truncate">{item.title}</span>
                      <small className="ml-auto flex-none rounded-full bg-black/28 px-1.5 py-px text-xs tabular-nums">
                        {item.projectCount}
                      </small>
                    </span>
                    {desc ? (
                      <span className="line-clamp-2 text-compact leading-[1.48] text-muted [overflow-wrap:anywhere]">
                        {desc}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  return null;
}
