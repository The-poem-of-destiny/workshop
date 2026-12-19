import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { AuthorProject } from "../../../api";
import {
  type MetadataIssue,
  type ProjectForm,
  parseAuthorTokenEstimateForm,
  type RequirementIssue,
  type TokenEstimateIssue,
} from "../projectMetadata";
import type { EditorTabId } from "./EditorWorkspaceChrome";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { BeforeLocateResult, MetadataField } from "./useMetadataFeedback";
import type { usePendingCover } from "./usePendingImage";

const PROFILE_KEYS: ReadonlyArray<keyof ProjectForm> = [
  "title",
  "summary",
  "description",
  "projectType",
  "includedTypes",
  "tags",
  "discordThreadUrl",
];
const RELEASE_KEYS: ReadonlyArray<keyof ProjectForm> = ["versionLabel", "schemaVersion", "changelog"];
const VISUALS_KEYS: ReadonlyArray<keyof ProjectForm> = ["coverPositionX", "coverPositionY", "coverZoom"];
const ADVANCED_KEYS: ReadonlyArray<keyof ProjectForm> = ["requirements", "variableUsage", "authorTokenEstimate"];

function fieldsChanged(form: ProjectForm, saved: ProjectForm, keys: ReadonlyArray<keyof ProjectForm>): boolean {
  return keys.some((key) => JSON.stringify(form[key]) !== JSON.stringify(saved[key]));
}

export function resolveEditorDirtyState(input: {
  form: ProjectForm;
  saved: ProjectForm;
  metadataDirty: boolean;
  parsingAssets: number;
  coverChecking: boolean;
  coverPending: boolean;
  galleryPending: boolean;
  pendingFileLabels: readonly string[];
  membershipDirty: boolean;
}): { dirty: boolean; dirtyTabs: ReturnType<typeof collectDirtyTabs> } {
  const dirty =
    input.metadataDirty ||
    input.parsingAssets > 0 ||
    input.coverChecking ||
    input.coverPending ||
    input.galleryPending ||
    input.pendingFileLabels.length > 0;
  const dirtyTabs = collectDirtyTabs({
    form: input.form,
    saved: input.saved,
    coverPending: input.coverPending,
    galleryPending: input.galleryPending,
    filesPending: input.pendingFileLabels.length > 0,
    membershipDirty: input.membershipDirty,
  });
  return { dirty, dirtyTabs };
}

function collectDirtyTabs(input: {
  form: ProjectForm;
  saved: ProjectForm;
  coverPending: boolean;
  galleryPending: boolean;
  filesPending: boolean;
  membershipDirty: boolean;
}): {
  all: ReadonlySet<EditorTabId>;
  draft: ReadonlySet<EditorTabId>;
  livePending: boolean;
} {
  const draft = new Set<EditorTabId>();
  if (fieldsChanged(input.form, input.saved, PROFILE_KEYS)) draft.add("profile");
  if (input.filesPending || fieldsChanged(input.form, input.saved, RELEASE_KEYS)) draft.add("release");
  if (input.coverPending || fieldsChanged(input.form, input.saved, VISUALS_KEYS)) draft.add("visuals");
  if (fieldsChanged(input.form, input.saved, ADVANCED_KEYS)) draft.add("advanced");
  const all = new Set<EditorTabId>(draft);
  if (input.galleryPending) all.add("visuals");
  if (input.membershipDirty) all.add("manage");
  return { all, draft, livePending: input.galleryPending || input.membershipDirty };
}

export function collectPendingFileLabels(assets: ReturnType<typeof useDraftAssetSelection>): string[] {
  const labels: string[] = [];
  if (assets.worldbook && !assets.worldbookUploaded) labels.push("世界书");
  if (assets.regexAssets.length > 0 && !assets.regexUploaded) labels.push("正则");
  if (assets.startAsset && !assets.startUploaded) labels.push("开局设定");
  return labels;
}

