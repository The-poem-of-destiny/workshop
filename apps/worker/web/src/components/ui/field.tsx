import { clsx } from "clsx";
import type { HTMLAttributes, LabelHTMLAttributes } from "react";

export function FieldLabel({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Reusable label primitive; callers supply htmlFor or a nested control.
    <label className={clsx("flex flex-col gap-[7px] text-compact font-medium text-ink", className)} {...props} />
  );
}

export function FieldHint({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={clsx("m-0 text-compact leading-[1.5] text-dim", className)} {...props} />;
}

export function FieldError({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={clsx("m-0 text-compact leading-[1.45] text-danger", className)} {...props} />;
}
