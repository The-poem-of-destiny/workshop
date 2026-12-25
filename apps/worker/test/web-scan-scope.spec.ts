import { expect, it } from "vitest";
import { resolveEffectiveWorldbooks, resolveScanScope } from "../web/src/features/installed/scanScope";

const character = { primary: "main", additional: ["extra", "main", "missing"], chat: "chat" };
const host = { ...character, available: ["chat", "extra", "main", "other"] };

it("scans available character bindings once by default and respects an explicit empty choice", () => {
  expect(resolveScanScope(host, null).selectedWorldbooks).toEqual(["main", "extra", "chat"]);
  expect(resolveScanScope(host, []).selectedWorldbooks).toEqual([]);
});

it("preserves saved choices while the host list is empty and prunes only after it arrives", () => {
  const saved = ["other", "missing"];
  expect(resolveScanScope(character, null).selectedWorldbooks).toEqual(["main", "extra", "missing", "chat"]);
  expect(resolveScanScope({ ...character, available: [] }, saved)).toMatchObject({
    selectedWorldbooks: [],
    prunedSelection: null,
  });
  expect(resolveScanScope(host, saved)).toMatchObject({ selectedWorldbooks: ["other"], prunedSelection: ["other"] });
  expect(resolveScanScope(host, ["missing"]).prunedSelection).toEqual([]);
});

it("resolves effective worldbooks in priority order including global books while deduplicating and filtering unavailable books", () => {
  expect(
    resolveEffectiveWorldbooks({
      primary: "main",
      additional: ["extra", "main", "missing"],
      chat: "chat",
      global: ["global-book", "extra", "missing-global"],
      available: ["main", "extra", "chat", "global-book", "other"],
    }),
  ).toEqual(["main", "extra", "chat", "global-book"]);
});
