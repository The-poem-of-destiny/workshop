import { parseDiscordInviteUrl } from "@workshop/domain";
import { useRef, useState } from "react";
import {
  type AdminProject,
  api,
  formatUserError,
  getSessionGeneration,
  type JsonValue,
  type SiteSettings,
} from "../../api";
import { parseSiteContent } from "../../lib/siteContent";
import type { useAdminMembers } from "./useAdminMembers";
import type { useAdminRecommendations } from "./useAdminRecommendations";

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

function useAdminSiteState({
  onError,
  onNotice,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [communityInviteInput, setCommunityInviteInput] = useState("");
  const [announcementInput, setAnnouncementInput] = useState("");
  const [siteText, setSiteText] = useState("{}");

  function hydrateSite(siteValue: SiteSettings): void {
    setSite(siteValue);
    const parsed = parseSiteContent(siteValue);
    setCommunityInviteInput(parsed.customInviteUrl);
    setAnnouncementInput(parsed.announcement);
    setSiteText(JSON.stringify(parsed.extra, null, 2));
  }

  async function saveSite(): Promise<void> {
    try {
      const built = buildSitePayload(siteText, communityInviteInput, announcementInput);
      if (!built.ok) {
        onError(built.message);
        return;
      }
      const updated = await api.updateSite({ siteContent: built.siteContent });
      hydrateSite(updated);
      onNotice("站点设置已保存。");
    } catch (value) {
      onError(`站点设置保存失败：${formatUserError(value)}`);
    }
  }

  return {
    site,
    communityInviteInput,
    setCommunityInviteInput,
    announcementInput,
    setAnnouncementInput,
    siteText,
    setSiteText,
    hydrateSite,
    saveSite,
  };
}

type AdminDataOptions = Pick<
  ReturnType<typeof useAdminMembers> & ReturnType<typeof useAdminRecommendations>,
  "setMembers" | "setMemberCursor" | "setMemberError" | "resetMemberLoads" | "setRecommendations"
> & { onError: (message: string) => void; onNotice: (message: string) => void };

export function useAdminData({
  setMembers,
  setMemberCursor,
  setMemberError,
  resetMemberLoads,
  setRecommendations,
  onError,
  onNotice,
}: AdminDataOptions) {
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [busy, setBusy] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);
  const refreshGeneration = useRef(0);
  const projectSearchGeneration = useRef(0);
  const siteState = useAdminSiteState({ onError, onNotice });

  async function refresh(): Promise<void> {
    const generation = ++refreshGeneration.current;
    const searchGen = ++projectSearchGeneration.current;
    const sessionGeneration = getSessionGeneration();
    resetMemberLoads();
    setProjectBusy(false);
    setBusy(true);
    setLoadError(null);
    try {
      const [projectList, memberList, siteValue, recommendationList] = await Promise.all([
        api.adminProjects(projectSearch || undefined, undefined, includeDeleted),
        api.adminMembers(),
        api.site(),
        api.recommendations(),
      ]);
      if (generation !== refreshGeneration.current || sessionGeneration !== getSessionGeneration()) return;
      if (searchGen === projectSearchGeneration.current) {
        setProjects(projectList.items);
        setProjectError(null);
      }
      resetMemberLoads();
      setMembers(memberList.items);
      setMemberCursor(memberList.nextCursor);
      setMemberError(null);
      siteState.hydrateSite(siteValue);
      setRecommendations(recommendationList.items);
    } catch (value) {
      if (generation !== refreshGeneration.current || sessionGeneration !== getSessionGeneration()) return;
      const msg = formatUserError(value);
      setLoadError(`管理数据加载失败：${msg}`);
      onError(msg);
    } finally {
      if (generation === refreshGeneration.current && sessionGeneration === getSessionGeneration()) {
        setBusy(false);
      }
    }
  }

  async function searchProjects(nextIncludeDeleted = includeDeleted): Promise<void> {
    const generation = ++projectSearchGeneration.current;
    const sessionGeneration = getSessionGeneration();
    setProjectBusy(true);
    setProjectError(null);
    try {
      const result = await api.adminProjects(projectSearch.trim() || undefined, undefined, nextIncludeDeleted);
      if (generation !== projectSearchGeneration.current || sessionGeneration !== getSessionGeneration()) return;
      setProjects(result.items);
    } catch (value) {
      if (generation !== projectSearchGeneration.current || sessionGeneration !== getSessionGeneration()) return;
      setProjectError(`项目搜索失败：${formatUserError(value)}`);
    } finally {
      if (generation === projectSearchGeneration.current && sessionGeneration === getSessionGeneration()) {
        setProjectBusy(false);
      }
    }
  }

  function toggleIncludeDeleted(checked: boolean): void {
    setIncludeDeleted(checked);
    void searchProjects(checked);
  }

  async function toggleProjectVisibility(project: AdminProject): Promise<void> {
    const next = project.visibility === "public" ? "private" : "public";
    try {
      const result = await api.setVisibility(project.id, project.rowVersion, next);
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id ? { ...item, visibility: next, rowVersion: result.rowVersion } : item,
        ),
      );
      onNotice(next === "private" ? `已将《${project.title}》设为私有（下架）。` : `已恢复公开《${project.title}》。`);
    } catch (value) {
      onError(`更新项目可见性失败：${formatUserError(value)}`);
    }
  }

  async function toggleProjectArchive(project: AdminProject): Promise<void> {
    const next = !project.archivedAt;
    try {
      const result = await api.setArchive(project.id, project.rowVersion, next);
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id ? { ...item, archivedAt: result.archivedAt, rowVersion: result.rowVersion } : item,
        ),
      );
      onNotice(next ? `已归档《${project.title}》。` : `已取消《${project.title}》的归档状态。`);
    } catch (value) {
      onError(`更新项目归档状态失败：${formatUserError(value)}`);
    }
  }

  async function removeAdminProject(project: AdminProject): Promise<void> {
    try {
      await api.deleteProject(project.id, project.rowVersion);
      if (includeDeleted) {
        await searchProjects(true);
      } else {
        setProjects((prev) => prev.filter((item) => item.id !== project.id));
      }
      onNotice(`已删除项目《${project.title}》。`);
    } catch (value) {
      onError(`删除项目失败：${formatUserError(value)}`);
    }
  }

  async function restoreAdminProject(project: AdminProject): Promise<void> {
    try {
      const result = await api.restoreProject(project.id, project.rowVersion);
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id
            ? { ...item, deletedAt: null, visibility: result.visibility, rowVersion: result.rowVersion }
            : item,
        ),
      );
      onNotice(`已恢复项目《${project.title}》，当前默认设为私有状态。`);
    } catch (value) {
      onError(`恢复项目失败：${formatUserError(value)}`);
    }
  }

  return {
    busy,
    loadError,
    projectBusy,
    projectError,
    includeDeleted,
    toggleIncludeDeleted,
    searchProjects,
    toggleProjectVisibility,
    toggleProjectArchive,
    removeAdminProject,
    restoreAdminProject,
    refresh,
    ...siteState,
    projects,
    projectSearch,
    setProjectSearch,
  };
}
