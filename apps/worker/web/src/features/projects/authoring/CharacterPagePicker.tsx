import {
  extractProjectEntries,
  formatWorldbookEntryName,
  stripWorldbookCharacterPage,
  type WorldbookFormatContext,
} from "@workshop/domain";
import { useMemo, useState } from "react";
import { Input } from "../../../components/ui/input";
import { editCharacterPage, type WorldbookAsset } from "./preview";

export function CharacterPagePicker({
  pending,
  saved,
  context,
  disabled,
  onEdit,
}: {
  context: WorldbookFormatContext;
  pending: WorldbookAsset | null;
  saved: unknown;
  disabled: boolean;
  onEdit: (asset: WorldbookAsset) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const source = pending?.raw ?? saved;
  const { projectTitle, projectType } = context;
  const entries = useMemo(
    () =>
      extractProjectEntries(source, "worldbook").map(({ entry, entryKey }) => {
        const name = formatWorldbookEntryName(entry, { projectTitle, projectType });
        return { key: entryKey, name, checked: stripWorldbookCharacterPage(name) !== name };
      }),
    [source, projectTitle, projectType],
  );
  if (!entries.length) return null;
  const visible = expanded ? entries.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const toggle = (key: string) => onEdit(editCharacterPage(source, key, pending?.file.name));
  return (
    <details className="text-xs text-muted" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1 font-medium text-accent-strong">
        角色页 · 已选 {entries.filter((item) => item.checked).length} / {entries.length}
      </summary>
      {expanded ? (
        <>
          <p className="my-1.5 leading-relaxed">
            只勾选介绍角色本人的条目，可多选或不选。为兼容角色管理器，工坊会在条目名前的最后一个标签后加上
            [角色页]。已有标记会自动勾选，取消勾选会移除标记。
          </p>
          {entries.length > 6 || query ? (
            <Input
              type="search"
              aria-label="搜索角色页条目"
              placeholder="搜索条目名"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="my-2 h-8"
            />
          ) : null}
          <div className="max-h-60 overflow-y-auto rounded-md border border-border bg-surface">
            {visible.map(({ key, name, checked }) => (
              <label
                key={key}
                className="flex cursor-pointer items-center gap-2 break-all px-3 py-2 text-ink hover:bg-accent-soft"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-accent"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => toggle(key)}
                />
                {name}
              </label>
            ))}
            {!visible.length ? <p className="px-3">没有匹配的条目。</p> : null}
          </div>
        </>
      ) : null}
    </details>
  );
}
