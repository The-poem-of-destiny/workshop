export function AuthorGuildNotice({ communityInviteUrl }: { communityInviteUrl?: string | null }) {
  return (
    <div className="workspace-banner is-warning" role="status">
      <div>
        <strong>需要加入社区 Discord 服务器才能创作或编辑</strong>
        <p>
          当前账号未加入自有社区服务器，暂无法创建或编辑作品与合集；已有旧作仍可查看、撤回审核或删除，加入后重新登录即可解锁创作权限。
        </p>
      </div>
      {communityInviteUrl ? (
        <div className="workspace-banner-actions">
          <a href={communityInviteUrl} target="_blank" rel="noopener noreferrer" className="workspace-primary">
            前往社区 Discord 服务器
          </a>
        </div>
      ) : null}
    </div>
  );
}
