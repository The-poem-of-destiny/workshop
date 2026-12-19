import { clsx } from "clsx";
import {
  BookOpen,
  CircleUserRound,
  Compass,
  FolderKanban,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from "lucide-react";
import type { WorkshopView } from "./useWorkshopNavigation";

const ROUTES = {
  browse: { icon: Compass, label: "浏览工坊" },
  toolbox: { icon: Wrench, label: "官方工具" },
  subs: { icon: CircleUserRound, label: "我的订阅" },
  installed: { icon: BookOpen, label: "已安装" },
  projects: { icon: FolderKanban, label: "我的项目" },
  create: { icon: Plus, label: "创建项目" },
  admin: { icon: ShieldCheck, label: "审核台" },
  tools: { icon: SlidersHorizontal, label: "管理" },
} as const satisfies Record<Exclude<WorkshopView, "collections">, unknown>;

const HEADER_ROUTES = ["browse", "subs", "installed", "projects", "create", "admin", "tools"] as const;
const SIDEBAR_ROUTES = ["browse", "toolbox", "installed", "subs", "projects", "create", "admin", "tools"] as const;
const NAV_BADGE_CLASS =
  "ml-auto inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-accent/18 px-1.5 py-px text-xs leading-none text-accent-strong";

export type RouteLinksProps = {
  view: WorkshopView;
  signedIn: boolean;
  reviewer: boolean;
  installedAvailable: boolean;
  installedUpdateCount: number | null;
  subscriptionUpdateCount: number;
};

export function WorkshopRouteLinks({
  placement,
  view,
  signedIn,
  reviewer,
  installedAvailable,
  installedUpdateCount,
  subscriptionUpdateCount,
  hasFilters = false,
  onNavigate,
}: RouteLinksProps & {
  placement: "header" | "desktopSidebar" | "mobileSidebar";
  hasFilters?: boolean;
  onNavigate: (route: WorkshopView) => void;
}) {
  const header = placement === "header";
  const personal = signedIn && placement !== "desktopSidebar";
  const routes = header ? HEADER_ROUTES : SIDEBAR_ROUTES;
  return routes.map((target) => {
    if (target === "installed" ? !installedAvailable : target !== "browse" && target !== "toolbox" && !personal)
      return null;
    if ((target === "admin" || target === "tools") && !reviewer) return null;
    const { icon: Icon, label } = ROUTES[target];
    const active = view === target && (header || target !== "browse" || !hasFilters);
    const count =
      target === "subs" ? subscriptionUpdateCount : target === "installed" ? (installedUpdateCount ?? 0) : 0;
    return (
      <button
        key={target}
        type="button"
        aria-current={header && active ? "page" : undefined}
        className={clsx(
          header
            ? "inline-flex min-h-[var(--header-control-height)] items-center gap-1.25 whitespace-nowrap rounded-md border-0 px-2 py-1 text-compact transition-colors hover:bg-accent/14 hover:text-accent-strong [&_svg]:size-3.75"
            : "flex min-h-10.5 items-center gap-2.25 rounded border px-2 py-1 text-left text-sm transition-colors [&_svg]:size-3.75",
          header
            ? active
              ? "bg-accent/14 text-accent-strong"
              : "bg-transparent text-muted"
            : active
              ? "border-accent/19 bg-accent/11 text-[#e0cba7] [&_svg]:text-[#c8aa78]"
              : "border-transparent bg-transparent text-[#d4d8e2] hover:bg-white/6 hover:text-[#f2f4f8] [&_svg]:text-[#a6aec0]",
        )}
        onClick={() => onNavigate(target)}
      >
        <Icon aria-hidden="true" />
        {!header && target === "browse" ? "全部作品" : label}
        {count > 0 ? (
          <>
            <span className={NAV_BADGE_CLASS} aria-hidden="true">
              {count}
            </span>
            <span className="sr-only">
              {count}
              {target === "subs" ? " 个订阅有更新" : " 个可更新"}
            </span>
          </>
        ) : null}
      </button>
    );
  });
}
