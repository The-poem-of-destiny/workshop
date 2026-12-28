import type { ServerBudgetBreach, ServerBudgetEvaluation } from "@workshop/content";
import { evaluateServerBudgetUsage, REMOTE_CHECKER_MAX_REQUEST_BYTES } from "@workshop/content/policy-utils";
import type { BaselineExemptionResult, BaselineExemptionTier } from "@workshop/domain";
import { inspectFormMetadata, type MetadataIssue, type ProjectForm } from "../projectMetadata";
import type { LocalCheck } from "./checker";
import type { DraftCommand } from "./draftWrite";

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
  hasUnsavedChanges: boolean;
  baselineExemptionTier?: BaselineExemptionTier | null;
}

export interface SubmissionReadinessInput {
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
  serverBudget: ServerBudgetEvaluation | null;
  parseError: string | null;
  baselineLoading?: boolean;
  baselineError?: string | null;
  baselineExemption?: BaselineExemptionResult | null;
}

export function submissionCheck(check: LocalCheck | null, remoteCheckerEnabled: boolean) {
  const serverBudget = check
    ? evaluateServerBudgetUsage(check.rawReport.budgetUsage, { totalBytes: check.totalBytes, remoteCheckerEnabled })
    : null;
  return { check, serverBudget };
}

// Local findings survive a baseline exemption. Only readiness predicts the submission outcome.
export function describeLocalCheck(check: LocalCheck): string {
  const blocking = check.blockingFindings.length;
  const advisory = check.advisoryFindings.length;
  if (blocking > 0) return `本地自检发现 ${blocking} 个阻断项，建议先核对相关条目。`;
  if (check.gate === "block") return "本地自检未通过，请核对检查报告。";
  if (advisory > 0) return `本地自检未发现阻断项，有 ${advisory} 条提示。`;
  return "本地自检通过，未发现阻断项。";
}

function summarizeRuleIds(ruleIds: readonly string[]): string {
  const unique = [...new Set(ruleIds)];
  return unique.length <= 4 ? unique.join("、") : `${unique.slice(0, 4).join("、")} 等 ${unique.length} 类`;
}

