import { describe, expect, it } from "vitest";
import { createConfirmController } from "../web/src/components/ui/confirm-queue";

describe("async confirm dialog controller", () => {
  it("resolves true on confirm and false on cancel", async () => {
    const controller = createConfirmController(() => {});

    const accepted = controller.request({ title: "放弃修改？", confirmLabel: "放弃", tone: "danger" });
    expect(controller.getActive()?.options.title).toBe("放弃修改？");
    controller.settle(true);
    await expect(accepted).resolves.toBe(true);
    expect(controller.getActive()).toBeNull();

    const cancelled = controller.request({ title: "关闭弹窗？" });
    controller.settle(false);
    await expect(cancelled).resolves.toBe(false);
    expect(controller.getActive()).toBeNull();
  });

  it("ignores duplicate triggers while active or queued without disrupting the pending confirmation", async () => {
    const controller = createConfirmController(() => {});

    const first = controller.request({
      title: "放弃未保存的修改？",
      description: "离开后会丢失修改。",
      dedupeKey: "workshop-leave",
    });
    const duplicateActive = controller.request({
      title: "放弃未保存的修改？",
      description: "重复触发",
      dedupeKey: "workshop-leave",
    });
    await expect(duplicateActive).resolves.toBe(false);
    expect(controller.getQueuedCount()).toBe(0);

    const second = controller.request({ title: "另一个确认", description: "说明" });
    const duplicateQueued = controller.request({ title: "另一个确认", description: "说明" });
    await expect(duplicateQueued).resolves.toBe(false);
    expect(controller.getQueuedCount()).toBe(1);

    controller.settle(true);
    await expect(first).resolves.toBe(true);
    expect(controller.getActive()?.options.title).toBe("另一个确认");

    controller.settle(false);
    await expect(second).resolves.toBe(false);
    expect(controller.getActive()).toBeNull();

    const reopened = controller.request({ title: "再次离开？", dedupeKey: "workshop-leave" });
    controller.settle(true);
    await expect(reopened).resolves.toBe(true);
  });

  it("advances distinct queued confirmations in FIFO order and preserves returnFocus metadata", async () => {
    const controller = createConfirmController(() => {});
    const focusA = { tagName: "BUTTON" } as unknown as HTMLElement;
    const focusB = { tagName: "TEXTAREA" } as unknown as HTMLElement;

    const first = controller.request({ title: "第一项" }, focusA);
    const second = controller.request({ title: "第二项" }, focusB);

    const settledFirst = controller.settle(false);
    expect(settledFirst?.returnFocus).toBe(focusA);
    await expect(first).resolves.toBe(false);
    expect(controller.getActive()?.options.title).toBe("第二项");

    const settledSecond = controller.settle(true);
    expect(settledSecond?.returnFocus).toBe(focusB);
    await expect(second).resolves.toBe(true);
    expect(controller.getActive()).toBeNull();
  });

  it("resolves active and queued confirmations to false on cancelAll so unmounted callers never hang", async () => {
    const controller = createConfirmController(() => {});

    const first = controller.request({ title: "待确认 1" });
    const second = controller.request({ title: "待确认 2" });

    controller.cancelAll();
    expect(controller.getActive()).toBeNull();
    expect(controller.getQueuedCount()).toBe(0);
    await expect(Promise.all([first, second])).resolves.toEqual([false, false]);
  });
});
