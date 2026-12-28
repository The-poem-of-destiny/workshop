import { clsx } from "clsx";
import { useState } from "react";

// A host refresh can shrink either picker while the player is searching.
// Keep the field mounted once used, even while clearing and retyping a query.
export function WorldbookNameFilter({
  count,
  value,
  onChange,
  className,
}: {
  count: number;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const [used, setUsed] = useState(false);
  if (count <= 8 && !used && !value) return null;

  return (
    <input
      type="search"
      className={clsx(
        "w-[min(320px,100%)] rounded-md border border-border bg-bg px-2.5 py-1.5 text-compact text-ink",
        className,
      )}
      value={value}
      onFocus={() => setUsed(true)}
      onChange={(event) => onChange(event.target.value)}
      placeholder="筛选世界书名称…"
      aria-label="筛选世界书名称"
    />
  );
}
