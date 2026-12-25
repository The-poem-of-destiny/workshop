import {
  MAX_SELECTED_TAGS,
  orderedPresetTagGroups,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  type PresetTagGroup,
  presetTagGroup,
} from "@workshop/domain";
import { clsx } from "clsx";
import { PanelLeftClose, X } from "lucide-react";
import { type Dispatch, type RefObject, type SetStateAction, useState } from "react";

import { useHorizontalSwipe } from "../components/ui/use-horizontal-swipe";
import type { CatalogueState } from "../features/catalogue/useCatalogue";
import { ProjectTypeIcon } from "../features/projects/projectTypeIcons";
import type { WorkshopView } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";
import { WorkshopRouteLinks } from "./WorkshopRouteLinks";

const TYPE_CHIP_HUE: Record<string, string> = {
  角色: "[--chip-hue:#e0b35a]",
  世界与事件: "[--chip-hue:#eb8fb9]",
  系统核心: "[--chip-hue:#b59cf7]",
  玩法机制: "[--chip-hue:#64bbf8]",
  美化与优化: "[--chip-hue:#50cfa9]",
  开局设定: "[--chip-hue:#f09e65]",
};

const TAG_TONE_HUES = [
  "[--tag-hue:#6cd4b4]",
  "[--tag-hue:#b49ef2]",
  "[--tag-hue:#e8be6b]",
  "[--tag-hue:#76bdf0]",
  "[--tag-hue:#b5d977]",
  "[--tag-hue:#eb9486]",
] as const;

// Without color-mix, generated fallback colors can use the same hue for text and fill.
const CHIP_CONTRAST =
  "not-supports-[color:color-mix(in_srgb,red,blue)]:aria-[pressed=false]:bg-[#ffffff09]! not-supports-[color:color-mix(in_srgb,red,blue)]:aria-[pressed=false]:text-[#e6eaf2]!";

const TAG_PILL_BTN = clsx(
  CHIP_CONTRAST,
  "rounded-md border border-[color-mix(in_srgb,var(--tag-hue)_34%,rgba(255,255,255,0.14))] bg-[color-mix(in_srgb,var(--tag-hue)_9%,rgba(255,255,255,0.035))] px-2.25 py-1 text-xs text-[color-mix(in_srgb,var(--tag-hue)_24%,#e6eaf2)] transition-colors hover:enabled:border-[color-mix(in_srgb,var(--tag-hue)_62%,transparent)] hover:enabled:bg-[color-mix(in_srgb,var(--tag-hue)_15%,transparent)] hover:enabled:text-[#f6f4ee] aria-pressed:border-transparent aria-pressed:bg-[var(--tag-hue)] aria-pressed:font-semibold aria-pressed:text-[#12141a] aria-pressed:hover:enabled:bg-[color-mix(in_srgb,var(--tag-hue)_90%,#fff)]",
);

function filterChipClass(active: boolean, hueClass = "[--chip-hue:#cfa96e]"): string {
  return clsx(
    hueClass,
    CHIP_CONTRAST,
    "inline-flex min-h-8.5 w-full min-w-0 items-center justify-start gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1.25 text-compact transition-colors max-sm:min-h-9.5",
    active
      ? "border-transparent bg-[var(--chip-hue)] font-semibold text-[#12141a] hover:bg-[color-mix(in_srgb,var(--chip-hue)_90%,#fff)]"
      : "border-[color-mix(in_srgb,var(--chip-hue)_34%,rgba(255,255,255,0.14))] bg-[color-mix(in_srgb,var(--chip-hue)_8%,rgba(255,255,255,0.035))] text-[color-mix(in_srgb,var(--chip-hue)_22%,#e6eaf2)] hover:border-[color-mix(in_srgb,var(--chip-hue)_62%,transparent)] hover:bg-[color-mix(in_srgb,var(--chip-hue)_13%,transparent)] hover:text-[#f6f4ee]",
  );
}