export function isHiddenPublishedProject(project: AuthorProject["project"]): boolean {
  return Boolean(project.publishedVersionId && project.visibility !== "public");
}

export function formatVersionBadge(label: string | null | undefined, fallback: string): string {
  const trimmed = (label ?? "").trim();
  if (!trimmed) return fallback;
  return /^v/i.test(trimmed) ? trimmed : `v${trimmed}`;
}

export function fieldToEditorTab(field: MetadataField | null): EditorTabId {
  if (!field) return "profile";
  if (RELEASE_KEYS.includes(field)) return "release";
  if (VISUALS_KEYS.includes(field)) return "visuals";
  if (ADVANCED_KEYS.includes(field)) return "advanced";
  return "profile";
}

export function beforeLocateEditorField(
  field: MetadataField | null,
  activeTab: EditorTabId,
  metadataIssue: MetadataIssue | null,
  setActiveTab: Dispatch<SetStateAction<EditorTabId>>,
  jumpToMetadataIssue: (issue: MetadataIssue | null) => void,
): BeforeLocateResult {
  if (
    metadataIssue &&
    ((field === "authorTokenEstimate" && metadataIssue.tab === "advanced" && metadataIssue.kind === "tokenEstimate") ||
      (field === "requirements" && metadataIssue.tab === "advanced" && metadataIssue.kind === "requirements"))
  ) {
    jumpToMetadataIssue(metadataIssue);
    return "handled";
  }
  const targetTab = fieldToEditorTab(field);
  if (targetTab !== activeTab) {
    setActiveTab(targetTab);
    return "switched";
  }
  return undefined;
}

export interface EditorLockContext {
  canAuthor: boolean;
  archived: boolean;
  hiddenPublished: boolean;
  underReview: boolean;
  publishedWorking: boolean;
  workingVersionFrozen: boolean;
  lazyForkEligible: boolean;
  hasPublished: boolean;
}

export function resolveEditorLockContext(
  entry: AuthorProject,
  workingVersionId: string | null,
  access: {
    workingVersionFrozen: boolean;
    underReview: boolean;
    hiddenPublished: boolean;
    lazyForkEligible: boolean;
  },
  canAuthor: boolean,
): EditorLockContext {
  const publishedWorking = Boolean(workingVersionId && entry.project.publishedVersionId === workingVersionId);
  return {
    canAuthor,
    archived: Boolean(entry.project.archivedAt),
    hiddenPublished: access.hiddenPublished,
    underReview: access.underReview,
    publishedWorking,
    workingVersionFrozen: access.workingVersionFrozen,
    lazyForkEligible: access.lazyForkEligible,
    hasPublished: Boolean(entry.project.publishedVersionId),
  };
}

export function resolveReadOnlyReason(lock: EditorLockContext): string | null {
  if (!lock.canAuthor) {
    return "当前账号暂未加入社区服务器，仅支持只读查看；加入并重新登录后可继续编辑。";
  }
  if (lock.archived) {
    return "作品已归档，已锁定草稿编辑与文件上传；如需继续修改，请先前往「合集、记录与管理」取消归档。";
  }
  if (lock.hiddenPublished) {
    return "作品已设为仅自己可见，已锁定新版本编辑；请先点击上方「公开展示」，再继续修改或新建版本。";
  }
  if (lock.lazyForkEligible) {
    return null;
  }
  if (lock.underReview && lock.workingVersionFrozen) {
    return "当前版本正在审核中，内容已冻结；可点击上方「撤回审核并继续修改」，或点击顶栏「新建版本」创建新草稿。";
  }
  if (lock.publishedWorking) {
    return "当前版本已公开发布并冻结；如需继续修改，请点击顶栏「新建版本」。";
  }
  if (lock.workingVersionFrozen) {
    return "当前版本已冻结；如需重新修改，请点击顶栏「新建版本」。";
  }
  return null;
}

