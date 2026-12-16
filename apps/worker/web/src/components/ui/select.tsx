import { clsx } from "clsx";
import { ChevronDown } from "lucide-react";
import { forwardRef, type SelectHTMLAttributes } from "react";
import "./select.css";

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  wrapperClassName?: string;
}

const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, wrapperClassName, children, ...props },
  ref,
) {
  return (
    <div className={clsx("relative w-full", wrapperClassName)}>
      <select
        ref={ref}
        className={clsx(
          "workshop-select inline-block min-h-10 w-full cursor-pointer appearance-none rounded-md border border-[var(--border-strong)] bg-[var(--surface-input)] py-[9px] pl-3 pr-9 align-top text-sm font-normal leading-5 text-[var(--text)] transition-colors hover:border-white/[0.24] focus:border-[var(--accent)] focus:outline-none focus:ring-[3px] focus:ring-[var(--accent)]/16 disabled:cursor-not-allowed disabled:opacity-50 [&::picker-icon]:hidden",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
      />
    </div>
  );
});
Select.displayName = "Select";

export { Select };
