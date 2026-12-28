import { clsx } from "clsx";
import { Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, formatUserErrorDetail, type ProjectSummary, projectListPath, type UserFacingError } from "../../../api";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { RequestIdBadge } from "../../../components/ui/error-state";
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
  const [searchError, setSearchError] = useState<UserFacingError | null>(null);
  const [searchRetry, setSearchRetry] = useState(0);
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
    void searchRetry;
    const trimmed = query.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed)) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void api
        .projects(projectListPath({ search: trimmed, limit: 8 }))
        .then((res) => {
          if (active) {
            setResults(res.data.items);
            setSearchError(null);
          }
        })
        .catch((reason: unknown) => {
          if (active) {
            setResults([]);
            setSearchError(formatUserErrorDetail(reason));
          }
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, searchRetry]);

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
    setSearchError(null);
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
        <span className="text-compact text-muted">已选站内作品</span>
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent-border bg-accent-soft px-3 py-2">
          <div className="grid min-w-0 gap-1">
            <strong id={`${idPrefix}-selected-project`} className="text-sm text-ink">
              {selected ? selected.title : "站内作品"}
            </strong>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              {selected ? (
                <>
                  <Badge tone="accent" size="xs">
                    {selected.projectType}
                  </Badge>
                  <span>作者：{selected.author.name}</span>
                </>
              ) : (
                <code className="rounded bg-white/5 px-1.5 py-0.5 text-xs text-dim" title={projectId}>
                  {shortProjectId(projectId)}
                </code>
              )}
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            aria-label="清除已选作品"
            aria-describedby={`${idPrefix}-selected-project`}
            ref={clearButton}
            onClick={() => choose("")}
          >
            <X className="size-3.5" aria-hidden="true" />
            更换
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative grid gap-1.5">
      <label htmlFor={`${idPrefix}-project-search`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
        站内作品
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 size-4 text-dim" aria-hidden="true" />
          <Input
            id={`${idPrefix}-project-search`}
            ref={searchInput}
            className="pl-8"
            role="combobox"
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
              setSearchError(null);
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
          className="grid max-h-65 auto-rows-max gap-1 overflow-y-auto rounded-lg border border-border-strong bg-surface p-1.5 shadow-xl"
          id={listId}
          role="listbox"
          aria-label="站内作品搜索结果"
          aria-busy={results === null}
        >
          {results === null ? <p className="m-0 px-2.5 py-2 text-compact text-muted">正在搜索站内作品…</p> : null}
          {searchError ? (
            <div
              className="flex flex-col gap-1.5 rounded-md border border-danger-border/70 bg-danger-soft px-2.5 py-2 text-compact text-[#ffddd6]"
              role="alert"
              onMouseDown={(event) => event.preventDefault()}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">搜索失败：{searchError.message}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSearchError(null);
                    setResults(null);
                    setSearchRetry((count) => count + 1);
                  }}
                >
                  重试
                </Button>
              </div>
              <RequestIdBadge requestId={searchError.requestId} tone="danger" className="mt-0 self-start" />
            </div>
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
                "grid w-full gap-1 rounded-md border border-transparent bg-transparent px-2.5 py-2 text-left hover:border-accent-border hover:bg-accent-soft aria-selected:bg-accent-soft aria-selected:outline-2 aria-selected:-outline-offset-2 aria-selected:outline-accent",
                !project && "rounded border-t-border border-dashed",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(id, project)}
            >
              <span className="text-sm font-medium text-ink">{project?.title ?? "直接使用该项目 ID"}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                {project ? (
                  <>
                    <Badge tone="accent" size="xs">
                      {project.projectType}
                    </Badge>
                    <span>{project.author.name}</span>
                  </>
                ) : null}
                <code className="rounded bg-white/5 px-1.5 py-0.5 text-xs text-dim">
                  {project ? shortProjectId(id) : id}
                </code>
              </span>
            </button>
          ))}
          {results !== null && !searchError && options.length === 0 ? (
            <p className="m-0 px-2.5 py-2 text-compact text-muted">
              未找到匹配作品，可更换关键词，或直接粘贴作品链接 / 项目 ID。
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
