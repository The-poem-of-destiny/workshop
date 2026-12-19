import { ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";

export interface DiscordPromptTarget {
  projectTitle: string;
  threadUrl: string;
}

export function DiscordLinkPrompt({
  target,
  communityInviteUrl,
  onClose,
}: {
  target: DiscordPromptTarget | null;
  communityInviteUrl: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent maxWidth="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>前往作品讨论帖</DialogTitle>
          <DialogDescription>
            {target ? `即将打开《${target.projectTitle}》在 Discord 社区中的讨论串。` : ""}
          </DialogDescription>
        </DialogHeader>
        {target ? (
          <div className="grid gap-3.5 px-5 pt-4 pb-5">
            <a
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#4752c4] px-4 py-2 text-sm font-semibold text-white no-underline hover:bg-[#5865f2]"
              href={target.threadUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onClose}
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              <span>打开 Discord 讨论帖</span>
            </a>
            <div className="rounded-lg border border-border bg-white/[0.025] px-3 py-2.5 text-xs leading-relaxed text-dim">
              <p className="mb-1.5 mt-0">
                若打开后显示「无权查看频道」或空白，说明你的账号尚未加入社区服务器或未完成频道身份验证：
              </p>
              <a
                className="font-semibold text-accent-strong underline underline-offset-3"
                href={communityInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onClose}
              >
                先加入社区服务器 →
              </a>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
