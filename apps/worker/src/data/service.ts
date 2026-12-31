import { WorkerEntrypoint } from "cloudflare:workers";
import { REVIEW_CHECKER_VERSION } from "../content-checker";
import type { DataEnv } from "../env";
import {
  autoPublishContentReview,
  claimContentReview,
  getContentReviewTarget,
  loadBaselineReviewMeta,
  loadBaselineStoredReport,
  loadSubmissionContent,
  loadVersionContent,
  markContentReviewNeedsHuman,
  recordContentReviewRun,
  requeueContentReview,
} from "../storage/content-reviews";
import { refreshPublicProjectImages } from "./authoring-operations";
import type { RunTarget } from "./contracts";
import { withdrawPublicCover } from "./public-images";

export class ReviewData extends WorkerEntrypoint<DataEnv> {
  contentGetTarget(submissionId: string) {
    return getContentReviewTarget(this.env.DB, submissionId);
  }

  contentClaim(submissionId: string) {
    return claimContentReview(this.env.DB, submissionId);
  }

  contentLoadSubmission(versionId: string) {
    return loadSubmissionContent(this.env.DB, this.env.R2, versionId);
  }

  contentLoadBaselineMeta(projectId: string, basePublishedVersionId: string) {
    return loadBaselineReviewMeta(this.env.DB, projectId, basePublishedVersionId);
  }

  contentLoadBaselineReport(key: string | null, hash: string | null, cleanedAt: string | null) {
    return loadBaselineStoredReport(this.env.R2, key, hash, cleanedAt);
  }

  contentRecordRun(
    submissionId: string,
    leaseToken: string,
    route: "block" | "warn" | "pass",
    report: string,
    hash: string,
    durationMs: number,
    checkedAt: string,
    syncedVariableUsage?: string | null,
  ) {
    return recordContentReviewRun(
      this.env.DB,
      this.env.R2,
      submissionId,
      leaseToken,
      REVIEW_CHECKER_VERSION,
      route,
      report,
      hash,
      durationMs,
      checkedAt,
      syncedVariableUsage,
    );
  }

  contentNeedsHuman(submissionId: string, message: string, leaseToken: string | null) {
    return markContentReviewNeedsHuman(this.env.DB, submissionId, message, leaseToken);
  }

  contentRequeue(submissionId: string, message: string, leaseToken: string) {
    return requeueContentReview(this.env.DB, submissionId, message, leaseToken);
  }

  async contentAutoPublish(target: RunTarget, leaseToken: string) {
    if (!(await withdrawPublicCover(this.env, target.project_id))) throw new Error("Public cover withdrawal pending");
    const published = await autoPublishContentReview(this.env.DB, target, leaseToken);
    if (published) await refreshPublicProjectImages(this.env, target.project_id);
    return published;
  }

  contentLoadVersion(versionId: string, projectId: string) {
    return loadVersionContent(this.env.DB, this.env.R2, versionId, projectId);
  }
}
