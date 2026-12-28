import { describe, expect, it } from "vitest";
import { createConfirmController } from "../web/src/components/ui/confirm-queue";

describe("async confirm dialog controller", () => {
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

    const second = controller.request({ title: "另一个确认", description: "说明" });
    const duplicateQueued = controller.request({ title: "另一个确认", description: "说明" });
    await expect(duplicateQueued).resolves.toBe(false);

    controller.settle(controller.getActive(), true);
    await expect(first).resolves.toBe(true);
    expect(controller.getActive()?.options.title).toBe("另一个确认");

    controller.settle(controller.getActive(), false);
    await expect(second).resolves.toBe(false);
    expect(controller.getActive()).toBeNull();

    const reopened = controller.request({ title: "再次离开？", dedupeKey: "workshop-leave" });
    controller.settle(controller.getActive(), true);
    await expect(reopened).resolves.toBe(true);
  });

  it("advances distinct queued confirmations in FIFO order and preserves returnFocus metadata", async () => {
    const controller = createConfirmController(() => {});
    const focusA = { tagName: "BUTTON" } as unknown as HTMLElement;
    const focusB = { tagName: "TEXTAREA" } as unknown as HTMLElement;

    const first = controller.request({ title: "第一项" }, focusA);
    const second = controller.request({ title: "第二项" }, focusB);

    const shown = controller.getActive();
    const settledFirst = controller.settle(shown, false);
    expect(settledFirst?.returnFocus).toBe(focusA);
    await expect(first).resolves.toBe(false);
    expect(controller.getActive()?.options.title).toBe("第二项");

    expect(controller.settle(shown, true)).toBeNull();
    const settledSecond = controller.settle(controller.getActive(), true);
    expect(settledSecond?.returnFocus).toBe(focusB);
    await expect(second).resolves.toBe(true);
    expect(controller.getActive()).toBeNull();
  });

  it("resolves active and queued confirmations to false on cancelAll so unmounted callers never hang", async () => {
    const controller = createConfirmController(() => {});

    const first = controller.request({ title: "待确认 1" });
    const second = controller.request({ title: "待确认 2" });

    const old = controller.getActive();
    controller.cancelAll();
    expect(controller.getActive()).toBeNull();
    await expect(Promise.all([first, second])).resolves.toEqual([false, false]);
    const next = controller.request({ title: "待确认 1" });
    expect(controller.settle(old, true)).toBeNull();
    controller.settle(controller.getActive(), false);
    await expect(next).resolves.toBe(false);
  });
});
