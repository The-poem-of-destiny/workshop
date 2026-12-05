import { DEFAULT_COMMUNITY_INVITE_URL } from "@workshop/domain";
import type { useAdminData } from "./useAdminData";

export function AdminSite({
  busy,
  refresh,
  site,
  communityInviteInput,
  setCommunityInviteInput,
  announcementInput,
  setAnnouncementInput,
  siteText,
  setSiteText,
  saveSite,
}: {
  busy: ReturnType<typeof useAdminData>["busy"];
  refresh: ReturnType<typeof useAdminData>["refresh"];
  site: ReturnType<typeof useAdminData>["site"];
  communityInviteInput: string;
  setCommunityInviteInput: (value: string) => void;
  announcementInput: string;
  setAnnouncementInput: (value: string) => void;
  siteText: ReturnType<typeof useAdminData>["siteText"];
  setSiteText: ReturnType<typeof useAdminData>["setSiteText"];
  saveSite: ReturnType<typeof useAdminData>["saveSite"];
}) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>站点设置</h2>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          刷新
        </button>
      </div>
      {site ? <p className="hint">社区邀请链接、站点公告与扩展配置保存后立即生效。</p> : null}

      <h3>社区指引与站点公告</h3>
      <label>
        社区 Discord 邀请链接（留空则默认使用 {DEFAULT_COMMUNITY_INVITE_URL}）
        <input
          type="url"
          value={communityInviteInput}
          placeholder={DEFAULT_COMMUNITY_INVITE_URL}
          onChange={(event) => setCommunityInviteInput(event.target.value)}
        />
        <small className="hint">
          不在首页显著公开暴露，仅在登录验证失败、点击讨论帖提示及「帮助与常见问题」中低调提供。
        </small>
      </label>
      <label>
        全站顶部提示公告（可选，留空则不显示）
        <textarea
          rows={2}
          maxLength={400}
          value={announcementInput}
          placeholder="例如：工坊政策已更新，首次互动前请完成简短确认问答。"
          onChange={(event) => setAnnouncementInput(event.target.value)}
        />
      </label>
      <details>
        <summary>高级扩展配置（JSON）</summary>
        <label>
          其他扩展字段
          <textarea value={siteText} onChange={(event) => setSiteText(event.target.value)} rows={5} />
        </label>
      </details>

      <button type="button" className="primary" onClick={() => void saveSite()}>
        保存站点设置
      </button>
    </section>
  );
}
