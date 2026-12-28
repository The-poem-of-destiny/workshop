import { clsx } from "clsx";
import type { ComponentPropsWithRef } from "react";
import { TEXT_INPUT_CLASS } from "./input";
export function Textarea({ className, ...props }: ComponentPropsWithRef<"textarea">) {
  return <textarea className={clsx(TEXT_INPUT_CLASS, "min-h-24 py-2", className)} {...props} />;
}