export function WorkshopSidebar({
  sidebarOpen,
  isMobile,
  collapsedDesktop = false,
  onCollapseDesktop,
  me,
  reviewer,
  drawerClose,
  setSidebarOpen,
  drawerToggle,
  view,
  projectTypes,
  setView,
  setProjectTypes,
  includeContained,
  setIncludeContained,
  installedAvailable,
  installedUpdateCount,
  subscriptionUpdateCount,
  tags,
  tagLimitMessage,
  author,
  collection,
  hasFilters,
  clearFilters,
  addTags,
  toggleTag,
  removeTag,
  pageTags,
  setAuthor,
  setCollection,
  total,
  listLoading,
}: {
  sidebarOpen: boolean;
  isMobile: boolean;
  collapsedDesktop?: boolean;
  onCollapseDesktop: () => void;
  me: ReturnType<typeof useWorkshopSession>["me"];
  reviewer: boolean;
  drawerClose: RefObject<HTMLButtonElement | null>;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  drawerToggle: RefObject<HTMLButtonElement | null>;
  view: WorkshopView;
  projectTypes: CatalogueState["projectTypes"];
  setView: (view: WorkshopView) => Promise<boolean>;
  setProjectTypes: CatalogueState["setProjectTypes"];
  includeContained: CatalogueState["includeContained"];
  setIncludeContained: CatalogueState["setIncludeContained"];
  installedAvailable: boolean;
  installedUpdateCount: number | null;
  subscriptionUpdateCount: number;
  tags: CatalogueState["tags"];
  tagLimitMessage: CatalogueState["tagLimitMessage"];
  author: CatalogueState["author"];
  collection: CatalogueState["collection"];
  hasFilters: CatalogueState["hasFilters"];
  clearFilters: CatalogueState["clearFilters"];
  addTags: CatalogueState["addTags"];
  toggleTag: CatalogueState["toggleTag"];
  removeTag: CatalogueState["removeTag"];
  pageTags: CatalogueState["pageTags"];
  setAuthor: CatalogueState["setAuthor"];
  setCollection: CatalogueState["setCollection"];
  total?: CatalogueState["total"];
  listLoading?: CatalogueState["listLoading"];
}) {
  const [tagDraft, setTagDraft] = useState("");
  const groups = orderedPresetTagGroups(projectTypes);
  const selectedTypeSet = new Set(projectTypes);
  const dedicatedGroups = groups.filter(
    (group) =>
      group.projectTypes.length > 0 &&
      (group.projectTypes.some((type) => selectedTypeSet.has(type)) || group.tags.some((tag) => tags.includes(tag))),
  );
  const generalGroups = groups.filter((group) => group.projectTypes.length === 0);
  const atTagLimit = tags.length >= MAX_SELECTED_TAGS;

  function closeMobileDrawer(): void {
    setSidebarOpen(false);
    drawerToggle.current?.focus();
  }

  const drawerSwipe = useHorizontalSwipe({
    enabled: isMobile && sidebarOpen,
    onPrev: () => {},
    onNext: closeMobileDrawer,
    maxOffset: 260,
  });
  const drawerDragX = drawerSwipe.dragging && drawerSwipe.dragOffset < 0 ? drawerSwipe.dragOffset : 0;
  const mobileConfirmLabel =
    view === "browse"
      ? listLoading
        ? "正在筛选…"
        : hasFilters
          ? typeof total === "number"
            ? `查看结果（${total}）`
            : "查看结果"
          : typeof total === "number"
            ? `查看全部作品（${total}）`
            : "完成"
      : "完成";

  function renderPresetGroup(group: PresetTagGroup) {
    const selectedCount = group.tags.filter((value) => tags.includes(value)).length;
    const toneIndex = Math.max(
      0,
      PRESET_TAG_GROUPS.findIndex((candidate) => candidate.name === group.name),
    );
    const hasActive = selectedCount > 0;
    return (
      <details
        key={group.name}
        data-tone={toneIndex % 6}
        className={clsx("group/tag border-t border-border", TAG_TONE_HUES[toneIndex % 6])}
        open={hasActive}
      >
        <summary
          className={clsx(
            "flex cursor-pointer list-none items-center justify-between gap-2 px-0.5 py-1.75 text-compact focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden before:size-1.5 before:flex-none before:rounded-full before:bg-[var(--tag-hue)] before:opacity-88 before:content-[''] after:text-compact after:text-[#a6aec0] after:content-['+'] group-open/tag:after:content-['−']",
            hasActive ? "font-medium text-accent-strong" : "text-[#d8dce6]",
          )}
        >
          {group.name}
          <span
            className={clsx(
              "ml-auto text-xs",
              hasActive ? "rounded-full bg-accent/16 px-1.5 py-px text-accent-strong" : "text-[#a6aec0]",
            )}
          >
            {hasActive ? `已选 ${selectedCount}` : group.tags.length}
          </span>
        </summary>
        <fieldset
          className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 pt-0.5 pb-2.5 px-0"
          aria-label={`${group.name}标签`}
        >
          {group.tags.map((value) => (
            <button
              type="button"
              key={value}
              className={TAG_PILL_BTN}
              aria-pressed={tags.includes(value)}
              disabled={atTagLimit && !tags.includes(value)}
              onClick={() => {
                void setView("browse").then((moved) => {
                  if (moved) toggleTag(value);
                });
              }}
            >
              {value}
            </button>
          ))}
        </fieldset>
      </details>
    );
  }

  function commitTagDraft(): void {
    const draft = tagDraft.trim();
    if (!draft) return;
    void setView("browse").then((moved) => {
      if (!moved) return;
      addTags(draft.split(/[,，\n]+/));
      setTagDraft("");
    });
  }

  return (
    <div
      id="workshop-sidebar"
      style={drawerDragX < 0 ? { transform: `translate3d(${drawerDragX}px, 0, 0)` } : undefined}
      className={clsx(
        "sidebar fixed inset-y-0 left-0 z-60 isolate flex w-[min(86vw,320px)] flex-col overflow-hidden border-r border-border-strong bg-surface-muted touch-pan-y",
        !drawerSwipe.dragging && "transition-[translate,transform] duration-180 ease-out",
        sidebarOpen ? "visible translate-x-0" : "invisible -translate-x-full",
        collapsedDesktop
          ? "lg:hidden"
          : "lg:visible lg:sticky lg:inset-auto lg:top-header-height lg:z-1 lg:h-[calc(100dvh_-_var(--header-height))] lg:w-auto lg:max-w-none lg:translate-x-0 lg:border-r-border",
      )}
      {...(isMobile ? drawerSwipe.handlers : {})}
      {...(isMobile
        ? { role: "dialog", "aria-modal": sidebarOpen, "aria-label": "工坊导航与筛选" }
        : { role: "complementary", "aria-label": "工坊导航与筛选" })}
      inert={isMobile && !sidebarOpen}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4.5 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-4 pb-5 [scrollbar-color:rgba(255,255,255,0.16)_transparent] [scrollbar-width:thin] lg:pt-4.5 lg:pb-7">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <span className="m-0 block text-compact font-medium text-[#b4bccb]">导航与筛选</span>
          <button
            ref={drawerClose}
            type="button"
            data-swipe-ignore
            className="grid size-7 place-items-center rounded-md border border-border-strong bg-transparent text-[#c2c8d4] hover:bg-white/5 hover:text-ink max-sm:size-10"
            aria-label="关闭导航与筛选"
            onClick={closeMobileDrawer}
          >
            <X className="size-3.75" aria-hidden="true" />
          </button>
        </div>
        <div className="hidden items-center justify-between gap-2 lg:flex">
          <span className="m-0 block text-compact font-medium text-[#b4bccb]">浏览与筛选</span>
          <button
            type="button"
            className="grid size-7 place-items-center rounded-md border border-border-strong bg-transparent text-[#c2c8d4] hover:bg-white/5 hover:text-ink"
            aria-label="收起筛选栏"
            title="收起侧栏"
            onClick={onCollapseDesktop}
          >
            <PanelLeftClose className="size-3.75" aria-hidden="true" />
          </button>
        </div>
        <nav className="grid gap-0.5" aria-label="浏览范围">
          <WorkshopRouteLinks
            placement={isMobile ? "mobileSidebar" : "desktopSidebar"}
            view={view}
            signedIn={Boolean(me)}
            reviewer={reviewer}
            installedAvailable={installedAvailable}
            installedUpdateCount={installedUpdateCount}
            subscriptionUpdateCount={subscriptionUpdateCount}
            hasFilters={hasFilters}
            onNavigate={(target) => {
              void setView(target).then((moved) => {
                if (!moved) return;
                if (target === "browse") {
                  clearFilters();
                  setTagDraft("");
                }
                setSidebarOpen(false);
              });
            }}
          />
        </nav>
        <section className="grid min-w-0 gap-4 border-t border-border pt-4" aria-labelledby="sidebar-filter-title">
          <div className="flex items-center justify-between gap-2">
            <span id="sidebar-filter-title" className="m-0 block text-compact font-medium text-[#b4bccb]">
              目录筛选
            </span>
            {hasFilters ? (
              <button
                type="button"
                className="border-0 bg-transparent px-1 py-0.5 text-compact text-accent hover:text-accent-strong hover:underline"
                onClick={() => {
                  clearFilters();
                  setTagDraft("");
                }}
              >
                重置
              </button>
            ) : null}
          </div>
          <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
            <legend className="mb-1.5 p-0 text-sm font-medium text-[#d4d8e2]">主要分类</legend>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                className={clsx(filterChipClass(projectTypes.length === 0), "col-span-full")}
                aria-pressed={projectTypes.length === 0}
                onClick={() => {
                  void setView("browse").then((moved) => {
                    if (moved) setProjectTypes([]);
                  });
                }}
              >
                全部分类
              </button>
              {PROJECT_TYPES.map((value) => (
                <button
                  key={value}
                  type="button"
                  data-type={value}
                  className={filterChipClass(projectTypes.includes(value), TYPE_CHIP_HUE[value])}
                  aria-pressed={projectTypes.includes(value)}
                  onClick={() => {
                    void setView("browse").then((moved) => {
                      if (!moved) return;
                      if (includeContained) {
                        setProjectTypes(
                          projectTypes.includes(value)
                            ? projectTypes.filter((type) => type !== value)
                            : [...projectTypes, value],
                        );
                      } else {
                        setProjectTypes(projectTypes.length === 1 && projectTypes[0] === value ? [] : [value]);
                      }
                    });
                  }}
                >
                  <ProjectTypeIcon type={value} className="size-3 flex-none opacity-90" />
                  {value}
                </button>
              ))}
            </div>
            <label className="flex items-start gap-1.75 pt-1 text-compact text-[#d4d8e2]">
              <input
                type="checkbox"
                className="mt-0.75"
                checked={includeContained}
                onChange={(event) => {
                  const checked = event.target.checked;
                  void setView("browse").then((moved) => {
                    if (moved) setIncludeContained(checked);
                  });
                }}
              />
              多选主要分类
            </label>
          </fieldset>
          <div className="grid min-w-0 gap-2">
            <label className="text-sm font-medium text-[#d4d8e2]" htmlFor="sidebar-tag">
              标签
            </label>
            <div className="flex min-w-0 gap-1.5">
              <input
                id="sidebar-tag"
                data-swipe-ignore
                className="min-h-10 w-full min-w-0 flex-1 rounded border border-border-strong bg-bg px-2.25 py-1.5 text-sm pointer-coarse:text-base text-ink placeholder:text-[#9fa7ba] focus:border-[#bea47d] focus:shadow-[0_0_0_2px_rgba(190,164,125,0.22)] focus:outline-none"
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter" || event.key === "," || event.key === "，") {
                    event.preventDefault();
                    commitTagDraft();
                  }
                }}
                placeholder="输入标签后按 Enter"
                aria-describedby="sidebar-tag-status"
                autoComplete="off"
              />
              <button
                type="button"
                className="whitespace-nowrap rounded border border-border-strong bg-surface px-2.25 text-[#d4d8e2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                disabled={!tagDraft.trim()}
                onClick={commitTagDraft}
              >
                添加
              </button>
            </div>
            <p
              id="sidebar-tag-status"
              className="m-0 text-xs leading-normal text-[#a6aec0]"
              role="status"
              aria-live="polite"
            >
              {tagLimitMessage ??
                (tags.length > 0
                  ? `已选 ${tags.length} / ${MAX_SELECTED_TAGS} 个标签${atTagLimit ? "，请先移除再添加。" : ""}`
                  : "可多选标签组合筛选")}
            </p>
            {tags.length > 0 ? (
              <section className="flex flex-wrap gap-1.25" aria-label="已选筛选标签">
                {tags.map((value) => (
                  <button
                    type="button"
                    key={value}
                    className="inline-flex min-h-7.5 max-w-full items-center gap-1.25 rounded-md border border-accent/45 bg-accent/14 px-2.25 py-0.5 text-left text-compact font-medium text-[#e9d7b7] [overflow-wrap:anywhere] transition-colors hover:border-accent/72 hover:bg-accent/22 hover:text-[#f8eed9] max-sm:min-h-9.5"
                    aria-label={`移除筛选标签 ${value}`}
                    title={presetTagGroup(value) ? `预设 · ${presetTagGroup(value)}` : "自定义标签"}
                    onClick={() => removeTag(value)}
                  >
                    {value}
                    <X className="size-3 flex-none" aria-hidden="true" />
                  </button>
                ))}
              </section>
            ) : null}
            <div className="grid gap-2.5">
              {dedicatedGroups.length > 0 ? (
                <div className="grid gap-0.5">
                  <span className="my-0.5 block text-xs font-semibold tracking-wider text-[#adb5c7]">
                    {projectTypes.length === 1 ? `${projectTypes[0]} · 专用标签` : "当前分类专用"}
                  </span>
                  {dedicatedGroups.map((group) => renderPresetGroup(group))}
                </div>
              ) : null}
              <div className="grid gap-0.5">
                <span className="my-0.5 block text-xs font-semibold tracking-wider text-[#adb5c7]">通用标签</span>
                {generalGroups.map((group) => renderPresetGroup(group))}
              </div>
              {pageTags.length > 0 ? (
                <div className="grid gap-0.5">
                  <span className="my-0.5 block text-xs font-semibold tracking-wider text-[#adb5c7]">本页发现</span>
                  <details className="group/tag border-t border-border [--tag-hue:#cfa96e]">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-0.5 py-1.75 text-compact text-[#d8dce6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden before:size-1.5 before:flex-none before:rounded-full before:bg-[var(--tag-hue)] before:opacity-88 before:content-[''] after:text-compact after:text-[#a6aec0] after:content-['+'] group-open/tag:after:content-['−']">
                      本页常见<span className="ml-auto text-xs text-[#a6aec0]">{pageTags.length}</span>
                    </summary>
                    <fieldset
                      className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 pt-0.5 pb-2.5 px-0"
                      aria-label="本页常见标签"
                    >
                      {pageTags.map((value) => (
                        <button
                          type="button"
                          key={value}
                          className={TAG_PILL_BTN}
                          aria-pressed={tags.includes(value)}
                          disabled={atTagLimit && !tags.includes(value)}
                          onClick={() => {
                            void setView("browse").then((moved) => {
                              if (moved) toggleTag(value);
                            });
                          }}
                        >
                          {value}
                        </button>
                      ))}
                    </fieldset>
                  </details>
                </div>
              ) : null}
            </div>
          </div>
          {collection ? (
            <div className="grid gap-2">
              <span className="text-sm font-medium text-[#d4d8e2]">合集</span>
              <p className="sidebar-author m-0 flex min-h-9 items-center justify-between gap-2 rounded border border-accent/19 bg-accent/8 px-2 py-1 text-sm text-[#e0cba7]">
                <span>{collection.title}</span>
                <button
                  type="button"
                  className="border-0 bg-transparent text-compact text-muted hover:text-ink"
                  onClick={() => setCollection(null)}
                >
                  清除
                </button>
              </p>
            </div>
          ) : null}
          {author ? (
            <div className="grid gap-2">
              <span className="text-sm font-medium text-[#d4d8e2]">作者</span>
              <p className="sidebar-author m-0 flex min-h-9 items-center justify-between gap-2 rounded border border-accent/19 bg-accent/8 px-2 py-1 text-sm text-[#e0cba7]">
                <span>{author.name}</span>
                <button
                  type="button"
                  className="border-0 bg-transparent text-compact text-muted hover:text-ink"
                  onClick={() => setAuthor(null)}
                >
                  清除
                </button>
              </p>
            </div>
          ) : null}
        </section>
      </div>
      <div
        data-swipe-ignore
        className="flex flex-none items-center gap-2 border-t border-border bg-surface-muted/95 px-4 pt-2.5 pb-[calc(10px_+_env(safe-area-inset-bottom,0px))] backdrop-blur-xs lg:hidden"
      >
        {hasFilters ? (
          <button
            type="button"
            className="min-h-10 flex-none rounded-md border border-border-strong bg-surface px-3.5 text-sm text-muted transition-colors hover:border-accent/45 hover:text-ink"
            onClick={() => {
              clearFilters();
              setTagDraft("");
            }}
          >
            重置
          </button>
        ) : null}
        <button
          type="button"
          className="min-h-10 flex-1 rounded-md border border-accent-strong bg-accent px-3.5 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-strong"
          onClick={closeMobileDrawer}
        >
          {mobileConfirmLabel}
        </button>
      </div>
    </div>
  );
}
