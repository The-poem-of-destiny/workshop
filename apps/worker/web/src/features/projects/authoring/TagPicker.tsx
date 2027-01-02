import { MAX_CUSTOM_TAGS, orderedPresetTagGroups, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import { Check } from "lucide-react";
import { useState } from "react";
import { FieldError } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";

/** Chip picker for official taxonomy tags plus custom `tags: string[]` keywords. */
export function TagPicker({
  idPrefix,
  value,
  projectType,
  disabled = false,
  onChange,
}: {
  idPrefix: string;
  value: readonly string[];
  projectType: ProjectType | "";
  disabled?: boolean;
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState("");
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const query = filter.trim().toLocaleLowerCase();
  const groups = orderedPresetTagGroups(projectType ? [projectType] : [])
    .map((group) => ({
      ...group,
      tags: group.name.toLocaleLowerCase().includes(query)
        ? group.tags
        : group.tags.filter((tag) => tag.toLocaleLowerCase().includes(query)),
    }))
    .filter((group) => group.tags.length > 0);
  const atLimit = value.length >= MAX_CUSTOM_TAGS;

  function commit(raw: string): void {
    const incoming = Array.from(
      new Set(
        raw
          .split(/[,，\n]/)
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0 && !value.includes(tag)),
      ),
    );
    const room = Math.max(0, MAX_CUSTOM_TAGS - value.length);
    const accepted = incoming.slice(0, room);
    setLimitMessage(incoming.length > accepted.length ? `标签最多 ${MAX_CUSTOM_TAGS} 个。` : null);
    setDraft("");
    if (accepted.length > 0) onChange([...value, ...accepted]);
  }

  function toggle(tag: string): void {
    if (value.includes(tag)) {
      setLimitMessage(null);
      onChange(value.filter((item) => item !== tag));
      return;
    }
    if (atLimit) {
      setLimitMessage(`标签最多 ${MAX_CUSTOM_TAGS} 个。`);
      return;
    }
    setLimitMessage(null);
    onChange([...value, tag]);
  }

  return (
    <div className="grid gap-3">
      <div className="rounded-lg bg-surface-muted px-3 py-2.5">
        <p className="m-0 mb-2 flex items-center justify-between gap-2 text-[13px] font-semibold text-ink">
          已选标签{" "}
          <span className={clsx("text-xs font-normal tabular-nums", atLimit ? "text-warning" : "text-muted")}>
            {value.length} / {MAX_CUSTOM_TAGS}
          </span>
        </p>
        <div className="flex min-h-7.5 flex-wrap gap-1.5">
          {value.length === 0 ? <span className="text-compact text-dim">还没有选择标签。</span> : null}
          {value.map((tag) => (
            <span
              className="tag-chip inline-flex items-center gap-1.5 rounded-md bg-accent/15 py-0.5 pl-2.5 pr-1 text-xs font-medium text-accent-strong"
              key={tag}
            >
              {tag}
              <button
                type="button"
                className="min-h-6 rounded-md border-0 bg-transparent px-1.5 text-compact leading-none text-accent-strong hover:bg-accent/20 hover:text-ink"
                aria-label={`移除标签 ${tag}`}
                title="移除"
                disabled={disabled}
                onClick={() => toggle(tag)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Input
          id={`${idPrefix}-tag-input`}
          className="min-h-10 min-w-0 flex-auto"
          aria-label="添加项目标签"
          value={draft}
          placeholder="输入自定义标签后按 Enter 或逗号添加"
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" || event.key === "," || event.key === "，") {
              event.preventDefault();
              commit(draft);
            }
          }}
          onBlur={() => {
            if (draft.trim()) commit(draft);
          }}
        />
        <button
          type="button"
          disabled={disabled || !draft.trim()}
          onClick={() => commit(draft)}
          className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-border-strong bg-surface-raised px-4 text-sm font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-45"
        >
          添加
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <strong className="text-sm text-ink">推荐标签</strong>
        <Input
          aria-label="筛选推荐标签"
          type="search"
          placeholder="搜索标签或分组"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="h-8 w-full sm:w-52"
        />
      </div>
      {limitMessage ? <FieldError role="alert">{limitMessage}</FieldError> : null}
      {groups.length > 0 ? (
        <div className="grid grid-cols-1 items-start gap-x-5 gap-y-4 sm:grid-cols-2">
          {groups.map((group) => (
            <section className="tag-group border-t border-border pt-2.5" key={group.name}>
              <h4 className="m-0 mb-2 text-[13px] font-semibold text-ink">{group.name}</h4>
              <div className="tag-options flex flex-wrap gap-1.5">
                {group.tags.map((option) => {
                  const selected = value.includes(option);
                  return (
                    <button
                      type="button"
                      key={option}
                      className={clsx(
                        "inline-flex min-h-7 items-center gap-1 rounded-md border px-2.5 py-0.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50",
                        selected
                          ? "border-accent/50 bg-accent/15 font-medium text-accent-strong"
                          : "border-transparent bg-surface-muted text-ink/85 hover:bg-surface-raised hover:text-ink",
                      )}
                      aria-pressed={selected}
                      disabled={disabled || (atLimit && !selected)}
                      onClick={() => toggle(option)}
                    >
                      {option}
                      {selected ? <Check aria-hidden="true" className="size-3 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <p className="text-muted text-xs">没有匹配的标签。</p>
      )}
    </div>
  );
}
