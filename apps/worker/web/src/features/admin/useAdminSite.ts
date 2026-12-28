import { parseDiscordInviteUrl } from "@workshop/domain";
import { useState } from "react";
import { api, formatUserError, type JsonValue, type SiteSettings } from "../../api";
import { useLatestRead } from "../../hooks/useLatestRead";
import { parseSiteContent } from "../../lib/siteContent";

type SiteFields = { siteText: string; communityInviteInput: string; announcementInput: string };
function parseExtraObject(text: string): Record<string, JsonValue> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  const parsed = JSON.parse(trimmed) as JsonValue;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("高级扩展内容必须是 JSON 对象");
  }
  return parsed as Record<string, JsonValue>;
}

function buildSitePayload(
  siteText: string,
  communityInviteInput: string,
  announcementInput: string,
): { ok: true; siteContent: Record<string, JsonValue> } | { ok: false; message: string } {
  const extra = parseExtraObject(siteText);
  const checkedInvite = parseDiscordInviteUrl(communityInviteInput);
  if (!checkedInvite.ok) {
    return { ok: false, message: "社区邀请链接格式无效，请输入 https://discord.gg/... 格式的邀请链接。" };
  }
  const siteContent: Record<string, JsonValue> = { ...extra };
  if (checkedInvite.value) siteContent.communityInviteUrl = checkedInvite.value;
  else delete siteContent.communityInviteUrl;
  const announcement = announcementInput.trim();
  if (announcement) siteContent.announcement = announcement;
  else delete siteContent.announcement;
  return { ok: true, siteContent };
}

export function useAdminSite({
  onError,
  onNotice,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [communityInviteInput, setCommunityInviteInput] = useState("");
  const [announcementInput, setAnnouncementInput] = useState("");
  const [siteText, setSiteText] = useState("{}");

  function hydrateSite(siteValue: SiteSettings): void {
    const parsed = parseSiteContent(siteValue);
    setCommunityInviteInput(parsed.customInviteUrl);
    setAnnouncementInput(parsed.announcement);
    setSiteText(JSON.stringify(parsed.extra, null, 2));
  }

  async function saveSite(fields: SiteFields, isCurrent: () => boolean): Promise<void> {
    try {
      const built = buildSitePayload(fields.siteText, fields.communityInviteInput, fields.announcementInput);
      if (!built.ok) {
        onError(built.message);
        return;
      }
      const updated = await api.updateSite({ siteContent: built.siteContent });
      if (!isCurrent()) return;
      hydrateSite(updated);
      onNotice("站点设置已保存。");
    } catch (value) {
      if (isCurrent()) onError(`站点设置保存失败：${formatUserError(value)}`);
    }
  }

  const { load } = useLatestRead({ input: undefined }, () => api.site(), hydrateSite);
  return {
    fields: { siteText, communityInviteInput, announcementInput },
    communityInviteInput,
    setCommunityInviteInput,
    announcementInput,
    setAnnouncementInput,
    siteText,
    setSiteText,
    load,
    saveSite,
  };
}
