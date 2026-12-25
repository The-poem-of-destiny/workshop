import { type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { getSessionGeneration } from "../api";
import { useConfirm } from "../components/ui/confirm-dialog";

export type WorkshopView =
  "browse" | "collections" | "projects" | "create" | "subs" | "admin" | "tools" | "toolbox" | "installed";

const AUTH_ONLY_VIEWS = new Set<WorkshopView>(["projects", "create", "subs", "admin", "tools"]);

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
export function useWorkshopNavigation() {
  const confirm = useConfirm();
  const [view, updateView] = useState<WorkshopView>(() => {
    const requested = import.meta.env.DEV ? new URLSearchParams(location.search).get("debug-view") : null;
    if (requested === "worldbook") return "installed";
    return requested === "collections" ||
      requested === "projects" ||
      requested === "create" ||
      requested === "subs" ||
      requested === "admin" ||
      requested === "tools" ||
      requested === "toolbox" ||
      requested === "installed"
      ? requested
      : "browse";
  });
  const viewRef = useRef(view);
  viewRef.current = view;
  const dirty = useRef(false);
  const leavingRef = useRef(false);
  const onDirtyChange = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const confirmLeave = useCallback(async (): Promise<boolean> => {
    if (!dirty.current) return true;
    if (leavingRef.current) return false;
    leavingRef.current = true;
    const session = getSessionGeneration();
    try {
      const confirmed = await confirm({
        title: "放弃未保存的修改？",
        description: "当前页面还有未保存的修改，离开后这些修改会丢失。",
        confirmLabel: "放弃并离开",
        tone: "danger",
        dedupeKey: "workshop-leave",
      });
      if (!confirmed || session !== getSessionGeneration()) return false;
      dirty.current = false;
      return true;
    } finally {
      leavingRef.current = false;
    }
  }, [confirm]);
  const setView = useCallback(
    async (next: SetStateAction<WorkshopView>): Promise<boolean> => {
      const current = viewRef.current;
      const target = typeof next === "function" ? next(current) : next;
      if (target === current) return true;
      if (!dirty.current) {
        viewRef.current = target;
        updateView(target);
        return true;
      }
      if (!(await confirmLeave())) return false;
      viewRef.current = target;
      updateView(target);
      return true;
    },
    [confirmLeave],
  );
  const resetAuthView = useCallback(() => {
    updateView((current) => {
      if (!AUTH_ONLY_VIEWS.has(current)) return current;
      dirty.current = false;
      viewRef.current = "browse";
      return "browse";
    });
  }, []);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent): void => {
      if (!dirty.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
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
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isMobile = useIsMobile();
  const drawerToggle = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const previousDrawerContext = useRef({ view, isMobile });
  useEffect(() => {
    if (previousDrawerContext.current.view !== view || previousDrawerContext.current.isMobile !== isMobile) {
      previousDrawerContext.current = { view, isMobile };
      setSidebarOpen(false);
    }
  }, [view, isMobile]);
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarCollapsed ? "1" : "0");
    } catch {
      /* storage may be unavailable */
    }
  }, [sidebarCollapsed]);
  useEffect(() => {
    if (!isMobile || !sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = requestAnimationFrame(() => drawerClose.current?.focus());
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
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
        else document.querySelector<HTMLButtonElement>(".sidebar-toggle")?.focus();
      });
    };
  }, [isMobile, sidebarOpen]);
  return {
    hasUnsavedChanges: () => dirty.current,
    onDirtyChange,
    confirmLeave,
    view,
    setView,
    resetAuthView,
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
