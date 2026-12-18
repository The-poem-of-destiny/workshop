import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import { WORKSHOP_LIMITS } from "@workshop/domain";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, formatApiErrorMessage } from "../../../api";
import { FieldError } from "../../../components/ui/field";
import {
  countCodePoints,
  MAX_CHANGELOG_LENGTH,
  MAX_SUMMARY_LENGTH,
  type ProjectForm,
  requirementStatus,
  tokenEstimateError,
} from "../projectMetadata";

export type MetadataField = keyof ProjectForm;
export type BeforeLocateResult = "handled" | "switched" | undefined;
type Field = MetadataField;
type Errors = Partial<Record<Field, string>>;
const coverHint = "封面构图无效，请重新调整位置和缩放。";

// Only field names from our own form are routable. Don't render raw validator
// errors (which may contain English, technical details or submitted values).
function rejectedFields(reason: unknown, form: ProjectForm): Errors | null {
  if (!(reason instanceof ApiError) || reason.status !== 400) return null;
  const details = reason.details;
  if (!details || typeof details !== "object" || !("fieldErrors" in details)) return null;
  const fields = details.fieldErrors;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
  const hints: Record<Field, string> = {
    title: form.title.trim()
      ? `请将标题缩短到 ${WORKSHOP_LIMITS.projectTitleMaxLength} 个字符以内。`
      : "请填写作品标题。",
    summary: `请将卡片简介缩短到 ${MAX_SUMMARY_LENGTH} 字以内。`,
    description: "请将作品详细介绍缩短到 100000 个字符以内。",
    changelog: `请将更新日志缩短到 ${MAX_CHANGELOG_LENGTH} 字以内。`,
    versionLabel: "版本号最多 80 个字符，请缩短或留空。",
    projectType: "请重新选择主要分类。",
    includedTypes: "请重新选择其他类型，不能与主要分类重复。",
    schemaVersion: "适配卡版本最多 32 个字符，请缩短或留空。",
    discordThreadUrl: "请粘贴本社区的 Discord 讨论帖链接，或留空。",
    tags: "请移除重复、空白或超过 100 字的标签。",
    requirements: "请检查依赖、冲突与推荐搭配的对象和说明，移除不需要的条目。",
    variableUsage: "请检查变量路径是否为空或重复，补全或移除相应声明。",
    authorTokenEstimate: "请检查 Token 占用标注，填写有效的范围或清空手动值。",
    coverPositionX: coverHint,
    coverPositionY: coverHint,
    coverZoom: coverHint,
  };
  const errors: Errors = {};
  for (const [name, messages] of Object.entries(fields)) {
    if (
      !Object.hasOwn(hints, name) ||
      !Array.isArray(messages) ||
      !messages.some((m) => typeof m === "string" && m.trim())
    )
      continue;
    const field = name as Field;
    const discord =
      field === "discordThreadUrl" &&
      messages.find((m) => typeof m === "string" && m.startsWith("Discord 线程地址无效："));
    errors[field] = discord ? formatApiErrorMessage(400, null, discord) : hints[field];
  }
  return Object.keys(errors).length ? errors : null;
}

function locate(root: HTMLElement | null): boolean {
  if (!root) return false;
  const target = [...root.querySelectorAll<HTMLElement>('[aria-invalid="true"], [data-metadata-error]')].find(
    (el) => !el.closest("[hidden]"),
  );
  if (!target) return false;
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
    if (el === root) break;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
  return true;
}

function scheduleLocateAfterTabSwitch(root: { current: HTMLElement | null }): () => void {
  let innerFrame = 0;
  const outerFrame = requestAnimationFrame(() => {
    if (!locate(root.current)) {
      innerFrame = requestAnimationFrame(() => {
        locate(root.current);
      });
    }
  });
  return () => {
    cancelAnimationFrame(outerFrame);
    if (innerFrame) cancelAnimationFrame(innerFrame);
  };
}

