import { cva } from "class-variance-authority";
import type { ComponentPropsWithRef, ReactNode } from "react";

const workspaceButton = cva(
  "inline-flex min-h-10 flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-sm transition-colors disabled:opacity-60 [&_svg]:size-3.5 [&_svg]:flex-none",
  {
    variants: {
      tone: {
        neutral:
          "border-border-strong bg-surface-raised text-ink hover:enabled:border-accent hover:enabled:bg-accent-soft",
        primary: "border-accent-strong bg-accent font-semibold text-accent-ink hover:enabled:bg-accent-strong",
        danger:
          "border-danger-border bg-surface-raised text-danger hover:enabled:border-danger hover:enabled:bg-danger-soft",
      },
    },
  },
);

export const WS_BTN = workspaceButton({ tone: "neutral" });
export const WS_PRIMARY_BTN = workspaceButton({ tone: "primary" });
export const WS_DANGER_BTN = workspaceButton({ tone: "danger" });

export const WS_INPUT =
  "min-h-10 w-full rounded-md border border-border-strong bg-[#0e1016]/75 px-2.5 py-1.5 text-sm pointer-coarse:text-base text-ink focus:border-accent focus:outline-2 focus:outline-offset-1 focus:outline-accent/20";

export const WS_MUTED = "mb-0 mt-1 text-sm leading-normal text-muted";
export const WS_STATE = "my-5 text-sm leading-relaxed text-muted";
export const WS_EMPTY =
  "my-5 grid justify-items-start gap-1.5 rounded-lg border border-dashed border-border-strong px-6 py-7 text-sm leading-relaxed text-muted";

type WorkspaceHeadingProps = Pick<ComponentPropsWithRef<"h2">, "id" | "ref" | "tabIndex"> & {
  kicker: string;
  title: string;
  description?: string;
  children: ReactNode;
};

export function WorkspaceHeading({ kicker, title, description, children, ...heading }: WorkspaceHeadingProps) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4 max-[560px]:flex-col max-[560px]:items-stretch">
      <div>
        <p className="mb-1 mt-0 text-xs tracking-wide text-accent">{kicker}</p>
        <h2 {...heading} className="m-0 text-heading font-semibold leading-tight text-ink">
          {title}
        </h2>
        {description ? <p className={WS_MUTED}>{description}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function WorkspaceActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 max-[560px]:w-full max-[560px]:[&>button]:flex-auto">
      {children}
    </div>
  );
}
