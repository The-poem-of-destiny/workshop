import { copyDiagnosticText } from "./diagnostics.js";
import type { OriginSettings } from "./origin-settings.js";
import type { AppendDifference } from "./worldbook-append.js";
import { HostAppendCancelled } from "./worldbook-host.js";

const MODAL_OVERLAY_STYLE = {
  position: "fixed",
  top: "0",
  right: "0",
  bottom: "0",
  left: "0",
  zIndex: 2147483601,
  background: "rgba(0,0,0,.72)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "20px",
  boxSizing: "border-box",
} as const;

const CANCEL_BUTTON_STYLE = {
  padding: "8px 14px",
  borderRadius: "8px",
  border: "1px solid #4b5563",
  background: "transparent",
  color: "#d1d5db",
  cursor: "pointer",
} as const;

const PRIMARY_BUTTON_STYLE = {
  padding: "8px 14px",
  borderRadius: "8px",
  border: "0",
  background: "#d8b46a",
  color: "#1a1a1a",
  fontWeight: "600",
  cursor: "pointer",
} as const;

export function hostWindow(): Window {
  return window.parent !== window ? window.parent : window;
}

export function overlayMountRoot(doc: Document | null | undefined): HTMLElement | null {
  return doc?.documentElement ?? doc?.body ?? null;
}

function nativeHostJQuery(doc: Document): WorkshopJQuery {
  const wrap = (el: HTMLElement | null) => {
    const api = {
      0: el,
      css(styles: Record<string, string | number>) {
        if (el) {
          for (const [key, value] of Object.entries(styles)) {
            (el.style as unknown as Record<string, string>)[key] = String(value);
          }
        }
        return api;
      },
      text(value?: string) {
        if (el && value !== undefined) el.textContent = value;
        return api;
      },
      val(value?: string) {
        const input = el as HTMLInputElement | null;
        if (value === undefined) return input?.value ?? "";
        if (input) input.value = value;
        return api;
      },
      append(...items: Array<{ 0: HTMLElement | null } | HTMLElement>) {
        if (el) {
          for (const item of items) {
            const node = "0" in item ? item[0] : item;
            if (node) el.append(node);
          }
        }
        return api;
      },
      appendTo(target: HTMLElement | null) {
        if (el && target) target.append(el);
        return api;
      },
      remove() {
        el?.remove();
        return api;
      },
      on(event: string, handler: EventListener) {
        el?.addEventListener(event, handler);
        return api;
      },
    };
    return api;
  };
  return ((selector: string) => {
    if (selector.startsWith("#")) return wrap(doc.getElementById(selector.slice(1)));
    const match = /^<([a-z0-9]+)(?:\s+([a-z]+)=["']([^"']+)["'])?\s*>(?:([^<]*)<\/\1>)?$/i.exec(selector.trim());
    if (!match) throw new Error("无法创建弹窗元素");
    const node = doc.createElement(match[1]!);
    if (match[2] === "id") node.id = match[3]!;
    else if (match[2]) node.setAttribute(match[2], match[3]!);
    if (match[4]) node.textContent = match[4];
    return wrap(node);
  }) as unknown as WorkshopJQuery;
}

function dialogQuery(doc = hostWindow().document): WorkshopJQuery {
  const host$ = hostWindow().$;
  if (typeof host$ === "function") return host$;
  if (!doc?.createElement) throw new Error("宿主文档未就绪");
  return nativeHostJQuery(doc);
}

function modalCardStyle(maxWidth: string, lineHeight: string) {
  return {
    width: `min(${maxWidth}, 100%)`,
    maxHeight: "calc(100vh - 40px)",
    overflowY: "auto",
    boxSizing: "border-box",
    background: "#17191f",
    color: "#e8dfcf",
    border: "1px solid #3a3428",
    borderRadius: "14px",
    padding: "22px",
    font: `14px/${lineHeight} system-ui`,
    boxShadow: "0 24px 80px rgba(0,0,0,.5)",
  };
}

