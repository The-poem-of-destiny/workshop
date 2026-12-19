import { clsx } from "clsx";
import { type ReactNode, useId, useRef, useState } from "react";
import { Markdown } from "../../lib/markdown";

type EditorMode = "edit" | "split" | "preview";
export type MarkdownToolbarAction = "h2" | "bold" | "list" | "quote" | "code";

const TOOLBAR_ITEMS: ReadonlyArray<{
  key: MarkdownToolbarAction;
  label: string;
  title: string;
  bold: boolean;
}> = [
  { key: "h2", label: "标题", title: "插入二级标题", bold: false },
  { key: "bold", label: "B", title: "加粗", bold: true },
  { key: "list", label: "• 列表", title: "列表", bold: false },
  { key: "quote", label: "引用", title: "引用", bold: false },
  { key: "code", label: "</>", title: "行内代码", bold: false },
];

const INLINE_FORMATS = {
  bold: { before: "**", after: "**", placeholder: "重点" },
  code: { before: "`", after: "`", placeholder: "代码" },
} as const;

const LINE_FORMATS = {
  h2: { prefix: "## ", placeholder: "标题" },
  list: { prefix: "- ", placeholder: "列表项" },
  quote: { prefix: "> ", placeholder: "引用内容" },
} as const;

export interface MarkdownToolbarEdit {
  replaceStart: number;
  replaceEnd: number;
  replacement: string;
  selectionStart: number;
  selectionEnd: number;
}

export function computeMarkdownToolbarEdit(
  value: string,
  rawStart: number,
  rawEnd: number,
  action: MarkdownToolbarAction,
): MarkdownToolbarEdit {
  const start = Math.max(0, Math.min(rawStart, value.length));
  const end = Math.max(start, Math.min(rawEnd, value.length));
  const selected = value.slice(start, end);

  if (action === "bold" || action === "code") {
    const { before, after, placeholder } = INLINE_FORMATS[action];
    const content = selected || placeholder;
    const replacement = `${before}${content}${after}`;
    return {
      replaceStart: start,
      replaceEnd: end,
      replacement,
      selectionStart: start + before.length,
      selectionEnd: start + before.length + content.length,
    };
  }

  const { prefix, placeholder } = LINE_FORMATS[action];
  if (selected.length > 0) {
    const lineStart = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
    const blockEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
    const block = value.slice(lineStart, blockEnd);
    const replacement = block
      .split("\n")
      .map((line) => `${prefix}${line}`)
      .join("\n");
    const singleLine = !block.includes("\n");
    return {
      replaceStart: lineStart,
      replaceEnd: blockEnd,
      replacement,
      selectionStart: singleLine ? start + prefix.length : lineStart,
      selectionEnd: singleLine ? blockEnd + prefix.length : lineStart + replacement.length,
    };
  }

  const needsLeadingNewline = start > 0 && value[start - 1] !== "\n";
  const needsTrailingNewline = start < value.length && value[start] !== "\n";
  const leading = needsLeadingNewline ? "\n" : "";
  const trailing = needsTrailingNewline ? "\n" : "";
  const replacement = `${leading}${prefix}${placeholder}${trailing}`;
  const contentStart = start + leading.length + prefix.length;
  return {
    replaceStart: start,
    replaceEnd: end,
    replacement,
    selectionStart: contentStart,
    selectionEnd: contentStart + placeholder.length,
  };
}

export function MarkdownEditor({
  id,
  label,
  hint,
  labelMeta,
  value,
  placeholder,
  disabled = false,
  invalid = false,
  ariaDescribedBy,
  minHeightClass = "min-h-[260px]",
  onChange,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  labelMeta?: ReactNode;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  ariaDescribedBy?: string;
  minHeightClass?: string;
  onChange: (next: string) => void;
}) {
  const [mode, setMode] = useState<EditorMode>("edit");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const labelId = useId();

  function applyFormat(action: MarkdownToolbarAction): void {
    if (disabled) return;
    if (mode === "preview") {
      const edit = computeMarkdownToolbarEdit(value, value.length, value.length, action);
      const next = `${value.slice(0, edit.replaceStart)}${edit.replacement}${value.slice(edit.replaceEnd)}`;
      setMode("edit");
      onChange(next);
      requestAnimationFrame(() => {
        const nextEl = textareaRef.current;
        if (!nextEl) return;
        nextEl.focus();
        nextEl.setSelectionRange(edit.selectionStart, edit.selectionEnd);
      });
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const currentValue = el.value;
    const start = el.selectionStart ?? currentValue.length;
    const end = el.selectionEnd ?? currentValue.length;
    const edit = computeMarkdownToolbarEdit(currentValue, start, end, action);
    const expectedNext = `${currentValue.slice(0, edit.replaceStart)}${edit.replacement}${currentValue.slice(edit.replaceEnd)}`;
    el.focus();
    el.setSelectionRange(edit.replaceStart, edit.replaceEnd);
    const usedExecCommand =
      typeof document.execCommand === "function" &&
      document.execCommand("insertText", false, edit.replacement) &&
      el.value === expectedNext;
    if (!usedExecCommand) {
      el.setRangeText(edit.replacement, edit.replaceStart, edit.replaceEnd, "preserve");
      onChange(expectedNext);
    }
    el.setSelectionRange(edit.selectionStart, edit.selectionEnd);
  }

  return (
    <div className="flex min-w-0 flex-col gap-[7px]">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <label id={labelId} htmlFor={id} className="text-[13px] font-medium text-[var(--text)]">
          {label}
        </label>
        <div className="flex flex-wrap items-center gap-2.5">
          {hint ? <span className="text-xs font-normal text-[var(--dim)]">{hint}</span> : null}
          {labelMeta}
        </div>
      </div>

      <div
        className={clsx(
          "overflow-hidden rounded-[7px] border bg-[#12151c] transition-colors focus-within:border-[var(--accent)] focus-within:ring-[3px] focus-within:ring-[var(--accent)]/16",
          invalid ? "border-[var(--danger)]" : "border-white/[0.16]",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.09] bg-[#151922] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label={`${label}格式工具栏`}>
            {TOOLBAR_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                title={item.title}
                aria-label={item.title}
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyFormat(item.key)}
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
              aria-describedby={ariaDescribedBy}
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
