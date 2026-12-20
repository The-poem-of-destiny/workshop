import { ArrowLeft, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { AgentSkillToolPanel } from "./AgentSkillToolPanel";
import { FormatMigratorPanel } from "./FormatMigratorPanel";
import { OFFICIAL_TOOLS, type OfficialToolDefinition } from "./registry";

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
      <section className="mx-auto w-full max-w-5xl space-y-4" aria-labelledby="official-tool-active-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" size="sm" variant="ghost" onClick={() => setActiveToolId(null)}>
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            返回官方工具
          </Button>
        </div>
        <header className="space-y-1">
          <h1 id="official-tool-active-title" className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <ActiveIcon aria-hidden="true" className="h-5 w-5 text-primary" />
            {activeTool.title}
          </h1>
          <p className="text-sm text-muted-foreground">{activeTool.summary}</p>
        </header>
        {renderToolPanel(activeTool.id, { canManageToken, onOpenSubmissionToken })}
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-5xl space-y-5" aria-labelledby="official-toolbox-title">
      <header className="space-y-1">
        <h1 id="official-toolbox-title" className="flex items-center gap-2 text-xl font-semibold text-foreground">
          <Wrench aria-hidden="true" className="h-5 w-5 text-primary" />
          官方工具
        </h1>
        <p className="text-sm text-muted-foreground">
          面向作者与玩家的浏览器本地实用工具集，支持离线转换与格式检查，不读写酒馆数据。
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {OFFICIAL_TOOLS.map((tool) => {
          const Icon = tool.icon;
          return (
            <article
              key={tool.id}
              className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/40"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
                    {tool.badge}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-foreground">{tool.title}</h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">{tool.summary}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tool.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              <Button type="button" size="sm" onClick={() => setActiveToolId(tool.id)}>
                打开工具
              </Button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
