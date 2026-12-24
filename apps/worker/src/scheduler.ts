import type { Env } from "./env";
import { getVersionId, logEvent } from "./observability";
import { isMaintenanceUnavailableError } from "./write-barrier";

export async function runScheduled(env: Env, exports: Cloudflare.Exports, scheduledTime?: number): Promise<void> {
  const scheduled = new Date(scheduledTime ?? Date.now());
  const timestamp = scheduled.getTime();
  const versionId = getVersionId(env);
  const data = exports.DataService;
  const failures: unknown[] = [];
  async function runJob(name: string, operation: () => Promise<void>) {
    try {
      await operation();
    } catch (error) {
      if (isMaintenanceUnavailableError(error)) throw error;
      logEvent("error", "scheduled_job_failed", { job: name, scheduledTime: timestamp, versionId, error });
      failures.push(error);
    }
  }

  if (scheduled.getUTCMinutes() === 5) {
    if (scheduled.getUTCHours() % 2 === 0) {
      try {
        await data.refreshProjectPeriodMetrics(timestamp);
      } catch (error) {
        if (isMaintenanceUnavailableError(error)) throw error;
        logEvent("error", "scheduled_period_metrics_refresh_failed", { scheduledTime: timestamp, versionId, error });
      }
    }
    await runJob("recommendation batch", () => data.buildScheduledRecommendationBatch(timestamp));
  }
  if (scheduled.getUTCHours() === 0 && scheduled.getUTCMinutes() === 5) {
    await runJob("cleanup observation", async () => {
      const result = await data.cleanupScheduledData(timestamp);
      logEvent("info", "scheduled_cleanup_observation", { scheduledTime: timestamp, versionId, ...result });
    });
    await runJob("notification cleanup", async () => {
      await data.pruneExpiredNotifications(timestamp);
    });
  }

  await runJob("submission recovery", async () => {
    const due = await data.findDueSubmissions(timestamp);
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

export async function enqueueSubmission(env: Env, submissionId: string): Promise<Response> {
  const stub = env.CONTENT_SERVICE.get(env.CONTENT_SERVICE.idFromName("content-service"));
  return stub.fetch("https://content-service/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ submissionId }),
  });
}
