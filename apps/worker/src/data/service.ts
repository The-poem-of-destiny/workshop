import { WorkerEntrypoint } from "cloudflare:workers";
import { externalLinksSummarySchema, requirementsSchema } from "@workshop/contracts";
import {
  allowedDiscordThreadGuildIds,
  computeProjectExternalLinksSummary,
  REVIEW_CHECKER_VERSION,
} from "../content-checker";
import {
  autoPublishContentReview,
  claimContentReview,
  findDueContentSubmissions,
  getContentReviewTarget,
  listBackfillExternalLinksTargets,
  loadBaselineReviewMeta,
  loadBaselineStoredReport,
  loadSubmissionContent,
  loadVersionContent,
  loadVersionLinkMetadata,
  markContentReviewNeedsHuman,
  recordContentReviewRun,
  requeueContentReview,
  saveBackfilledExternalLinksSummary,
} from "../storage/content-reviews";
import { pruneExpiredNotifications } from "../storage/notifications";
import { refreshProjectPeriodMetrics } from "../storage/project-metrics";
import { observeCleanupCandidates, runRecommendationSchedule } from "../storage/recommendation-batches";
import { FIXED_TRAFFIC_PROFILE } from "../traffic-profile";
import * as admin from "./admin-operations";
import { authoringFilesFetch } from "./authoring-files";
import * as authoring from "./authoring-operations";
import type { RunTarget } from "./contracts";
import { distributionImage } from "./distribution-images";
import * as distribution from "./distribution-operations";
import { distributionClientAsset, download } from "./distribution-streams";
import * as identity from "./identity-operations";
import * as projects from "./project-operations";
import { replicatePublicCover, replicatePublicGallery, withdrawPublicCover } from "./public-images";
import { type DataEnv, guardedStorageEnv } from "./storage-guard";

type OperationArgs<T extends unknown[]> = T extends [unknown, ...infer Args] ? Args : never;

export class DataService extends WorkerEntrypoint<DataEnv> {
  private get guardedEnv(): DataEnv {
    return guardedStorageEnv(this.env);
  }

  async backfillPublicImages(projectId: string) {
    const env = this.guardedEnv;
    if (!env.PUBLIC_COVERS || !env.PUBLIC_ASSETS_BASE_URL) return null;
    await replicatePublicCover(env, projectId);
    await replicatePublicGallery(env, projectId);
    const cover = await env.DB.prepare("SELECT phase FROM public_cover_replicas WHERE project_id = ?")
      .bind(projectId)
      .first<string>("phase");
    const gallery = await env.DB.prepare(
      "SELECT kind, phase FROM public_gallery_replicas WHERE project_id = ? ORDER BY kind",
    )
      .bind(projectId)
      .all<{ kind: string; phase: string }>();
    return { cover, gallery: gallery.results };
  }

  async backfillExternalLinks(options?: { limit?: number; projectId?: string; onlyPublished?: boolean }) {
    const env = this.guardedEnv;
    const limit = Math.min(25, Math.max(1, Math.floor(options?.limit ?? 10)));
    const onlyPublished = options?.onlyPublished ?? true;
    const projectId = options?.projectId;
    const { targets, totalMissing } = await listBackfillExternalLinksTargets(env.DB, {
      limit,
      projectId,
      onlyPublished,
    });
    const allowedGuildIds = allowedDiscordThreadGuildIds(env);
    let updated = 0;
    let skipped = 0;
    const results: Array<{
      projectId: string;
      versionId: string;
      status: "updated" | "already_set" | "missing_asset";
      totalLinks?: number;
      highestRisk?: "high" | "medium" | "none";
    }> = [];

    for (const target of targets) {
      const files = await loadVersionContent(env.DB, env.R2, target.id, target.project_id);
      if (files.some((file) => file.text === null)) {
        skipped += 1;
        results.push({ projectId: target.project_id, versionId: target.id, status: "missing_asset" });
        continue;
      }
      let parsedRequirements: { notes?: string | null } | null = null;
      if (target.requirements !== null) {
        try {
          parsedRequirements = requirementsSchema.parse(JSON.parse(target.requirements));
        } catch {
          parsedRequirements = null;
        }
      }
      const summary = externalLinksSummarySchema.parse(
        computeProjectExternalLinksSummary({
          description: target.description,
          requirements: parsedRequirements,
          discordThreadUrl: target.discord_thread_url,
          allowedGuildIds,
          files,
        }),
      );
      const changed = await saveBackfilledExternalLinksSummary(env.DB, target.id, JSON.stringify(summary));
      if (changed) {
        updated += 1;
        results.push({
          projectId: target.project_id,
          versionId: target.id,
          status: "updated",
          totalLinks: summary.totalLinks,
          highestRisk: summary.highestRisk,
        });
      } else {
        skipped += 1;
        results.push({
          projectId: target.project_id,
          versionId: target.id,
          status: "already_set",
          totalLinks: summary.totalLinks,
          highestRisk: summary.highestRisk,
        });
      }
    }

    return {
      processed: targets.length,
      updated,
      skipped,
      remaining: Math.max(0, totalMissing - updated),
      results,
    };
  }

