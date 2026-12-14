import { clsx } from "clsx";
import { forwardRef, type InputHTMLAttributes } from "react";

const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, type, ...props },
  ref,
) {
  return (
    <input
      type={type}
      className={clsx(
        "flex min-h-10 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-1.5 text-sm text-[var(--text)] shadow-sm transition-colors placeholder:text-[var(--dim)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      ref={ref}
      {...props}
    />
  );
});
Input.displayName = "Input";

export { Input };
