import { Bookmark, Check, Copy, Download, MoreHorizontal, ThumbsUp } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DiscoveryResponse, ProjectSummary } from "../../api";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import type { InstallState } from "./ProjectDetail";

export type DiscoveryPool = DiscoveryResponse["items"][number]["pool"];

export interface ProjectCardProps {
  project: ProjectSummary;
  layout?: "cards" | "list";
  compact?: boolean;
  installHint?: { message: string } | null;
  subscribed?: boolean | "loading" | "failed";
  subscribing?: boolean;
  installState?: InstallState;
  installing?: boolean;
  discoveryPool?: DiscoveryPool | null;
  canEdit?: boolean;
  canHide?: boolean;
  onOpen: (p: ProjectSummary, opener: HTMLElement) => void;
  onAuthor?: (author: { id: string; name: string }) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
  onInstall?: (p: ProjectSummary) => void;
  onUpdate?: (p: ProjectSummary) => void;
  onUninstall?: (p: ProjectSummary) => void;
  onToggleSubscription?: (p: ProjectSummary, trigger: HTMLElement | null) => void;
  onEdit?: (p: ProjectSummary) => void;
  onHide?: (p: ProjectSummary) => void;
}

const FULL_NUM_FMT = new Intl.NumberFormat("zh-CN");
const COMPACT_NUM_FMT = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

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

export function CardStatGroup({ counts, compact = false }: { counts: ProjectSummary["counts"]; compact?: boolean }) {
  const iconClass = compact ? "size-2.5 shrink-0 opacity-80 @[180px]:size-3" : "card-stat-icon";
  const items: Array<[string, number, ReactNode]> = [
    ["下载", counts.downloads, <Download key="d" className={iconClass} aria-hidden="true" />],
    ["点赞", counts.likes, <ThumbsUp key="l" className={iconClass} aria-hidden="true" />],
    ["订阅", counts.subscriptions, <Bookmark key="s" className={iconClass} aria-hidden="true" />],
  ];
  return (
    <div
      className={
        compact
          ? "flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[var(--muted)] tabular-nums @[180px]:gap-x-2 @[180px]:text-[11px]"
          : "card-stat-group"
      }
    >
      {items.map(([label, n, icon]) => (
        <span
          key={label}
          className={compact ? "inline-flex items-center gap-0.5 whitespace-nowrap" : undefined}
          title={`${label} ${FULL_NUM_FMT.format(n)}`}
        >
          {icon}
          <span className="sr-only">{label}</span>
          <strong className={compact ? "font-medium text-[#dedcd5]" : undefined}>{COMPACT_NUM_FMT.format(n)}</strong>
        </span>
      ))}
    </div>
  );
}

export function AuthorByline({
  author,
  onAuthor,
  compact = false,
}: {
  author: ProjectSummary["author"];
  onAuthor?: (author: { id: string; name: string }) => void;
  compact?: boolean;
}) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const avatar =
    author.avatarUrl && author.avatarUrl !== failedAvatarUrl ? (
      <img
        src={author.avatarUrl}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailedAvatarUrl(author.avatarUrl)}
      />
    ) : (
      <span className="avatar-fallback">{author.name.slice(0, 1)}</span>
    );
  return onAuthor ? (
    <button
      type="button"
      className={compact ? "byline byline-button mx-0!" : "byline byline-button"}
      title={`查看 ${author.name} 的全部公开作品`}
      onClick={() => onAuthor(author)}
    >
      {avatar}
      <span>{author.name}</span>
    </button>
  ) : (
    <p className="byline">
      {avatar}
      <span>{author.name}</span>
    </p>
  );
}

export function CardInstallBadge({ installState, compact = false }: { installState: InstallState; compact?: boolean }) {
  if (installState !== "upToDate" && installState !== "updateAvailable" && installState !== "localChanged") {
    return null;
  }
  return (
    <span
      className={`card-install-badge card-install-badge--${installState}`}
      title={
        installState === "updateAvailable"
          ? "有可安装的新版本"
          : installState === "localChanged"
            ? "已安装（本地有修改）"
            : "已安装到酒馆"
      }
    >
      {installState === "updateAvailable" ? (
        <>
          <span className="card-install-dot" aria-hidden="true" />
          <span>可更新</span>
        </>
      ) : installState === "localChanged" ? (
        <>
          <Check aria-hidden="true" />
          {compact ? (
            <>
              <span className="hidden @[200px]:inline">已安装 · 已改</span>
              <span className="@[200px]:hidden">已改</span>
            </>
          ) : (
            <span>已安装 · 已改</span>
          )}
        </>
      ) : (
        <>
          <Check aria-hidden="true" />
          <span>已安装</span>
        </>
      )}
    </span>
  );
}

export function CardSubscribedRibbon({ subscribed }: { subscribed: boolean | "loading" | "failed" }) {
  if (subscribed !== true) return null;
  return (
    <span className="card-subscribed-ribbon" title="已订阅">
      <svg viewBox="0 0 16 28" fill="none" aria-hidden="true">
        <path d="M0.5 0H15.5V26L8 20.5L0.5 26V0Z" fill="#d4ae6a" />
        <path d="M0.5 26L8 20.5L15.5 26" stroke="#755522" strokeWidth="2.6" strokeLinejoin="miter" />
      </svg>
      <span className="sr-only">已订阅</span>
    </span>
  );
}

export function CardInstallHint({ installHint }: { installHint?: { message: string } | null }) {
  const installHintRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!installHint) return;
    installHintRef.current?.focus({ preventScroll: true });
    installHintRef.current?.scrollIntoView({ block: "nearest" });
  }, [installHint]);
  if (!installHint) return null;
  return (
    <p className="notice card-install-guidance" ref={installHintRef} tabIndex={-1}>
      {installHint.message}
    </p>
  );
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

export function CardMoreMenu({
  project,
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
      className="card-more"
      ref={menuRef}
      // Native <details> exposes its actions before the queued toggle event.
      onKeyDown={open ? undefined : dismissOnEscape}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        onOpenChange?.(nextOpen);
      }}
    >
      <summary title="更多" aria-label={`${project.title}：更多`}>
        <MoreHorizontal aria-hidden="true" />
      </summary>
      <div className="card-more-actions" ref={actionsRef}>
        <button
          type="button"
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
          <a
            href={project.discordThreadUrl}
            target="_blank"
            rel="noreferrer"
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
          </a>
        ) : null}
        <button type="button" className={copiedId ? "card-more-copied" : undefined} onClick={handleCopyId}>
          {copiedId ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span>{copiedId ? "已复制 ID" : "复制项目 ID"}</span>
        </button>
        {showManage ? <hr className="card-more-divider" /> : null}
        {canEdit && onEdit ? (
          <button
            type="button"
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
            className="card-more-danger"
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
