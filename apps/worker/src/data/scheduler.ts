import type { DataEnv, Env } from "../env";
import { getVersionId, logEvent } from "../observability";
import { findDueContentSubmissions } from "../storage/content-reviews";
import { pruneExpiredNotifications } from "../storage/notifications";
import { refreshProjectPeriodMetrics } from "../storage/project-metrics";
import { observeCleanupCandidates, runRecommendationSchedule } from "../storage/recommendation-batches";
import { FIXED_TRAFFIC_PROFILE } from "../traffic-profile";

export async function enqueueSubmission(env: Env, submissionId: string): Promise<Response> {
  const stub = env.CONTENT_SERVICE.get(env.CONTENT_SERVICE.idFromName("content-service"));
  return stub.fetch("https://content-service/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ submissionId }),
  });
}

export async function runScheduled(env: DataEnv, scheduledTime?: number): Promise<void> {
  const scheduled = new Date(scheduledTime ?? Date.now());
  const timestamp = scheduled.getTime();
  const versionId = getVersionId(env);
  const failures: unknown[] = [];
  async function runJob(name: string, operation: () => Promise<unknown>) {
    try {
      await operation();
    } catch (error) {
      logEvent("error", "scheduled_job_failed", { job: name, scheduledTime: timestamp, versionId, error });
      failures.push(error);
    }
  }

  if (scheduled.getUTCMinutes() === 5) {
    if (scheduled.getUTCHours() % 2 === 0) {
      try {
        await refreshProjectPeriodMetrics(env.DB, timestamp);
      } catch (error) {
        logEvent("error", "scheduled_period_metrics_refresh_failed", { scheduledTime: timestamp, versionId, error });
      }
    }
    await runJob("recommendation batch", () =>
      runRecommendationSchedule(env.DB, timestamp, FIXED_TRAFFIC_PROFILE, env.RECOMMENDATION_POLICY),
    );
  }
  if (scheduled.getUTCHours() === 0 && scheduled.getUTCMinutes() === 5) {
    await runJob("cleanup observation", async () => {
      const result = await observeCleanupCandidates(env.DB, timestamp);
      logEvent("info", "scheduled_cleanup_observation", { scheduledTime: timestamp, versionId, ...result });
    });
    await runJob("notification cleanup", () => pruneExpiredNotifications(env.DB, timestamp));
  }

  await runJob("submission recovery", async () => {
    const due = await findDueContentSubmissions(env.DB, timestamp);
    for (const submissionId of due) {
      const response = await enqueueSubmission(env, submissionId);
      if (!response.ok) {
        logEvent("warn", "scheduled_submission_enqueue_rejected", {
          submissionId,
          scheduledTime: timestamp,
          versionId,
          upstreamStatus: response.status,
        });
      }
    }
  });

  // Report a failed Cron tick to the runtime only after independent jobs have run.
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Multiple scheduled jobs failed");
}