export function showAgreement(): Promise<boolean> {
  return new Promise((resolve) => {
    const doc = hostWindow().document;
    const host$ = dialogQuery(doc);
    host$("#cw-agreement").remove();
    const $overlay = host$(`<div id="cw-agreement">`).css({ ...MODAL_OVERLAY_STYLE });
    const $card = host$("<div>").css(modalCardStyle("560px", "1.75"));
    $card.append(host$("<h3>使用前说明</h3>").css({ margin: "0 0 10px", fontSize: "18px" }));
    $card.append(
      host$("<p>").text(
        "从创意工坊安装模组时，会向你选择的目标世界书或当前角色卡追加该模组的条目；更新已装模组会整体替换该模组的条目（不会保留你对该模组条目的本地修改），卸载则移除该模组的条目。执行安装、更新、转换或卸载前，请务必先备份角色卡与相关世界书。",
      ),
    );
    $card.append(host$("<p>").text("服务地址默认为官方工坊。仅在自建或测试环境修改；地址必须与你信任的工坊一致。"));
    const $actions = host$("<div>").css({
      display: "flex",
      justifyContent: "flex-end",
      marginTop: "16px",
    });
    const $cancel = host$("<button type='button'>取消</button>").css({ ...CANCEL_BUTTON_STYLE });
    const $accept = host$("<button type='button'>同意并继续</button>").css({
      ...PRIMARY_BUTTON_STYLE,
      marginLeft: "10px",
    });
    const mountRoot = overlayMountRoot(doc);
    if (!mountRoot) {
      resolve(false);
      return;
    }
    $actions.append($cancel, $accept);
    $card.append($actions);
    $overlay.append($card).appendTo(mountRoot);
    const finish = (value: boolean) => {
      $overlay.remove();
      resolve(value);
    };
    $cancel.on("click", () => finish(false));
    $accept.on("click", () => finish(true));
    $overlay.on("click", (event: Event) => {
      if (event.target === $overlay[0]) finish(false);
    });
  });
}

export function showOriginSettings({ original, defaultOrigin, persistent, save }: OriginSettings): Promise<void> {
  return new Promise((resolve) => {
    const doc = hostWindow().document;
    const host$ = dialogQuery(doc);
    host$("#cw-origin-settings").remove();
    const $overlay = host$(`<div id="cw-origin-settings">`).css({ ...MODAL_OVERLAY_STYLE });
    const $card = host$("<div>").css(modalCardStyle("520px", "1.7"));
    $card.append(host$("<h3>工坊服务地址</h3>").css({ margin: "0 0 10px", fontSize: "18px" }));
    const $input = host$("<input type='url'>").css({
      width: "100%",
      boxSizing: "border-box",
      padding: "9px 11px",
      borderRadius: "8px",
      border: "1px solid #4b5563",
      background: "#0f1012",
      color: "#e5e7eb",
    });
    $input.val(original);
    $card.append($input);
    const $hint = host$("<p>")
      .css({ color: "#9ca3af", fontSize: "12px", margin: "8px 0 0" })
      .text("留空恢复默认：" + defaultOrigin);
    $card.append($hint);
    $card.append(
      host$("<p>").text(
        persistent
          ? "仅填写可信地址。更改保存在当前酒馆账号中，不会写入角色卡。"
          : "仅填写可信地址。当前酒馆不支持账号设置，地址只在本次脚本运行期间有效。",
      ),
    );
    const $actions = host$("<div>").css({
      display: "flex",
      justifyContent: "flex-end",
      marginTop: "14px",
    });
    const $cancel = host$("<button type='button'>取消</button>").css({ ...CANCEL_BUTTON_STYLE });
    const $save = host$("<button type='button'>保存</button>").css({
      ...PRIMARY_BUTTON_STYLE,
      marginLeft: "10px",
    });
    const mountRoot = overlayMountRoot(doc);
    if (!mountRoot) {
      resolve();
      return;
    }
    $actions.append($cancel, $save);
    $card.append($actions);
    $overlay.append($card).appendTo(mountRoot);
    const finish = () => {
      $overlay.remove();
      resolve();
    };
    $cancel.on("click", finish);
    $save.on("click", () => {
      try {
        save($input.val());
        finish();
      } catch (error) {
        $hint.text(error instanceof Error ? error.message : "保存失败，请重新打开设置。");
      }
    });
    $overlay.on("click", (event: Event) => {
      if (event.target === $overlay[0]) finish();
    });
  });
}

