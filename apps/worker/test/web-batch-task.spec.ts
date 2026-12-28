import { expect, it } from "vitest";
import { batchTask } from "../web/src/features/installed/batchTask";

it("keeps uncertain writes visible until dismissal even after late progress", () => {
  const progress = { current: 1, total: 2, currentTitle: "A", outcomes: [] };
  const running = batchTask({ phase: "ready" }, { type: "start", progress });
  expect(batchTask({ phase: "ready" }, { type: "session" })).toEqual({ phase: "closed" });
  const pending = batchTask(batchTask(running, { type: "session" }), { type: "close" });
  const summary = {
    total: 2,
    succeeded: [],
    failed: [],
    skipped: [],
    cancelled: true,
    uncertain: { id: "a", title: "A", status: "uncertain" as const },
    notRun: [{ id: "b", title: "B", status: "notRun" as const }],
  };
  const finished = batchTask(pending, { type: "finish", summary });
  expect(batchTask(finished, { type: "progress", progress })).toEqual({ phase: "finished", summary });
  expect(batchTask(finished, { type: "session" })).toEqual(finished);
  expect(batchTask(finished, { type: "close" })).toEqual({ phase: "closed" });
});

it("keeps completed outcomes on failure and clears them when retrying", () => {
  const progress = {
    current: 1,
    total: 2,
    currentTitle: "B",
    outcomes: [{ id: "a", title: "A", status: "succeeded" as const }],
  };
  const failed = batchTask(
    { phase: "running", progress },
    { type: "error", error: { message: "网络连接失败，请检查网络后重试。", detail: "offline" } },
  );
  expect(failed).toMatchObject({ phase: "failed", progress });
  expect(batchTask(failed, { type: "session" })).toEqual({ phase: "closed" });
  const next = { ...progress, current: 0, currentTitle: "A", outcomes: [] };
  expect(batchTask(failed, { type: "start", progress: next })).toEqual({ phase: "running", progress: next });
});
