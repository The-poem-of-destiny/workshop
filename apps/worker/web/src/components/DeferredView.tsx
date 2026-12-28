import { Component, type ErrorInfo, type ReactNode, Suspense } from "react";
import { formatExceptionDiagnostic } from "../lib/api-errors";
import { reportWebDiagnostic } from "../lib/web-diagnostics";
import { Button } from "./ui/button";
import { DiagnosticDetails } from "./ui/diagnostic-details";

export class DeferredBoundary extends Component<
  { title: string; children: ReactNode; fallback: (detail: string | null) => ReactNode },
  { failed: boolean; detail: string | null }
> {
  override state: { failed: boolean; detail: string | null } = { failed: false, detail: null };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, detail: formatExceptionDiagnostic(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[命定创意工坊] ${this.props.title}加载异常`, error, info.componentStack);
    reportWebDiagnostic("error", error);
  }

  override render() {
    return this.state.failed ? this.props.fallback(this.state.detail) : this.props.children;
  }
}

export function DeferredView({ title, children }: { title: string; children: ReactNode }) {
  return (
    <DeferredBoundary
      title={title}
      fallback={(detail) => (
        <section
          className="grid justify-items-start gap-2.5 rounded-lg border border-border bg-surface p-4 shadow-md"
          role="alert"
        >
          <h2 className="m-0 text-base font-semibold text-ink">{title}暂时无法显示</h2>
          <p className="m-0 text-sm leading-[1.55] text-muted">
            请检查网络连接后刷新页面重试，或通过侧栏返回其他页面。
          </p>
          <DiagnosticDetails detail={detail} tone="danger" className="w-full" />
          <Button type="button" onClick={() => window.location.reload()}>
            刷新页面
          </Button>
        </section>
      )}
    >
      <Suspense
        fallback={
          <section
            className="rounded-lg border border-border bg-surface p-4 text-sm text-muted shadow-md"
            role="status"
            aria-live="polite"
          >
            正在加载{title}…
          </section>
        }
      >
        {children}
      </Suspense>
    </DeferredBoundary>
  );
}
