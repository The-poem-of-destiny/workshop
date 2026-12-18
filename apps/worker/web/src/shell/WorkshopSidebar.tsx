import {
  MAX_SELECTED_TAGS,
  orderedPresetTagGroups,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  type PresetTagGroup,
  presetTagGroup,
} from "@workshop/domain";
import {
  BookOpen,
  CircleUserRound,
  Compass,
  FolderKanban,
  PanelLeftClose,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
  X,
} from "lucide-react";
import { type Dispatch, type RefObject, type SetStateAction, useState } from "react";

import type { CatalogueState } from "../features/catalogue/useCatalogue";
import { ProjectTypeIcon } from "../features/projects/projectTypeIcons";
import type { WorkshopView } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

export function WorkshopSidebar({
  sidebarOpen,
  isMobile,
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
}: {
  sidebarOpen: boolean;
  isMobile: boolean;
  onCollapseDesktop: () => void;
  me: ReturnType<typeof useWorkshopSession>["me"];
  reviewer: boolean;
  drawerClose: RefObject<HTMLButtonElement | null>;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  drawerToggle: RefObject<HTMLButtonElement | null>;
  view: WorkshopView;
  projectTypes: CatalogueState["projectTypes"];
  setView: (view: WorkshopView) => boolean;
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

  function renderPresetGroup(group: PresetTagGroup) {
    const selectedCount = group.tags.filter((value) => tags.includes(value)).length;
    const toneIndex = Math.max(
      0,
      PRESET_TAG_GROUPS.findIndex((candidate) => candidate.name === group.name),
    );
    return (
      <details
        key={group.name}
        data-tone={toneIndex % 6}
        className={`sidebar-tag-group${selectedCount > 0 ? " has-active" : ""}`}
        open={selectedCount > 0}
      >
        <summary>
          {group.name}
          <span>{selectedCount > 0 ? `已选 ${selectedCount}` : group.tags.length}</span>
        </summary>
        <fieldset className="sidebar-tags" aria-label={`${group.name}标签`}>
          {group.tags.map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={tags.includes(value)}
              disabled={atTagLimit && !tags.includes(value)}
              onClick={() => {
                if (setView("browse")) toggleTag(value);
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
    if (!tagDraft.trim() || !setView("browse")) return;
    addTags(tagDraft.split(/[,，\n]+/));
    setTagDraft("");
  }
  return (
    <div
      id="workshop-sidebar"
      className={`sidebar${sidebarOpen ? " open" : ""}`}
      {...(isMobile
        ? { role: "dialog", "aria-modal": sidebarOpen, "aria-label": "工坊导航与筛选" }
        : { role: "complementary", "aria-label": "工坊导航与筛选" })}
      inert={isMobile && !sidebarOpen}
    >
      <div className="sidebar-drawer-head">
        <span className="sidebar-section-label">导航与筛选</span>
        <button
          ref={drawerClose}
          type="button"
          className="sidebar-close"
          aria-label="关闭导航与筛选"
          onClick={() => {
            setSidebarOpen(false);
            drawerToggle.current?.focus();
          }}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="sidebar-desktop-head">
        <span className="sidebar-section-label">浏览与筛选</span>
        <button
          type="button"
          className="sidebar-collapse-btn"
          aria-label="收起筛选栏"
          title="收起侧栏"
          onClick={onCollapseDesktop}
        >
          <PanelLeftClose aria-hidden="true" />
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="浏览范围">
        <button
          type="button"
          className={view === "browse" && !hasFilters ? "active" : ""}
          onClick={() => {
            if (!setView("browse")) return;
            clearFilters();
            setTagDraft("");
            setSidebarOpen(false);
          }}
        >
          <Compass aria-hidden="true" />
          全部作品
        </button>
        <button
          type="button"
          className={view === "toolbox" ? "active" : ""}
          onClick={() => {
            if (!setView("toolbox")) return;
            setSidebarOpen(false);
          }}
        >
          <Wrench aria-hidden="true" />
          官方工具
        </button>
        {installedAvailable ? (
          <button
            type="button"
            className={view === "installed" ? "active" : ""}
            onClick={() => {
              if (!setView("installed")) return;
              setSidebarOpen(false);
            }}
          >
            <BookOpen aria-hidden="true" />
            已安装
            {installedUpdateCount !== null && installedUpdateCount > 0 ? (
              <>
                <span className="nav-badge" aria-hidden="true">
                  {installedUpdateCount}
                </span>
                <span className="sr-only">{installedUpdateCount} 个可更新</span>
              </>
            ) : null}
          </button>
        ) : null}
        {isMobile && me
          ? (
              [
                ["subs", CircleUserRound, "我的订阅", true],
                ["projects", FolderKanban, "我的项目", true],
                ["create", Plus, "创建项目", true],
                ["admin", ShieldCheck, "审核台", reviewer],
                ["tools", SlidersHorizontal, "管理", reviewer],
              ] as const
            ).map(([target, Icon, label, show]) =>
              show ? (
                <button
                  key={target}
                  type="button"
                  className={view === target ? "active" : ""}
                  onClick={() => {
                    if (setView(target)) setSidebarOpen(false);
                  }}
                >
                  <Icon aria-hidden="true" />
                  {label}
                  {target === "subs" && subscriptionUpdateCount > 0 ? (
                    <>
                      <span className="nav-badge" aria-hidden="true">
                        {subscriptionUpdateCount}
                      </span>
                      <span className="sr-only">{subscriptionUpdateCount} 个订阅有更新</span>
                    </>
                  ) : null}
                </button>
              ) : null,
            )
          : null}
      </nav>
      <section className="sidebar-filters" aria-labelledby="sidebar-filter-title">
        <div className="sidebar-filter-head">
          <span id="sidebar-filter-title" className="sidebar-section-label">
            目录筛选
          </span>
          {hasFilters ? (
            <button
              type="button"
              className="sidebar-reset"
              onClick={() => {
                clearFilters();
                setTagDraft("");
              }}
            >
              重置
            </button>
          ) : null}
        </div>
        <fieldset className="filter-group sidebar-primary-filter">
          <legend className="filter-group-label">主要分类</legend>
          <div className="filter-options">
            <button
              type="button"
              className={`filter-chip${projectTypes.length === 0 ? " active" : ""}`}
              aria-pressed={projectTypes.length === 0}
              onClick={() => {
                if (setView("browse")) setProjectTypes([]);
              }}
            >
              全部分类
            </button>
            {PROJECT_TYPES.map((value) => (
              <button
                key={value}
                type="button"
                data-type={value}
                className={`filter-chip${projectTypes.includes(value) ? " active" : ""}`}
                aria-pressed={projectTypes.includes(value)}
                onClick={() => {
                  if (!setView("browse")) return;
                  if (includeContained) {
                    setProjectTypes(
                      projectTypes.includes(value)
                        ? projectTypes.filter((type) => type !== value)
                        : [...projectTypes, value],
                    );
                  } else {
                    setProjectTypes(projectTypes.length === 1 && projectTypes[0] === value ? [] : [value]);
                  }
                }}
              >
                <ProjectTypeIcon type={value} className="size-3 flex-none opacity-90" />
                {value}
              </button>
            ))}
          </div>
          <label className="sidebar-contained-toggle">
            <input
              type="checkbox"
              checked={includeContained}
              onChange={(event) => {
                if (setView("browse")) setIncludeContained(event.target.checked);
              }}
            />
            多选主要分类
          </label>
        </fieldset>
        <div className="filter-group">
          <label className="filter-group-label" htmlFor="sidebar-tag">
            标签
          </label>
          <div className="sidebar-tag-input-row">
            <input
              id="sidebar-tag"
              className="sidebar-tag-input"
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
            <button type="button" className="sidebar-tag-add" disabled={!tagDraft.trim()} onClick={commitTagDraft}>
              添加
            </button>
          </div>
          <p id="sidebar-tag-status" className="sidebar-filter-hint" role="status" aria-live="polite">
            {tagLimitMessage ??
              (tags.length > 0
                ? `已选 ${tags.length} / ${MAX_SELECTED_TAGS} 个标签${atTagLimit ? "，请先移除再添加。" : ""}`
                : "可多选标签组合筛选")}
          </p>
          {tags.length > 0 ? (
            <section className="sidebar-selected-tags" aria-label="已选筛选标签">
              {tags.map((value) => (
                <button
                  type="button"
                  key={value}
                  className="filter-chip active"
                  aria-label={`移除筛选标签 ${value}`}
                  title={presetTagGroup(value) ? `预设 · ${presetTagGroup(value)}` : "自定义标签"}
                  onClick={() => removeTag(value)}
                >
                  {value}
                  <X aria-hidden="true" />
                </button>
              ))}
            </section>
          ) : null}
          <div className="sidebar-tag-groups">
            {dedicatedGroups.length > 0 ? (
              <div className="sidebar-tag-section">
                <span className="sidebar-tag-subhead">
                  {projectTypes.length === 1 ? `${projectTypes[0]} · 专用标签` : "当前分类专用"}
                </span>
                {dedicatedGroups.map((group) => renderPresetGroup(group))}
              </div>
            ) : null}
            <div className="sidebar-tag-section">
              <span className="sidebar-tag-subhead">通用标签</span>
              {generalGroups.map((group) => renderPresetGroup(group))}
            </div>
            {pageTags.length > 0 ? (
              <div className="sidebar-tag-section">
                <span className="sidebar-tag-subhead">本页发现</span>
                <details className="sidebar-tag-group">
                  <summary>
                    本页常见<span>{pageTags.length}</span>
                  </summary>
                  <fieldset className="sidebar-tags" aria-label="本页常见标签">
                    {pageTags.map((value) => (
                      <button
                        type="button"
                        key={value}
                        aria-pressed={tags.includes(value)}
                        disabled={atTagLimit && !tags.includes(value)}
                        onClick={() => {
                          if (setView("browse")) toggleTag(value);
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
          <div className="filter-group">
            <span className="filter-group-label">合集</span>
            <p className="sidebar-author sidebar-collection">
              <span>{collection.title}</span>
              <button type="button" onClick={() => setCollection(null)}>
                清除
              </button>
            </p>
          </div>
        ) : null}
        {author ? (
          <div className="filter-group">
            <span className="filter-group-label">作者</span>
            <p className="sidebar-author">
              <span>{author.name}</span>
              <button type="button" onClick={() => setAuthor(null)}>
                清除
              </button>
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