export function resolveEditorSubtitle(input: {
  activeTab: EditorTabId;
  lock: EditorLockContext;
  draftVersionLabel: string;
}): string {
  if (input.activeTab === "manage") {
    return "本页设置操作后立即生效，与左侧草稿内容相互独立";
  }
  if (!input.lock.canAuthor) {
    return "只读查看 · 加入社区服务器并重新登录后可编辑或提交";
  }
  if (input.lock.archived) {
    return input.lock.hiddenPublished
      ? "作品已归档且仅自己可见 · 恢复公开后读者才能访问，取消归档后才能继续提交"
      : "作品已归档 · 已锁定新版本提交，线上版本仍可正常访问与安装";
  }
  if (input.lock.hiddenPublished) {
    return "作品已设为仅自己可见 · 公开展示后可继续修改或新建版本";
  }
  if (input.lock.underReview && input.lock.workingVersionFrozen) {
    return input.lock.hasPublished
      ? `当前版本正在审核（${input.draftVersionLabel}） · 线上已公开版本不受影响`
      : `当前版本正在审核（${input.draftVersionLabel}） · 审核期间不会公开`;
  }
  if (input.lock.lazyForkEligible) {
    return input.lock.hasPublished
      ? `保存草稿或上传文件时自动创建新版本草稿，不影响已公开版本 · 当前版本 ${input.draftVersionLabel}`
      : `保存草稿或上传文件时自动创建新版本草稿 · 当前版本 ${input.draftVersionLabel}`;
  }
  if (!input.lock.hasPublished) {
    return `草稿尚未公开 · 当前草稿 ${input.draftVersionLabel}`;
  }
  return `送审前的草稿修改不会影响已公开版本 · 当前草稿 ${input.draftVersionLabel}`;
}

export function resolveEditorStatus(input: {
  anyBusy: boolean;
  recovering?: boolean;
  readOnly: boolean;
  lock: EditorLockContext;
  metadataError?: string | null;
  metadataInvalid: boolean;
  draftDirtyCount: number;
  livePending: boolean;
}): { tone: string; text: string } {
  if (input.recovering) return { tone: "bg-[var(--warning)]", text: "等待核对结果" };
  if (input.anyBusy) return { tone: "bg-[var(--warning)]", text: "正在处理…" };
  if (input.readOnly) {
    if (input.lock.archived) return { tone: "bg-[var(--dim)]", text: "项目已归档" };
    if (!input.lock.canAuthor) return { tone: "bg-[var(--dim)]", text: "无创作权限（只读）" };
    if (input.lock.hiddenPublished) return { tone: "bg-[var(--warning)]", text: "仅自己可见（已锁定）" };
    if (input.lock.underReview && input.lock.workingVersionFrozen) {
      return { tone: "bg-[var(--warning)]", text: "审核中（版本已冻结）" };
    }
    if (input.lock.publishedWorking) return { tone: "bg-[#79c985]", text: "已公开（版本已冻结）" };
    return { tone: "bg-[var(--dim)]", text: "当前版本已冻结" };
  }
  if (input.metadataError) return { tone: "bg-[var(--danger)]", text: input.metadataError };
  if (input.metadataInvalid) return { tone: "bg-[var(--danger)]", text: "有待修正项" };
  if (input.draftDirtyCount > 0) {
    return { tone: "bg-[var(--warning)]", text: `草稿未保存（${input.draftDirtyCount} 处）` };
  }
  if (input.livePending) {
    return {
      tone: "bg-[var(--warning)]",
      text: input.lock.lazyForkEligible ? "可直接修改 · 另有待保存项" : "草稿已保存 · 另有待保存项",
    };
  }
  return { tone: "bg-[#79c985]", text: input.lock.lazyForkEligible ? "可直接修改" : "草稿已保存" };
}

