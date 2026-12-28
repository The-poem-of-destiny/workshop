import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkshopPage, WorkshopView } from "./workshopPage";

const SIDEBAR_STORAGE_KEY = "cw_sidebar_collapsed";
const SIDEBAR_MOBILE_QUERY = "(max-width: 1023px)";
function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(SIDEBAR_MOBILE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(SIDEBAR_MOBILE_QUERY);
    const update = (): void => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isMobile;
}
export function useWorkshopLayout(view: WorkshopView, detail: WorkshopPage["detail"]) {
  const showHeader = !detail?.direct;
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!showHeader) return;
    const header = headerRef.current;
    if (!header) return;
    let lastHeight = -1;
    const observer = new ResizeObserver((entries) => {
      const entryHeight = entries[0]?.borderBoxSize?.[0]?.blockSize;
      const nextHeight = Math.round(entryHeight ?? header.getBoundingClientRect().height);
      if (nextHeight === lastHeight) return;
      lastHeight = nextHeight;
      header.parentElement?.style.setProperty("--header-height", `${nextHeight}px`);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, [showHeader]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [drawerView, setDrawerView] = useState<WorkshopView | null>(null);
  const isMobile = useIsMobile();
  const drawerToggle = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const sidebarOpen = isMobile && !detail && drawerView === view;
  const setSidebarOpen = useCallback((open: boolean) => setDrawerView(open ? view : null), [view]);
  useEffect(() => {
    if (!sidebarOpen) setDrawerView(null);
  }, [sidebarOpen]);
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarCollapsed ? "1" : "0");
    } catch {
      /* storage may be unavailable */
    }
  }, [sidebarCollapsed]);
  useEffect(() => {
    if (!sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = requestAnimationFrame(() => drawerClose.current?.focus());
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setDrawerView(null);
      } else if (event.key === "Tab") {
        const controls = Array.from(
          document.querySelectorAll<HTMLElement>(
            "#workshop-sidebar button:not(:disabled), #workshop-sidebar input:not(:disabled), #workshop-sidebar summary, #workshop-sidebar select:not(:disabled), #workshop-sidebar a[href]",
          ),
        ).filter((element) => element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!document.getElementById("workshop-sidebar")?.contains(document.activeElement)) {
          event.preventDefault();
          first?.focus();
          return;
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", dismiss);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", dismiss);
      queueMicrotask(() => {
        const toggle = drawerToggle.current;
        if (toggle && toggle.getClientRects().length > 0) toggle.focus();
      });
    };
  }, [sidebarOpen]);
  return {
    setSidebarOpen,
    headerRef,
    isMobile,
    sidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    drawerToggle,
    drawerClose,
  };
}