function collectSubmitBlockers(
  input: SubmissionReadinessInput,
  metadataBlock: string | undefined,
): ReadinessRequirement[] {
  const requirements: ReadinessRequirement[] = [];
  const titleMissing = !input.form.title.trim();
  const projectTypeMissing = !input.form.projectType;

  if (
    titleMissing ||
    projectTypeMissing ||
    input.metadataInvalid ||
    input.metadataIssue ||
    input.parseError ||
    metadataBlock !== undefined
  ) {
    const detail = input.metadataIssue
      ? input.metadataIssue.message
      : titleMissing
        ? "请先填写作品标题。"
        : projectTypeMissing
          ? "请先选择主要分类。"
          : input.parseError
            ? input.parseError
            : (input.metadataError ?? metadataBlock ?? "部分作品资料超出限制或格式无效。");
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

function formatBudgetBreach(breach: ServerBudgetBreach): string {
  const entrySuffix = breach.entry ? `（条目「${breach.entry}」）` : "";
  switch (breach.metric) {
    case "javaScriptCharacters":
      return `单段脚本达 ${breach.actual.toLocaleString("zh-CN")} 字符（服务端上限 ${breach.limit.toLocaleString("zh-CN")} 字符）${entrySuffix}`;
    case "codeUnits":
      return `脚本段数达 ${breach.actual.toLocaleString("zh-CN")} 段（服务端上限 ${breach.limit.toLocaleString("zh-CN")} 段）`;
    case "astNodesPerUnit":
      return `单段代码步骤达 ${breach.actual.toLocaleString("zh-CN")}（服务端上限 ${breach.limit.toLocaleString("zh-CN")}）${entrySuffix}`;
    case "astNodes":
      return `总代码步骤达 ${breach.actual.toLocaleString("zh-CN")}（服务端上限 ${breach.limit.toLocaleString("zh-CN")}）`;
    case "entries":
      return `总条目数达 ${breach.actual.toLocaleString("zh-CN")} 条（服务端上限 ${breach.limit.toLocaleString("zh-CN")} 条）`;
  }
}

function collectAutoPublishBlockers(
  check: LocalCheck | null,
  hasSubmitBlocker: boolean,
  serverBudget: ServerBudgetEvaluation | null,
  baselineError: string | null | undefined,
): ReadinessRequirement[] {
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

  if (serverBudget?.requiresManualReview) {
    const reasons = serverBudget.serverBreaches.map(formatBudgetBreach);
    if (serverBudget.exceedsRemotePayloadCap) {
      const mib = (serverBudget.totalBytes / (1024 * 1024)).toFixed(2);
      const capMib = Math.round(REMOTE_CHECKER_MAX_REQUEST_BYTES / (1024 * 1024));
      reasons.push(`内容文件总大小 ${mib} MiB（超过远程检查 ${capMib} MiB 上限）`);
    }
    const localCleanNote =
      check && check.gate !== "block"
        ? "本地已完成扩展自检，未发现其他代码阻断，但超出服务端自动检查上限的提交会固定转入人工审核（审核员端可本地完整复核并快捷放行）。"
        : "超出服务端自动检查上限的提交会固定转入人工审核；建议拆分过大脚本条目，或直接送审交由人工复核。";
    requirements.push({
      id: "server-checker-limit",
      kind: "manual_policy",
      title: "超出服务端自动检查上限（送审将转人工）",
      detail: `${reasons.join("；")}。${localCleanNote}`,
      action: "files",
      actionLabel: "查看内容文件",
    });
  }

  if (baselineError) {
    requirements.push({
      id: "baseline-unavailable",
      kind: "manual_fixable",
      title: "未能核对已公开基线版本（按保守规则预计转人工）",
      detail: `读取已公开基线失败：${baselineError}。可点击重试核对是否满足基线豁免条件。`,
      action: "retry_files",
      actionLabel: "重试核对",
    });
  }

  if (!check || check.gate !== "block") return requirements;

  const { confirm, red, script, codeRules } = check.blockers;
  if (confirm > 0) {
    requirements.push({
      id: "variable-blockers",
      kind: "manual_fixable",
      title: `确认 ${confirm} 处宽范围变量写入`,
      detail:
        "检测到共享容器、复合状态块、批量动态路径或单个角色完整对象写入（清空主角核心容器需逐项单独确认）。确认后阻断立即解除并可直接自动过审。",
      action: "variables",
      actionLabel: "去确认宽范围写入",
    });
  }

  if (red > 0) {
    requirements.push({
      id: "variable-red-blockers",
      kind: "manual_policy",
      title: `含 ${red} 处过宽变量写入（固定转人工审核）`,
      detail:
        "写入全部游戏状态、核心顶层域或主角动态顶层字段无法通过自行确认自动过审。建议优先在代码中缩小到具体子路径；如确需使用，可直接提交交由人工审核。",
      action: "variables",
      actionLabel: "查看变量影响",
    });
  }

  if (codeRules.length > 0) {
    const summary = summarizeRuleIds(codeRules);
    requirements.push({
      id: "code-blockers",
      kind: "manual_fixable",
      title: `修复 ${codeRules.length} 项代码 / 结构阻断（${summary}）`,
      detail: "修复这些阻断项（可一键复制给 AI 修复）后重新上传，即可满足自动发布条件。",
      action: "check",
      actionLabel: "查看阻断项",
    });
  }

  if (script > 0) {
    requirements.push({
      id: "script-review-blockers",
      kind: "manual_policy",
      title: `含 ${script} 项需人工复核的脚本能力`,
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
function predictSubmission(input: SubmissionReadinessInput): SubmissionReadiness {
  const hasUnsavedChanges = input.metadataDirty || input.pendingCover || input.pendingFileLabels.length > 0;
  const { serverBudget } = input;
  const loading = input.checkingFiles || input.inventoryLoading || input.baselineLoading;
  const metadata = !loading || input.baselineExemption ? inspectFormMetadata(input.form) : null;
  const exemption = metadata?.gate === "block" ? null : input.baselineExemption;
  const base = {
    hasUnsavedChanges,
    baselineExemptionTier: exemption?.eligible ? exemption.tier : null,
  };

  if (loading) {
    return {
      ...base,
      outcome: "loading",
      pillLabel: input.baselineLoading ? "核对公开基线中…" : "自检核对中…",
      headline: input.baselineLoading ? "正在核对已公开基线豁免条件…" : "正在读取文件并核对过审条件…",
      summary: input.baselineLoading
        ? "检测到已公开版本存在既有阻断项，正在比对本次是否触及这些条目。"
        : "等待已保存内容读取与本地自检完成后，会立即显示是否预计自动通过。",
      requirements: [],
    };
  }

  const submitBlockers = collectSubmitBlockers(
    input,
    metadata?.findings.find((item) => item.severity === "block")?.message,
  );
  if (submitBlockers.length > 0) {
    const autoPublishBlockers = collectAutoPublishBlockers(input.check, true, serverBudget, input.baselineError);
    return {
      ...base,
      outcome: "cannot_submit",
      pillLabel: `暂不能送审 · 缺 ${submitBlockers.length} 项`,
      headline: "当前还不能送审",
      summary: "请先完成下方必须处理的项目，再核对送审。",
      requirements: [...submitBlockers, ...autoPublishBlockers],
    };
  }

  if (exemption?.eligible && (exemption.tier === "tier0_content_identical" || !serverBudget?.requiresManualReview)) {
    const isTier0 = exemption.tier === "tier0_content_identical";
    return {
      ...base,
      outcome: "auto_publish",
      pillLabel: "预计自动通过（基线豁免）",
      headline: "预计结果：送审后将豁免人工复核并自动发布",
      summary: isTier0
        ? "本次内容文件与当前公开版本完全一致（仅改资料或封面），元数据无阻断，送审后将直接自动过审发布。"
        : `本次命中的 ${Math.max(1, exemption.matchedFingerprints.length)} 项旧阻断均来自已公开版本且关联条目未改动，无新增或变化阻断，送审后将豁免人工复核并自动发布。`,
      requirements: [],
    };
  }

  const autoPublishBlockers = collectAutoPublishBlockers(input.check, false, serverBudget, input.baselineError);
  const requirements = [...submitBlockers, ...autoPublishBlockers];

  if (autoPublishBlockers.length > 0) {
    const blockingCount = input.check?.blockingFindings.length ?? 0;
    const manualCount = blockingCount > 0 ? blockingCount : autoPublishBlockers.length;
    return {
      ...base,
      outcome: "manual_review",
      pillLabel: `预计转人工 · ${manualCount} 项`,
      headline: "预计结果：现在送审将进入人工审核",
      summary: "可以按当前内容提交人工审核，也可以先处理相关问题，再重新核对过审预判。",
      requirements,
    };
  }

  const advisoryCount = input.check?.advisoryFindings.length ?? 0;
  const remoteNote = serverBudget?.canUseRemoteFallback
    ? "部分脚本超出服务端单次检查上限，送审后将交由远程检查节点复检；若远程节点超时或不可用会兜底转人工。"
    : "";
  const depthNote = serverBudget?.deepNestingAdvisory
    ? "（检测到较深层代码嵌套，若服务端解析栈超限可能兜底转人工。）"
    : "";

  return {
    ...base,
    outcome: "auto_publish",
    pillLabel: advisoryCount > 0 ? `预计自动通过 · ${advisoryCount} 提示` : "预计自动通过",
    headline: "预计结果：送审后将自动通过并发布",
    summary: remoteNote
      ? `${remoteNote}${depthNote}`
      : advisoryCount > 0
        ? `无阻断项，另有 ${advisoryCount} 条非阻断提示（不影响自动通过）；送审后服务端复检一致即自动发布。${depthNote}`
        : `所有必检项与代码规则均已通过，送审后服务端复检一致即自动发布。${depthNote}`,
    requirements: [],
  };
}

export function evaluateSubmissionReadiness(input: SubmissionReadinessInput) {
  const review = predictSubmission(input);
  const { check } = input;
  // A baseline exemption changes the prediction, never the raw gate sent to the Worker.
  const intent: Extract<DraftCommand, { kind: "submit" }> | null =
    review.outcome === "auto_publish" || review.outcome === "manual_review"
      ? {
          kind: "submit",
          body: check ? { gate: check.gate, checkerVersion: check.engine + "/" + check.policyVersion } : {},
        }
      : null;
  return { ...review, intent };
}
