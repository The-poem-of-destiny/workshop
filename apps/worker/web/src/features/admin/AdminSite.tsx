import { DEFAULT_COMMUNITY_INVITE_URL } from "@workshop/domain";
import { Button } from "../../components/ui/button";
import { Card, CardHeading } from "../../components/ui/card";
import { FieldHint, FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { ADMIN_CARD_CLASS, ADMIN_INPUT_CLASS, ADMIN_SECTION_TITLE_CLASS, ADMIN_SUBHEADING_CLASS } from "./adminStyles";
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
    <Card className={ADMIN_CARD_CLASS}>
      <CardHeading>
        <h2 className={ADMIN_SECTION_TITLE_CLASS}>站点设置</h2>
        <Button type="button" size="sm" className="max-sm:min-h-11" disabled={busy} onClick={() => void refresh()}>
          刷新
        </Button>
      </CardHeading>
      {site ? <FieldHint>社区邀请链接、站点公告与扩展配置保存后立即生效。</FieldHint> : null}

      <h3 className={ADMIN_SUBHEADING_CLASS}>社区指引与站点公告</h3>
      <FieldLabel className="gap-1.5 font-normal text-muted">
        社区 Discord 邀请链接（留空则默认使用 {DEFAULT_COMMUNITY_INVITE_URL}）
        <Input
          type="url"
          className={ADMIN_INPUT_CLASS}
          value={communityInviteInput}
          placeholder={DEFAULT_COMMUNITY_INVITE_URL}
          onChange={(event) => setCommunityInviteInput(event.target.value)}
        />
        <small className="text-xs leading-normal text-dim">
          不在首页显著公开暴露，仅在登录验证失败、点击讨论帖提示及「帮助与常见问题」中低调提供。
        </small>
      </FieldLabel>
      <FieldLabel className="gap-1.5 font-normal text-muted">
        全站顶部提示公告（可选，留空则不显示）
        <Textarea
          rows={2}
          maxLength={400}
          className="min-h-22 rounded-md bg-surface-muted text-compact"
          value={announcementInput}
          placeholder="例如：工坊政策已更新，首次互动前请完成简短确认问答。"
          onChange={(event) => setAnnouncementInput(event.target.value)}
        />
      </FieldLabel>
      <details className="mb-1">
        <summary className="cursor-pointer text-compact text-muted hover:text-ink">高级扩展配置（JSON）</summary>
        <FieldLabel className="mt-2.5 gap-1.5 font-normal text-muted">
          其他扩展字段
          <Textarea
            className="min-h-22 rounded-md bg-surface-muted font-mono text-compact"
            value={siteText}
            onChange={(event) => setSiteText(event.target.value)}
            rows={5}
          />
        </FieldLabel>
      </details>

      <div>
        <Button type="button" variant="default" className="max-sm:min-h-11" onClick={() => void saveSite()}>
          保存站点设置
        </Button>
      </div>
    </Card>
  );
}