  projectRecommendation(...args: OperationArgs<Parameters<typeof projects.projectRecommendation>>) {
    return projects.projectRecommendation(this.guardedEnv, ...args);
  }

  projectChangeSignal(...args: OperationArgs<Parameters<typeof projects.projectChangeSignal>>) {
    return projects.projectChangeSignal(this.guardedEnv, ...args);
  }

  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/client/")) return distributionClientAsset(request, this.guardedEnv);
    if (pathname.startsWith("/api/v1/public-assets/") || pathname.startsWith("/api/v1/assets/")) {
      return distributionImage(request, this.guardedEnv, this.ctx);
    }
    if (/^\/api\/v1\/projects\/[^/]+\/(?:versions\/[^/]+\/files\/[^/]+|gallery\/[^/]+)$/.test(pathname)) {
      return authoringFilesFetch(request, this.guardedEnv);
    }
    if (pathname.startsWith("/api/v1/admin/submissions/")) {
      return admin.adminSubmissionFileFetch(request, this.guardedEnv, this.ctx);
    }
    if (pathname.startsWith("/api/v1/downloads/")) return download(request, this.guardedEnv, this.ctx);
    return Response.json(
      { error: { code: "not_found", message: "Not found" } },
      {
        status: 404,
        headers: { "cache-control": "private, no-store" },
      },
    );
  }

  healthBindings() {
    return { db: Boolean(this.guardedEnv.DB), r2: Boolean(this.guardedEnv.R2) };
  }

  distributionClientChannel(...args: OperationArgs<Parameters<typeof distribution.distributionClientChannel>>) {
    return distribution.distributionClientChannel(this.guardedEnv, ...args);
  }
  distributionClientCompatibility(
    ...args: OperationArgs<Parameters<typeof distribution.distributionClientCompatibility>>
  ) {
    return distribution.distributionClientCompatibility(this.guardedEnv, ...args);
  }

  distributionCommunityInviteUrl() {
    return distribution.distributionCommunityInviteUrl(this.guardedEnv);
  }

  authorListCollections(...args: OperationArgs<Parameters<typeof authoring.authorListCollections>>) {
    return authoring.authorListCollections(this.guardedEnv, ...args);
  }

  authorCreateCollection(...args: OperationArgs<Parameters<typeof authoring.authorCreateCollection>>) {
    return authoring.authorCreateCollection(this.guardedEnv, ...args);
  }

  authorPatchCollection(...args: OperationArgs<Parameters<typeof authoring.authorPatchCollection>>) {
    return authoring.authorPatchCollection(this.guardedEnv, ...args);
  }

  authorDeleteCollection(...args: OperationArgs<Parameters<typeof authoring.authorDeleteCollection>>) {
    return authoring.authorDeleteCollection(this.guardedEnv, ...args);
  }

  authorSetProjectCollections(...args: OperationArgs<Parameters<typeof authoring.authorSetProjectCollections>>) {
    return authoring.authorSetProjectCollections(this.guardedEnv, ...args);
  }

  distributionCompanion(...args: OperationArgs<Parameters<typeof distribution.distributionCompanion>>) {
    return distribution.distributionCompanion(this.guardedEnv, ...args);
  }

  distributionPublishCompanion(...args: OperationArgs<Parameters<typeof distribution.distributionPublishCompanion>>) {
    return distribution.distributionPublishCompanion(this.guardedEnv, ...args);
  }

  async distributionUpdateSite(...args: OperationArgs<Parameters<typeof distribution.distributionUpdateSite>>) {
    const result = await distribution.distributionUpdateSite(this.guardedEnv, ...args);
    return result;
  }

  identitySession(...args: OperationArgs<Parameters<typeof identity.identitySession>>) {
    return identity.identitySession(this.guardedEnv, ...args);
  }

  identitySubmissionTokenGet(...args: OperationArgs<Parameters<typeof identity.identitySubmissionTokenGet>>) {
    return identity.identitySubmissionTokenGet(this.guardedEnv, ...args);
  }

  identitySubmissionTokenRotate(...args: OperationArgs<Parameters<typeof identity.identitySubmissionTokenRotate>>) {
    return identity.identitySubmissionTokenRotate(this.guardedEnv, ...args);
  }

  identitySubmissionTokenRevoke(...args: OperationArgs<Parameters<typeof identity.identitySubmissionTokenRevoke>>) {
    return identity.identitySubmissionTokenRevoke(this.guardedEnv, ...args);
  }

  identityRevoke(...args: OperationArgs<Parameters<typeof identity.identityRevoke>>) {
    return identity.identityRevoke(this.guardedEnv, ...args);
  }

  identityMe(...args: OperationArgs<Parameters<typeof identity.identityMe>>) {
    return identity.identityMe(this.guardedEnv, ...args);
  }

  identityCreateFlow(...args: OperationArgs<Parameters<typeof identity.identityCreateFlow>>) {
    return identity.identityCreateFlow(this.guardedEnv, ...args);
  }

  identityFlowStatus(...args: OperationArgs<Parameters<typeof identity.identityFlowStatus>>) {
    return identity.identityFlowStatus(this.guardedEnv, ...args);
  }

  identityFlowByState(...args: OperationArgs<Parameters<typeof identity.identityFlowByState>>) {
    return identity.identityFlowByState(this.guardedEnv, ...args);
  }

  identityFlowForLaunch(...args: OperationArgs<Parameters<typeof identity.identityFlowForLaunch>>) {
    return identity.identityFlowForLaunch(this.guardedEnv, ...args);
  }

  identityFlowError(...args: OperationArgs<Parameters<typeof identity.identityFlowError>>) {
    return identity.identityFlowError(this.guardedEnv, ...args);
  }

  identityAuthorizeFlow(...args: OperationArgs<Parameters<typeof identity.identityAuthorizeFlow>>) {
    return identity.identityAuthorizeFlow(this.guardedEnv, ...args);
  }

  identityRedeemFlow(...args: OperationArgs<Parameters<typeof identity.identityRedeemFlow>>) {
    return identity.identityRedeemFlow(this.guardedEnv, ...args);
  }

  authorAdminListProjects(...args: OperationArgs<Parameters<typeof admin.adminListProjects>>) {
    return admin.adminListProjects(this.guardedEnv, ...args);
  }

  authorAdminListMembers(...args: OperationArgs<Parameters<typeof admin.adminListMembers>>) {
    return admin.adminListMembers(this.guardedEnv, ...args);
  }

  authorAdminListAuditEvents(...args: OperationArgs<Parameters<typeof admin.adminListAuditEvents>>) {
    return admin.adminListAuditEvents(this.guardedEnv, ...args);
  }

  authorAdminChangeMemberRole(...args: OperationArgs<Parameters<typeof admin.adminChangeMemberRole>>) {
    return admin.adminChangeMemberRole(this.guardedEnv, ...args);
  }

  authorAdminSetMemberBan(...args: OperationArgs<Parameters<typeof admin.adminSetMemberBan>>) {
    return admin.adminSetMemberBan(this.guardedEnv, ...args);
  }

  authorAdminRestoreProject(...args: OperationArgs<Parameters<typeof admin.adminRestoreProject>>) {
    return admin.adminRestoreProject(this.guardedEnv, ...args);
  }

  authorAdminListSubmissions(...args: OperationArgs<Parameters<typeof admin.adminListSubmissions>>) {
    return admin.adminListSubmissions(this.guardedEnv, ...args);
  }

  authorAdminGetSubmission(...args: OperationArgs<Parameters<typeof admin.adminGetSubmission>>) {
    return admin.adminGetSubmission(this.guardedEnv, ...args);
  }

  authorAdminGetDiff(...args: OperationArgs<Parameters<typeof admin.adminGetDiff>>) {
    return admin.adminGetDiff(this.guardedEnv, ...args);
  }

  async authorAdminReview(...args: OperationArgs<Parameters<typeof admin.adminReview>>) {
    const result = await admin.adminReview(this.guardedEnv, ...args);
    return result;
  }

  async authorAdminUpdateRecommendation(...args: OperationArgs<Parameters<typeof admin.adminUpdateRecommendation>>) {
    const result = await admin.adminUpdateRecommendation(this.guardedEnv, ...args);
    return result;
  }

  async authorAdminDeleteRecommendation(...args: OperationArgs<Parameters<typeof admin.adminDeleteRecommendation>>) {
    const result = await admin.adminDeleteRecommendation(this.guardedEnv, ...args);
    return result;
  }

  authorAdminRecheck(...args: OperationArgs<Parameters<typeof admin.adminRecheck>>) {
    return admin.adminRecheck(this.guardedEnv, ...args);
  }

  authorAdminCreateProject(...args: OperationArgs<Parameters<typeof authoring.authorCreateProject>>) {
    return authoring.authorCreateProject(this.guardedEnv, ...args);
  }

  authorAdminGetDraft(...args: OperationArgs<Parameters<typeof authoring.authorGetDraft>>) {
    return authoring.authorGetDraft(this.guardedEnv, ...args);
  }

  authorAdminDeleteEntry(...args: OperationArgs<Parameters<typeof authoring.authorDeleteEntry>>) {
    return authoring.authorDeleteEntry(this.guardedEnv, ...args);
  }

  authorAdminGetGallery(...args: OperationArgs<Parameters<typeof authoring.authorGetGallery>>) {
    return authoring.authorGetGallery(this.guardedEnv, ...args);
  }

  async authorAdminDeleteGallery(...args: OperationArgs<Parameters<typeof authoring.authorDeleteGallery>>) {
    const result = await authoring.authorDeleteGallery(this.guardedEnv, ...args);
    return result;
  }

  projectPreviewTarget(...args: OperationArgs<Parameters<typeof projects.projectPreviewTarget>>) {
    return projects.projectPreviewTarget(this.guardedEnv, ...args);
  }

  projectAcquisition(...args: OperationArgs<Parameters<typeof projects.projectAcquisition>>) {
    return projects.projectAcquisition(this.guardedEnv, ...args);
  }

  identityConsumeTurnstilePass(...args: OperationArgs<Parameters<typeof identity.identityConsumeTurnstilePass>>) {
    return identity.identityConsumeTurnstilePass(this.guardedEnv, ...args);
  }

  identityGrantTurnstilePass(...args: OperationArgs<Parameters<typeof identity.identityGrantTurnstilePass>>) {
    return identity.identityGrantTurnstilePass(this.guardedEnv, ...args);
  }

  authorDeleteUnsubmittedDraft(...args: OperationArgs<Parameters<typeof authoring.authorDeleteUnsubmittedDraft>>) {
    return authoring.authorDeleteUnsubmittedDraft(this.guardedEnv, ...args);
  }

  async authorAdminDeleteProject(...args: OperationArgs<Parameters<typeof authoring.authorDeleteProject>>) {
    const result = await authoring.authorDeleteProject(this.guardedEnv, ...args);
    return result;
  }

  async authorAdminUpdateVisibility(...args: OperationArgs<Parameters<typeof authoring.authorUpdateVisibility>>) {
    const result = await authoring.authorUpdateVisibility(this.guardedEnv, ...args);
    return result;
  }

  async authorAdminUpdateArchive(...args: OperationArgs<Parameters<typeof authoring.authorUpdateArchive>>) {
    const result = await authoring.authorUpdateArchive(this.guardedEnv, ...args);
    return result;
  }

  async authorAdminPatchProject(...args: OperationArgs<Parameters<typeof authoring.authorPatchProject>>) {
    const result = await authoring.authorPatchProject(this.guardedEnv, ...args);
    return result;
  }

  authorAdminCreateVersion(...args: OperationArgs<Parameters<typeof authoring.authorCreateVersion>>) {
    return authoring.authorCreateVersion(this.guardedEnv, ...args);
  }

  authorAdminChangeEvidence(...args: OperationArgs<Parameters<typeof authoring.authorChangeEvidence>>) {
    return authoring.authorChangeEvidence(this.guardedEnv, ...args);
  }

  authorAdminPrepareSubmission(...args: OperationArgs<Parameters<typeof authoring.authorPrepareSubmission>>) {
    return authoring.authorPrepareSubmission(this.guardedEnv, ...args);
  }

  authorAdminSubmit(...args: OperationArgs<Parameters<typeof authoring.authorSubmit>>) {
    return authoring.authorSubmit(this.guardedEnv, ...args);
  }

  authorAdminWithdraw(...args: OperationArgs<Parameters<typeof authoring.authorWithdraw>>) {
    return authoring.authorWithdraw(this.guardedEnv, ...args);
  }

  contentGetTarget(submissionId: string) {
    return getContentReviewTarget(this.guardedEnv.DB, submissionId);
  }

  contentClaim(submissionId: string) {
    return claimContentReview(this.guardedEnv.DB, submissionId);
  }

  contentLoadSubmission(versionId: string) {
    const env = this.guardedEnv;
    return loadSubmissionContent(env.DB, env.R2, versionId);
  }

  contentLoadBaselineMeta(projectId: string, basePublishedVersionId: string) {
    return loadBaselineReviewMeta(this.guardedEnv.DB, projectId, basePublishedVersionId);
  }

  contentLoadBaselineReport(key: string | null, hash: string | null, cleanedAt: string | null) {
    return loadBaselineStoredReport(this.guardedEnv.R2, key, hash, cleanedAt);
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
    externalLinksSummary?: string | null,
  ) {
    const env = this.guardedEnv;
    return recordContentReviewRun(
      env.DB,
      env.R2,
      submissionId,
      leaseToken,
      REVIEW_CHECKER_VERSION,
      route,
      report,
      hash,
      durationMs,
      checkedAt,
      syncedVariableUsage,
      externalLinksSummary,
    );
  }

  contentNeedsHuman(submissionId: string, message: string, leaseToken: string | null) {
    return markContentReviewNeedsHuman(this.guardedEnv.DB, submissionId, message, leaseToken);
  }

  contentRequeue(submissionId: string, message: string, leaseToken: string) {
    return requeueContentReview(this.guardedEnv.DB, submissionId, message, leaseToken);
  }

  async contentAutoPublish(target: RunTarget, leaseToken: string) {
    const env = this.guardedEnv;
    if (!(await withdrawPublicCover(env, target.project_id))) throw new Error("Public cover withdrawal pending");
    const published = await autoPublishContentReview(env.DB, target, leaseToken);
    if (published) await authoring.refreshPublicProjectImages(env, target.project_id);
    return published;
  }

  contentLoadVersion(versionId: string, projectId: string) {
    const env = this.guardedEnv;
    return loadVersionContent(env.DB, env.R2, versionId, projectId);
  }

  contentLoadVersionLinkMetadata(versionId: string, projectId: string) {
    return loadVersionLinkMetadata(this.guardedEnv.DB, versionId, projectId);
  }

  async refreshProjectPeriodMetrics(scheduledTime: number) {
    return refreshProjectPeriodMetrics(this.guardedEnv.DB, scheduledTime);
  }

  async buildScheduledRecommendationBatch(scheduledTime: number): Promise<void> {
    await runRecommendationSchedule(
      this.guardedEnv.DB,
      scheduledTime,
      FIXED_TRAFFIC_PROFILE,
      this.env.RECOMMENDATION_POLICY,
    );
  }

  async cleanupScheduledData(scheduledTime: number) {
    return observeCleanupCandidates(this.guardedEnv.DB, scheduledTime);
  }

  async pruneExpiredNotifications(scheduledTime: number) {
    return pruneExpiredNotifications(this.guardedEnv.DB, scheduledTime);
  }

  async findDueSubmissions(scheduledTime: number): Promise<string[]> {
    return findDueContentSubmissions(this.guardedEnv.DB, scheduledTime);
  }
}