export function useMetadataFeedback(
  form: ProjectForm,
  identity: string,
  previous?: AuthorTokenEstimateContract | null,
  onBeforeLocate?: (field: Field | null) => BeforeLocateResult,
) {
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const beforeLocateRef = useRef(onBeforeLocate);
  beforeLocateRef.current = onBeforeLocate;
  const [rejection, setRejection] = useState<{ form: ProjectForm; errors: Errors; identity: string } | null>(null);
  const errors: Errors = {};
  if (rejection?.identity === identity) {
    // Keep other field hints while this field is edited, but never carry a
    // rejection into another project or revision.
    for (const field of Object.keys(rejection.errors) as Field[]) {
      if (form[field] === rejection.form[field]) errors[field] = rejection.errors[field];
    }
  }
  const relations = requirementStatus(form.requirements);
  const tokenError = tokenEstimateError(form.authorTokenEstimate, previous);
  if (countCodePoints(form.summary) > MAX_SUMMARY_LENGTH)
    errors.summary = `卡片简介最多 ${MAX_SUMMARY_LENGTH} 字，请精简后再保存。`;
  if (countCodePoints(form.changelog) > MAX_CHANGELOG_LENGTH)
    errors.changelog = `更新日志最多 ${MAX_CHANGELOG_LENGTH} 字，请精简后再保存。`;

  function reject(reason: unknown) {
    const fields = rejectedFields(reason, form);
    if (!fields) return false;
    setRejection({ form, identity, errors: fields });
    return true;
  }

  // The API's field order differs from the two forms (notably the two
  // version fields). The footer and "去修改" must refer to the same control.
  const firstEntry: [Field, string] | null =
    (errors.title ? ["title", errors.title] : null) ??
    (identity === "create"
      ? ((errors.projectType ? ["projectType", errors.projectType] : null) ??
        (errors.includedTypes ? ["includedTypes", errors.includedTypes] : null) ??
        (errors.coverPositionX ? ["coverPositionX", errors.coverPositionX] : null) ??
        (errors.coverPositionY ? ["coverPositionY", errors.coverPositionY] : null) ??
        (errors.coverZoom ? ["coverZoom", errors.coverZoom] : null) ??
        (errors.versionLabel ? ["versionLabel", errors.versionLabel] : null) ??
        (errors.summary ? ["summary", errors.summary] : null) ??
        (errors.description ? ["description", errors.description] : null) ??
        (errors.changelog ? ["changelog", errors.changelog] : null))
      : ((errors.versionLabel ? ["versionLabel", errors.versionLabel] : null) ??
        (errors.summary ? ["summary", errors.summary] : null) ??
        (errors.description ? ["description", errors.description] : null) ??
        (errors.changelog ? ["changelog", errors.changelog] : null) ??
        (errors.projectType ? ["projectType", errors.projectType] : null) ??
        (errors.includedTypes ? ["includedTypes", errors.includedTypes] : null))) ??
    (errors.tags ? ["tags", errors.tags] : null) ??
    (errors.schemaVersion ? ["schemaVersion", errors.schemaVersion] : null) ??
    (errors.discordThreadUrl ? ["discordThreadUrl", errors.discordThreadUrl] : null) ??
    (errors.requirements ? ["requirements", errors.requirements] : null) ??
    (relations.firstError ? ["requirements", relations.firstError] : null) ??
    (errors.variableUsage ? ["variableUsage", errors.variableUsage] : null) ??
    (errors.authorTokenEstimate ? ["authorTokenEstimate", errors.authorTokenEstimate] : null) ??
    (tokenError ? ["authorTokenEstimate", tokenError] : null) ??
    (errors.coverPositionX ? ["coverPositionX", errors.coverPositionX] : null) ??
    (errors.coverPositionY ? ["coverPositionY", errors.coverPositionY] : null) ??
    (errors.coverZoom ? ["coverZoom", errors.coverZoom] : null);
  const firstField = firstEntry?.[0] ?? null;
  const first = firstEntry?.[1] ?? null;
  const firstFieldRef = useRef(firstField);
  firstFieldRef.current = firstField;

  function locateFirst() {
    const mode = beforeLocateRef.current?.(firstFieldRef.current);
    if (mode === "handled") return;
    if (mode === "switched") {
      scheduleLocateAfterTabSwitch(root);
      return;
    }
    locate(root.current);
  }

  useEffect(() => {
    if (rejection?.identity !== identity) return;
    const mode = beforeLocateRef.current?.(firstFieldRef.current);
    if (mode === "handled") return;
    if (mode === "switched") return scheduleLocateAfterTabSwitch(root);
    locate(root.current);
  }, [identity, rejection]);

  function control(field: Field) {
    return errors[field] ? { className: "is-invalid", "aria-invalid": true, "aria-describedby": `${id}-${field}` } : {};
  }
  function message(field: Field) {
    return errors[field] ? (
      <FieldError tabIndex={-1} data-metadata-error="" id={`${id}-${field}`} role="alert">
        {errors[field]}
      </FieldError>
    ) : null;
  }

  return {
    root: (node: HTMLElement | null) => {
      root.current = node;
    },
    control,
    message,
    reject,
    first,
    firstField,
    tokenError,
    completed: relations.completed,
    coverError: message("coverPositionX") ?? message("coverPositionY") ?? message("coverZoom"),
    locate: locateFirst,
  };
}

export type MetadataFeedback = ReturnType<typeof useMetadataFeedback>;
