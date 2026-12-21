import { inspectProjectMetadata, type MetadataInspection } from "@workshop/domain";
import { type MetadataIssue, type ProjectForm, parseAuthorTokenEstimateForm } from "../projectMetadata";
import type { LocalCheck } from "./checker";

export type ReadinessOutcome = "loading" | "cannot_submit" | "manual_review" | "auto_publish";

export type ReadinessAction = "metadata" | "files" | "check" | "variables" | "visuals" | "retry_files";

export interface ReadinessRequirement {
  id: string;
  kind: "cannot_submit" | "manual_fixable" | "manual_policy";
  title: string;
  detail: string;
  action?: ReadinessAction;
  actionLabel?: string;
}

export interface SubmissionReadiness {
  outcome: ReadinessOutcome;
  pillLabel: string;
  headline: string;
  summary: string;
  requirements: ReadinessRequirement[];
  blockingCount: number;
  advisoryCount: number;
  infoCount: number;
  hasVariableBlocker: boolean;
  hasUnsavedChanges: boolean;
}

export interface SubmissionReadinessInput {
  hasWorkingVersion: boolean;
  frozen: boolean;
  checkingFiles: boolean;
  inventoryLoading: boolean;
  inventoryError: string | null;
  inventoryProvenance: "checking" | "confirmed" | "changed" | "unavailable" | null;
  savedEntryCount: number;
  pendingFileLabels: readonly string[];
  fileError: boolean;
  pendingCover: boolean;
  pendingGallery: boolean;
  metadataDirty: boolean;
  metadataInvalid: boolean;
  metadataError: string | null;
  metadataIssue: MetadataIssue | null;
  form: ProjectForm;
  check: LocalCheck | null;
}

function inspectFormMetadata(form: ProjectForm): MetadataInspection {
  return inspectProjectMetadata({
    title: form.title,
    summary: form.summary.trim() || null,
    changelog: form.changelog.trim() || null,
    description: form.description || null,
    requirements: form.requirements,
    variableUsage: form.variableUsage,
    versionLabel: form.versionLabel || null,
    tags: form.tags,
    coverPositionX: Number(form.coverPositionX),
    coverPositionY: Number(form.coverPositionY),
    coverZoom: Number(form.coverZoom),
  });
}

function summarizeRuleIds(ruleIds: readonly string[]): string {
  const unique = [...new Set(ruleIds)];
  return unique.length <= 4 ? unique.join("、") : `${unique.slice(0, 4).join("、")} 等 ${unique.length} 类`;
}

function collectSubmitBlockers(input: SubmissionReadinessInput): ReadinessRequirement[] {
  const requirements: ReadinessRequirement[] = [];
  const titleMissing = !input.form.title.trim();
  const projectTypeMissing = !input.form.projectType;
  const tokenParse = parseAuthorTokenEstimateForm(input.form.authorTokenEstimate);
  const metadataInspection = inspectFormMetadata(input.form);
  const metadataBlockFindings = metadataInspection.findings.filter((item) => item.severity === "block");

  if (
    titleMissing ||
    projectTypeMissing ||
    input.metadataInvalid ||
    input.metadataIssue ||
    tokenParse.error ||
    metadataBlockFindings.length > 0
  ) {
    const detail = input.metadataIssue
      ? input.metadataIssue.message
      : titleMissing
        ? "请先填写作品标题。"
        : projectTypeMissing
          ? "请先选择主要分类。"
          : tokenParse.error
            ? tokenParse.error
            : (input.metadataError ?? metadataBlockFindings[0]?.message ?? "部分作品资料超出限制或格式无效。");
    requirements.push({
      id: "metadata",
      kind: "cannot_submit",
      title: "补全并修正作品资料",
      detail,
      action: "metadata",
      actionLabel: "前往修改",
    });
  }

  const hasAnyContent = input.savedEntryCount > 0 || input.pendingFileLabels.length > 0;
  if (input.inventoryProvenance === "changed") {
    requirements.push({
      id: "inventory-changed",
      kind: "cannot_submit",
      title: "草稿已在别处更新",
      detail: "检测到服务器草稿版本已变化，请保留未保存内容并刷新核对后再送审。",
      action: "retry_files",
      actionLabel: "重新读取",
    });
  } else if (input.inventoryError) {
    requirements.push({
      id: "inventory-error",
      kind: "cannot_submit",
      title: "未能读取已保存的内容文件",
      detail: `读取失败：${input.inventoryError}。请重新读取后再送审。`,
      action: "retry_files",
      actionLabel: "重新读取",
    });
  } else if (!hasAnyContent) {
    requirements.push({
      id: "no-content",
      kind: "cannot_submit",
      title: "至少上传一种内容文件",
      detail: "作品必须包含至少一份有效的世界书、正则或开局设定 JSON 文件。",
      action: "files",
      actionLabel: "去上传文件",
    });
  }

  if (input.fileError) {
    requirements.push({
      id: "file-error",
      kind: "cannot_submit",
      title: "存在读取失败的新选文件",
      detail: "有新选文件未能正确解析，请重新选择或撤销失败文件后再送审。",
      action: "files",
      actionLabel: "去处理文件",
    });
  }

  if (input.pendingGallery) {
    requirements.push({
      id: "pending-gallery",
      kind: "cannot_submit",
      title: "先处理待上传的详情展示图",
      detail: "展示图属于立即生效图片，请先完成上传或取消选择后再送审。",
      action: "visuals",
      actionLabel: "前往查看",
    });
  }

  return requirements;
}