export function useUnsavedProtection(active: boolean, onDirtyChange?: (dirty: boolean) => void): void {
  useEffect(() => {
    onDirtyChange?.(active);
    const protect = (event: BeforeUnloadEvent): void => {
      if (!active) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", protect);
    };
  }, [active, onDirtyChange]);
}

export function resolvePublicStatusLabel(project: AuthorProject["project"]): string {
  if (!project.publishedVersionId) return "尚未发布";
  return project.visibility === "public" ? "公开展示中" : "未公开";
}

export function hasAdvancedContent(form: ProjectForm): boolean {
  return (
    form.variableUsage.entries.length > 0 ||
    form.requirements.dependencies.length > 0 ||
    form.requirements.conflicts.length > 0 ||
    (form.requirements.recommended?.length ?? 0) > 0 ||
    form.requirements.notes.trim().length > 0 ||
    Boolean(parseAuthorTokenEstimateForm(form.authorTokenEstimate).value)
  );
}

export function resolveEditorCrop(cover: ReturnType<typeof usePendingCover>, form: ProjectForm) {
  return cover.pending
    ? cover.crop
    : {
        coverPositionX: Number(form.coverPositionX),
        coverPositionY: Number(form.coverPositionY),
        coverZoom: Number(form.coverZoom),
      };
}

export function resolveTabBadge(
  id: EditorTabId,
  loading: boolean,
  entryCount: number,
  advancedFilled: boolean,
): string | null {
  if (id === "release") return loading ? "…" : `${entryCount} 条`;
  if (id === "advanced") return advancedFilled ? "已填" : "选填";
  return null;
}

export function useEditorIssueFocus(
  setActiveTab: Dispatch<SetStateAction<EditorTabId>>,
  selectTab: (id: EditorTabId) => void,
) {
  const focusNonceRef = useRef(0);
  const handledFieldFocusNonce = useRef(0);
  const [fieldFocusRequest, setFieldFocusRequest] = useState<{ nonce: number; fieldId: string } | null>(null);
  const [tokenFocusRequest, setTokenFocusRequest] = useState<{ nonce: number; issue: TokenEstimateIssue } | null>(null);
  const [requirementFocusRequest, setRequirementFocusRequest] = useState<{
    nonce: number;
    issue: RequirementIssue;
  } | null>(null);

  const clearFieldFocus = useCallback((nonce: number) => {
    setFieldFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  const clearTokenFocus = useCallback((nonce: number) => {
    setTokenFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  const clearRequirementFocus = useCallback((nonce: number) => {
    setRequirementFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  useEffect(() => {
    if (!fieldFocusRequest || fieldFocusRequest.nonce === handledFieldFocusNonce.current) return;
    const target = document.getElementById(fieldFocusRequest.fieldId);
    handledFieldFocusNonce.current = fieldFocusRequest.nonce;
    clearFieldFocus(fieldFocusRequest.nonce);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.focus();
  }, [fieldFocusRequest, clearFieldFocus]);

  function jumpToMetadataIssue(issue: MetadataIssue | null): void {
    if (!issue) {
      selectTab("profile");
      return;
    }
    focusNonceRef.current += 1;
    const nonce = focusNonceRef.current;
    setActiveTab(issue.tab);
    if (issue.tab === "advanced") {
      if (issue.kind === "tokenEstimate") {
        setTokenFocusRequest({ nonce, issue: issue.tokenIssue });
      } else {
        setRequirementFocusRequest({ nonce, issue: issue.requirementIssue });
      }
      return;
    }
    setFieldFocusRequest({ nonce, fieldId: issue.fieldId });
  }

  function focusTabField(tab: EditorTabId, fieldId: string): void {
    focusNonceRef.current += 1;
    const nonce = focusNonceRef.current;
    setActiveTab(tab);
    setFieldFocusRequest({ nonce, fieldId });
  }

  return {
    tokenFocusRequest,
    requirementFocusRequest,
    clearTokenFocus,
    clearRequirementFocus,
    focusTabField,
    jumpToMetadataIssue,
  };
}
