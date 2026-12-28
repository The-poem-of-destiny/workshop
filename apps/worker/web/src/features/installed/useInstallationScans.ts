import type { InstallScan } from "@workshop/contracts";
import { useCallback, useReducer, useRef, useState } from "react";
import { formatUserErrorDetail, type UserFacingError } from "../../api";
import type { InstallBridge } from "../../lib/install-bridge";

import type { useHostOperation } from "./useHostMutations";

type ScanWriteResult = {
  scope: Pick<InstallScan["scope"], "worldbooks" | "character">;
  refreshed: boolean;
};

export type LegacyConversionReceipt = ScanWriteResult & { converted: number; skipped: number };
export type AmbiguousRepairReceipt = ScanWriteResult & { repaired: number; skipped: number };

function scopeKey({ worldbooks, character }: ScanWriteResult["scope"]) {
  return JSON.stringify([character, ...[...worldbooks].sort()]);
}

export function useInstallationScans({
  operation,
  bridge,
  currentScan,
  getInstallBlock,
  setError,
  dismissToastByKey,
  onScan,
}: {
  setError: (message: string | null, detail?: string | null) => void;
  dismissToastByKey: (dedupeKey: string) => void;
  operation: ReturnType<typeof useHostOperation>;
  bridge: InstallBridge | null;
  currentScan: InstallScan | null | undefined;
  getInstallBlock: () => string | null;
  onScan: (scan: InstallScan) => void;
}) {
  const converting = operation.value?.kind === "converting";
  const [conversionReceipt, setConversionReceipt] = useState<LegacyConversionReceipt | null>(null);
  const repairing = operation.value?.kind === "repairing";
  const [repairReceipt, setRepairReceipt] = useState<AmbiguousRepairReceipt | null>(null);
  const key = currentScan && scopeKey(currentScan.scope);
  // A manager receipt may arrive while a preview is in flight. Publish the
  // scope immediately, even if React has not yet committed the warning.
  const checks = useRef(new WeakMap<InstallBridge, Set<string>>());
  const [, refreshChecks] = useReducer((n: number) => n + 1, 0);
  const markScope = useCallback(
    (id: string, pending: boolean) => {
      if (!bridge) return;
      const scopes = checks.current.get(bridge) ?? new Set<string>();
      if (scopes.has(id) === pending) return;
      if (pending) scopes.add(id);
      else scopes.delete(id);
      checks.current.set(bridge, scopes);
      refreshChecks();
    },
    [bridge],
  );
  function scanWriteBlock() {
    return key && bridge && checks.current.get(bridge)?.has(key)
      ? "上次操作后未能核实扫描结果，请等待酒馆操作结束，在「已安装」重新扫描后再操作。"
      : null;
  }
  const scanWritePending = converting || repairing;
  const [scanning, setScanning] = useState(false);
  // Retrying project details can also request a scan. Leave the follow-up read to the pending write.
  const scanBusy = scanWritePending || scanning;
  // A different character or a superseding scan retires the request. A manager
  // save changes the contents, but the same books still need to be read.
  const scanGeneration = useRef(0);
  const managerRevision = useRef(0);
  const markManagerSave = useCallback(
    (uncertain: boolean) => {
      managerRevision.current += 1;
      if (uncertain && key) markScope(key, true);
    },
    [key, markScope],
  );
  const invalidateScan = useCallback(() => {
    scanGeneration.current += 1;
    setScanning(false);
  }, []);

  // Conversion and repair reserve their follow-up read before starting the write.
  function prepareScan(worldbooks?: string[]) {
    const generation = ++scanGeneration.current;
    return async (onError: (error: UserFacingError) => void) => {
      if (!bridge || generation !== scanGeneration.current) return;
      setScanning(true);
      try {
        // Discard a read that spans a save. Retry the read once, never the write.
        for (let attempt = 0; attempt < 2; attempt++) {
          const revision = managerRevision.current;
          const scan = await bridge.scan(worldbooks);
          if (generation !== scanGeneration.current) return;
          if (revision !== managerRevision.current) continue;
          onScan(scan);
          return scan;
        }
        onError({ message: "扫描期间酒馆内容再次变化，请稍后重试。", detail: null });
      } catch (reason) {
        if (generation === scanGeneration.current) onError(formatUserErrorDetail(reason));
      } finally {
        if (generation === scanGeneration.current) setScanning(false);
      }
    };
  }
  function clearReceipts() {
    setConversionReceipt(null);
    setRepairReceipt(null);
  }

  async function rescanInstalls(worldbooks?: string[]): Promise<void> {
    if (!bridge || scanBusy) return;
    const scan = prepareScan(worldbooks);
    setError(null);
    const result = await scan((error) => setError(`扫描失败：${error.message}`, error.detail));
    if (result) {
      if (!result.failures.length) markScope(scopeKey(result.scope), false);
      clearReceipts();
    }
  }
  function convertLegacy(worldbooks: string[]): Promise<void> {
    return writeAndRescan(worldbooks, "转换", "旧格式转换", "converting", setConversionReceipt, (host) =>
      host.convertLegacy(worldbooks),
    );
  }
  async function repairAmbiguous(worldbooks: string[], repairIds: string[]): Promise<void> {
    if (repairIds.length === 0) return;
    const recordOnly =
      repairIds.length === 1 &&
      currentScan?.ambiguous.some((item) => item.repair?.kind === "recover-record" && item.repair.id === repairIds[0]);
    await writeAndRescan(
      worldbooks,
      "修复",
      "异常项修复",
      "repairing",
      setRepairReceipt,
      (host) => host.repairAmbiguous(worldbooks, repairIds),
      recordOnly,
    );
  }
  async function writeAndRescan<T>(
    worldbooks: string[],
    label: string,
    failureLabel: string,
    kind: "converting" | "repairing",
    setReceipt: (receipt: (T & ScanWriteResult) | null) => void,
    write: (host: InstallBridge) => Promise<T>,
    recordOnly = false,
  ): Promise<void> {
    if (!bridge || scanBusy || scanWriteBlock()) return;
    const blocked = getInstallBlock();
    if (blocked) {
      setError(blocked);
      return;
    }
    const pending = { kind };
    if (!operation.replace(null, pending)) return;
    setReceipt(null);
    setError(null);
    dismissToastByKey("host-install-completion");
    const rescanBooks = currentScan?.scope.worldbooks ?? worldbooks;
    const rescan = prepareScan(rescanBooks);
    const scope = { worldbooks: rescanBooks, character: currentScan?.scope.character ?? null };
    let writeError: { message: string; detail: string | null } | null = null;
    let result: T | undefined;
    try {
      result = await write(bridge);
    } catch (reason) {
      const formatted = formatUserErrorDetail(reason);
      const primary = recordOnly
        ? `请重新扫描确认安装记录。恢复操作不改动作品内容。${formatted.message}`
        : /^(?:转换中途出错|修复中途出错)/.test(formatted.message)
          ? formatted.message
          : `${failureLabel}失败，可能已有部分写入；请检查世界书和重新扫描结果：${formatted.message}`;
      writeError = { message: primary, detail: formatted.detail };
      setError(primary, formatted.detail);
    } finally {
      const read = await rescan((rescanError) => {
        const prefix = writeError ? `${writeError.message.replace(/[。；]+$/, "")}；` : "";
        const combinedDetail = [writeError?.detail, rescanError.detail].filter(Boolean).join("\n") || null;
        setError(`${prefix}${label}后重新扫描失败，请手动重新扫描并检查世界书：${rescanError.message}`, combinedDetail);
      });
      const id = scopeKey(scope);
      const refreshed = Boolean(read && !read.failures.length && scopeKey(read.scope) === id);
      // A timed-out host can still be writing when the automatic scan returns.
      if (!refreshed || writeError?.message.includes("等待酒馆写入结果超时")) markScope(id, true);
      if (result) setReceipt({ ...result, scope, refreshed });
      operation.replace(pending, null);
    }
  }

  return {
    invalidateScan,
    markManagerSave,
    clearReceipts,
    scanning,
    converting,
    conversionReceipt: conversionReceipt && scopeKey(conversionReceipt.scope) === key ? conversionReceipt : null,
    scanWriteBlock,
    convertLegacy,
    repairing,
    repairReceipt: repairReceipt && scopeKey(repairReceipt.scope) === key ? repairReceipt : null,
    repairAmbiguous,
    rescanInstalls,
  };
}