function collectAutoPublishBlockers(check: LocalCheck | null, hasSubmitBlocker: boolean): ReadinessRequirement[] {
  const requirements: ReadinessRequirement[] = [];
  if (!hasSubmitBlocker && !check) {
    requirements.push({
      id: "missing-local-check",
      kind: "manual_fixable",
      title: "本地自检未完整完成（直接送审将转人工）",
      detail: "送审时若缺少完整的本地自检结果，系统会直接转入人工审核。请重新读取草稿文件后再自检。",
      action: "retry_files",
      actionLabel: "重新读取自检",
    });
    return requirements;
  }
  if (!check || check.gate !== "block") return requirements;

  const blockingFindings = check.blockingFindings;
  const variableBlockers = blockingFindings.filter((item) => item.ruleId === "VAR1" || item.ruleId === "VAR3");
  const redVariableBlockers = variableBlockers.filter(
    (item) => item.ruleId === "VAR3" || item.riskEvidence?.wideScopeTier === "red",
  );
  const confirmableVariableBlockers = variableBlockers.filter(
    (item) => item.ruleId !== "VAR3" && item.riskEvidence?.wideScopeTier !== "red",
  );
  const policyReviewBlockers = blockingFindings.filter(
    (item) => item.ruleId === "SCRIPT-RISK" || item.ruleId === "SCRIPT-REVIEW",
  );
  const codeBlockers = blockingFindings.filter(
    (item) =>
      item.ruleId !== "VAR1" &&
      item.ruleId !== "VAR3" &&
      item.ruleId !== "SCRIPT-RISK" &&
      item.ruleId !== "SCRIPT-REVIEW",
  );

  if (confirmableVariableBlockers.length > 0) {
    requirements.push({
      id: "variable-blockers",
      kind: "manual_fixable",
      title: `确认 ${confirmableVariableBlockers.length} 处宽范围变量写入`,
      detail:
        "检测到共享容器、复合状态块、批量动态路径或单个角色完整对象写入（清空主角核心容器需逐项单独确认）。确认后阻断立即解除并可直接自动过审。",
      action: "variables",
      actionLabel: "去确认宽范围写入",
    });
  }

  if (redVariableBlockers.length > 0) {
    requirements.push({
      id: "variable-red-blockers",
      kind: "manual_policy",
      title: `含 ${redVariableBlockers.length} 处过宽变量写入（固定转人工审核）`,
      detail:
        "写入全部游戏状态、核心顶层域或主角动态顶层字段无法通过自行确认自动过审。建议优先在代码中缩小到具体子路径；如确需使用，可直接提交交由人工审核。",
      action: "variables",
      actionLabel: "查看变量影响",
    });
  }

  if (codeBlockers.length > 0) {
    const summary = summarizeRuleIds(codeBlockers.map((item) => item.ruleId));
    requirements.push({
      id: "code-blockers",
      kind: "manual_fixable",
      title: `修复 ${codeBlockers.length} 项代码 / 结构阻断（${summary}）`,
      detail: "修复这些阻断项（可一键复制给 AI 修复）后重新上传，即可满足自动发布条件。",
      action: "check",
      actionLabel: "查看阻断项",
    });
  }

  if (policyReviewBlockers.length > 0) {
    requirements.push({
      id: "script-review-blockers",
      kind: "manual_policy",
      title: `含 ${policyReviewBlockers.length} 项需人工复核的脚本能力`,
      detail:
        "检测到动态执行或需额外审核的脚本行为；此类写法会固定送往人工审核。如需自动通过，请移除相关写法并改用常规实现。",
      action: "check",
      actionLabel: "查看相关条目",
    });
  }

  if (requirements.length === 0) {
    requirements.push({
      id: "generic-blockers",
      kind: "manual_fixable",
      title: "存在阻断自动发布的检查项",
      detail: "请查看提交前本地自检报告并逐项修复后再送审。",
      action: "check",
      actionLabel: "查看自检报告",
    });
  }

  return requirements;
}

