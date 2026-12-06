import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  disabled,
  onSelect,
}: {
  idPrefix: string;
  projectId: string;
  disabled: boolean;
  onSelect: (projectId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProjectSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selected, setSelected] = useState<ProjectSummary | null>(null);
  const searchSeq = useRef(0);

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
    if (!trimmed || /^https?:\/\//i.test(trimmed)) {
      setResults([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void api
        .projects({ search: trimmed, limit: 8 })
        .then((res) => {
          if (searchSeq.current === seq) {
            setResults(res.items);
            setSearching(false);
          }
        })
        .catch(() => {
          if (searchSeq.current === seq) {
            setResults([]);
            setSearching(false);
          }
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  function pickProject(project: ProjectSummary): void {
    setSelected(project);
    onSelect(project.id);
    setQuery("");
    setResults([]);
    setDropdownOpen(false);
  }

  function pickRawId(id: string): void {
    setSelected(null);
    onSelect(id);
    setQuery("");
    setResults([]);
    setDropdownOpen(false);
  }

  function clearSelection(): void {
    setSelected(null);
    onSelect("");
    setQuery("");
    setResults([]);
  }

  if (projectId.trim()) {
    return (
      <div className="req-project-picker">
        <span className="req-project-label">已选站内作品</span>
        <div className="req-project-selected">
          <div className="req-project-selected-main">
            <strong>{selected ? selected.title : "站内作品"}</strong>
            <div className="req-project-selected-meta">
              {selected ? (
                <>
                  <span className="req-project-badge">{selected.projectType}</span>
                  <span>作者：{selected.author.name}</span>
                </>
              ) : (
                <code title={projectId}>{shortProjectId(projectId)}</code>
              )}
            </div>
          </div>
          <button
            type="button"
            className="req-project-clear"
            disabled={disabled}
            aria-label="清除已选作品"
            onClick={clearSelection}
          >
            <X aria-hidden="true" />
            更换
          </button>
        </div>
      </div>
    );
  }

  const directId = extractPastedProjectId(query);
  const showDropdown = dropdownOpen && query.trim().length > 0;

  return (
    <div className="req-project-picker">
      <label htmlFor={`${idPrefix}-project-search`}>
        站内作品
        <div className="req-project-search-wrap">
          <Search className="req-project-search-icon" aria-hidden="true" />
          <Input
            id={`${idPrefix}-project-search`}
            disabled={disabled}
            value={query}
            placeholder="搜索作品名称，或直接粘贴项目 ID / 链接…"
            autoComplete="off"
            onFocus={() => setDropdownOpen(true)}
            onBlur={() => setDropdownOpen(false)}
            onChange={(event) => {
              const next = event.target.value;
              if (/^https?:\/\//i.test(next.trim())) {
                const extracted = extractProjectIdFromUrl(next.trim());
                if (extracted) {
                  pickRawId(extracted);
                  return;
                }
              }
              setQuery(next);
              setDropdownOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && directId) {
                event.preventDefault();
                pickRawId(directId);
              } else if (event.key === "Escape") {
                setDropdownOpen(false);
              }
            }}
          />
        </div>
      </label>

      {showDropdown ? (
        <div className="req-project-dropdown" role="listbox" aria-label="站内作品搜索结果">
          {searching ? <p className="req-project-empty">正在搜索站内作品…</p> : null}
          {!searching && results.length > 0
            ? results.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="req-project-option"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickProject(item)}
                >
                  <span className="req-project-option-title">{item.title}</span>
                  <span className="req-project-option-meta">
                    <span className="req-project-badge">{item.projectType}</span>
                    <span>{item.author.name}</span>
                    <code>{shortProjectId(item.id)}</code>
                  </span>
                </button>
              ))
            : null}
          {directId && !results.some((item) => item.id === directId) ? (
            <button
              type="button"
              className="req-project-option req-project-option-direct"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pickRawId(directId)}
            >
              <span className="req-project-option-title">直接使用该项目 ID</span>
              <span className="req-project-option-meta">
                <code>{directId}</code>
              </span>
            </button>
          ) : null}
          {!searching && results.length === 0 && !directId ? (
            <p className="req-project-empty">未找到匹配作品，可更换关键词，或直接粘贴作品链接 / 项目 ID。</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
