import { clsx } from "clsx";
import { Check, Copy, MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ProjectSummary } from "../../api";
import { WorkshopLink } from "../../lib/WorkshopLink";
import type { InstallState } from "../installed/projectInstallState";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below when clipboard permission is unavailable.
  }
  try {
    const input = document.createElement("textarea");
    input.value = text;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(input);
    return ok;
  } catch {
    return false;
  }
}

function positionCardActions(menu: HTMLDetailsElement, actions: HTMLDivElement) {
  const trigger = menu.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const rightEdge = left + (viewport?.width ?? window.innerWidth);
  const bottom = top + (viewport?.height ?? window.innerHeight);
  const headerBottom = document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
  const upperEdge = Math.max(top, headerBottom);
  if (trigger.left >= rightEdge || trigger.right <= left || trigger.top >= bottom || trigger.bottom <= upperEdge) {
    menu.open = false;
    return;
  }

  const margin = 8;
  const gap = 4;
  const width = actions.offsetWidth;
  const right = Math.min(rightEdge - margin, Math.max(trigger.right, left + width + margin));
  const back = document.querySelector(".back-to-top-btn")?.getBoundingClientRect();
  const overlapsBack = back && right > back.left && right - width < back.right;
  const lowerEdge = (overlapsBack ? Math.min(bottom, back.top) : bottom) - margin;
  const aboveEnd = Math.min(trigger.top - gap, lowerEdge);
  const above = aboveEnd - upperEdge - margin;
  const below = lowerEdge - trigger.bottom - gap;
  // scrollHeight includes clipped actions, but not the panel's two 1px borders.
  const openAbove = below < actions.scrollHeight + 2 && above > below;

  actions.style.right = `${trigger.right - right}px`;
  actions.style.top = openAbove ? "auto" : `${trigger.height + gap}px`;
  actions.style.bottom = openAbove ? `${trigger.bottom - aboveEnd}px` : "auto";
  actions.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
}

const MENU_ITEM_CLASS =
  "flex min-h-9.5 items-center gap-1.5 whitespace-nowrap rounded border-0 bg-transparent px-2.5 py-2 text-left text-compact text-inherit no-underline hover:enabled:bg-white/8 focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3.5 [&_svg]:flex-none [&_svg]:opacity-85";

