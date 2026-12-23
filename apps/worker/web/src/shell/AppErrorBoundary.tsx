import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { DiagnosticDetails } from "../components/ui/diagnostic-details";
import { formatExceptionDiagnostic } from "../lib/api-errors";
import { copyToClipboard } from "../lib/clipboard";
import { reportWebDiagnostic } from "../lib/web-diagnostics";

type AppErrorBoundaryProps = {
  children: ReactNode;
};

type AppErrorBoundaryState = {
  failed: boolean;
  detail: string | null;
};

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  override state: AppErrorBoundaryState = { failed: false, detail: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { failed: true, detail: formatExceptionDiagnostic(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[命定创意工坊] 页面渲染遇到意外错误", error, info.componentStack);
    reportWebDiagnostic("error", error);
  }

  override render() {
    if (this.state.failed) {
      return (
        <main className="grid min-h-dvh place-items-center px-4 py-6" role="alert">
          <section className="grid w-[min(480px,100%)] justify-items-start gap-3 rounded-xl border border-border-strong bg-surface px-6.5 py-7 shadow-[0_18px_48px_rgba(0,0,0,0.35)]">
            <h1 className="m-0 text-heading text-ink">页面渲染遇到意外错误</h1>
            <p className="m-0 text-base leading-relaxed text-muted">
              页面暂时无法正常显示，请尝试重新加载。若仍无法打开，可展开下方排障详情复制并反馈。
            </p>
            <DiagnosticDetails detail={this.state.detail} tone="danger" className="w-full" />
            <Button type="button" onClick={() => window.location.reload()}>
              重新加载
            </Button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

export function renderStartupFailure(error: unknown, root: HTMLElement | null = document.getElementById("root")): void {
  try {
    const doc = root?.ownerDocument ?? document;
    const container = root ?? doc.body;
    if (!container) return;

    const main = doc.createElement("main");
    main.id = "cw-startup-failure";
    main.className = "grid min-h-dvh place-items-center px-4 py-6";
    main.setAttribute("role", "alert");

    const section = doc.createElement("section");
    section.className =
      "grid w-[min(480px,100%)] justify-items-start gap-3 rounded-xl border border-border-strong bg-surface px-6.5 py-7 shadow-[0_18px_48px_rgba(0,0,0,0.35)]";

    const heading = doc.createElement("h1");
    heading.className = "m-0 text-heading text-ink";
    heading.textContent = "页面初始化失败";

    const description = doc.createElement("p");
    description.className = "m-0 text-base leading-relaxed text-muted";
    description.textContent = "工坊暂时无法启动，请尝试重新加载。若仍无法打开，可展开下方排障详情复制并反馈。";

    section.appendChild(heading);
    section.appendChild(description);

    const detail = formatExceptionDiagnostic(error).trim();
    if (detail) {
      const details = doc.createElement("details");
      details.className =
        "group/diag mt-2 w-full min-w-0 rounded-md border border-danger/35 bg-black/25 px-2.5 py-1.5 text-xs text-[#f1c4bf]/90";

      const summary = doc.createElement("summary");
      summary.className =
        "flex cursor-pointer list-none items-center gap-1.5 select-none font-medium text-[#f5d3cf] transition-colors hover:text-white [&::-webkit-details-marker]:hidden";
      summary.textContent = "查看排障详情";

      const actions = doc.createElement("div");
      actions.className = "mt-1.5 flex items-center justify-end gap-2";

      const copyButton = doc.createElement("button");
      copyButton.type = "button";
      copyButton.className =
        "cursor-pointer rounded border border-border-strong bg-surface-raised/80 px-2 py-0.5 text-[11px] font-medium text-ink transition-colors hover:bg-surface-raised";
      copyButton.textContent = "复制排障详情";
      copyButton.addEventListener("click", () => {
        void copyToClipboard(detail).then((copied) => {
          if (!copyButton.isConnected) return;
          copyButton.textContent = copied ? "已复制" : "复制失败，请手动选中";
        });
      });
      actions.appendChild(copyButton);

      const pre = doc.createElement("pre");
      pre.className =
        "mt-1.5 mb-0 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-white/8 bg-black/30 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink/90 select-text [overflow-wrap:anywhere]";
      pre.textContent = detail;

      details.appendChild(summary);
      details.appendChild(actions);
      details.appendChild(pre);
      section.appendChild(details);
    }

    const reloadButton = doc.createElement("button");
    reloadButton.type = "button";
    reloadButton.className =
      "inline-flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border border-accent-strong bg-accent px-3 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-strong";
    reloadButton.textContent = "重新加载";
    reloadButton.addEventListener("click", () => {
      (doc.defaultView ?? window).location.reload();
    });
    section.appendChild(reloadButton);

    main.appendChild(section);
    if (root) {
      root.textContent = "";
      root.appendChild(main);
    } else {
      doc.getElementById("cw-startup-failure")?.remove();
      container.appendChild(main);
    }
  } catch {
    // Fallback rendering must never throw a second error.
  }
}