/**
 * Mirrors server submission and auto-publish routing (`authoring-submissions.ts`, `content-service.ts`,
 * `metadata.ts`, and `report.mjs`) so creators see an accurate preview before submitting.
 */
export function evaluateSubmissionReadiness(input: SubmissionReadinessInput): SubmissionReadiness {
  const hasUnsavedChanges = input.metadataDirty || input.pendingCover || input.pendingFileLabels.length > 0;
  const blockingFindings = input.check?.blockingFindings ?? [];
  const advisoryCount = input.check?.advisoryFindings.length ?? 0;
  const infoCount = input.check?.infoFindings.length ?? 0;
  const blockingCount = blockingFindings.length;
  const hasVariableBlocker = blockingFindings.some((item) => item.ruleId === "VAR1" || item.ruleId === "VAR3");
  const base = { blockingCount, advisoryCount, infoCount, hasVariableBlocker, hasUnsavedChanges };

  if (!input.hasWorkingVersion || input.frozen) {
    return {
      ...base,
      outcome: "cannot_submit",
      pillLabel: "当前不可送审",
      headline: "当前状态暂无法送审",
      summary: input.hasWorkingVersion
        ? "当前版本已冻结或处于只读状态，请先解锁或新建版本。"
        : "请先创建首个版本后再上传内容文件并送审。",
      requirements: [],
    };
  }

  if (input.checkingFiles || input.inventoryLoading) {
    return {
      ...base,
      outcome: "loading",
      pillLabel: "自检核对中…",
      headline: "正在读取文件并核对过审条件…",
      summary: "等待已保存内容读取与本地自检完成后，会立即显示是否预计自动通过。",
      requirements: [],
    };
  }

  const submitBlockers = collectSubmitBlockers(input);
  const autoPublishBlockers = collectAutoPublishBlockers(input.check, submitBlockers.length > 0);
  const requirements = [...submitBlockers, ...autoPublishBlockers];

  if (submitBlockers.length > 0) {
    return {
      ...base,
      outcome: "cannot_submit",
      pillLabel: `暂不能送审 · 缺 ${submitBlockers.length} 项`,
      headline: "当前还不能送审",
      summary: "请先完成下方必须处理的项目，再核对送审。",
      requirements,
    };
  }

  if (autoPublishBlockers.length > 0) {
    const manualCount = blockingCount > 0 ? blockingCount : autoPublishBlockers.length;
    return {
      ...base,
      outcome: "manual_review",
      pillLabel: `预计转人工 · ${manualCount} 项`,
      headline: "预计结果：现在送审将进入人工审核",
      summary: "当前内容可以提交，但存在阻断自动发布的项目；处理完下方清单后即可自动通过并发布。",
      requirements,
    };
  }

  return {
    ...base,
    outcome: "auto_publish",
    pillLabel: advisoryCount > 0 ? `预计自动通过 · ${advisoryCount} 提示` : "预计自动通过",
    headline: "预计结果：送审后将自动通过并发布",
    summary:
      advisoryCount > 0
        ? `无阻断项，另有 ${advisoryCount} 条非阻断提示（不影响自动通过）；送审后服务端复检一致即自动发布。`
        : "所有必检项与代码规则均已通过，送审后服务端复检一致即自动发布。",
    requirements: [],
  };
}
