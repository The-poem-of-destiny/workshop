import type { Row } from "./install-model.js";

export interface WorldbookFlushContext {
  loadWorldInfo?: (name: string) => Promise<unknown>;
  saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<unknown>;
}

/**
 * TavernHelper's `updateWorldbookWith` writes through SillyTavern's debounced `saveWorldInfo`,
 * which shares one global timer across all worldbooks. Consecutive writes to different worldbooks
 * cancel the previous worldbook's pending HTTP save unless each write is flushed immediately.
 */
export async function flushWorldbookSave(
  name: string,
  context: WorldbookFlushContext | null | undefined,
): Promise<void> {
  if (typeof context?.loadWorldInfo !== "function" || typeof context?.saveWorldInfo !== "function") return;
  const data = await context.loadWorldInfo(name);
  if (data) {
    await context.saveWorldInfo(name, data, true);
  }
}

export function createWorldbookUpdater(
  updateWorldbook: (name: string, updater: (rows: Row[]) => Row[]) => Promise<unknown>,
  getContext: () => WorldbookFlushContext | null | undefined,
) {
  return async (name: string, updater: (rows: Row[]) => Row[]) => {
    const result = await updateWorldbook(name, updater);
    await flushWorldbookSave(name, getContext());
    return result;
  };
}
