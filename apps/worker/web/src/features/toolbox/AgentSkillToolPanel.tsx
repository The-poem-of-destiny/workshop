import { KeyRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { copyToClipboard } from "../../lib/clipboard";
import { AgentSubmissionLinks, buildAgentStarterPrompt, CopyableCodeBlock } from "../account/AgentSubmissionLinks";

const CARD_CLASS = "rounded-2xl border border-border-strong bg-surface-raised p-5 shadow-md sm:p-6";

function SectionHead({
  step,
  title,
  desc,
  bordered,
}: {
  step: string;
  title: string;
  desc: string;
  bordered?: boolean;
}) {
  return (
    <div className={bordered ? "space-y-1.5 border-b border-border pb-3.5" : "min-w-0 space-y-1.5"}>
      <div className="flex items-center gap-2">
        <Badge tone="accent" size="sm" className="font-mono text-[11px]" aria-hidden="true">
          {step}
        </Badge>
        <h2 className="m-0 text-base font-semibold text-ink">{title}</h2>
      </div>
      <p className="m-0 text-xs leading-relaxed text-muted">{desc}</p>
    </div>
  );
}

export function AgentSkillToolPanel({
  canManageToken = false,
  onOpenSubmissionToken,
}: {
  canManageToken?: boolean;
  onOpenSubmissionToken?: () => void;
}) {
  const [promptCopied, setPromptCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const starterPrompt = buildAgentStarterPrompt(origin);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const handleCopyPrompt = async () => {
    setCopyError(null);
    const ok = await copyToClipboard(starterPrompt);
    if (!ok) {
      setCopyError("复制失败，请直接拖动选中下方文本复制。");
      return;
    }
    clearTimer();
    setPromptCopied(true);
    timerRef.current = window.setTimeout(() => {
      setPromptCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  return (
    <div className="space-y-4">
      {copyError ? (
        <div
          className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-xs text-danger"
          role="alert"
        >
          {copyError}
        </div>
      ) : null}

      <section className={`${CARD_CLASS} space-y-4`}>
        <SectionHead
          step="01"
          title="Skill 与 Manifest 地址"
          desc="公开地址无需登录，可直接发给 AI 工具拉取最新创作规范、解包/打包脚本与官方本地检查器。"
          bordered
        />
        <AgentSubmissionLinks origin={origin} showScriptLinks onCopyError={setCopyError} />
      </section>

      <section className={`${CARD_CLASS} space-y-4`}>
        <SectionHead
          step="02"
          title="给 AI 工具的开箱提示词"
          desc="直接粘贴给常用的 AI 编程或对话工具，它会自行读取 Skill 与清单并按工坊规范协助处理文件。"
          bordered
        />
        <CopyableCodeBlock
          label="提示词模板"
          value={starterPrompt}
          copied={promptCopied}
          onCopy={() => void handleCopyPrompt()}
          multiline
        />
      </section>

      <section className={`${CARD_CLASS} flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between`}>
        <SectionHead
          step="03"
          title="作者投稿令牌（可选）"
          desc="仅在本地编写、打包或自检时可不配令牌；如果要让 AI 直接创建草稿、上传文件或送审，可在此管理你的个人投稿令牌。"
        />
        {canManageToken && onOpenSubmissionToken ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="shrink-0 self-start sm:self-center"
            onClick={onOpenSubmissionToken}
          >
            <KeyRound aria-hidden="true" className="size-3.5" />
            <span>管理投稿令牌</span>
          </Button>
        ) : (
          <span className="inline-flex shrink-0 self-start rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-muted sm:self-center">
            登录后可在此生成或管理投稿令牌
          </span>
        )}
      </section>
    </div>
  );
}
