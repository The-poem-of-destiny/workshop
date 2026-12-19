import { MAX_CUSTOM_TAGS, orderedPresetTagGroups, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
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
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const groups = orderedPresetTagGroups(projectType ? [projectType] : []);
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
    <div className="grid gap-2">
      <div className="flex min-h-7.5 flex-wrap gap-1.5">
        {value.length === 0 ? <span className="text-compact text-dim">还没有选择标签。</span> : null}
        {value.map((tag) => (
          <span
            className="tag-chip inline-flex items-center gap-1.5 rounded-full border border-accent bg-accent-soft py-0.5 pl-2.5 pr-1 text-xs text-ink"
            key={tag}
          >
            {tag}
            <button
              type="button"
              className="min-h-5 rounded-full border-0 bg-transparent px-1.5 text-compact leading-none text-muted hover:text-ink"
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
      <p className={clsx("m-0 text-compact", atLimit ? "text-warning" : "text-dim")}>
        已选 {value.length} / {MAX_CUSTOM_TAGS}
      </p>
      {limitMessage ? <FieldError role="alert">{limitMessage}</FieldError> : null}
      {groups.length > 0 ? (
        <div className="grid gap-1.5">
          {groups.map((group) => (
            <details
              className="tag-group rounded-md border border-border bg-surface"
              key={group.name}
              open={group.tags.some((option) => value.includes(option))}
            >
              <summary className="cursor-pointer px-2.5 py-2 text-compact text-muted">
                {group.name}（{group.tags.length}）
              </summary>
              <div className="tag-options flex flex-wrap gap-1.5 px-2.5 pb-2.5">
                {group.tags.map((option) => {
                  const selected = value.includes(option);
                  return (
                    <button
                      type="button"
                      key={option}
                      className={clsx(
                        "min-h-6.5 rounded-md border px-2.5 py-0.5 text-compact transition-colors disabled:opacity-50",
                        selected
                          ? "border-accent bg-accent/20 text-ink"
                          : "border-border-strong bg-surface-raised text-ink hover:border-accent hover:bg-accent-soft",
                      )}
                      aria-pressed={selected}
                      disabled={disabled || (atLimit && !selected)}
                      onClick={() => toggle(option)}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </details>
          ))}
        </div>
      ) : null}
    </div>
  );
}
