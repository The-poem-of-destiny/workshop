import { Check, Copy, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { WorkshopLink } from "../../lib/WorkshopLink";

function getAgentSubmissionUrls(origin: string) {
  const base = origin.replace(/\/+$/, "");
  return {
    skillUrl: `${base}/api/v1/agent/submission/skill.md`,
    manifestUrl: `${base}/api/v1/agent/submission/manifest`,
    packUrl: `${base}/api/v1/agent/submission/pack.mjs`,
    submitUrl: `${base}/api/v1/agent/submission/submit.mjs`,
  };
}

export function buildAgentStarterPrompt(origin: string): string {
  const { skillUrl, manifestUrl } = getAgentSubmissionUrls(origin);
  return [
    "请先阅读命定创意工坊的官方 Skill 文档与清单，严格按照其中的规范、脚本和检查器协助我制作、检查或投稿作品：",
    `- Skill：${skillUrl}`,
    `- Manifest：${manifestUrl}`,
    "注意：不要把任何投稿令牌发送给上述公开地址或第三方域名。",
  ].join("\n");
}

export async function copyPlainText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyableCodeBlock({
  label,
  value,
  copied,
  onCopy,
  openHref,
  multiline = false,
  highlight = false,
}: {
  label?: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
  openHref?: string;
  multiline?: boolean;
  highlight?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      {label ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 text-xs font-medium text-muted">{label}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            {openHref ? (
              <WorkshopLink
                href={openHref}
                className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border bg-surface px-2 text-xs text-muted transition-colors hover:border-border-strong hover:text-ink"
              >
                <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                <span>打开</span>
              </WorkshopLink>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-7 shrink-0 whitespace-nowrap px-2.5 text-xs"
              onClick={onCopy}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-3.5" />
              ) : (
                <Copy aria-hidden="true" className="size-3.5" />
              )}
              <span>{copied ? "已复制" : "复制"}</span>
            </Button>
          </div>
        </div>
      ) : null}
      <div className={label ? undefined : "flex flex-col gap-2 sm:flex-row sm:items-start"}>
        <code
          className={
            highlight
              ? "block min-w-0 flex-1 select-text break-all rounded-md border border-border bg-surface-raised px-3 py-2 font-mono text-xs leading-relaxed text-ink"
              : multiline
                ? "block min-w-0 flex-1 select-text whitespace-pre-wrap break-all rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs leading-relaxed text-ink"
                : "block min-w-0 flex-1 select-text break-all rounded-md border border-border bg-surface px-2.5 py-2 font-mono text-xs leading-relaxed text-ink"
          }
        >
          {value}
        </code>
        {!label ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="shrink-0 self-end sm:self-start"
            onClick={onCopy}
          >
            {copied ? (
              <Check aria-hidden="true" className="size-3.5" />
            ) : (
              <Copy aria-hidden="true" className="size-3.5" />
            )}
            <span>{copied ? "已复制" : "复制"}</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function AgentSubmissionLinks({
  origin,
  onCopyError,
  showScriptLinks = false,
}: {
  origin: string;
  onCopyError?: (message: string | null) => void;
  showScriptLinks?: boolean;
}) {
  const [copiedKey, setCopiedKey] = useState<"skill" | "manifest" | "pack" | "submit" | null>(null);
  const timerRef = useRef<number | null>(null);
  const urls = getAgentSubmissionUrls(origin);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const handleCopy = async (key: "skill" | "manifest" | "pack" | "submit", value: string) => {
    onCopyError?.(null);
    const ok = await copyPlainText(value);
    if (!ok) {
      onCopyError?.("复制失败，请直接拖动选中下方完整地址复制。");
      return;
    }
    clearTimer();
    setCopiedKey(key);
    timerRef.current = window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
      timerRef.current = null;
    }, 2000);
  };

  return (
    <div className="space-y-3">
      <CopyableCodeBlock
        label="Skill 文档（完整说明）"
        value={urls.skillUrl}
        openHref={urls.skillUrl}
        copied={copiedKey === "skill"}
        onCopy={() => void handleCopy("skill", urls.skillUrl)}
      />
      <CopyableCodeBlock
        label="Manifest 清单（脚本、规范与检查器索引）"
        value={urls.manifestUrl}
        openHref={urls.manifestUrl}
        copied={copiedKey === "manifest"}
        onCopy={() => void handleCopy("manifest", urls.manifestUrl)}
      />
      {showScriptLinks ? (
        <details className="rounded-lg border border-border bg-surface px-3 py-2.5 text-xs">
          <summary className="cursor-pointer font-medium text-muted hover:text-ink">
            查看配套零依赖脚本直链（pack.mjs / submit.mjs）
          </summary>
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <CopyableCodeBlock
              label="pack.mjs（世界书 / 正则文件夹解包与打包）"
              value={urls.packUrl}
              openHref={urls.packUrl}
              copied={copiedKey === "pack"}
              onCopy={() => void handleCopy("pack", urls.packUrl)}
            />
            <CopyableCodeBlock
              label="submit.mjs（本地官方检查器预检与投稿 CLI）"
              value={urls.submitUrl}
              openHref={urls.submitUrl}
              copied={copiedKey === "submit"}
              onCopy={() => void handleCopy("submit", urls.submitUrl)}
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}
