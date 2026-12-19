import { WS_PRIMARY_BTN } from "../workspaceStyles";

export function AuthorGuildNotice({ communityInviteUrl }: { communityInviteUrl?: string | null }) {
  return (
    <div
      className="workspace-banner flex items-start justify-between gap-4 rounded-md border border-border-strong border-l-[3px] border-l-warning bg-surface-raised px-4 py-3.5 max-[560px]:flex-col"
      role="status"
    >
      <div>
        <strong className="text-base text-ink">需要加入社区 Discord 服务器才能创作或编辑</strong>
        <p className="mb-0 mt-1 text-compact leading-normal text-muted">
          当前账号未加入自有社区服务器，暂无法创建或编辑作品与合集；已有旧作仍可查看、撤回审核或删除，加入后重新登录即可解锁创作权限。
        </p>
      </div>
      {communityInviteUrl ? (
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={communityInviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`${WS_PRIMARY_BTN} min-h-9 px-3.5 no-underline`}
          >
            前往社区 Discord 服务器
          </a>
        </div>
      ) : null}
    </div>
  );
}
