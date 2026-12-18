import { MAX_CUSTOM_TAGS, orderedPresetTagGroups, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import { useState } from "react";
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
      <div className="flex min-h-[30px] flex-wrap items-center gap-1.5">
        {value.length === 0 ? <span className="text-[13px] text-[var(--dim)]">还没有选择标签。</span> : null}
        {value.map((tag) => (
          <span
            className="tag-chip inline-flex items-center gap-1 rounded-full border border-[var(--accent)] bg-[rgba(190,164,125,0.12)] py-[3px] pr-1.5 pl-2.5 text-xs text-[var(--text)]"
            key={tag}
          >
            {tag}
            <button
              type="button"
              aria-label={`移除标签 ${tag}`}
              title="移除"
              disabled={disabled}
              onClick={() => toggle(tag)}
              className="inline-flex min-h-5 items-center justify-center rounded-full border-0 bg-transparent px-1 text-[13px] leading-none text-[var(--muted)] transition-colors hover:bg-white/[0.08] hover:text-[var(--text)] disabled:opacity-45"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input
          id={`${idPrefix}-tag-input`}
          aria-label="添加项目标签"
          className="min-w-0 flex-1"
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
          className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-4 text-sm font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
        >
          添加
        </button>
      </div>
      <p className={clsx("m-0 text-[13px]", atLimit ? "text-[var(--warning)]" : "text-[var(--dim)]")}>
        已选 {value.length} / {MAX_CUSTOM_TAGS}
      </p>
      {limitMessage ? (
        <p className="m-0 text-[13px] leading-[1.5] text-[var(--danger)]" role="alert">
          {limitMessage}
        </p>
      ) : null}
      {groups.length > 0 ? (
        <div className="grid gap-1.5">
          {groups.map((group) => (
            <details
              className="tag-group rounded-[6px] border border-[var(--border)] bg-[var(--surface-muted)]"
              key={group.name}
              open={group.tags.some((option) => value.includes(option))}
            >
              <summary className="cursor-pointer px-2.5 py-2 text-[13px] text-[var(--muted)] transition-colors hover:text-[var(--text)]">
                {group.name}（{group.tags.length}）
              </summary>
              <div className="tag-options flex flex-wrap gap-1.5 px-2.5 pb-2.5">
                {group.tags.map((option) => {
                  const selected = value.includes(option);
                  return (
                    <button
                      type="button"
                      key={option}
                      aria-pressed={selected}
                      disabled={disabled || (atLimit && !selected)}
                      onClick={() => toggle(option)}
                      className={clsx(
                        "inline-flex min-h-7 items-center rounded-md border px-2.5 py-0.5 text-[13px] transition-colors disabled:opacity-45",
                        selected
                          ? "border-[var(--accent)] bg-[rgba(190,164,125,0.18)] font-medium text-[var(--text)]"
                          : "border-[var(--border-strong)] bg-[var(--surface-raised)] text-[var(--muted)] hover:border-[var(--accent-border)] hover:text-[var(--text)]",
                      )}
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