export function showCloseDialog(container: HTMLElement, unknown: boolean, onChoice: (discard: boolean) => void) {
  const host$ = dialogQuery(container.ownerDocument);
  const dialog = container.ownerDocument.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "cw-close-title");
  dialog.setAttribute("aria-describedby", "cw-close-note");
  Object.assign(dialog.style, modalCardStyle("380px", "1.6"), {
    width: "min(380px, calc(100vw - 32px))",
    margin: "auto",
    height: "fit-content",
  });
  const $title = host$('<h3 id="cw-close-title">关闭创意工坊？</h3>').css({ margin: "0", fontSize: "18px" });
  const $note = host$('<p id="cw-close-note">').text(
    unknown
      ? "暂时无法确认保存状态。关闭后，未保存的修改和未上传的文件选择会丢失。"
      : "还有修改未保存或文件未上传。关闭后，这些修改和文件选择会丢失。",
  );
  const $actions = host$("<div>").css({ display: "flex", justifyContent: "flex-end", marginTop: "20px" });
  const $stay = host$("<button type='button'>留在工坊</button>").css({ ...PRIMARY_BUTTON_STYLE, minHeight: "42px" });
  const $leave = host$("<button type='button'>")
    .text(unknown ? "仍要关闭" : "放弃并关闭")
    .css({ ...CANCEL_BUTTON_STYLE, minHeight: "42px", marginLeft: "10px" });
  if (typeof dialog.showModal === "function") {
    $stay.on("click", () => dialog.close());
    $leave.on("click", () => dialog.close("discard"));
    $actions.append($stay, $leave);
    dialog.append($title[0], $note[0], $actions[0]);
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        onChoice(dialog.returnValue === "discard");
      },
      { once: true },
    );
    container.append(dialog);
    dialog.showModal();
    return;
  }
  // Fallback for legacy WebViews without native HTMLDialogElement.prototype.showModal.
  const fallbackOverlay = container.ownerDocument.createElement("div");
  Object.assign(fallbackOverlay.style, {
    ...MODAL_OVERLAY_STYLE,
    position: "absolute",
    zIndex: "10",
  });
  dialog.style.display = "block";
  dialog.setAttribute("open", "");
  const keyTarget = container.ownerDocument.defaultView ?? hostWindow();
  let settled = false;
  const finish = (discard: boolean) => {
    if (settled) return;
    settled = true;
    keyTarget.removeEventListener("keydown", onKeyDown, true);
    fallbackOverlay.remove();
    onChoice(discard);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  };
  keyTarget.addEventListener("keydown", onKeyDown, true);
  fallbackOverlay.addEventListener("click", (event) => {
    if (event.target === fallbackOverlay) finish(false);
  });
  $stay.on("click", () => finish(false));
  $leave.on("click", () => finish(true));
  $actions.append($stay, $leave);
  dialog.append($title[0], $note[0], $actions[0]);
  fallbackOverlay.append(dialog);
  container.append(fallbackOverlay);
}

const HOST_TOAST_STACK_ID = "cw-host-toast-stack";

/**
 * Non-blocking DOM toast notification fallback when `toastr` is unavailable.
 * Uses pure DOM APIs and physical positioning (top/right, no inset/gap/replaceChildren)
 * so it remains compatible with Chromium 83+ and works even if jQuery is missing.
 */
