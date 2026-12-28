import type { UserFacingError } from "../../api";
import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";

type BatchTask =
  | { phase: "closed" }
  | { phase: "ready" }
  | { phase: "running"; progress: BatchOperationProgress }
  | { phase: "failed"; progress: BatchOperationProgress; error: UserFacingError }
  | { phase: "finished"; summary: BatchOperationSummary };

type Event =
  | { type: "show" | "close" | "session" }
  | { type: "start" | "progress"; progress: BatchOperationProgress }
  | { type: "error"; error: UserFacingError }
  | { type: "finish"; summary: BatchOperationSummary };

// Stop signals the queue. Only its final receipt can tell us which writes completed.
export function batchTask(state: BatchTask, event: Event): BatchTask {
  switch (event.type) {
    case "session":
      // An unstarted plan cannot reuse another login's overwrite choices. Keep in-flight receipts.
      return state.phase === "ready" || state.phase === "failed" ? { phase: "closed" } : state;
    case "show":
      return state.phase === "running" ? state : { phase: "ready" };
    case "close":
      return state.phase === "running" ? state : { phase: "closed" };
    case "start":
      return state.phase === "ready" || state.phase === "failed"
        ? { phase: "running", progress: event.progress }
        : state;
    case "progress":
      return state.phase === "running" ? { phase: "running", progress: event.progress } : state;
    case "error":
      return state.phase === "running" ? { phase: "failed", error: event.error, progress: state.progress } : state;
    case "finish":
      return state.phase === "running" ? { phase: "finished", summary: event.summary } : state;
  }
}
