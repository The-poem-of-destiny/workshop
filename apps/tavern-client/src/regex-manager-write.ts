import { cloneValue } from "@workshop/domain";
import { type Row, stable } from "./install-model.js";
import type { WorldbookManagerHost } from "./worldbook-manager.js";

export async function commitRegexToggles(
  host: Pick<WorldbookManagerHost, "preflightScopedRegex" | "applyScopedRegex" | "preflightRegex" | "updateRegex">,
  before: Row[],
  after: Row[],
  assertCharacterMatch: () => void,
  ids: string[],
  mutated: boolean,
) {
  assertCharacterMatch();
  const options = { enabledIds: ids };
  const scopedReview =
    host.preflightScopedRegex && host.applyScopedRegex ? await host.preflightScopedRegex(before, after, options) : null;
  assertCharacterMatch();
  if (scopedReview !== null) {
    if (!(await host.applyScopedRegex!(before, after, scopedReview, assertCharacterMatch, options)))
      throw new Error("未能核实正则状态保存结果，请重新扫描");
  } else {
    if (!mutated) return false;
    await host.preflightRegex(before, after);
    assertCharacterMatch();
    const expectedBefore = stable(before);
    await host.updateRegex((current) => {
      assertCharacterMatch();
      if (stable(current) !== expectedBefore) {
        throw new Error("当前角色卡的正则已变化，请重新检查");
      }
      return cloneValue(after);
    });
  }
  return true;
}