export function showHostToast(
  message: string,
  title = "命定创意工坊",
  options?: { durationMs?: number; detail?: string },
): (() => void) | null {
  const host = hostWindow();
  const doc = host.document;
  const mountRoot = overlayMountRoot(doc);
  if (!doc || !mountRoot) return null;

  let stack = doc.getElementById(HOST_TOAST_STACK_ID);
  if (!stack) {
    stack = doc.createElement("div");
    stack.id = HOST_TOAST_STACK_ID;
    stack.setAttribute("aria-live", "assertive");
    Object.assign(stack.style, {
      position: "fixed",
      top: "16px",
      right: "16px",
      zIndex: "2147483602",
      width: "360px",
      maxWidth: "calc(100vw - 32px)",
      pointerEvents: "none",
      boxSizing: "border-box",
    });
    mountRoot.append(stack);
  }

  const toast = doc.createElement("div");
  toast.setAttribute("role", "alert");
  Object.assign(toast.style, {
    pointerEvents: "auto",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginBottom: "8px",
    padding: "12px 14px",
    borderRadius: "10px",
    background: "#2a1414",
    color: "#f5e9dc",
    border: "1px solid #8a3d3d",
    boxShadow: "0 12px 32px rgba(0,0,0,.5)",
    font: "13px/1.55 system-ui",
    boxSizing: "border-box",
  });

  const body = doc.createElement("div");
  Object.assign(body.style, {
    flex: "1",
    minWidth: "0",
    wordBreak: "break-word",
  });

  if (title) {
    const heading = doc.createElement("strong");
    heading.textContent = title;
    Object.assign(heading.style, {
      display: "block",
      marginBottom: "2px",
      fontSize: "13px",
      color: "#f8b4b4",
    });
    body.append(heading);
  }

  const text = doc.createElement("div");
  text.textContent = message;
  body.append(text);

  let dismissed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  const durationMs = options?.durationMs ?? 6000;
  const scheduleDismiss = () => {
    if (dismissed || durationMs <= 0) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(dismiss, durationMs);
  };
  const pauseDismiss = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    pauseDismiss();
    if (copyTimer !== null) {
      clearTimeout(copyTimer);
      copyTimer = null;
    }
    toast.remove();
    if (stack && stack.children.length === 0) {
      stack.remove();
    }
  };

  const trimmedDetail = options?.detail?.trim();
  if (trimmedDetail) {
    const details = doc.createElement("details");
    Object.assign(details.style, {
      marginTop: "8px",
      border: "1px solid rgba(248, 180, 180, 0.28)",
      borderRadius: "6px",
      padding: "6px 8px",
      background: "rgba(0, 0, 0, 0.28)",
      fontSize: "12px",
    });
    const summary = doc.createElement("summary");
    summary.textContent = "查看排障详情";
    Object.assign(summary.style, {
      cursor: "pointer",
      color: "#f8d4d4",
      userSelect: "none",
    });
    const actions = doc.createElement("div");
    Object.assign(actions.style, {
      display: "flex",
      justifyContent: "flex-end",
      marginTop: "6px",
    });
    const copyBtn = doc.createElement("button");
    copyBtn.type = "button";
    copyBtn.textContent = "复制排障详情";
    Object.assign(copyBtn.style, {
      padding: "3px 8px",
      borderRadius: "5px",
      border: "1px solid rgba(248, 180, 180, 0.35)",
      background: "rgba(255, 255, 255, 0.08)",
      color: "#f5e9dc",
      font: "11px/1.4 system-ui",
      cursor: "pointer",
    });
    copyBtn.addEventListener("click", () => {
      void copyDiagnosticText(doc, trimmedDetail).then((copied) => {
        if (dismissed) return;
        copyBtn.textContent = copied ? "已复制" : "复制失败，请手动选中";
        if (copyTimer !== null) clearTimeout(copyTimer);
        copyTimer = setTimeout(
          () => {
            copyTimer = null;
            if (!dismissed) copyBtn.textContent = "复制排障详情";
          },
          copied ? 2000 : 3000,
        );
      });
    });
    actions.append(copyBtn);
    const pre = doc.createElement("pre");
    pre.textContent = trimmedDetail;
    Object.assign(pre.style, {
      margin: "6px 0 0",
      padding: "6px 8px",
      maxHeight: "160px",
      overflow: "auto",
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
      borderRadius: "4px",
      background: "rgba(0, 0, 0, 0.35)",
      color: "#f5e9dc",
      font: "11px/1.45 ui-monospace, monospace",
    });
    details.addEventListener("toggle", () => {
      if ((details as HTMLDetailsElement).open) pauseDismiss();
      else scheduleDismiss();
    });
    details.append(summary, actions, pre);
    body.append(details);
  }

  const close = doc.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭通知");
  Object.assign(close.style, {
    marginLeft: "10px",
    background: "transparent",
    border: "0",
    color: "#e8dfcf",
    cursor: "pointer",
    fontSize: "18px",
    lineHeight: "1",
    padding: "2px 6px",
    flexShrink: "0",
  });

  close.addEventListener("click", dismiss);
  toast.append(body, close);
  stack.append(toast);

  scheduleDismiss();

  return dismiss;
}

