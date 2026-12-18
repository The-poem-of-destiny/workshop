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
}): { dirty: boolean; dirtyTabs: ReadonlySet<EditorTabId> } {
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
}): ReadonlySet<EditorTabId> {
  const dirty = new Set<EditorTabId>();
  if (fieldsChanged(input.form, input.saved, PROFILE_KEYS)) dirty.add("profile");
  if (input.filesPending || fieldsChanged(input.form, input.saved, RELEASE_KEYS)) dirty.add("release");
  if (input.coverPending || input.galleryPending || fieldsChanged(input.form, input.saved, VISUALS_KEYS)) {
    dirty.add("visuals");
  }
  if (fieldsChanged(input.form, input.saved, ADVANCED_KEYS)) dirty.add("advanced");
  if (input.membershipDirty) dirty.add("manage");
  return dirty;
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

export function resolveEditorStatus(input: {
  anyBusy: boolean;
  recovering?: boolean;
  readOnly: boolean;
  archived: boolean;
  lazyForkEligible?: boolean;
  metadataError?: string | null;
  metadataInvalid: boolean;
  dirtyCount: number;
}): { tone: string; text: string } {
  if (input.recovering) return { tone: "bg-[var(--warning)]", text: "等待核对结果" };
  if (input.anyBusy) return { tone: "bg-[var(--warning)]", text: "正在处理…" };
  if (input.readOnly) return { tone: "bg-[var(--dim)]", text: input.archived ? "项目已归档" : "当前版本已冻结" };
  if (input.metadataError) return { tone: "bg-[var(--danger)]", text: input.metadataError };
  if (input.metadataInvalid) return { tone: "bg-[var(--danger)]", text: "有待修正项" };
  if (input.dirtyCount > 0) return { tone: "bg-[var(--warning)]", text: `草稿未保存（${input.dirtyCount} 处）` };
  return { tone: "bg-[#79c985]", text: input.lazyForkEligible ? "可直接修改" : "草稿已保存" };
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
