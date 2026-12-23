import { WORLDBOOK_DLC_CATEGORIES, type WorldbookDlcCategory } from "@workshop/domain";
import { ArrowLeftRight, CheckCircle2, Download, FileJson, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { downloadFile } from "../../lib/download";
import {
  type MigrationDirection,
  type MigrationKind,
  type MigrationPreviewResult,
  migrateParsedJson,
  type PrefixMode,
  parseMigrationSource,
  serializeMigrationOutput,
} from "./format-migrator";

const MAX_PREVIEW_ROWS = 80;
const GROUP_DEBOUNCE_MS = 150;

function downloadJsonFile(content: string, fileName: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  downloadFile(fileName, blob);
}

function MigrationResultPreview({ result, onDownload }: { result: MigrationPreviewResult; onDownload: () => void }) {
  const visibleDiffs = result.diffs.slice(0, MAX_PREVIEW_ROWS);
  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
            转换预览就绪
          </p>
          <p className="text-xs text-muted-foreground">
            共读取 {result.totalEntries} 条 · 变更 {result.changedEntries} 条
            {result.removedInternalEntries.length > 0
              ? ` · 清理工坊内部条目 ${result.removedInternalEntries.length} 条`
              : ""}
          </p>
        </div>
        <Button type="button" size="sm" onClick={onDownload}>
          <Download aria-hidden="true" className="h-4 w-4" />
          下载 {result.suggestedFileName}
        </Button>
      </div>

      {result.warnings.length > 0 ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
          <p className="mb-1 flex items-center gap-1.5 font-semibold">
            <TriangleAlert aria-hidden="true" className="h-4 w-4 text-amber-600" />
            注意事项
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.removedInternalEntries.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          已自动移除内部记录条目：{result.removedInternalEntries.join("、")}
        </p>
      ) : null}

      <div className="max-h-80 overflow-y-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-muted/60 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">原名称</th>
              <th className="px-3 py-2 font-medium">转换后名称</th>
              <th className="px-3 py-2 font-medium">处理说明</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visibleDiffs.map((diff) => (
              <tr key={diff.index}>
                <td className="break-all px-3 py-2 text-muted-foreground">{diff.beforeName}</td>
                <td className="break-all px-3 py-2 font-medium text-foreground">{diff.afterName}</td>
                <td className="px-3 py-2 text-muted-foreground">
                  {diff.notes.length > 0 ? diff.notes.join("、") : "无需改动"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.diffs.length > MAX_PREVIEW_ROWS ? (
        <p className="text-xs text-muted-foreground">
          仅预览前 {MAX_PREVIEW_ROWS} 条，下载文件包含全部 {result.diffs.length} 条。
        </p>
      ) : null}
    </div>
  );
}

export function FormatMigratorPanel() {
  const [kind, setKind] = useState<MigrationKind>("worldbook");
  const [direction, setDirection] = useState<MigrationDirection>("to-legacy");
  const [prefixMode, setPrefixMode] = useState<PrefixMode>("workshop");
  const [defaultCategory, setDefaultCategory] = useState<WorldbookDlcCategory>("世界与事件");
  const [defaultGroup, setDefaultGroup] = useState("");
  const [debouncedDefaultGroup, setDebouncedDefaultGroup] = useState("");
  const [legacyWorldCategory, setLegacyWorldCategory] = useState<"事件" | "扩展">("扩展");
  const [fileName, setFileName] = useState<string>("");
  const [parsedSource, setParsedSource] = useState<{ value: unknown } | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedDefaultGroup(defaultGroup), GROUP_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [defaultGroup]);

  async function handleFileSelect(file: File | undefined): Promise<void> {
    if (!file) return;
    setReadError(null);
    setFileName(file.name);
    let text: string;
    try {
      text = await file.text();
    } catch (error) {
      setParsedSource(null);
      setReadError(`读取文件失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!text.trim()) {
      setParsedSource(null);
      return;
    }
    try {
      setParsedSource({ value: parseMigrationSource(text) });
    } catch (error) {
      setParsedSource(null);
      setReadError(error instanceof Error ? error.message : String(error));
    }
  }

  const effectiveDefaultGroup = kind === "worldbook" && direction === "to-new" ? debouncedDefaultGroup : "";

  const evaluation = useMemo<{ result: MigrationPreviewResult | null; error: string | null }>(() => {
    if (!parsedSource) return { result: null, error: null };
    try {
      const result = migrateParsedJson(parsedSource.value, {
        kind,
        direction,
        prefixMode,
        defaultCategory,
        defaultGroup: effectiveDefaultGroup,
        legacyWorldCategory,
        fileName: fileName || undefined,
      });
      return { result, error: null };
    } catch (error) {
      return { result: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [
    parsedSource,
    kind,
    direction,
    prefixMode,
    defaultCategory,
    effectiveDefaultGroup,
    legacyWorldCategory,
    fileName,
  ]);

  const activeError = readError ?? evaluation.error;

  function handleDownload(): void {
    if (!parsedSource || !evaluation.result) return;
    let exportResult = evaluation.result;
    if (kind === "worldbook" && direction === "to-new" && defaultGroup !== debouncedDefaultGroup) {
      setDebouncedDefaultGroup(defaultGroup);
      exportResult = migrateParsedJson(parsedSource.value, {
        kind,
        direction,
        prefixMode,
        defaultCategory,
        defaultGroup,
        legacyWorldCategory,
        fileName: fileName || undefined,
      });
    }
    downloadJsonFile(serializeMigrationOutput(exportResult.output), exportResult.suggestedFileName);
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 rounded-xl border border-border bg-card p-4 md:grid-cols-2">
        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">1. 文件类型</span>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["worldbook", "世界书 JSON"],
                ["regex", "正则 JSON"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={kind === value ? "default" : "secondary"}
                onClick={() => setKind(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">2. 转换方向</span>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["to-legacy", "新版 → 旧版兼容"],
                ["to-new", "旧版 → 新版标准"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={direction === value ? "default" : "secondary"}
                onClick={() => setDirection(value)}
              >
                <ArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">3. 工坊前缀处理</span>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["workshop", direction === "to-new" ? "保留 [工坊] 前缀" : "转为 [WS] 前缀"],
                ["strip", "去除工坊前缀（适合外部/Discord 分发）"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={prefixMode === value ? "default" : "secondary"}
                onClick={() => setPrefixMode(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        {kind === "worldbook" && direction === "to-new" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-muted-foreground">
              <span>缺省分类（未标注时）</span>
              <select
                className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm pointer-coarse:text-base text-foreground"
                value={defaultCategory}
                onChange={(event) => setDefaultCategory(event.target.value as WorldbookDlcCategory)}
              >
                {WORLDBOOK_DLC_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="toolbox-default-group" className="space-y-1 text-xs text-muted-foreground">
              <span>缺省分组名（可选）</span>
              <Input
                id="toolbox-default-group"
                value={defaultGroup}
                placeholder="未标注 [名称] 时使用"
                onChange={(event) => setDefaultGroup(event.target.value)}
              />
            </label>
          </div>
        ) : null}

        {kind === "worldbook" && direction === "to-legacy" ? (
          <div className="space-y-2">
            <span className="text-xs font-medium text-muted-foreground">「世界与事件」旧版默认归类</span>
            <div className="flex flex-wrap gap-2">
              {(["扩展", "事件"] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={legacyWorldCategory === value ? "default" : "secondary"}
                  onClick={() => setLegacyWorldCategory(value)}
                >
                  [{value}]
                </Button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-card/60 p-4">
        <div className="flex items-center gap-3">
          <FileJson aria-hidden="true" className="h-5 w-5 text-muted-foreground" />
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{fileName || "选择本地 JSON 文件开始转换"}</p>
            <p className="text-xs text-muted-foreground">全程在浏览器本地处理，不会上传服务器，也不会修改酒馆数据。</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => {
              void handleFileSelect(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button type="button" size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
            <Upload aria-hidden="true" className="h-4 w-4" />
            {fileName ? "重新选择文件" : "选择 JSON 文件"}
          </Button>
          {parsedSource || fileName ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setParsedSource(null);
                setFileName("");
                setReadError(null);
              }}
            >
              清空
            </Button>
          ) : null}
        </div>
      </div>

      {activeError ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {activeError}
        </p>
      ) : null}

      {evaluation.result ? <MigrationResultPreview result={evaluation.result} onDownload={handleDownload} /> : null}
    </div>
  );
}
