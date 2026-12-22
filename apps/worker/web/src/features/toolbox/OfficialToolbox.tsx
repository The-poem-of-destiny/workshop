import { ArrowLeft, ChevronRight, ShieldCheck, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { AgentSkillToolPanel } from "./AgentSkillToolPanel";
import { FormatMigratorPanel } from "./FormatMigratorPanel";
import { OFFICIAL_TOOLS, type OfficialToolDefinition } from "./registry";

const SURFACE = "rounded-2xl border border-border-strong bg-surface shadow-lg";
const ICON_BOX =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-strong";

function OfficialBadge({ label }: { label: string }) {
  return (
    <Badge tone="accent" size="pill" className="text-[11px]">
      <ShieldCheck aria-hidden="true" className="size-3 text-accent" />
      {label}
    </Badge>
  );
}

function renderToolPanel(toolId: string, options: { canManageToken: boolean; onOpenSubmissionToken?: () => void }) {
  if (toolId === "agent-skill") {
    return (
      <AgentSkillToolPanel
        canManageToken={options.canManageToken}
        onOpenSubmissionToken={options.onOpenSubmissionToken}
      />
    );
  }
  if (toolId === "format-migrator") return <FormatMigratorPanel />;
  return null;
}

export function OfficialToolbox({
  initialToolId = null,
  initialToolNonce = 0,
  onInitialToolConsumed,
  canManageToken = false,
  onOpenSubmissionToken,
}: {
  initialToolId?: string | null;
  initialToolNonce?: number;
  onInitialToolConsumed?: () => void;
  canManageToken?: boolean;
  onOpenSubmissionToken?: () => void;
}) {
  const [activeToolId, setActiveToolId] = useState<string | null>(initialToolId);

  useEffect(() => {
    if (!initialToolId || !initialToolNonce) return;
    setActiveToolId(initialToolId);
    onInitialToolConsumed?.();
  }, [initialToolId, initialToolNonce, onInitialToolConsumed]);

  const activeTool: OfficialToolDefinition | null = OFFICIAL_TOOLS.find((tool) => tool.id === activeToolId) ?? null;

  if (activeTool) {
    const ActiveIcon = activeTool.icon;
    return (
      <section className="mx-auto w-full max-w-5xl space-y-5" aria-labelledby="official-tool-active-title">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Button type="button" size="sm" variant="ghost" onClick={() => setActiveToolId(null)}>
            <ArrowLeft aria-hidden="true" className="size-4" />
            返回官方工具
          </Button>
          <nav className="flex flex-wrap gap-1.5" aria-label="切换官方工具">
            {OFFICIAL_TOOLS.map((tool) => {
              const selected = tool.id === activeTool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setActiveToolId(tool.id)}
                  className={`min-h-8 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    selected
                      ? "border-accent-border bg-accent-soft text-accent-strong"
                      : "border-border bg-surface text-muted hover:border-border-strong hover:text-ink"
                  }`}
                >
                  {tool.title}
                </button>
              );
            })}
          </nav>
        </div>

        <header className={`${SURFACE} flex items-start gap-3.5 border-t-accent/45 p-5 sm:p-6`}>
          <span className={ICON_BOX}>
            <ActiveIcon aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                id="official-tool-active-title"
                className="m-0 font-serif text-heading font-semibold text-ink max-sm:text-md"
              >
                {activeTool.title}
              </h1>
              <OfficialBadge label={activeTool.badge} />
            </div>
            <p className="m-0 text-sm leading-relaxed text-muted">{activeTool.summary}</p>
          </div>
        </header>

        {renderToolPanel(activeTool.id, { canManageToken, onOpenSubmissionToken })}
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6" aria-labelledby="official-toolbox-title">
      <header className={`${SURFACE} flex items-start gap-3.5 border-t-accent/45 p-5 sm:p-6`}>
        <span className={ICON_BOX}>
          <Wrench aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              id="official-toolbox-title"
              className="m-0 font-serif text-display font-semibold text-ink max-sm:text-heading"
            >
              官方工具
            </h1>
            <Badge tone="muted" size="xs">
              共 {OFFICIAL_TOOLS.length} 项 · 本地运行
            </Badge>
          </div>
          <p className="m-0 max-w-2xl text-sm leading-relaxed text-muted">
            面向作者与玩家的浏览器本地实用工具集，支持离线转换与格式检查，不读写酒馆数据。
          </p>
        </div>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        {OFFICIAL_TOOLS.map((tool) => {
          const Icon = tool.icon;
          return (
            <article
              key={tool.id}
              className={`${SURFACE} group flex flex-col justify-between gap-5 p-5 transition-colors hover:border-accent/50 hover:bg-surface-raised sm:p-6`}
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <span className={ICON_BOX}>
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <OfficialBadge label={tool.badge} />
                </div>
                <div className="space-y-1.5">
                  <h2 className="m-0 text-md font-semibold text-ink transition-colors group-hover:text-accent-strong">
                    {tool.title}
                  </h2>
                  <p className="m-0 text-compact leading-relaxed text-muted">{tool.summary}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tool.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-border bg-surface-muted px-2 py-0.5 text-[11px] text-dim"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              <div className="border-t border-border pt-4">
                <Button type="button" size="sm" className="h-9 w-full" onClick={() => setActiveToolId(tool.id)}>
                  打开工具
                  <ChevronRight aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
