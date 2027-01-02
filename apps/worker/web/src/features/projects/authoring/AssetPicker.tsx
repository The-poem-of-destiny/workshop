import {
  type ProjectType,
  reformatWorldbookEntryName,
  stripWorldbookCharacterPage,
  type WorldbookFormatContext,
} from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight, FileJson } from "lucide-react";
import { type ReactNode, useMemo, useReducer, useRef, useState } from "react";
import { FieldError } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { keyedItems } from "../../../lib/keyedItems";
import {
  editCharacterPage,
  formatBytes,
  previewRegexEntries,
  previewStartEntries,
  previewWorldbookEntries,
  type RegexAsset,
  type StartAsset,
  type WorldbookAsset,
} from "./preview";
import { fileKey, initialRegexView, matchingRegexFiles, regexReplacementNotice, regexView } from "./regexSelection";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { useDraftSubmissionActions } from "./useDraftSubmissionActions";

const PRIMARY_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-accent bg-accent px-3 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-45";

const PICKER_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-raised px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-45";

const SECONDARY_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border-strong bg-transparent px-2.5 text-xs text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-45";

const GHOST_DANGER_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md px-2 text-xs text-dim transition-colors hover:text-danger disabled:opacity-45";

function AssetRowShell({
  inputId,
  title,
  spec,
  hint,
  accept,
  multiple = false,
  disabled,
  saveDisabled = false,
  saving = false,
  hasFile,
  hasSavedContent,
  emphasizeEmpty,
  uploaded,
  summary,
  removeLabel,
  restoreTitle = "撤销选择，恢复当前草稿原内容",
  onRemove,
  onSave,
  alerts,
  details,
  onFiles,
}: {
  inputId: string;
  title: string;
  spec: string;
  hint: string;
  accept: string;
  multiple?: boolean;
  disabled: boolean;
  saveDisabled?: boolean;
  saving?: boolean;
  hasFile: boolean;
  hasSavedContent: boolean;
  emphasizeEmpty: boolean;
  uploaded: boolean;
  summary: ReactNode;
  removeLabel: string;
  restoreTitle?: string;
  onRemove: () => void;
  onSave?: () => void;
  alerts?: ReactNode;
  details?: ReactNode;
  onFiles: (files: FileList) => void;
}) {
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const openPicker = () => {
    if (!disabled) inputRef.current?.click();
  };

  return (
    <section
      aria-labelledby={`${inputId}-heading`}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragActive(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragActive(false);
        if (!disabled && event.dataTransfer.files.length > 0) onFiles(event.dataTransfer.files);
      }}
      className="flex min-w-0 flex-col gap-2.5"
    >
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          const files = event.target.files;
          if (files && files.length > 0) onFiles(files);
          event.target.value = "";
        }}
      />

      <strong id={`${inputId}-heading`} className="sr-only">
        {title}
      </strong>
      {!hasFile && !hasSavedContent ? (
        <button
          type="button"
          onClick={openPicker}
          disabled={disabled}
          aria-label={`选择${title} JSON`}
          className={clsx(
            "group flex min-h-20 w-full items-center gap-3 rounded-lg border border-dashed px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-50 sm:min-h-24 sm:px-5",
            dragActive
              ? "border-accent bg-accent-soft"
              : emphasizeEmpty
                ? "border-accent/60 bg-accent/5 hover:border-accent hover:bg-accent/10"
                : "border-border-strong bg-surface-muted hover:border-accent hover:bg-accent/5",
          )}
        >
          <FileJson
            aria-hidden="true"
            className={clsx("size-7 shrink-0", emphasizeEmpty ? "text-accent-strong" : "text-muted")}
          />
          <span className="min-w-0 flex-1">
            <strong className={clsx("block text-sm font-semibold", emphasizeEmpty ? "text-accent-strong" : "text-ink")}>
              选择{title} JSON
            </strong>
            <span className="mt-0.5 block text-xs leading-relaxed text-muted">
              {spec} · {hint}
            </span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
        </button>
      ) : (
        <div
          className={clsx(
            "flex min-w-0 items-center gap-2 rounded-lg border border-transparent bg-surface-muted p-2.5 transition-colors sm:gap-3 sm:px-3",
            dragActive && "border-accent bg-accent-soft",
          )}
        >
          <FileJson aria-hidden="true" className="h-5 w-5 shrink-0 text-accent-strong" />
          <div className="min-w-0 flex-1 text-xs text-muted">
            {hasFile ? summary : <span className="text-dim">{hint}</span>}
            {!hasFile && <span className="sr-only">{spec}</span>}
            {hasFile && uploaded ? <span className="text-xs text-[#79c985]">已保存</span> : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {hasFile && !uploaded && onSave ? (
              <button type="button" onClick={onSave} disabled={disabled || saveDisabled} className={PRIMARY_BTN_CLASS}>
                {saving ? "保存中…" : `保存${title}`}
              </button>
            ) : null}
            <button type="button" disabled={disabled} onClick={openPicker} className={PICKER_BTN_CLASS}>
              {!hasFile ? `选择${title} JSON` : multiple ? "+ 追加待传" : "重新选择"}
            </button>
            {hasFile ? (
              <button
                type="button"
                aria-label={removeLabel}
                title={uploaded ? "清除本地预览" : restoreTitle}
                disabled={disabled}
                onClick={onRemove}
                className={GHOST_DANGER_BTN_CLASS}
              >
                {uploaded ? "清除" : "撤销"}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {alerts}

      {details ? <div className="mt-1 space-y-2.5">{details}</div> : null}
    </section>
  );
}

function WorldbookPickerRow({
  worldbook,
  worldbookError,
  worldbookUploaded,
  projectTitle,
  projectType,
  metadataUnsaved,
  busy,
  saving,
  inlineSave,
  emphasizeEmpty,
  savedWorldbook,
  savedWorldbookContext,
  onEditWorldbook,
  onPickWorldbook,
  onRemoveWorldbook,
  onUploadWorldbook,
}: {
  worldbook: WorldbookAsset | null;
  worldbookError: string | null;
  worldbookUploaded: boolean;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  busy: boolean;
  saving: boolean;
  inlineSave: boolean;
  emphasizeEmpty: boolean;
  savedWorldbook: unknown;
  savedWorldbookContext: WorldbookFormatContext;
  onEditWorldbook: (asset: WorldbookAsset) => void;
  onPickWorldbook: (files: FileList) => void;
  onRemoveWorldbook: () => void;
  onUploadWorldbook: () => void;
}) {
  const [query, setQuery] = useState("");

  const pending = worldbook && !worldbookUploaded ? worldbook : null;
  const source = pending?.raw ?? savedWorldbook;
  const savedEntries = useMemo(() => previewWorldbookEntries(savedWorldbook), [savedWorldbook]);
  const entries = pending?.entries ?? (savedWorldbook === undefined ? worldbook?.entries : undefined) ?? savedEntries;
  const previous = pending ? pending.savedContext : savedWorldbook !== undefined ? savedWorldbookContext : undefined;
  const previousTitle = previous?.projectTitle;
  const previousType = previous?.projectType;
  const formattedEntries = useMemo(
    () =>
      entries.map((entry) => {
        const formattedName = reformatWorldbookEntryName(
          entry.currentName,
          { projectType, projectTitle },
          previousTitle === undefined && previousType === undefined
            ? undefined
            : { projectTitle: previousTitle, projectType: previousType },
        );
        return {
          entry,
          formattedName,
          characterPage: stripWorldbookCharacterPage(formattedName) !== formattedName,
        };
      }),
    [entries, projectTitle, projectType, previousTitle, previousType],
  );
  const hasEntries = entries.length > 0;
  const visibleEntries = formattedEntries.filter(({ entry, formattedName }) =>
    `${entry.rawName} ${formattedName}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );

  return (
    <AssetRowShell
      inputId="worldbook-file"
      title="世界书"
      spec="单个 JSON 文件"
      hint={hasEntries ? `当前草稿已保存 ${entries.length} 条` : "或拖入文件，自动规范为 [工坊][DLC][分类][组名]"}
      accept=".json,application/json,text/plain"
      disabled={busy}
      saving={saving}
      hasFile={Boolean(worldbook)}
      hasSavedContent={savedEntries.length > 0}
      emphasizeEmpty={emphasizeEmpty}
      uploaded={worldbookUploaded}
      onFiles={onPickWorldbook}
      summary={
        worldbook ? (
          <div className="min-w-0">
            <strong className="block truncate text-sm font-semibold text-ink" title={worldbook.file.name}>
              {worldbook.file.name}
            </strong>
            <span className="text-xs text-dim">
              {formatBytes(worldbook.file.size)} · {worldbook.entries.length} 条
            </span>
          </div>
        ) : null
      }
      onSave={inlineSave ? onUploadWorldbook : undefined}
      onRemove={onRemoveWorldbook}
      removeLabel={`${worldbookUploaded ? "清除" : "撤销"} ${worldbook?.file.name ?? ""}`}
      alerts={
        <>
          {worldbookError ? <FieldError role="alert">{worldbookError}</FieldError> : null}
          {worldbook && worldbook.entries.length === 0 ? (
            <FieldError role="alert">没有识别到条目，请检查 JSON 结构。</FieldError>
          ) : null}
          {pending ? (
            <p
              className={clsx(
                "m-0 border-l-2 pl-2.5 text-xs leading-relaxed",
                savedEntries.length > 0 ? "border-warning/50 text-warning" : "border-accent/40 text-accent-strong",
              )}
            >
              {savedEntries.length > 0
                ? `本次保存将用 ${entries.length} 条新内容替换草稿中原有 ${savedEntries.length} 条。`
                : `本次保存将添加 ${entries.length} 条世界书内容。`}
            </p>
          ) : null}
          {hasEntries && metadataUnsaved ? (
            <p className="m-0 border-l-2 border-warning/50 pl-2.5 text-xs leading-relaxed text-warning">
              标题或主要分类尚未保存；保存草稿时会同步更新采用默认分组的条目名称。
            </p>
          ) : null}
        </>
      }
      details={
        hasEntries ? (
          <>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <strong className="shrink-0 text-sm font-semibold text-ink">条目明细（{entries.length} 条）</strong>
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索条目名称"
                  aria-label="搜索世界书条目"
                  className="h-8 min-w-0 w-36 sm:w-52"
                />
              </div>
              <p className="m-0 leading-relaxed text-muted">
                每个角色只勾选一个主条目；开始标记后，请标全本作品的角色主条目。不标则沿用旧规则。
              </p>
              <details className="text-muted">
                <summary className="cursor-pointer text-accent-strong">条目如何分组？</summary>
                <p className="m-0 mt-1.5 leading-relaxed">
                  安装到角色卡后将在「创意工坊」独立 Tab 的对应分类下按 [组名]
                  分组开关；若想拆分为多个独立开关或指定子分类，可在原文件中按{" "}
                  <code className="rounded bg-white/[0.08] px-1 text-[11px]">[DLC][类别][子组名]描述</code> 命名（
                  <code className="rounded bg-white/[0.08] px-1 text-[11px]">[命定系统]</code> 核心条目不会套用{" "}
                  <code className="rounded bg-white/[0.08] px-1 text-[11px]">[DLC]</code>）。
                </p>
              </details>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-b border-border px-2 py-1.5 text-[11px] text-muted">
              <span>安装后名称 / 原名称</span>
              <span>角色页</span>
            </div>
            {visibleEntries.length === 0 ? <p className="text-muted text-xs">没有匹配的条目。</p> : null}
            <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
              {visibleEntries.map(({ entry, formattedName, characterPage }) => {
                const prefix = /^(?:\[[^\]]*\]\s*)+/.exec(formattedName)?.[0] ?? "";
                const title = formattedName.slice(prefix.length);
                return (
                  <li
                    key={entry.entryKey}
                    className={clsx(
                      "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-2 py-2.5 sm:px-3",
                      characterPage && "bg-accent/5",
                    )}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <strong
                        className="min-w-0 flex-1 break-all text-[13px] font-semibold leading-[1.5] text-ink"
                        title={formattedName}
                      >
                        {title ? (
                          <>
                            {prefix ? <span className="me-1 text-xs font-normal text-muted">{prefix}</span> : null}
                            {title}
                          </>
                        ) : (
                          formattedName
                        )}
                      </strong>
                      {!entry.enabled ? (
                        <span className="rounded-full border border-border px-1.5 text-[10px] text-dim">停用</span>
                      ) : null}
                      {entry.hasEjs ? (
                        <span className="shrink-0 rounded-full border border-white/[0.14] px-2 py-0.5 text-[11px] text-muted">
                          含 EJS
                        </span>
                      ) : null}
                    </div>
                    <label
                      className={clsx(
                        "row-span-3 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs",
                        characterPage
                          ? "bg-accent/10 font-medium text-accent-strong"
                          : "text-muted hover:bg-surface-muted hover:text-ink",
                      )}
                    >
                      <input
                        type="checkbox"
                        aria-label={`角色页：${entry.rawName || entry.name}`}
                        checked={characterPage}
                        disabled={busy || Boolean(worldbookError) || source === undefined}
                        className="size-4 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        onChange={() =>
                          onEditWorldbook(
                            editCharacterPage(
                              source,
                              entry.entryKey,
                              pending?.file.name ?? worldbook?.file.name,
                              entries,
                            ),
                          )
                        }
                      />
                      角色页
                    </label>
                    <div className="col-start-1 break-all text-[11px] leading-relaxed text-muted">
                      原名：{entry.rawName || "（空名称）"}
                    </div>
                    <div className="col-start-1 break-words text-[11px] leading-relaxed text-muted">
                      {entry.contentChars} 字{entry.keys.length ? ` · 关键词：${entry.keys.join("、")}` : ""}
                      {entry.secondaryKeys.length ? ` · 次关键词：${entry.secondaryKeys.join("、")}` : ""}
                      {entry.position !== "未指定" ? ` · ${entry.position}` : ""}
                      {entry.order !== 0 ? ` · 顺序 ${entry.order}` : ""}
                      {entry.depth !== 4 ? ` · 深度 ${entry.depth}` : ""}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null
      }
    />
  );
}

function RegexPickerRow({
  regexAssets,
  regexError,
  regexUploaded,
  savedRegexCount,
  savedRegex,
  inlineSave,
  emphasizeEmpty,
  busy,
  saving,
  onPickRegex,
  onRemoveRegex,
  onClearAllRegex,
  onDismissRegexError,
  onUploadRegex,
}: {
  regexAssets: readonly RegexAsset[];
  regexError: string | null;
  regexUploaded: boolean;
  savedRegexCount: number;
  savedRegex: unknown;
  inlineSave: boolean;
  emphasizeEmpty: boolean;
  busy: boolean;
  saving: boolean;
  onPickRegex: (files: FileList) => void;
  onRemoveRegex: (index: number) => void;
  onClearAllRegex: () => void;
  onDismissRegexError: () => void;
  onUploadRegex: () => void;
}) {
  const [view, dispatch] = useReducer(regexView, initialRegexView);
  const { query, visibleLimit } = view;
  // Keep the file input mounted so clearing a selection does not remount the picker.
  const savedEntries = useMemo(() => previewRegexEntries(savedRegex), [savedRegex]);

  const regexCount = useMemo(
    () => regexAssets.reduce((total, asset) => total + asset.entries.length, 0),
    [regexAssets],
  );
  const totalBytes = useMemo(() => regexAssets.reduce((total, asset) => total + asset.file.size, 0), [regexAssets]);

  const shownAssets = regexUploaded && savedRegex !== undefined ? [] : regexAssets;
  const indexedAssets = useMemo(() => matchingRegexFiles(shownAssets, query), [shownAssets, query]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredSaved = savedEntries.filter((entry) => entry.scriptName.toLocaleLowerCase().includes(normalizedQuery));
  const visibleAssets = indexedAssets.slice(0, visibleLimit);
  const singleFile = regexAssets.length === 1 ? regexAssets[0] : null;
  const replaceNotice =
    !regexUploaded && regexCount > 0
      ? (regexReplacementNotice(savedRegexCount, regexCount) ?? `本次保存将添加 ${regexCount} 条正则。`)
      : null;

  return (
    <AssetRowShell
      inputId="regex-file"
      title="正则"
      spec="可一次选择多个 JSON 文件"
      hint={
        savedEntries.length
          ? `当前草稿已保存 ${savedEntries.length} 条正则`
          : "或拖入文件，保存时自动合并为一份 JSON 数组"
      }
      accept=".json,application/json,text/plain"
      multiple
      disabled={busy}
      saveDisabled={Boolean(regexError)}
      saving={saving}
      hasFile={regexAssets.length > 0}
      hasSavedContent={savedEntries.length > 0}
      emphasizeEmpty={emphasizeEmpty}
      uploaded={regexUploaded}
      onFiles={onPickRegex}
      summary={
        regexAssets.length > 0 ? (
          <div className="min-w-0">
            <strong className="block truncate text-sm font-semibold text-ink" title={singleFile?.file.name}>
              {singleFile?.file.name ?? `已选 ${regexAssets.length} 个文件`}
            </strong>
            <span className="text-xs text-dim">
              {formatBytes(totalBytes)} · {regexCount} 条{regexAssets.length > 1 ? "（合并保存）" : ""}
            </span>
          </div>
        ) : null
      }
      onSave={inlineSave ? onUploadRegex : undefined}
      onRemove={onClearAllRegex}
      removeLabel={regexUploaded ? "清除已选正则预览" : "清空已选正则"}
      restoreTitle="清空已选正则，恢复当前草稿原内容"
      alerts={
        regexError || replaceNotice ? (
          <div className="flex flex-col gap-2">
            {regexError ? (
              <div className="flex flex-col gap-2">
                <FieldError role="alert">{regexError}</FieldError>
                {regexAssets.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" disabled={busy} onClick={onDismissRegexError} className={SECONDARY_BTN_CLASS}>
                      忽略失败提示，仅保留已选文件
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {replaceNotice ? (
              <p
                className={clsx(
                  "m-0 border-l-2 pl-2.5 text-xs leading-relaxed",
                  savedRegexCount > 0 ? "border-warning/50 text-warning" : "border-accent/40 text-accent-strong",
                )}
              >
                {replaceNotice}
              </p>
            ) : null}
          </div>
        ) : null
      }
      details={
        shownAssets.length > 0 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {regexAssets.length > 1 || regexCount > 5 || query.length > 0 ? (
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => dispatch({ type: "search", query: event.target.value })}
                  placeholder={`搜索文件名或规则名（共 ${regexAssets.length} 个文件）…`}
                  aria-label="搜索已选正则文件"
                  className="h-8 w-full sm:w-80"
                />
              ) : (
                <span className="text-xs text-muted">
                  共 {regexAssets.length} 个文件 · {regexCount} 条正则
                </span>
              )}
              <div className="flex items-center gap-2 text-xs text-muted">
                {regexAssets.length > 1 || regexCount > 5 || query.length > 0 ? (
                  <span>
                    匹配 {indexedAssets.length} / {regexAssets.length} 个文件
                  </span>
                ) : null}
              </div>
            </div>

            {indexedAssets.length === 0 ? (
              <p className="m-0 rounded-md border border-white/[0.08] bg-surface py-5 text-center text-xs text-dim">
                没有匹配的正则文件。
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {visibleAssets.map(({ asset, index }) => (
                  <li key={fileKey(asset.file)} className="border-t border-border px-2 py-2.5 sm:px-3">
                    <div className="flex items-start justify-between gap-2">
                      <details open className="group min-w-0 flex-1">
                        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-ink [&::-webkit-details-marker]:hidden">
                          <ChevronRight
                            className="h-3.5 w-3.5 shrink-0 text-dim transition-transform group-open:rotate-90"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate font-medium" title={asset.file.name}>
                            {asset.file.name}
                          </span>
                          <span className="shrink-0 font-mono text-accent-strong">{asset.entries.length} 条</span>
                        </summary>
                        <ul className="m-0 mt-1.5 flex list-none flex-col divide-y divide-border/60 border-l border-border pl-3 pr-0">
                          {keyedItems(asset.entries).map(({ item: entry, key }) => (
                            <li key={key} className="space-y-0.5 py-2 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <strong className="break-all text-[13px] font-semibold text-ink">
                                  {entry.scriptName}
                                </strong>
                                {entry.disabled ? (
                                  <span className="rounded-full border border-white/[0.12] px-1.5 text-[11px] text-dim">
                                    停用
                                  </span>
                                ) : null}
                              </div>
                              <div className="break-all text-muted">匹配规则：{entry.findRegex}</div>
                              <div className="text-dim">替换内容 {entry.replaceChars} 字</div>
                            </li>
                          ))}
                        </ul>
                      </details>
                      <button
                        type="button"
                        aria-label={`移除 ${asset.file.name}`}
                        disabled={busy}
                        onClick={() => onRemoveRegex(index)}
                        className="shrink-0 rounded border border-border-strong bg-surface-raised px-2 py-0.5 text-xs text-muted transition-colors hover:border-danger hover:text-danger disabled:opacity-45"
                      >
                        移除
                      </button>
                    </div>
                  </li>
                ))}
                {indexedAssets.length > visibleAssets.length ? (
                  <li className="pt-1 text-center">
                    <button type="button" onClick={() => dispatch({ type: "more" })} className={SECONDARY_BTN_CLASS}>
                      显示更多（剩余 {indexedAssets.length - visibleAssets.length} 个文件）
                    </button>
                  </li>
                ) : null}
              </ul>
            )}
          </>
        ) : savedEntries.length > 0 ? (
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sm text-ink">条目明细（{savedEntries.length} 条）</strong>
              <Input
                type="search"
                value={query}
                onChange={(event) => dispatch({ type: "search", query: event.target.value })}
                aria-label="搜索正则条目"
                placeholder="搜索正则名称"
                className="h-8 w-full sm:w-52"
              />
            </div>
            {filteredSaved.length === 0 ? <p className="text-muted text-xs">没有匹配的条目。</p> : null}
            <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
              {keyedItems(filteredSaved).map(({ item: entry, key }) => (
                <li key={key} className="space-y-1 px-3 py-2.5">
                  <strong className="break-all text-[13px] font-semibold text-ink">
                    {entry.scriptName}
                    {entry.disabled ? " · 停用" : ""}
                  </strong>
                  <div className="break-all text-muted">匹配规则：{entry.findRegex}</div>
                  <div className="text-muted">替换内容 {entry.replaceChars} 字</div>
                </li>
              ))}
            </ul>
          </div>
        ) : null
      }
    />
  );
}

function StartPickerRow({
  startAsset,
  startError,
  startUploaded,
  savedStart,
  inlineSave,
  emphasizeEmpty,
  busy,
  saving,
  onPickStart,
  onRemoveStart,
  onUploadStart,
}: {
  startAsset: StartAsset | null;
  startError: string | null;
  startUploaded: boolean;
  savedStart: unknown;
  inlineSave: boolean;
  emphasizeEmpty: boolean;
  busy: boolean;
  saving: boolean;
  onPickStart: (files: FileList) => void;
  onRemoveStart: () => void;
  onUploadStart: () => void;
}) {
  const savedEntries = useMemo(() => previewStartEntries(savedStart), [savedStart]);
  const entries = startAsset && (!startUploaded || savedStart === undefined) ? startAsset.entries : savedEntries;

  return (
    <AssetRowShell
      inputId="start-file"
      title="开局设定"
      spec="自定义开局 JSON 包"
      hint={savedEntries.length ? `当前草稿已保存 ${savedEntries.length} 项开局设定` : "或拖入开局包"}
      accept=".json,application/json,text/plain"
      disabled={busy}
      saving={saving}
      hasFile={Boolean(startAsset)}
      hasSavedContent={savedEntries.length > 0}
      emphasizeEmpty={emphasizeEmpty}
      uploaded={startUploaded}
      onFiles={onPickStart}
      summary={
        startAsset ? (
          <div className="min-w-0">
            <strong className="block truncate text-sm font-semibold text-ink" title={startAsset.file.name}>
              {startAsset.file.name}
            </strong>
            <span className="text-xs text-dim">
              {formatBytes(startAsset.file.size)} · {startAsset.entries.length} 项
            </span>
          </div>
        ) : null
      }
      onSave={inlineSave ? onUploadStart : undefined}
      onRemove={onRemoveStart}
      removeLabel={`${startUploaded ? "清除" : "撤销"} ${startAsset?.file.name ?? ""}`}
      alerts={
        <>
          {startError ? <FieldError role="alert">{startError}</FieldError> : null}
          {startAsset && !startUploaded ? (
            <p
              className={clsx(
                "m-0 border-l-2 pl-2.5 text-xs leading-relaxed",
                savedEntries.length > 0 ? "border-warning/50 text-warning" : "border-accent/40 text-accent-strong",
              )}
            >
              {savedEntries.length > 0
                ? `本次保存将用 ${entries.length} 项新内容替换草稿中原有 ${savedEntries.length} 项。`
                : `本次保存将添加 ${entries.length} 项开局设定。`}
            </p>
          ) : null}
        </>
      }
      details={
        entries.length > 0 ? (
          <>
            <strong className="text-sm text-ink">条目明细（{entries.length} 项）</strong>
            {startAsset ? (
              <p className="m-0 text-xs text-muted">
                保存后包名：{startAsset.packName} · 适配参考 {startAsset.officialContentVersion}
              </p>
            ) : null}
            <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
              {entries.map((entry) => (
                <li key={entry.key} className="space-y-1 px-2 py-2.5 sm:px-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <strong className="break-all text-[13px] font-semibold text-ink">{entry.name}</strong>
                    <span className="rounded-full border border-accent-border px-2 py-0.5 text-[11px] text-accent-strong">
                      {entry.kindLabel}
                    </span>
                    {entry.rarity ? (
                      <span className="rounded-full border border-white/[0.14] px-2 py-0.5 text-[11px] text-muted">
                        {entry.rarity}
                      </span>
                    ) : null}
                  </div>
                  <div className="break-words text-xs text-muted">
                    {[
                      entry.category ? `分类：${entry.category}` : null,
                      entry.bindingSummary,
                      `${entry.contentChars} 字`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null
      }
    />
  );
}

export type AssetPickerSelection = Pick<
  ReturnType<typeof useDraftAssetSelection>,
  | "savedWorldbookContext"
  | "worldbook"
  | "regexAssets"
  | "startAsset"
  | "worldbookError"
  | "regexError"
  | "startError"
  | "worldbookUploaded"
  | "regexUploaded"
  | "startUploaded"
  | "editWorldbook"
  | "pickWorldbook"
  | "pickRegex"
  | "pickStart"
  | "removeWorldbook"
  | "removeRegex"
  | "clearAllRegex"
  | "dismissRegexError"
  | "removeStart"
>;

export type AssetPickerWrites = Pick<
  ReturnType<typeof useDraftSubmissionActions>,
  "savingAsset" | "uploadWorldbook" | "uploadRegex" | "uploadStart"
>;

/** Pick, preview and explicitly save (never silently write) the three file kinds. */
export function AssetPicker({
  assets,
  writes,
  projectTitle,
  projectType,
  metadataUnsaved,
  savedWorldbook,
  savedRegex,
  savedStart,
  kind,
  savedRegexCount = 0,
  needsFiles = false,
  busy,
}: {
  assets: AssetPickerSelection;
  writes: AssetPickerWrites;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  savedWorldbook?: unknown;
  savedRegex?: unknown;
  savedStart?: unknown;
  kind?: "worldbook" | "regex" | "start";
  savedRegexCount?: number;
  needsFiles?: boolean;
  busy: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      {!kind || kind === "worldbook" ? (
        <WorldbookPickerRow
          inlineSave={!kind}
          emphasizeEmpty={needsFiles}
          worldbook={assets.worldbook}
          worldbookError={assets.worldbookError}
          worldbookUploaded={assets.worldbookUploaded}
          projectTitle={projectTitle}
          projectType={projectType}
          metadataUnsaved={metadataUnsaved}
          busy={busy}
          saving={writes.savingAsset === "worldbook"}
          savedWorldbook={savedWorldbook}
          savedWorldbookContext={assets.savedWorldbookContext}
          onEditWorldbook={assets.editWorldbook}
          onPickWorldbook={assets.pickWorldbook}
          onRemoveWorldbook={assets.removeWorldbook}
          onUploadWorldbook={() => void writes.uploadWorldbook()}
        />
      ) : null}
      {!kind || kind === "regex" ? (
        <RegexPickerRow
          inlineSave={!kind}
          emphasizeEmpty={needsFiles}
          savedRegex={savedRegex}
          regexAssets={assets.regexAssets}
          regexError={assets.regexError}
          regexUploaded={assets.regexUploaded}
          savedRegexCount={savedRegexCount}
          busy={busy}
          saving={writes.savingAsset === "regex"}
          onPickRegex={assets.pickRegex}
          onRemoveRegex={assets.removeRegex}
          onClearAllRegex={assets.clearAllRegex}
          onDismissRegexError={assets.dismissRegexError}
          onUploadRegex={() => void writes.uploadRegex()}
        />
      ) : null}
      {!kind || kind === "start" ? (
        <StartPickerRow
          inlineSave={!kind}
          emphasizeEmpty={needsFiles}
          savedStart={savedStart}
          startAsset={assets.startAsset}
          startError={assets.startError}
          startUploaded={assets.startUploaded}
          busy={busy}
          saving={writes.savingAsset === "start"}
          onPickStart={assets.pickStart}
          onRemoveStart={assets.removeStart}
          onUploadStart={() => void writes.uploadStart()}
        />
      ) : null}
    </div>
  );
}
