import { type ReactNode, useState } from "react";

export function LazyDetails({
  defaultOpen = false,
  className,
  summaryClassName,
  summary,
  children,
}: {
  defaultOpen?: boolean;
  className?: string;
  summaryClassName?: string;
  summary: ReactNode;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className={className}
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== open) setOpen(next);
      }}
    >
      <summary className={summaryClassName}>{summary}</summary>
      {open ? children() : null}
    </details>
  );
}
