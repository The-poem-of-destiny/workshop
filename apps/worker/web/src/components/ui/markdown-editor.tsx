import { clsx } from "clsx";
import { useId, useRef, useState } from "react";
import { Markdown } from "../../lib/markdown";

type EditorMode = "edit" | "split" | "preview";

const TOOLBAR_SNIPPETS = [
  { key: "h2", label: "标题", title: "插入二级标题", snippet: "## ", bold: false },
  { key: "bold", label: "B", title: "加粗", snippet: "**重点** ", bold: true },
  { key: "list", label: "• 列表", title: "列表", snippet: "- ", bold: false },
  { key: "quote", label: "引用", title: "引用", snippet: "> ", bold: false },
  { key: "code", label: "</>", title: "行内代码", snippet: "`代码` ", bold: false },
] as const;

export function MarkdownEditor({
  id,
  label,
  hint,
  value,
  placeholder,
  disabled = false,
  invalid = false,
  minHeightClass = "min-h-[260px]",
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  minHeightClass?: string;
  onChange: (next: string) => void;
}) {
  const [mode, setMode] = useState<EditorMode>("edit");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const labelId = useId();

  function insertSnippet(snippet: string): void {
    if (disabled) return;
    if (mode === "preview") setMode("edit");
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${value && !value.endsWith("\n") ? "\n" : ""}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + snippet.length;
      el.setSelectionRange(caret, caret);
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-[7px]">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <label id={labelId} htmlFor={id} className="text-[13px] font-medium text-[var(--text)]">
          {label}
        </label>
        {hint ? <span className="text-xs font-normal text-[var(--dim)]">{hint}</span> : null}
      </div>

      <div
        className={clsx(
          "overflow-hidden rounded-[7px] border bg-[#12151c] transition-colors focus-within:border-[var(--accent)] focus-within:ring-[3px] focus-within:ring-[var(--accent)]/16",
          invalid ? "border-[var(--danger)]" : "border-white/[0.16]",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.09] bg-[#151922] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label={`${label}格式工具栏`}>
            {TOOLBAR_SNIPPETS.map((item) => (
              <button
                key={item.key}
                type="button"
                title={item.title}
                aria-label={item.title}
                disabled={disabled}
                onClick={() => insertSnippet(item.snippet)}
                className={clsx(
                  "inline-flex h-7 items-center rounded-[5px] border border-transparent bg-transparent px-[9px] text-xs leading-none text-[var(--muted)] transition-colors hover:border-white/[0.09] hover:bg-[var(--surface-raised)] hover:text-[var(--text)] disabled:opacity-50",
                  item.bold && "font-bold",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <fieldset
            className="m-0 inline-flex gap-0.5 rounded-[6px] border border-white/[0.09] bg-[var(--bg)] p-0.5 text-xs"
            aria-label={`${label}显示模式`}
          >
            {(
              [
                { id: "edit", label: "编辑" },
                { id: "split", label: "分栏" },
                { id: "preview", label: "预览" },
              ] as const
            ).map((option) => {
              const active = mode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMode(option.id)}
                  className={clsx(
                    "rounded-[4px] border-0 px-2.5 py-1 text-xs leading-[1.3] transition-colors",
                    option.id === "split" ? "hidden md:inline-flex" : "inline-flex",
                    active
                      ? "bg-[var(--surface-raised)] font-semibold text-[var(--accent-strong)]"
                      : "bg-transparent font-normal text-[var(--muted)] hover:text-[var(--text)]",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </fieldset>
        </div>

        <div className={clsx("grid grid-cols-1", mode === "split" && "md:grid-cols-2")}>
          {mode !== "preview" ? (
            <textarea
              ref={textareaRef}
              id={id}
              aria-labelledby={labelId}
              aria-invalid={invalid || undefined}
              disabled={disabled}
              value={value}
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
              className={clsx(
                "block w-full resize-y border-0 bg-transparent px-4 py-3.5 text-sm leading-[1.7] text-[var(--text)] placeholder:text-[#6e7382] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
                minHeightClass,
              )}
            />
          ) : null}

          {mode !== "edit" ? (
            <div
              className={clsx(
                "overflow-y-auto bg-white/[0.015] px-[18px] py-4 text-sm leading-[1.7]",
                minHeightClass,
                "max-h-[500px]",
                mode === "split" && "border-t border-white/[0.09] md:border-t-0 md:border-l",
              )}
            >
              {value.trim() ? (
                <Markdown text={value} />
              ) : (
                <p className="m-0 text-xs text-[var(--dim)]">暂无内容可预览…</p>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
