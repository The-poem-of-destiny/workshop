import { WORLDBOOK_DLC_CATEGORIES, type WorldbookDlcCategory } from "@workshop/domain";
import { ArrowLeftRight, CheckCircle2, Download, FileJson, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { InlineErrorBanner } from "../../components/ui/error-state";
import { FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Select } from "../../components/ui/select";
import { downloadFile } from "../../lib/download";
import {
  MAX_PREVIEW_ROWS,
  type MigrationDirection,
  type MigrationKind,
  type MigrationPreviewResult,
  migrateParsedJson,
  type PrefixMode,
  parseMigrationSource,
  serializeMigrationOutput,
} from "./format-migrator";

const GROUP_DEBOUNCE_MS = 150;

function downloadJsonFile(content: string, fileName: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  downloadFile(fileName, blob);
}

function MigrationResultPreview({ result, onDownload }: { result: MigrationPreviewResult; onDownload: () => void }) {
  const exported = result.totalEntries - result.removedInternalEntries.length;
  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
            转换预览就绪
          </p>
          <p className="text-xs text-muted">
            共读取 {result.totalEntries} 条 · 变更 {result.changedEntries} 条
            {result.removedInternalEntries.length > 0
              ? ` · 清理工坊内部条目 ${result.removedInternalEntries.length} 条`
              : ""}
          </p>
        </div>
        <Button type="button" size="sm" className="max-w-full" onClick={onDownload}>
          <Download aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate" title={result.suggestedFileName}>
            下载 {result.suggestedFileName}
          </span>
        </Button>
      </div>

      {result.warnings.length > 0 ? (
        <Alert tone="warning" className="[overflow-wrap:anywhere]">
          <p className="mb-1 flex items-center gap-1.5 font-semibold">
            <TriangleAlert aria-hidden="true" className="h-4 w-4 text-amber-600" />
            注意事项
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted">
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {result.removedInternalEntries.length > 0 ? (
        <p className="text-xs text-muted [overflow-wrap:anywhere]">
          已自动移除内部记录条目：{result.removedInternalEntries.join("、")}
        </p>
      ) : null}

      <div className="max-h-80 overflow-y-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-surface-raised text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">原名称</th>
              <th className="px-3 py-2 font-medium">转换后名称</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">处理说明</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {result.diffs.map((diff) => (
              <tr key={diff.index}>
                <td className="break-all px-3 py-2 text-muted">{diff.beforeName}</td>
                <td className="break-all px-3 py-2 font-medium text-ink">{diff.afterName}</td>
                <td className="px-3 py-2 text-muted">{diff.notes.length > 0 ? diff.notes.join("、") : "无需改动"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {exported > MAX_PREVIEW_ROWS ? (
        <p className="text-xs text-muted">
          仅预览前 {MAX_PREVIEW_ROWS} 条，下载文件包含全部 {exported} 条。
        </p>
      ) : null}
    </div>
  );
}

function MigrationChoices<T extends string>({
  title,
  value,
  choices,
  onChange,
}: {
  title: string;
  value: T;
  choices: readonly [T, React.ReactNode][];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-xs font-medium text-muted">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {choices.map(([option, label]) => (
          <Button
            key={option}
            type="button"
            size="sm"
            className="max-w-full"
            aria-pressed={value === option}
            variant={value === option ? "default" : "secondary"}
            onClick={() => onChange(option)}
          >
            {label}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

type MigrationFile =
  | { name: string; status: "reading" | "empty" }
  | { name: string; status: "failed"; error: string }
  | { name: string; status: "ready"; value: unknown };

function useMigrationFile() {
  const [source, setSource] = useState<MigrationFile | null>(null);
  const selection = useRef(0);

  useEffect(
    () => () => {
      selection.current++;
    },
    [],
  );

  async function select(file: File | null) {
    const id = ++selection.current;
    if (!file) {
      setSource(null);
      return;
    }

    const { name } = file;
    setSource({ name, status: "reading" });
    let stage = "读取文件失败：";
    try {
      const text = await file.text();
      if (id !== selection.current) return;
      stage = "";
      setSource(text.trim() ? { name, status: "ready", value: parseMigrationSource(text) } : { name, status: "empty" });
    } catch (error) {
      if (id === selection.current)
        setSource({ name, status: "failed", error: stage + (error instanceof Error ? error.message : String(error)) });
    }
  }

  return { source, select };
}

export function FormatMigratorPanel() {
  const [kind, setKind] = useState<MigrationKind>("worldbook");
  const [direction, setDirection] = useState<MigrationDirection>("to-legacy");
  const [prefixMode, setPrefixMode] = useState<PrefixMode>("workshop");
  const [defaultCategory, setDefaultCategory] = useState<WorldbookDlcCategory>("世界与事件");
  const [defaultGroup, setDefaultGroup] = useState("");
  const [debouncedDefaultGroup, setDebouncedDefaultGroup] = useState("");
  const [legacyWorldCategory, setLegacyWorldCategory] = useState<"事件" | "扩展">("扩展");
  const { source, select } = useMigrationFile();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedDefaultGroup(defaultGroup), GROUP_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [defaultGroup]);

  const effectiveDefaultGroup = kind === "worldbook" && direction === "to-new" ? debouncedDefaultGroup : "";
  const preview = useMemo(() => {
    if (source?.status !== "ready") return null;
    const options = {
      kind,
      direction,
      prefixMode,
      defaultCategory,
      defaultGroup: effectiveDefaultGroup,
      legacyWorldCategory,
      fileName: source.name,
    };
    try {
      return { result: migrateParsedJson(source.value, options), options };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [source, kind, direction, prefixMode, defaultCategory, effectiveDefaultGroup, legacyWorldCategory]);

  const activeError = source?.status === "failed" ? source.error : preview?.error;

  function handleDownload(): void {
    if (source?.status !== "ready" || !preview?.result) return;
    let result = preview.result;
    if (kind === "worldbook" && direction === "to-new" && defaultGroup !== debouncedDefaultGroup) {
      setDebouncedDefaultGroup(defaultGroup);
      result = migrateParsedJson(source.value, { ...preview.options, defaultGroup });
    }
    downloadJsonFile(serializeMigrationOutput(result.output), result.suggestedFileName);
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 rounded-xl border border-border bg-surface p-4 md:grid-cols-2">
        <MigrationChoices
          title="1. 文件类型"
          value={kind}
          onChange={setKind}
          choices={[
            ["worldbook", "世界书 JSON"],
            ["regex", "正则 JSON"],
          ]}
        />
        <MigrationChoices
          title="2. 转换方向"
          value={direction}
          onChange={setDirection}
          choices={[
            [
              "to-legacy",
              <>
                <ArrowLeftRight aria-hidden="true" className="size-3.5" />
                新版 → 旧版兼容
              </>,
            ],
            [
              "to-new",
              <>
                <ArrowLeftRight aria-hidden="true" className="size-3.5" />
                旧版 → 新版标准
              </>,
            ],
          ]}
        />
        <MigrationChoices
          title="3. 工坊前缀处理"
          value={prefixMode}
          onChange={setPrefixMode}
          choices={[
            ["workshop", direction === "to-new" ? "保留 [工坊] 前缀" : "转为 [WS] 前缀"],
            ["strip", "去除工坊前缀（适合外部/Discord 分发）"],
          ]}
        />

        {kind === "worldbook" && direction === "to-new" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <FieldLabel htmlFor="toolbox-category">
              <span>缺省分类（未标注时）</span>
              <Select
                id="toolbox-category"
                value={defaultCategory}
                onChange={(event) => setDefaultCategory(event.target.value as WorldbookDlcCategory)}
              >
                {WORLDBOOK_DLC_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </Select>
            </FieldLabel>
            <FieldLabel htmlFor="toolbox-default-group">
              <span>缺省分组名（可选）</span>
              <Input
                id="toolbox-default-group"
                value={defaultGroup}
                placeholder="未标注 [名称] 时使用"
                onChange={(event) => setDefaultGroup(event.target.value)}
              />
            </FieldLabel>
          </div>
        ) : null}

        {kind === "worldbook" && direction === "to-legacy" ? (
          <MigrationChoices
            title="「世界与事件」旧版默认归类"
            value={legacyWorldCategory}
            onChange={setLegacyWorldCategory}
            choices={[
              ["扩展", "[扩展]"],
              ["事件", "[事件]"],
            ]}
          />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-surface/60 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <FileJson aria-hidden="true" className="size-5 shrink-0 text-muted" />
          <div className="min-w-0 space-y-0.5">
            <p aria-live="polite" className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
              {source?.status === "reading" ? "正在读取 " : ""}
              {source?.name || "选择本地 JSON 文件开始转换"}
            </p>
            <p className="text-xs text-muted">全程在浏览器本地处理，不会上传服务器，也不会修改酒馆数据。</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void select(file);
              event.target.value = "";
            }}
          />
          <Button type="button" size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
            <Upload aria-hidden="true" className="h-4 w-4" />
            {source ? "重新选择文件" : "选择 JSON 文件"}
          </Button>
          {source ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => void select(null)}>
              清空
            </Button>
          ) : null}
        </div>
      </div>

      {activeError ? <InlineErrorBanner error={activeError} /> : null}

      {preview?.result ? <MigrationResultPreview result={preview.result} onDownload={handleDownload} /> : null}
    </div>
  );
}