export type HostFieldDifference = {
  item: string;
  field: string;
  current: unknown;
  saved: unknown;
  result: unknown;
  currentLabel?: string;
  savedLabel?: string;
  // Keep the raw evidence for the consent token; render a separate user-readable value when available.
  display?: { current?: string; saved?: string; result?: string };
};
export class HostFieldReviewUnavailable extends Error {}

/** The player sees the actual conflicting values only in the local host. */
export async function confirmSavedFields(
  subject: string,
  differences: readonly HostFieldDifference[],
  action: string,
  wording: { explanation?: string; button?: string } = {},
) {
  const win = hostWindow();
  const value = (data: unknown) =>
    data === undefined ? "（不存在）" : typeof data === "string" ? data || "（空字符串）" : JSON.stringify(data);
  const explanation =
    wording.explanation ?? "本次操作会写入下列差异的最终值；请核对。取消会保留现状，可先在酒馆核对和保存。";
  const text =
    subject +
    "本次操作发现以下差异。" +
    explanation +
    differences
      .map(
        (d) =>
          `\n\n${d.item} · ${d.field}\n${d.currentLabel ?? "当前显示"}：${d.display?.current ?? value(d.current)}\n${d.savedLabel ?? "已经保存"}：${d.display?.saved ?? value(d.saved)}\n${action}后：${d.display?.result ?? value(d.result)}`,
      )
      .join("");
  const host = (
    win as Window & {
      SillyTavern?: {
        getContext?: () => {
          callGenericPopup?: (
            content: HTMLElement,
            type: number,
            value: string,
            options: Record<string, unknown>,
          ) => Promise<unknown>;
          POPUP_TYPE?: { CONFIRM: number };
          POPUP_RESULT?: { AFFIRMATIVE: number; NEGATIVE: number };
        };
      };
    }
  ).SillyTavern?.getContext?.();
  if (!host?.callGenericPopup || !host.POPUP_TYPE || !host.POPUP_RESULT) {
    throw new HostFieldReviewUnavailable(
      `当前酒馆无法完整显示本次差异，尚未${action}。请保留现场，先在酒馆核对并保存，再重试。`,
    );
  }
  const body = win.document.createElement("pre");
  body.textContent = text;
  Object.assign(body.style, { whiteSpace: "pre-wrap", overflowWrap: "anywhere", userSelect: "text" });
  return (
    (await host.callGenericPopup(body, host.POPUP_TYPE.CONFIRM, "", {
      okButton: wording.button ?? `确认${action}`,
      cancelButton: "取消，保留现状",
      defaultResult: host.POPUP_RESULT.NEGATIVE,
      allowVerticalScrolling: true,
      leftAlign: true,
    })) === host.POPUP_RESULT.AFFIRMATIVE
  );
}

export async function confirmSavedBookAppend(
  name: string,
  differences: AppendDifference[],
  operation?: "toggle" | "conflict-disable" | "update" | "uninstall",
) {
  const action =
    operation === "conflict-disable"
      ? "关闭已选冲突条目"
      : operation === "toggle"
        ? "切换状态"
        : operation === "update"
          ? "更新"
          : operation === "uninstall"
            ? "卸载"
            : "安装";
  try {
    return await confirmSavedFields(`世界书「${name}」`, differences, action, {
      explanation:
        operation === "conflict-disable"
          ? "作品已安装。关闭所选条目需要保存这本世界书；按已保存版关闭将舍弃下列当前编辑差异。取消仅跳过冲突关闭，可先在酒馆核对和保存。"
          : `按已保存版${action}将舍弃下列当前编辑差异；取消会保留现状，可先在酒馆核对和保存。`,
      button: `按已保存版${action}`,
    });
  } catch (error) {
    if (!(error instanceof HostFieldReviewUnavailable)) throw error;
    throw new HostAppendCancelled(
      `当前酒馆无法完整显示本次世界书差异，${operation === "conflict-disable" ? "作品已安装，未关闭冲突条目" : operation === "toggle" ? "未切换状态" : "作品未写入"}。请保留现场，先在酒馆核对并保存，再重试${action}。`,
    );
  }
}
