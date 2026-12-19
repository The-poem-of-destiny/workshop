import { describe, expect, it } from "vitest";
import {
  defaultToastDurationMs,
  dismissToast,
  dismissToastByKey,
  enqueueToast,
  MAX_VISIBLE_TOASTS,
  type ToastItem,
} from "../web/src/components/ui/toast-queue";

describe("stackable toast queue", () => {
  it("stacks newest toasts first and caps visible items by dropping the oldest", () => {
    let queue: ToastItem[] = [];
    for (let i = 1; i <= MAX_VISIBLE_TOASTS + 2; i++) {
      queue = enqueueToast(queue, { message: `消息 ${i}` }, `t-${i}`);
    }
    expect(queue).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(queue.map((item) => item.id)).toEqual(["t-7", "t-6", "t-5", "t-4", "t-3"]);
  });

  it("deduplicates by dedupeKey and moves the refreshed toast to the top", () => {
    let queue: ToastItem[] = [];
    queue = enqueueToast(queue, { message: "已订阅", dedupeKey: "sub:p1", tone: "success" }, "t-1");
    queue = enqueueToast(queue, { message: "其他通知" }, "t-2");
    queue = enqueueToast(queue, { message: "已取消订阅", dedupeKey: "sub:p1", tone: "success" }, "t-3");

    expect(queue.map((item) => ({ id: item.id, message: item.message }))).toEqual([
      { id: "t-3", message: "已取消订阅" },
      { id: "t-2", message: "其他通知" },
    ]);
  });

  it("collapses consecutive identical keyless toasts instead of stacking duplicates", () => {
    let queue: ToastItem[] = [];
    queue = enqueueToast(queue, { message: "登录成功。" }, "t-1");
    queue = enqueueToast(queue, { message: "登录成功。" }, "t-2");

    expect(queue).toHaveLength(1);
    expect(queue[0]?.id).toBe("t-2");
  });

  it("dismisses by id and by dedupeKey without affecting other toasts", () => {
    let queue: ToastItem[] = [];
    queue = enqueueToast(queue, { message: "安装完成。", dedupeKey: "host-install-completion" }, "t-1");
    queue = enqueueToast(queue, { message: "审核已通过", dedupeKey: "author-review:s1:approved" }, "t-2");
    queue = enqueueToast(queue, { message: "草稿已删除。" }, "t-3");

    queue = dismissToast(queue, "t-3");
    expect(queue.map((item) => item.id)).toEqual(["t-2", "t-1"]);

    queue = dismissToastByKey(queue, "host-install-completion");
    expect(queue.map((item) => item.id)).toEqual(["t-2"]);
  });

  it("uses longer auto-dismiss durations for warning and error tones than info and success", () => {
    expect(defaultToastDurationMs("warning")).toBeGreaterThan(defaultToastDurationMs("info"));
    expect(defaultToastDurationMs("error")).toBeGreaterThan(defaultToastDurationMs("success"));
  });
});
