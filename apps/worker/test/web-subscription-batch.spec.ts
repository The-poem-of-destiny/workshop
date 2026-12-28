import { expect, it } from "vitest";
import { buildWorldbookGroups, resolveWorldbookTarget } from "../web/src/features/installed/worldbookTarget";
import { idsOf, selectedSubscriptions } from "../web/src/features/subscriptions/subscriptionList";

const books = { primary: "main", additional: new Set(["extra"]), available: ["other", "main", "extra"] };

it("starts with search matches, expands to all subscriptions and drops removed rows in list order", () => {
  const first = { id: "1" },
    match = { id: "2" },
    last = { id: "3" };
  const subscribed = [first, match, last];
  expect(selectedSubscriptions(subscribed, idsOf([match]))).toEqual([match]);
  expect(selectedSubscriptions([last, { id: "new" }, first], idsOf(subscribed))).toEqual([last, first]);
});

it("keeps stale scan names out of the picker while distinguishing them in receipts", () => {
  const stale = "远洋  航线";
  const available = ["远洋 航线", "孤岛", "港湾", " 港湾"];
  const books = buildWorldbookGroups({ available, additional: ["远洋 航线"] }, [stale]);
  expect(books.available).toEqual(available);
  expect(books.optionGroups.flatMap((group) => group.options.map(({ name }) => name))).toEqual(books.available);
  expect(books.receiptTitle("灯塔", stale)).toContain("远洋〔2个空格〕航线");
  expect(books.receiptTitle("灯塔", "远洋 航线")).toContain("远洋 航线");
  expect(books.receiptTitle("灯塔", " 港湾")).toContain("〔空格〕港湾");
  expect(books.receiptTitle("灯塔", "孤岛")).toBe("灯塔");
  expect(resolveWorldbookTarget(stale, true, books, null, "batch").options.targetWorldbook).toBe(stale);
});

it("keeps selectable names distinct when spaces collapse or the name contains a literal marker", () => {
  const cases = [
    [" Other", "〔空格〕Other"],
    ["Other", "Other"],
    ["  Other", "〔2个空格〕Other"],
    ["Other ", "Other〔空格〕"],
    ["Other  ", "Other〔2个空格〕"],
    ["〔空格〕Other", "〔原文·空格〕Other"],
    [" Solo ", "〔空格〕Solo〔空格〕"],
    ["远洋 航线", "远洋 航线"],
    ["远洋  航线", "远洋〔2个空格〕航线"],
    ["远洋〔2个空格〕航线", "远洋〔原文·2个空格〕航线"],
  ] as const;
  const available = cases.map(([name]) => name);
  for (const additional of [[], available]) {
    const groups = buildWorldbookGroups({ available, additional }).optionGroups;
    const options = groups.flatMap((group) => group.options);
    expect(options).toEqual(cases.map(([name, label]) => ({ name, label: expect.stringContaining(label) })));
    const visible = options.map(({ label }) => label.trim().replace(/ +/g, " "));
    expect(new Set(visible).size).toBe(available.length);
  }
});

it("uses the exact selected book for binding and writes, trimming only new names", () => {
  for (const name of ["main", "extra", "other"]) {
    const choice = resolveWorldbookTarget(name, false, books, "Alice", "batch");
    expect(choice.alreadyBound).toBe(name !== "other");
    expect(choice.options).toEqual({ targetWorldbook: name, createWorldbook: false });
    expect(resolveWorldbookTarget(name, false, books, null, "batch").alreadyBound).toBe(false);
  }
  for (const mode of ["batch", "single"] as const) {
    const input = " main ";
    const padded = { ...books, available: [...books.available, input] };
    const existing = resolveWorldbookTarget(input, false, padded, "Alice", mode);
    expect(existing.options.targetWorldbook).toBe(input);
    expect(existing.value).toBe(input);
    expect(existing.alreadyBound).toBe(false);
    const fresh = resolveWorldbookTarget(input, true, padded, "Alice", mode);
    expect(fresh.options).toEqual({ targetWorldbook: "main", createWorldbook: true });
    expect(fresh.value).toBe(input);
  }
});

it("never sends a hidden target when a typed name is absent from the batch picker", () => {
  const target = resolveWorldbookTarget(" extra ", false, books, "Alice", "batch");
  expect(target.value).toBe("");
  expect(target.options).toEqual({ targetWorldbook: "", createWorldbook: false });
  expect(target.alreadyBound).toBe(false);
  expect(resolveWorldbookTarget("missing", false, books, "Alice", "single").value).toBe("missing");
});
