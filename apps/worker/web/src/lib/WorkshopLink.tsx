import { type ComponentPropsWithoutRef, createContext, type MouseEvent, useContext } from "react";
import type { ExternalUrlOpenResult } from "./install-bridge";

export const ExternalUrlContext = createContext<((url: string) => Promise<ExternalUrlOpenResult>) | null>(null);

type Props = Omit<ComponentPropsWithoutRef<"a">, "href" | "rel" | "target" | "onAuxClick"> & {
  href: string;
  onOpened?: () => void;
};

/** Keep browser navigation synchronous. Only the host may open links inside TauriTavern. */
export function WorkshopLink({ href, onClick, onOpened, ...props }: Props) {
  const open = useContext(ExternalUrlContext);
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (!open) {
      onOpened?.();
      return;
    }
    event.preventDefault();
    void open(href).then((result) => {
      if (result === "opened") onOpened?.();
    });
  }
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={follow}
      onAuxClick={(event) => {
        if (open && event.button === 1) follow(event);
      }}
    />
  );
}