export function CardMoreMenu({
  project,
  layout,
  installState,
  installing,
  subscribed,
  subscribing,
  canEdit,
  canHide,
  onOpen,
  onInstall,
  onUpdate,
  onUninstall,
  onToggleSubscription,
  onEdit,
  onHide,
  onDiscordPrompt,
  onOpenChange,
}: {
  project: ProjectSummary;
  layout: "cards" | "list" | "compact-card";
  installState: InstallState;
  installing: boolean;
  subscribed: boolean | "loading" | "failed";
  subscribing: boolean;
  canEdit: boolean;
  canHide: boolean;
  onOpen: (p: ProjectSummary, opener: HTMLElement) => void;
  onInstall?: (p: ProjectSummary) => void;
  onUpdate?: (p: ProjectSummary) => void;
  onUninstall?: (p: ProjectSummary) => void;
  onToggleSubscription?: (p: ProjectSummary, trigger: HTMLElement | null) => void;
  onEdit?: (p: ProjectSummary) => void;
  onHide?: (p: ProjectSummary) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const dismissOnEscape = useCallback((event: Pick<KeyboardEvent, "key">) => {
    const menu = menuRef.current;
    if (event.key !== "Escape" || !menu?.open) return;
    menu.querySelector("summary")?.focus({ preventScroll: true });
    menu.open = false;
  }, []);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const actions = actionsRef.current;
    if (!open || !menu || !actions) return;
    const position = () => positionCardActions(menu, actions);
    const dismissOutside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };

    position();
    // The floating button can mount after the scroll event that crossed its threshold.
    const catalogue = menu.closest(".catalogue-section");
    const catalogueObserver = new MutationObserver(position);
    if (catalogue) catalogueObserver.observe(catalogue, { childList: true });

    // Wait for the new panel height before revealing a clipped Tab stop. Never scroll the page.
    const panelObserver = new ResizeObserver(() => {
      const focused = actions.querySelector<HTMLElement>(":focus");
      if (!focused) return;
      const { offsetTop, offsetHeight } = focused;
      const { scrollTop, clientHeight } = actions;
      if (offsetTop < scrollTop || offsetTop + offsetHeight > scrollTop + clientHeight) {
        actions.scrollTop = offsetTop + (offsetHeight - clientHeight) / 2;
      }
    });
    panelObserver.observe(actions);

    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("scroll", position, { signal, passive: true });
    window.addEventListener("resize", position, { signal });
    window.visualViewport?.addEventListener("scroll", position, { signal });
    window.visualViewport?.addEventListener("resize", position, { signal });
    document.addEventListener("pointerdown", dismissOutside, { signal });
    document.addEventListener("keydown", dismissOnEscape, { signal });
    return () => {
      controller.abort();
      catalogueObserver.disconnect();
      panelObserver.disconnect();
    };
  }, [open, dismissOnEscape]);

  function closeMenu(): void {
    if (menuRef.current) menuRef.current.open = false;
  }

  function handleCopyId(): void {
    void copyTextToClipboard(project.id).then((ok) => {
      if (!ok) return;
      setCopiedId(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(false);
        copyTimerRef.current = null;
      }, 1500);
    });
  }

  const showInstall = installState === "notInstalled" && Boolean(onInstall);
  const showUpdate = installState !== "notInstalled" && installState !== "upToDate" && Boolean(onUpdate);
  const showUninstall = installState !== "notInstalled" && Boolean(onUninstall);
  const showManage = (canEdit && Boolean(onEdit)) || (canHide && Boolean(onHide));

  return (
    <details
      className={clsx(
        "card-more group/more",
        layout === "cards"
          ? "absolute top-1.5 right-1.5 z-2 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:opacity-45 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:transition-opacity [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:duration-150 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:group-hover/card:opacity-100 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:group-focus-within/card:opacity-100 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:open:opacity-100"
          : layout === "compact-card"
            ? "relative"
            : "relative -mt-0.5 flex-none",
      )}
      ref={menuRef}
      // Native <details> exposes its actions before the queued toggle event.
      onKeyDown={open ? undefined : dismissOnEscape}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        onOpenChange?.(nextOpen);
      }}
    >
      <summary
        title="更多"
        aria-label={`${project.title}：更多`}
        className={clsx(
          "grid cursor-pointer list-none place-items-center focus:outline-none focus-visible:bg-surface-muted focus-visible:text-accent [&::-webkit-details-marker]:hidden",
          layout === "cards"
            ? "size-6.5 rounded-md bg-[#101218]/86 text-[#ececea] hover:bg-white/10 hover:text-ink group-open/more:bg-white/10 group-open/more:text-ink"
            : layout === "compact-card"
              ? "size-6.5 rounded-md bg-transparent text-[#ececea] hover:bg-white/10 hover:text-ink group-open/more:bg-white/10 group-open/more:text-ink"
              : "size-8 rounded-full bg-white/5 text-ink hover:bg-white/13 group-open/more:bg-white/13 max-sm:size-7.5",
        )}
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </summary>
      <div
        className="absolute right-0 z-4 flex min-w-37 flex-col overflow-y-auto overscroll-contain rounded-lg border border-border-strong bg-surface-raised p-1 shadow-[0_12px_28px_rgba(0,0,0,0.5)]"
        ref={actionsRef}
      >
        <button
          type="button"
          className={MENU_ITEM_CLASS}
          onClick={() => {
            const menu = menuRef.current;
            if (!menu) return;
            menu.open = false;
            const trigger = menu.querySelector("summary");
            if (trigger) onOpen(project, trigger);
          }}
        >
          查看详情
        </button>
        {showInstall ? (
          <button
            type="button"
            className={MENU_ITEM_CLASS}
            disabled={installing}
            onClick={() => {
              closeMenu();
              onInstall?.(project);
            }}
          >
            安装
          </button>
        ) : null}
        {showUpdate ? (
          <button
            type="button"
            className={MENU_ITEM_CLASS}
            disabled={installing}
            onClick={() => {
              closeMenu();
              onUpdate?.(project);
            }}
          >
            更新
          </button>
        ) : null}
        {showUninstall ? (
          <button
            type="button"
            className={MENU_ITEM_CLASS}
            disabled={installing}
            onClick={() => {
              closeMenu();
              onUninstall?.(project);
            }}
          >
            卸载
          </button>
        ) : null}
        {onToggleSubscription ? (
          <button
            type="button"
            className={MENU_ITEM_CLASS}
            disabled={subscribing || subscribed === "loading"}
            onClick={() => {
              const trigger = menuRef.current?.querySelector("summary") ?? null;
              closeMenu();
              onToggleSubscription(project, trigger);
            }}
          >
            {subscribed === "loading"
              ? "正在读取订阅状态…"
              : subscribed === "failed"
                ? "重试读取订阅状态"
                : subscribed
                  ? "取消订阅"
                  : "订阅"}
          </button>
        ) : null}
        {project.discordThreadUrl ? (
          <WorkshopLink
            href={project.discordThreadUrl}
            className="flex min-h-9.5 items-center gap-1.5 whitespace-nowrap rounded border-0 bg-transparent px-2.5 py-2 text-left text-compact text-inherit no-underline hover:bg-white/8"
            onClick={(event) => {
              if (!onDiscordPrompt || !project.discordThreadUrl) {
                closeMenu();
                return;
              }
              event.preventDefault();
              closeMenu();
              onDiscordPrompt({ projectTitle: project.title, threadUrl: project.discordThreadUrl });
            }}
          >
            Discord 讨论帖
          </WorkshopLink>
        ) : null}
        <button type="button" className={clsx(MENU_ITEM_CLASS, copiedId && "text-[#9be8c4]")} onClick={handleCopyId}>
          {copiedId ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span>{copiedId ? "已复制 ID" : "复制项目 ID"}</span>
        </button>
        {showManage ? <hr className="mx-0.5 my-1 h-px border-0 bg-border" /> : null}
        {canEdit && onEdit ? (
          <button
            type="button"
            className={MENU_ITEM_CLASS}
            onClick={() => {
              closeMenu();
              onEdit(project);
            }}
          >
            编辑项目
          </button>
        ) : null}
        {canHide && onHide ? (
          <button
            type="button"
            className={clsx(MENU_ITEM_CLASS, "text-danger hover:enabled:bg-danger-soft")}
            onClick={() => {
              closeMenu();
              onHide(project);
            }}
          >
            隐藏项目
          </button>
        ) : null}
      </div>
    </details>
  );
}
