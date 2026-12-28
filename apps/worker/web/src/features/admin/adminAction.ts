import type { Recommendation } from "../../api";
import { type MemberAction, memberRoleLabel } from "./useAdminMembers";
import type { ProjectAction } from "./useAdminProjects";
import type { RecommendationDraft } from "./useAdminRecommendations";
import type { useAdminSite } from "./useAdminSite";

export type AdminAction =
  | MemberAction
  | ProjectAction
  | { kind: "site"; fields: ReturnType<typeof useAdminSite>["fields"] }
  | { kind: "save"; draft: RecommendationDraft }
  | { kind: "remove"; item: Recommendation };

export function describe(action: AdminAction) {
  switch (action.kind) {
    case "site":
      return { title: "保存站点设置", description: "社区邀请链接与顶部公告将立即生效。请确认输入内容。" };
    case "visibility": {
      const title = action.project.visibility === "public" ? "设为私有（从公开列表下架）" : "恢复公开展示";
      return { title, description: `确定将《${action.project.title}》${title}吗？` };
    }
    case "archive": {
      const { title, archivedAt } = action.project;
      return {
        title: archivedAt ? "取消归档" : "归档作品",
        description: archivedAt
          ? `确定取消《${title}》的归档状态吗？`
          : `确定将《${title}》归档吗？归档后不会出现在「发现」推荐中，且无法提交新版本。`,
      };
    }
    case "delete":
      return {
        title: "删除项目",
        description: `确定删除项目《${action.project.title}》（作者：${action.project.author.name}）吗？删除后该项目将不再在公开目录和作者工作区显示。`,
        confirmLabel: "确认删除",
        danger: true,
        expectedInput: action.project.title,
        expectedLabel: "请复制并输入以下项目名称以确认删除：",
      };
    case "restore":
      return {
        title: "恢复项目",
        description: `确定恢复已删除项目《${action.project.title}》（作者：${action.project.author.name}）吗？恢复后项目默认处于私有状态，确认内容无误后再决定是否恢复公开。`,
        confirmLabel: "确认恢复",
      };
    case "role": {
      const { member, role } = action;
      return {
        title: "确认修改成员角色",
        description: `将把 ${member.globalName || member.username} 的角色从「${memberRoleLabel(member.role)}」改为「${memberRoleLabel(role)}」。该成员的所有会话将被撤销，需要重新登录。`,
        confirmLabel: "确认修改",
      };
    }
    case "ban": {
      const name = action.member.globalName || action.member.username;
      return action.banned
        ? {
            title: "确认封禁成员",
            description: `封禁 ${name} 后，该成员将无法浏览、下载、互动、创作或管理；仅保留查看并删除自己已有项目与退出登录的权限。`,
            confirmLabel: "确认封禁",
            danger: true,
            expectedInput: name,
            expectedLabel: "请复制并输入以下成员名称以确认封禁：",
          }
        : {
            title: "确认解封成员",
            description: `解封 ${name} 后，该成员将立即恢复工坊的正常使用权限。`,
            confirmLabel: "确认解封",
          };
    }
    case "save":
      return {
        title: "保存编辑精选",
        description: `将以你的名义，为《${action.draft.project.title}》保存时的公开版本新增或更新推荐。其他人的推荐不受影响。`,
      };
    case "remove":
      return {
        title: "移除编辑精选",
        description: `将把《${action.item.project.title}》从编辑精选中移除，站点首页不再展示这条推荐。`,
        confirmLabel: "移除",
        danger: true,
      };
  }
}
