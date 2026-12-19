import { clsx } from "clsx";
import { Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type ProjectSummary } from "../../../api";
import { Input } from "../../../components/ui/input";

const RAW_PROJECT_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

function extractProjectIdFromUrl(text: string): string | null {
  try {
    const url = new URL(text);
    const param = url.searchParams.get("project") ?? url.searchParams.get("projectId");
    if (param && RAW_PROJECT_ID_RE.test(param.trim())) return param.trim();
    const pathMatch = /\/projects\/([A-Za-z0-9_-]{6,80})/.exec(url.pathname);
    if (pathMatch?.[1]) return pathMatch[1];
    const hashMatch = /(?:project|projectId)=([A-Za-z0-9_-]{6,80})/.exec(url.hash);
    if (hashMatch?.[1]) return hashMatch[1];
    return null;
  } catch {
    return null;
  }
}

function extractPastedProjectId(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return extractProjectIdFromUrl(text);
  return RAW_PROJECT_ID_RE.test(text) ? text : null;
}

function shortProjectId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 12)}…` : id;
}

export function ProjectTargetPicker({
  idPrefix,
  projectId,
  errorId,
  disabled,
  onSelect,
}: {
  idPrefix: string;
  projectId: string;
  errorId?: string;
  disabled: boolean;
  onSelect: (projectId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProjectSummary[] | null>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ProjectSummary | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    const trimmedId = projectId.trim();
    if (!trimmedId) {
      setSelected(null);
      return;
    }
    if (selected?.id === trimmedId) return;
    let active = true;
    void api
      .projectsByIds([trimmedId])
      .then((res) => {
        if (active) setSelected(res.items[0] ?? null);
      })
      .catch(() => {
        if (active) setSelected(null);
      });
    return () => {
      active = false;
    };
  }, [projectId, selected?.id]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed)) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void api
        .projects({ search: trimmed, limit: 8 })
        .then((res) => {
          if (active) setResults(res.items);
        })
        .catch(() => {
          if (active) setResults([]);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const directId = extractPastedProjectId(query);
  const showDropdown = !disabled && dropdownOpen && query.trim().length > 0;
  const listId = `${idPrefix}-project-options`;
  const options: { id: string; project: ProjectSummary | null }[] = (results ?? []).map((project) => ({
    id: project.id,
    project,
  }));
  if (directId && !options.some((option) => option.id === directId)) options.push({ id: directId, project: null });
  // A direct ID can move as search results arrive. Keep the same target active.
  const activeIndex = options.findIndex((option) => option.id === activeId);
  const activeOptionId = showDropdown && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined;

  useLayoutEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId]);

  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    (projectId.trim() ? clearButton.current : searchInput.current)?.focus();
  }, [projectId]);

  function closeDropdown(): void {
    setDropdownOpen(false);
    setActiveId(null);
  }

  function choose(id: string, project: ProjectSummary | null = null): void {
    restoreFocus.current = true;
    setSelected(project);
    onSelect(id);
    setQuery("");
    setResults([]);
    closeDropdown();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Escape" && showDropdown) {
      event.preventDefault();
      event.stopPropagation();
      closeDropdown();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!showDropdown) return;
      const option = options[activeIndex];
      if (option) choose(option.id, option.project);
      else if (directId) choose(directId);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setDropdownOpen(true);
      if (!options.length) return;
      const next =
        event.key === "ArrowDown"
          ? (activeIndex + 1) % options.length
          : activeIndex <= 0
            ? options.length - 1
            : activeIndex - 1;
      setActiveId(options[next]?.id ?? null);
    }
  }

  if (projectId.trim()) {
    return (
      <div className="relative grid gap-1.5">
        <span className="text-[13px] text-[var(--muted)]">已选站内作品</span>
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[7px] border border-[rgba(207,169,110,0.42)] bg-[rgba(207,169,110,0.08)] px-3 py-2">
          <div className="grid min-w-0 gap-1">
            <strong id={`${idPrefix}-selected-project`} className="text-sm font-semibold text-[var(--text)]">
              {selected ? selected.title : "站内作品"}
            </strong>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-[var(--muted)]">
              {selected ? (
                <>
                  <span className="rounded-full border border-[var(--border-strong)] px-1.5 py-px text-xs text-[var(--accent-strong)]">
                    {selected.projectType}
                  </span>
                  <span>作者：{selected.author.name}</span>
                </>
              ) : (
                <code title={projectId} className="rounded bg-white/[0.06] px-1.5 py-px text-xs text-[var(--dim)]">
                  {shortProjectId(projectId)}
                </code>
              )}
            </div>
          </div>
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-2.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
            disabled={disabled}
            aria-label="清除已选作品"
            aria-describedby={`${idPrefix}-selected-project`}
            ref={clearButton}
            onClick={() => choose("")}
          >
            <X className="size-3.5" aria-hidden="true" />
            更换
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative grid gap-1.5">
      <label
        htmlFor={`${idPrefix}-project-search`}
        className="flex flex-col gap-1.5 text-xs font-medium text-[var(--muted)]"
      >
        <span>站内作品</span>
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 size-4 text-[var(--dim)]" aria-hidden="true" />
          <Input
            id={`${idPrefix}-project-search`}
            ref={searchInput}
            role="combobox"
            className="pl-8"
            aria-invalid={Boolean(errorId)}
            aria-describedby={errorId}
            aria-autocomplete="list"
            aria-controls={showDropdown ? listId : undefined}
            aria-expanded={showDropdown}
            aria-activedescendant={activeOptionId}
            disabled={disabled}
            value={query}
            placeholder="搜索作品名称，或直接粘贴项目 ID / 链接…"
            autoComplete="off"
            onFocus={() => setDropdownOpen(true)}
            onClick={() => setDropdownOpen(true)}
            onBlur={closeDropdown}
            onChange={(event) => {
              const next = event.target.value;
              const isUrl = /^https?:\/\//i.test(next.trim());
              const extracted = isUrl ? extractProjectIdFromUrl(next.trim()) : null;
              if (extracted) {
                choose(extracted);
                return;
              }
              setQuery(next);
              setResults(next.trim() && !isUrl ? null : []);
              setActiveId(null);
              setDropdownOpen(true);
            }}
            onKeyDown={handleKeyDown}
          />
        </div>
      </label>

      {showDropdown ? (
        <div
          className="grid max-h-[260px] auto-rows-max gap-1 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-1.5 shadow-[0_10px_26px_rgba(0,0,0,0.32)]"
          id={listId}
          role="listbox"
          aria-label="站内作品搜索结果"
          aria-busy={results === null}
        >
          {results === null ? (
            <p className="m-0 px-2.5 py-2 text-[13px] text-[var(--muted)]">正在搜索站内作品…</p>
          ) : null}
          {options.map(({ id, project }, index) => (
            <button
              id={`${listId}-${index}`}
              key={id}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={id === activeId}
              className={clsx(
                "grid w-full gap-0.5 rounded-md border border-transparent bg-transparent px-2.5 py-2 text-left transition-colors hover:border-[rgba(207,169,110,0.35)] hover:bg-[rgba(207,169,110,0.1)] aria-selected:bg-[rgba(207,169,110,0.14)] aria-selected:outline-2 aria-selected:outline-[var(--accent)] aria-selected:-outline-offset-2",
                !project && "rounded border-t border-dashed border-t-[var(--border)]",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(id, project)}
            >
              <span className="text-sm font-medium text-[var(--text)]">{project?.title ?? "直接使用该项目 ID"}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
                {project ? (
                  <>
                    <span className="rounded-full border border-[var(--border-strong)] px-1.5 py-px text-xs text-[var(--accent-strong)]">
                      {project.projectType}
                    </span>
                    <span>{project.author.name}</span>
                  </>
                ) : null}
                <code className="rounded bg-white/[0.06] px-1.5 py-px text-xs text-[var(--dim)]">
                  {project ? shortProjectId(id) : id}
                </code>
              </span>
            </button>
          ))}
          {results !== null && options.length === 0 ? (
            <p className="m-0 px-2.5 py-2 text-[13px] text-[var(--muted)]">
              未找到匹配作品，可更换关键词，或直接粘贴作品链接 / 项目 ID。
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
