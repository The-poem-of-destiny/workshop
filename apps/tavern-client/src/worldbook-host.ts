import { type Row, stable } from "./install-model.js";

export interface WorldbookFlushContext {
  getRequestHeaders?: () => HeadersInit;
  loadWorldInfo?: (name: string) => Promise<unknown>;
  saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<unknown>;
}

// Even a single toggle replaces the entire book. A cache-only read cannot authorize that write.
export async function requireVerifiedWorldbook(name: string, verify?: (name: string) => Promise<boolean>) {
  if (!(await verify?.(name))) throw new Error("无法核实世界书是否已保存，请重新加载酒馆后手动核对。");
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

// saveWorldInfo updates its cache before posting and need not reject a non-2xx response.
// A second getWorldbook alone can therefore report a successful move of an unsaved book.
export async function verifyWorldbookSave(
  name: string,
  context: WorldbookFlushContext | null | undefined,
  request: typeof fetch,
): Promise<boolean> {
  if (!context?.loadWorldInfo || !context.saveWorldInfo || !context.getRequestHeaders) return false;
  const read = async (path: string): Promise<unknown> => {
    const response = await request(path, {
      method: "POST",
      headers: context.getRequestHeaders!(),
      body: JSON.stringify({ name }),
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("无法核实世界书是否已保存，请重新扫描");
    return response.json();
  };
  const cached = await context.loadWorldInfo(name);
  const saved = await read("/api/worldinfo/get");
  if (
    !saved ||
    typeof saved !== "object" ||
    !("entries" in saved) ||
    !saved.entries ||
    typeof saved.entries !== "object" ||
    Array.isArray(saved.entries) ||
    !cached ||
    stable(saved) !== stable(JSON.parse(JSON.stringify(cached)))
  ) {
    throw new Error("世界书保存内容与当前显示不一致，请重新加载后扫描");
  }
  // Some versions return { entries: {} } for a missing file as well as a genuinely empty book.
  if (!Object.keys(saved.entries).length) {
    const list = await read("/api/worldinfo/list");
    if (!Array.isArray(list) || !list.some((item) => item?.file_id === name)) {
      throw new Error("无法核实空世界书是否存在，请重新扫描");
    }
  }
  return true;
}
