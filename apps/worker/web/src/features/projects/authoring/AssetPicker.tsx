import {
  type ProjectType,
  reformatWorldbookEntryName,
  stripWorldbookCharacterPage,
  type WorldbookFormatContext,
} from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useMemo, useReducer, useRef, useState } from "react";
import { FieldError } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { keyedItems } from "../../../lib/keyedItems";
import {
  editCharacterPage,
  formatBytes,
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
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-dashed border-border-strong bg-surface-raised px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-45";

const SECONDARY_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border-strong bg-transparent px-2.5 text-xs text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-45";

const GHOST_DANGER_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md px-2 text-xs text-dim transition-colors hover:text-danger disabled:opacity-45";

function StatusBadge({ uploaded }: { uploaded: boolean }) {
  return uploaded ? (
    <span className="shrink-0 rounded-full border border-[rgba(121,201,133,0.34)] bg-[rgba(121,201,133,0.12)] px-2 py-0.5 text-[11px] font-medium text-[#79c985]">
      已保存
    </span>
  ) : (
    <span className="shrink-0 rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-strong">
      待保存
    </span>
  );
}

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
  uploaded,
  summary,
  detailsToggle,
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
  uploaded: boolean;
  summary: ReactNode;
  detailsToggle?: { expanded: boolean; label: string; toggle: () => void };
  removeLabel: string;
  restoreTitle?: string;
  onRemove: () => void;
  onSave: () => void;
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
      className={clsx(
        "flex min-w-0 flex-col gap-3 rounded-lg border p-3.5 transition-colors sm:px-4",
        dragActive ? "border-accent bg-accent-soft" : "border-white/[0.09] bg-surface-muted",
      )}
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

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong id={`${inputId}-heading`} className="text-[13px] font-semibold text-ink">
              {title}
            </strong>
            <span className="text-xs text-dim">{spec}</span>
            {hasFile ? <StatusBadge uploaded={uploaded} /> : null}
          </div>
          <div className="min-w-0 text-xs text-muted">
            {hasFile ? summary : <span className="text-dim">{hint}</span>}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {hasFile && !uploaded ? (
            <button type="button" onClick={onSave} disabled={disabled || saveDisabled} className={PRIMARY_BTN_CLASS}>
              {saving ? "保存中…" : `保存${title}`}
            </button>
          ) : null}
          {!hasFile || uploaded || multiple ? (
            <button type="button" disabled={disabled} onClick={openPicker} className={PICKER_BTN_CLASS}>
              {!hasFile ? `选择${title} JSON` : multiple ? (uploaded ? "追加文件" : "+ 追加") : "重新选择"}
            </button>
          ) : null}
          {detailsToggle ? (
            <button
              type="button"
              aria-expanded={detailsToggle.expanded}
              onClick={detailsToggle.toggle}
              className={SECONDARY_BTN_CLASS}
            >
              {detailsToggle.label}
            </button>
          ) : null}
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

      {alerts}

      {details ? <div className="space-y-3 border-t border-white/[0.08] pt-3">{details}</div> : null}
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
  savedWorldbook: unknown;
  savedWorldbookContext: WorldbookFormatContext;
  onEditWorldbook: (asset: WorldbookAsset) => void;
  onPickWorldbook: (files: FileList) => void;
  onRemoveWorldbook: () => void;
  onUploadWorldbook: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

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
          changed: entry.rawName !== formattedName,
          characterPage: stripWorldbookCharacterPage(formattedName) !== formattedName,
        };
      }),
    [entries, projectTitle, projectType, previousTitle, previousType],
  );
  const changedCount = formattedEntries.filter((item) => item.changed).length;
  const hasEntries = entries.length > 0;
  if (!hasEntries && expanded) setExpanded(false);

  return (
    <AssetRowShell
      inputId="worldbook-file"
      title="世界书"
      spec="单个 JSON 文件"
      hint={
        hasEntries
          ? `当前草稿已保存 ${entries.length} 条`
          : "点击选择或将文件拖到此处 · 自动规范为 [工坊][DLC][分类][组名]"
      }
      accept=".json,application/json,text/plain"
      disabled={busy}
      saving={saving}
      hasFile={Boolean(worldbook)}
      uploaded={worldbookUploaded}
      onFiles={onPickWorldbook}
      summary={
        worldbook ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <strong className="max-w-full truncate font-medium text-ink" title={worldbook.file.name}>
              {worldbook.file.name}
            </strong>
            <span>·</span>
            <span className="font-medium text-accent-strong">{worldbook.entries.length} 条</span>
            <span>·</span>
            <span>{formatBytes(worldbook.file.size)}</span>
            {hasEntries ? (
              <>
                <span>·</span>
                <span>{changedCount > 0 ? `${changedCount} 条将自动格式化` : "已全部符合命名规范"}</span>
              </>
            ) : null}
          </div>
        ) : null
      }
      onSave={onUploadWorldbook}
      onRemove={onRemoveWorldbook}
      removeLabel={`${worldbookUploaded ? "清除" : "撤销"} ${worldbook?.file.name ?? ""}`}
      detailsToggle={
        hasEntries
          ? {
              expanded,
              label: expanded ? "收起明细" : `查看明细 (${entries.length})`,
              toggle: () => setExpanded((value) => !value),
            }
          : undefined
      }
      alerts={
        <>
          {worldbookError ? <FieldError role="alert">{worldbookError}</FieldError> : null}
          {worldbook && worldbook.entries.length === 0 ? (
            <FieldError role="alert">没有识别到条目，请检查 JSON 结构。</FieldError>
          ) : null}
          {hasEntries ? (
            <p className="m-0 text-xs leading-relaxed text-muted">
              普通条目未指定分类时沿用项目主分类，未指定组名时用项目标题；已写好的有效分类和组名会保留。「查看明细」可核对名称及设置角色页。
            </p>
          ) : null}
          {hasEntries && metadataUnsaved ? (
            <p className="m-0 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning">
              当前表单中的标题或主要分类尚未保存；保存世界书或点击顶栏「保存草稿」后，服务端将按已保存的标题与主要分类同步写入最终条目名。
            </p>
          ) : null}
        </>
      }
      details={
        hasEntries && expanded ? (
          <>
            <div className="space-y-1.5 rounded-md border border-white/[0.08] bg-surface px-3 py-2.5 text-xs">
              <p className="m-0 text-muted">
                <strong className="text-ink">名称预览</strong> · {changedCount} 条将自动格式化 ·{" "}
                {formattedEntries.length - changedCount} 条已符合规范
              </p>
              <p className="m-0 leading-relaxed text-muted">
                勾选「角色页」为对应条目添加
                [角色页]。适配角色管理器：只要有一个标记，就请标全本作品需要独立成页的角色；不标则沿用旧规则。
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
            <ul className="m-0 flex max-h-[300px] list-none flex-col gap-2 overflow-y-auto p-0 pr-1">
              {formattedEntries.map(({ entry, formattedName, changed, characterPage }) => {
                return (
                  <li
                    key={entry.entryKey}
                    className="space-y-1.5 rounded-md border border-white/[0.08] bg-surface px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <strong className="min-w-0 flex-1 break-all text-xs font-medium text-ink" title={formattedName}>
                        {formattedName}
                      </strong>
                      <span
                        className={clsx(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
                          changed
                            ? "border-accent-border text-accent-strong"
                            : "border-[rgba(121,201,133,0.34)] text-[#79c985]",
                        )}
                      >
                        {changed ? "将格式化" : "已符合规范"}
                      </span>
                      <span
                        className={clsx(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
                          entry.enabled ? "border-white/[0.14] text-muted" : "border-white/[0.1] text-dim",
                        )}
                      >
                        {entry.enabled ? "启用" : "停用"}
                      </span>
                      {entry.hasEjs ? (
                        <span className="shrink-0 rounded-full border border-white/[0.14] px-2 py-0.5 text-[11px] text-muted">
                          含 EJS
                        </span>
                      ) : null}
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink">
                      <input
                        type="checkbox"
                        aria-label={`角色页：${entry.rawName || entry.name}`}
                        checked={characterPage}
                        disabled={busy || Boolean(worldbookError) || source === undefined}
                        className="size-4 shrink-0 accent-accent"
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
                    {changed ? (
                      <div className="space-y-0.5 break-all text-xs text-dim">
                        <div>原名称：{entry.rawName || "（空名称）"}</div>
                      </div>
                    ) : null}
                    <div className="break-words text-xs text-muted">
                      关键词：{entry.keys.length > 0 ? entry.keys.join("、") : "无"} · 位置：{entry.position} · 顺序{" "}
                      {entry.order} · 深度 {entry.depth} · {entry.contentChars} 字
                    </div>
                    {entry.secondaryKeys.length > 0 ? (
                      <div className="break-words text-xs text-muted">次关键词：{entry.secondaryKeys.join("、")}</div>
                    ) : null}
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
  busy: boolean;
  saving: boolean;
  onPickRegex: (files: FileList) => void;
  onRemoveRegex: (index: number) => void;
  onClearAllRegex: () => void;
  onDismissRegexError: () => void;
  onUploadRegex: () => void;
}) {
  const [view, dispatch] = useReducer(regexView, initialRegexView);
  const { expanded, query, visibleLimit } = view;
  // Keep the file input mounted so clearing a selection does not remount the picker.
  if (!regexAssets.length && view !== initialRegexView) dispatch({ type: "reset" });

  const regexCount = useMemo(
    () => regexAssets.reduce((total, asset) => total + asset.entries.length, 0),
    [regexAssets],
  );
  const totalBytes = useMemo(() => regexAssets.reduce((total, asset) => total + asset.file.size, 0), [regexAssets]);

  const indexedAssets = useMemo(() => matchingRegexFiles(regexAssets, query), [regexAssets, query]);
  const visibleAssets = indexedAssets.slice(0, visibleLimit);
  const singleFile = regexAssets.length === 1 ? regexAssets[0] : null;
  const replaceNotice = !regexUploaded ? regexReplacementNotice(savedRegexCount, regexCount) : null;

  return (
    <AssetRowShell
      inputId="regex-file"
      title="正则"
      spec="可一次选择多个 JSON 文件"
      hint="点击选择或批量拖入多个 JSON 文件 · 保存时自动合并为一份 JSON 数组"
      accept=".json,application/json,text/plain"
      multiple
      disabled={busy}
      saveDisabled={Boolean(regexError)}
      saving={saving}
      hasFile={regexAssets.length > 0}
      uploaded={regexUploaded}
      onFiles={onPickRegex}
      summary={
        regexAssets.length > 0 ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {singleFile ? (
              <strong className="max-w-full truncate font-medium text-ink" title={singleFile.file.name}>
                {singleFile.file.name}
              </strong>
            ) : (
              <strong className="font-medium text-ink">已选 {regexAssets.length} 个文件</strong>
            )}
            <span>·</span>
            <span className="font-medium text-accent-strong">共 {regexCount} 条正则</span>
            <span>·</span>
            <span>{formatBytes(totalBytes)}</span>
            {regexAssets.length > 1 ? (
              <>
                <span>·</span>
                <span>保存时自动合并</span>
              </>
            ) : null}
          </div>
        ) : null
      }
      onSave={onUploadRegex}
      onRemove={onClearAllRegex}
      removeLabel={regexUploaded ? "清除已选正则预览" : "清空已选正则"}
      restoreTitle="清空已选正则，恢复当前草稿原内容"
      detailsToggle={{
        expanded,
        label: expanded ? "收起清单" : `管理文件 (${regexAssets.length})`,
        toggle: () => dispatch({ type: "toggle" }),
      }}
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
              <p className="m-0 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning">
                {replaceNotice}
              </p>
            ) : null}
          </div>
        ) : null
      }
      details={
        regexAssets.length > 0 && expanded ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {regexAssets.length > 5 || query.length > 0 ? (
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
                {regexAssets.length > 5 || query.length > 0 ? (
                  <span>
                    匹配 {indexedAssets.length} / {regexAssets.length} 个文件
                  </span>
                ) : null}
                {regexAssets.length > 1 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onClearAllRegex}
                    className="rounded-md border border-danger-border bg-danger-soft px-2.5 py-1 text-xs text-danger transition-opacity hover:opacity-90 disabled:opacity-45"
                  >
                    清空全部
                  </button>
                ) : null}
              </div>
            </div>

            {indexedAssets.length === 0 ? (
              <p className="m-0 rounded-md border border-white/[0.08] bg-surface py-5 text-center text-xs text-dim">
                没有匹配的正则文件。
              </p>
            ) : (
              <ul className="m-0 flex max-h-[300px] list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
                {visibleAssets.map(({ asset, index }) => (
                  <li key={fileKey(asset.file)} className="rounded-md border border-white/[0.08] bg-surface px-3 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <details className="group min-w-0 flex-1">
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
                        <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 border-t border-white/[0.08] p-0 pt-2">
                          {keyedItems(asset.entries).map(({ item: entry, key }) => (
                            <li
                              key={key}
                              className="space-y-0.5 rounded border border-white/[0.06] bg-surface-muted px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <strong className="break-all font-medium text-ink">{entry.scriptName}</strong>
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
        ) : null
      }
    />
  );
}

function StartPickerRow({
  startAsset,
  startError,
  startUploaded,
  busy,
  saving,
  onPickStart,
  onRemoveStart,
  onUploadStart,
}: {
  startAsset: StartAsset | null;
  startError: string | null;
  startUploaded: boolean;
  busy: boolean;
  saving: boolean;
  onPickStart: (files: FileList) => void;
  onRemoveStart: () => void;
  onUploadStart: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  if (!startAsset && expanded) setExpanded(false);

  return (
    <AssetRowShell
      inputId="start-file"
      title="开局设定"
      spec="自定义开局 JSON 包"
      hint="点击选择或将开局包拖到此处 · 自动附上 [工坊] 包名前缀并绑定项目标识"
      accept=".json,application/json,text/plain"
      disabled={busy}
      saving={saving}
      hasFile={Boolean(startAsset)}
      uploaded={startUploaded}
      onFiles={onPickStart}
      summary={
        startAsset ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <strong className="max-w-full truncate font-medium text-ink" title={startAsset.file.name}>
              {startAsset.file.name}
            </strong>
            <span>·</span>
            <span className="font-medium text-accent-strong">{startAsset.entries.length} 项</span>
            <span>·</span>
            <span>{formatBytes(startAsset.file.size)}</span>
            <span>·</span>
            <span className="max-w-full truncate" title={startAsset.packName}>
              包名：{startAsset.packName}
            </span>
          </div>
        ) : null
      }
      onSave={onUploadStart}
      onRemove={onRemoveStart}
      removeLabel={`${startUploaded ? "清除" : "撤销"} ${startAsset?.file.name ?? ""}`}
      detailsToggle={
        startAsset
          ? {
              expanded,
              label: expanded ? "收起明细" : `查看明细 (${startAsset.entries.length})`,
              toggle: () => setExpanded((value) => !value),
            }
          : undefined
      }
      alerts={startError ? <FieldError role="alert">{startError}</FieldError> : null}
      details={
        startAsset && expanded ? (
          <>
            <p className="m-0 rounded-md border border-white/[0.08] bg-surface px-3 py-2 text-xs text-muted">
              保存后包名：<strong className="text-ink">{startAsset.packName}</strong> · 适配参考{" "}
              {startAsset.officialContentVersion}
            </p>
            <ul className="m-0 flex max-h-[280px] list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
              {startAsset.entries.map((entry) => (
                <li key={entry.key} className="space-y-1 rounded-md border border-white/[0.08] bg-surface px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <strong className="break-all font-medium text-ink">{entry.name}</strong>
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
  savedRegexCount = 0,
  busy,
}: {
  assets: AssetPickerSelection;
  writes: AssetPickerWrites;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  savedWorldbook?: unknown;
  savedRegexCount?: number;
  busy: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <WorldbookPickerRow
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
      <RegexPickerRow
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
      <StartPickerRow
        startAsset={assets.startAsset}
        startError={assets.startError}
        startUploaded={assets.startUploaded}
        busy={busy}
        saving={writes.savingAsset === "start"}
        onPickStart={assets.pickStart}
        onRemoveStart={assets.removeStart}
        onUploadStart={() => void writes.uploadStart()}
      />
    </div>
  );
}
