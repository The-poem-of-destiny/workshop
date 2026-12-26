import type { Dispatch, SetStateAction } from "react";
import {
  MAX_CHANGELOG_LENGTH,
  MAX_SUMMARY_LENGTH,
  type ProjectForm,
  type RequirementIssue,
  type TokenEstimateIssue,
} from "../projectMetadata";
import { AuthoringVersionFields } from "./AuthoringVersionFields";
import { EDITOR_CARD_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ImagePicker } from "./ImagePicker";
import { IMAGE_HINT } from "./imageCompression";
import type { MetadataFeedback, MetadataField } from "./useMetadataFeedback";
import type { usePendingImage } from "./usePendingImage";

export type CreateTabId = "profile" | "version" | "advanced";

export const CREATE_TABS: ReadonlyArray<{ id: CreateTabId; label: string; badge: string }> = [
  { id: "profile", label: "作品资料", badge: "必填" },
  { id: "version", label: "版本与封面", badge: "选填" },
  { id: "advanced", label: "进阶声明", badge: "选填" },
];

export type CreateJumpTarget =
  | { tab: "profile"; fieldId: "create-title" | "create-project-type" | "create-summary" }
  | { tab: "version"; fieldId: "create-changelog" | "create-cover" }
  | { tab: "advanced"; kind: "tokenEstimate"; tokenIssue: TokenEstimateIssue }
  | { tab: "advanced"; kind: "requirements"; requirementIssue: RequirementIssue };

export function fieldToCreateTab(field: MetadataField | null): CreateTabId {
  if (!field) return "profile";
  if (
    field === "versionLabel" ||
    field === "schemaVersion" ||
    field === "changelog" ||
    field === "coverPositionX" ||
    field === "coverPositionY" ||
    field === "coverZoom"
  ) {
    return "version";
  }
  if (field === "requirements" || field === "variableUsage" || field === "authorTokenEstimate") return "advanced";
  return "profile";
}

export function resolveCreateStatus(input: {
  busy: boolean;
  coverChecking: boolean;
  canAuthor: boolean;
  uncertain: boolean;
  feedbackError: string | null;
  summaryTooLong: boolean;
  changelogTooLong: boolean;
  coverError: boolean;
  tokenIssue: TokenEstimateIssue | null;
  requirementIssue: RequirementIssue | null;
  requirementError: string | null;
  hasTitle: boolean;
  hasType: boolean;
}): { tone: string; text: string; isError: boolean; jump?: CreateJumpTarget; useFeedbackLocate?: boolean } {
  if (input.busy) return { tone: "bg-warning", text: "正在创建草稿…", isError: false };
  if (input.coverChecking) return { tone: "bg-warning", text: "正在处理封面图…", isError: false };
  if (!input.canAuthor) return { tone: "bg-dim", text: "暂不可创建", isError: false };
  if (input.uncertain) return { tone: "bg-warning", text: "请按原资料重试", isError: false };
  if (input.summaryTooLong) {
    return {
      tone: "bg-danger",
      text: `卡片简介超出 ${MAX_SUMMARY_LENGTH} 字`,
      isError: true,
      jump: { tab: "profile", fieldId: "create-summary" },
    };
  }
  if (input.changelogTooLong) {
    return {
      tone: "bg-danger",
      text: `更新日志超出 ${MAX_CHANGELOG_LENGTH} 字`,
      isError: true,
      jump: { tab: "version", fieldId: "create-changelog" },
    };
  }
  if (input.coverError) {
    return {
      tone: "bg-danger",
      text: "请检查封面图格式或大小",
      isError: true,
      jump: { tab: "version", fieldId: "create-cover" },
    };
  }
  if (input.requirementIssue) {
    return {
      tone: "bg-danger",
      text: input.requirementError ?? "请补全前置依赖、冲突或推荐搭配",
      isError: true,
      jump: { tab: "advanced", kind: "requirements", requirementIssue: input.requirementIssue },
    };
  }
  if (input.tokenIssue) {
    return {
      tone: "bg-danger",
      text: input.tokenIssue.message,
      isError: true,
      jump: { tab: "advanced", kind: "tokenEstimate", tokenIssue: input.tokenIssue },
    };
  }
  if (input.feedbackError) {
    return {
      tone: "bg-danger",
      text: input.feedbackError,
      isError: true,
      useFeedbackLocate: true,
    };
  }
  if (!input.hasTitle) {
    return {
      tone: "bg-warning",
      text: "请填写标题",
      isError: false,
      jump: { tab: "profile", fieldId: "create-title" },
    };
  }
  if (!input.hasType) {
    return {
      tone: "bg-warning",
      text: "请选择主要分类",
      isError: false,
      jump: { tab: "profile", fieldId: "create-project-type" },
    };
  }
  return { tone: "bg-[#79c985]", text: "可以创建草稿", isError: false };
}

export function CreateVersionAndCoverPanel({
  form,
  feedback,
  setForm,
  readOnly,
  cover,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  readOnly: boolean;
  cover: ReturnType<typeof usePendingImage>;
}) {
  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="初始版本与封面（选填）"
        scopeLabel="创建后也可随时修改"
        description="提前填好版本号、初始更新日志和作品封面（16:9 基准：PC 卡片、列表、详情与发现页完整展示，中间 4:3 区域用于移动端卡片与发现页）；世界书、正则和开局设定会在点击「创建草稿」后紧接着上传。"
      />

      <AuthoringVersionFields form={form} feedback={feedback} setForm={setForm} disabled={readOnly} creating />

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="m-0 text-[15px] font-semibold text-ink">作品封面（16:9 基准 / 移动端 4:3）</h4>
          <span className="rounded-full border border-white/[0.16] bg-surface-raised px-[9px] py-[2px] text-[11px] text-muted">
            创建时上传
          </span>
        </div>
        {feedback.coverError}
        <ImagePicker
          id="create-cover"
          label="选择封面图"
          hint={`${IMAGE_HINT}外框对应 16:9 基准（PC 卡片、列表、详情与发现页），中间 4:3 虚线框为移动端卡片/发现展示区；放大后可全方向拖拽构图，点击「创建草稿」一并上传。`}
          disabled={readOnly}
          currentUrl={null}
          currentAlt={form.title || "新项目封面"}
          pending={cover.pending}
          checking={cover.checking}
          error={cover.error}
          crop={{
            posX: Number(form.coverPositionX),
            posY: Number(form.coverPositionY),
            zoom: Number(form.coverZoom),
            onChange: ({ posX, posY, zoom }) =>
              setForm((previous) => ({
                ...previous,
                coverPositionX: String(posX),
                coverPositionY: String(posY),
                coverZoom: String(zoom),
              })),
          }}
          onPick={(file) => {
            setForm((previous) => ({
              ...previous,
              coverPositionX: "50",
              coverPositionY: "50",
              coverZoom: "1",
            }));
            void cover.pick(file);
          }}
          onClear={() => {
            cover.clear();
            setForm((previous) => ({
              ...previous,
              coverPositionX: "50",
              coverPositionY: "50",
              coverZoom: "1",
            }));
          }}
        />
      </section>
    </div>
  );
}
