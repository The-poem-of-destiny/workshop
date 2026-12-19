import { Button } from "../../../components/ui/button";

export function AuthorGuildNotice({ communityInviteUrl }: { communityInviteUrl?: string | null }) {
  return (
    <div
      className="workspace-banner is-warning flex flex-col items-stretch justify-between gap-3 rounded-[8px] border border-[var(--border-strong)] border-l-[3px] border-l-[var(--warning)] bg-[var(--surface-raised)] px-4 py-3.5 sm:flex-row sm:items-start sm:gap-4"
      role="status"
    >
      <div className="min-w-0">
        <strong className="text-[15px] font-semibold text-[var(--text)]">
          需要加入社区 Discord 服务器才能创作或编辑
        </strong>
        <p className="m-0 mt-1 text-[13px] leading-[1.55] text-[var(--muted)]">
          当前账号未加入自有社区服务器，暂无法创建或编辑作品与合集；已有旧作仍可查看、撤回审核或删除，加入后重新登录即可解锁创作权限。
        </p>
      </div>
      {communityInviteUrl ? (
        <div className="flex shrink-0 items-center max-sm:w-full">
          <Button asChild variant="default" className="no-underline max-sm:w-full">
            <a href={communityInviteUrl} target="_blank" rel="noopener noreferrer">
              前往社区 Discord 服务器
            </a>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
