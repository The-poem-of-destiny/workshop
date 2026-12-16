import { formatWorldbookEntryName, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Input } from "../../../components/ui/input";
import { keyedItems } from "../../../lib/keyedItems";
import { fileKey, formatBytes, type RegexAsset, type StartAsset, type WorldbookAsset } from "./preview";

const REGEX_PAGE_SIZE = 60;

const PRIMARY_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45";

const PICKER_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:border-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 disabled:opacity-45";

const SECONDARY_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-transparent px-2.5 text-xs text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-45";

const GHOST_DANGER_BTN_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md px-2 text-xs text-[var(--dim)] transition-colors hover:text-[var(--danger)] disabled:opacity-45";

function StatusBadge({ uploaded }: { uploaded: boolean }) {
  return uploaded ? (
    <span className="shrink-0 rounded-full border border-[rgba(121,201,133,0.34)] bg-[rgba(121,201,133,0.12)] px-2 py-0.5 text-[11px] font-medium text-[#79c985]">
      已保存
    </span>
  ) : (
    <span className="shrink-0 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-strong)]">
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
  hasFile,
  uploaded,
  summary,
  renderActions,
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
  hasFile: boolean;
  uploaded: boolean;
  summary: ReactNode;
  renderActions: (openPicker: () => void) => ReactNode;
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
        dragActive ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-white/[0.09] bg-[var(--surface-muted)]",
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
            <strong id={`${inputId}-heading`} className="text-[13px] font-semibold text-[var(--text)]">
              {title}
            </strong>
            <span className="text-xs text-[var(--dim)]">{spec}</span>
            {hasFile ? <StatusBadge uploaded={uploaded} /> : null}
          </div>
          <div className="min-w-0 text-xs text-[var(--muted)]">
            {hasFile ? summary : <span className="text-[var(--dim)]">{hint}</span>}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">{renderActions(openPicker)}</div>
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
  onPickWorldbook: (files: FileList) => void;
  onRemoveWorldbook: () => void;
  onUploadWorldbook: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!worldbook || worldbook.entries.length === 0) setExpanded(false);
  }, [worldbook]);

  const formattedEntries = useMemo(
    () =>
      (worldbook?.entries ?? []).map((entry) => {
        const formattedName = formatWorldbookEntryName({ comment: entry.rawName }, { projectType, projectTitle });
        return {
          entry,
          formattedName,
          changed: entry.rawName !== formattedName,
        };
      }),
    [worldbook, projectType, projectTitle],
  );
  const changedCount = formattedEntries.filter((item) => item.changed).length;
  const hasEntries = Boolean(worldbook && worldbook.entries.length > 0);

  return (
    <AssetRowShell
      inputId="worldbook-file"
      title="世界书"
      spec="单个 JSON 文件"
      hint="点击选择或将文件拖到此处 · 自动规范为 [工坊][DLC][分类][组名]"
      accept=".json,application/json,text/plain"
      disabled={busy}
      hasFile={Boolean(worldbook)}
      uploaded={worldbookUploaded}
      onFiles={onPickWorldbook}
      summary={
        worldbook ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <strong className="max-w-full truncate font-medium text-[var(--text)]" title={worldbook.file.name}>
              {worldbook.file.name}
            </strong>
            <span>·</span>
            <span className="font-medium text-[var(--accent-strong)]">{worldbook.entries.length} 条</span>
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
      renderActions={(openPicker) =>
        !worldbook ? (
          <button type="button" disabled={busy} onClick={openPicker} className={PICKER_BTN_CLASS}>
            选择世界书 JSON
          </button>
        ) : (
          <>
            {!worldbookUploaded ? (
              <button type="button" onClick={onUploadWorldbook} disabled={busy} className={PRIMARY_BTN_CLASS}>
                保存世界书
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={openPicker} className={PICKER_BTN_CLASS}>
                重新选择
              </button>
            )}
            {hasEntries ? (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((value) => !value)}
                className={SECONDARY_BTN_CLASS}
              >
                {expanded ? "收起明细" : `查看明细 (${worldbook.entries.length})`}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={worldbookUploaded ? `清除 ${worldbook.file.name}` : `撤销 ${worldbook.file.name}`}
              title={worldbookUploaded ? "清除本地预览" : "撤销选择，恢复当前草稿原内容"}
              disabled={busy}
              onClick={onRemoveWorldbook}
              className={GHOST_DANGER_BTN_CLASS}
            >
              {worldbookUploaded ? "清除" : "撤销"}
            </button>
          </>
        )
      }
      alerts={
        <>
          {worldbookError ? (
            <p className="asset-error" role="alert">
              {worldbookError}
            </p>
          ) : null}
          {worldbook && worldbook.entries.length === 0 ? (
            <p className="asset-error" role="alert">
              没有识别到条目，请检查 JSON 结构。
            </p>
          ) : null}
          {worldbook && hasEntries && metadataUnsaved ? (
            <p className="m-0 rounded-md border border-[var(--warning)]/35 bg-[var(--warning)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--warning)]">
              当前表单中的标题或主要分类尚未保存；保存世界书或点击顶栏「保存草稿」后，服务端将按已保存的标题与主要分类同步写入最终条目名。
            </p>
          ) : null}
        </>
      }
      details={
        worldbook && hasEntries && expanded ? (
          <>
            <div className="space-y-1.5 rounded-md border border-white/[0.08] bg-[var(--surface)] px-3 py-2.5 text-xs">
              <p className="m-0 text-[var(--muted)]">
                <strong className="text-[var(--text)]">名称预览</strong> · {changedCount} 条将自动格式化 ·{" "}
                {formattedEntries.length - changedCount} 条已符合规范
              </p>
              <details className="text-[var(--muted)]">
                <summary className="cursor-pointer text-[var(--accent-strong)]">条目如何分组？</summary>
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
              {keyedItems(formattedEntries).map(({ item, key }) => {
                const { entry, formattedName, changed } = item;
                return (
                  <li
                    key={key}
                    className="space-y-1.5 rounded-md border border-white/[0.08] bg-[var(--surface)] px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <strong
                        className="min-w-0 flex-1 break-all text-xs font-medium text-[var(--text)]"
                        title={formattedName}
                      >
                        {formattedName}
                      </strong>
                      <span
                        className={clsx(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
                          changed
                            ? "border-[var(--accent-border)] text-[var(--accent-strong)]"
                            : "border-[rgba(121,201,133,0.34)] text-[#79c985]",
                        )}
                      >
                        {changed ? "将格式化" : "已符合规范"}
                      </span>
                      <span
                        className={clsx(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
                          entry.enabled
                            ? "border-white/[0.14] text-[var(--muted)]"
                            : "border-white/[0.1] text-[var(--dim)]",
                        )}
                      >
                        {entry.enabled ? "启用" : "停用"}
                      </span>
                      {entry.hasEjs ? (
                        <span className="shrink-0 rounded-full border border-white/[0.14] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                          含 EJS
                        </span>
                      ) : null}
                    </div>
                    {changed ? (
                      <div className="space-y-0.5 break-all text-xs text-[var(--dim)]">
                        <div>原名称：{entry.rawName || "（空名称）"}</div>
                      </div>
                    ) : null}
                    <div className="break-words text-xs text-[var(--muted)]">
                      关键词：{entry.keys.length > 0 ? entry.keys.join("、") : "无"} · 位置：{entry.position} · 顺序{" "}
                      {entry.order} · 深度 {entry.depth} · {entry.contentChars} 字
                    </div>
                    {entry.secondaryKeys.length > 0 ? (
                      <div className="break-words text-xs text-[var(--muted)]">
                        次关键词：{entry.secondaryKeys.join("、")}
                      </div>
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
  busy,
  onPickRegex,
  onRemoveRegex,
  onClearAllRegex,
  onUploadRegex,
}: {
  regexAssets: readonly RegexAsset[];
  regexError: string | null;
  regexUploaded: boolean;
  busy: boolean;
  onPickRegex: (files: FileList) => void;
  onRemoveRegex: (index: number) => void;
  onClearAllRegex: () => void;
  onUploadRegex: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(REGEX_PAGE_SIZE);

  useEffect(() => {
    if (regexAssets.length === 0) {
      setExpanded(false);
      setQuery("");
      setVisibleLimit(REGEX_PAGE_SIZE);
    }
  }, [regexAssets.length]);

  const regexCount = useMemo(
    () => regexAssets.reduce((total, asset) => total + asset.entries.length, 0),
    [regexAssets],
  );
  const totalBytes = useMemo(() => regexAssets.reduce((total, asset) => total + asset.file.size, 0), [regexAssets]);

  const indexedAssets = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return regexAssets
      .map((asset, index) => ({ asset, index }))
      .filter(({ asset }) => {
        if (!normalized) return true;
        if (asset.file.name.toLocaleLowerCase().includes(normalized)) return true;
        return asset.entries.some((entry) => entry.scriptName.toLocaleLowerCase().includes(normalized));
      });
  }, [regexAssets, query]);

  const visibleAssets = indexedAssets.slice(0, visibleLimit);
  const singleFile = regexAssets.length === 1 ? regexAssets[0] : null;

  return (
    <AssetRowShell
      inputId="regex-file"
      title="正则"
      spec="可一次选择多个 JSON 文件"
      hint="点击选择或批量拖入多个 JSON 文件 · 保存时自动合并为一份 JSON 数组"
      accept=".json,application/json,text/plain"
      multiple
      disabled={busy}
      hasFile={regexAssets.length > 0}
      uploaded={regexUploaded}
      onFiles={onPickRegex}
      summary={
        regexAssets.length > 0 ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {singleFile ? (
              <strong className="max-w-full truncate font-medium text-[var(--text)]" title={singleFile.file.name}>
                {singleFile.file.name}
              </strong>
            ) : (
              <strong className="font-medium text-[var(--text)]">已选 {regexAssets.length} 个文件</strong>
            )}
            <span>·</span>
            <span className="font-medium text-[var(--accent-strong)]">共 {regexCount} 条正则</span>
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
      renderActions={(openPicker) =>
        regexAssets.length === 0 ? (
          <button type="button" disabled={busy} onClick={openPicker} className={PICKER_BTN_CLASS}>
            选择正则 JSON
          </button>
        ) : (
          <>
            {!regexUploaded ? (
              <button type="button" onClick={onUploadRegex} disabled={busy} className={PRIMARY_BTN_CLASS}>
                保存正则
              </button>
            ) : null}
            <button type="button" disabled={busy} onClick={openPicker} className={PICKER_BTN_CLASS}>
              {regexUploaded ? "追加文件" : "+ 追加"}
            </button>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className={SECONDARY_BTN_CLASS}
            >
              {expanded ? "收起清单" : `管理文件 (${regexAssets.length})`}
            </button>
            <button
              type="button"
              aria-label={regexUploaded ? "清除已选正则预览" : "清空已选正则"}
              title={regexUploaded ? "清除本地预览" : "清空已选正则，恢复当前草稿原内容"}
              disabled={busy}
              onClick={onClearAllRegex}
              className={GHOST_DANGER_BTN_CLASS}
            >
              {regexUploaded ? "清除" : "撤销"}
            </button>
          </>
        )
      }
      alerts={
        regexError ? (
          <p className="asset-error" role="alert">
            {regexError}
          </p>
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
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setVisibleLimit(REGEX_PAGE_SIZE);
                  }}
                  placeholder={`搜索文件名或规则名（共 ${regexAssets.length} 个文件）…`}
                  aria-label="搜索已选正则文件"
                  className="h-8 w-full sm:w-80"
                />
              ) : (
                <span className="text-xs text-[var(--muted)]">
                  共 {regexAssets.length} 个文件 · {regexCount} 条正则
                </span>
              )}
              <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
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
                    className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-1 text-xs text-[var(--danger)] transition-opacity hover:opacity-90 disabled:opacity-45"
                  >
                    清空全部
                  </button>
                ) : null}
              </div>
            </div>

            {indexedAssets.length === 0 ? (
              <p className="m-0 rounded-md border border-white/[0.08] bg-[var(--surface)] py-5 text-center text-xs text-[var(--dim)]">
                没有匹配的正则文件。
              </p>
            ) : (
              <ul className="m-0 flex max-h-[300px] list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
                {visibleAssets.map(({ asset, index }) => (
                  <li
                    key={fileKey(asset.file)}
                    className="rounded-md border border-white/[0.08] bg-[var(--surface)] px-3 py-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <details className="group min-w-0 flex-1">
                        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-[var(--text)] [&::-webkit-details-marker]:hidden">
                          <ChevronRight
                            className="h-3.5 w-3.5 shrink-0 text-[var(--dim)] transition-transform group-open:rotate-90"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate font-medium" title={asset.file.name}>
                            {asset.file.name}
                          </span>
                          <span className="shrink-0 font-mono text-[var(--accent-strong)]">
                            {asset.entries.length} 条
                          </span>
                        </summary>
                        <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 border-t border-white/[0.08] p-0 pt-2">
                          {keyedItems(asset.entries).map(({ item: entry, key }) => (
                            <li
                              key={key}
                              className="space-y-0.5 rounded border border-white/[0.06] bg-[var(--surface-muted)] px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <strong className="break-all font-medium text-[var(--text)]">{entry.scriptName}</strong>
                                {entry.disabled ? (
                                  <span className="rounded-full border border-white/[0.12] px-1.5 text-[11px] text-[var(--dim)]">
                                    停用
                                  </span>
                                ) : null}
                              </div>
                              <div className="break-all text-[var(--muted)]">匹配规则：{entry.findRegex}</div>
                              <div className="text-[var(--dim)]">替换内容 {entry.replaceChars} 字</div>
                            </li>
                          ))}
                        </ul>
                      </details>
                      <button
                        type="button"
                        aria-label={`移除 ${asset.file.name}`}
                        disabled={busy}
                        onClick={() => onRemoveRegex(index)}
                        className="shrink-0 rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] px-2 py-0.5 text-xs text-[var(--muted)] transition-colors hover:border-[var(--danger)] hover:text-[var(--danger)] disabled:opacity-45"
                      >
                        移除
                      </button>
                    </div>
                  </li>
                ))}
                {indexedAssets.length > visibleAssets.length ? (
                  <li className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((limit) => limit + REGEX_PAGE_SIZE)}
                      className={SECONDARY_BTN_CLASS}
                    >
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
  onPickStart,
  onRemoveStart,
  onUploadStart,
}: {
  startAsset: StartAsset | null;
  startError: string | null;
  startUploaded: boolean;
  busy: boolean;
  onPickStart: (files: FileList) => void;
  onRemoveStart: () => void;
  onUploadStart: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!startAsset) setExpanded(false);
  }, [startAsset]);

  return (
    <AssetRowShell
      inputId="start-file"
      title="开局设定"
      spec="自定义开局 JSON 包"
      hint="点击选择或将开局包拖到此处 · 自动附上 [工坊] 包名前缀并绑定项目标识"
      accept=".json,application/json,text/plain"
      disabled={busy}
      hasFile={Boolean(startAsset)}
      uploaded={startUploaded}
      onFiles={onPickStart}
      summary={
        startAsset ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <strong className="max-w-full truncate font-medium text-[var(--text)]" title={startAsset.file.name}>
              {startAsset.file.name}
            </strong>
            <span>·</span>
            <span className="font-medium text-[var(--accent-strong)]">{startAsset.entries.length} 项</span>
            <span>·</span>
            <span>{formatBytes(startAsset.file.size)}</span>
            <span>·</span>
            <span className="max-w-full truncate" title={startAsset.packName}>
              包名：{startAsset.packName}
            </span>
          </div>
        ) : null
      }
      renderActions={(openPicker) =>
        !startAsset ? (
          <button type="button" disabled={busy} onClick={openPicker} className={PICKER_BTN_CLASS}>
            选择开局设定 JSON
          </button>
        ) : (
          <>
            {!startUploaded ? (
              <button type="button" onClick={onUploadStart} disabled={busy} className={PRIMARY_BTN_CLASS}>
                保存开局设定
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={openPicker} className={PICKER_BTN_CLASS}>
                重新选择
              </button>
            )}
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className={SECONDARY_BTN_CLASS}
            >
              {expanded ? "收起明细" : `查看明细 (${startAsset.entries.length})`}
            </button>
            <button
              type="button"
              aria-label={startUploaded ? `清除 ${startAsset.file.name}` : `撤销 ${startAsset.file.name}`}
              title={startUploaded ? "清除本地预览" : "撤销选择，恢复当前草稿原内容"}
              disabled={busy}
              onClick={onRemoveStart}
              className={GHOST_DANGER_BTN_CLASS}
            >
              {startUploaded ? "清除" : "撤销"}
            </button>
          </>
        )
      }
      alerts={
        startError ? (
          <p className="asset-error" role="alert">
            {startError}
          </p>
        ) : null
      }
      details={
        startAsset && expanded ? (
          <>
            <p className="m-0 rounded-md border border-white/[0.08] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--muted)]">
              保存后包名：<strong className="text-[var(--text)]">{startAsset.packName}</strong> · 适配参考{" "}
              {startAsset.officialContentVersion}
            </p>
            <ul className="m-0 flex max-h-[280px] list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
              {startAsset.entries.map((entry) => (
                <li
                  key={entry.key}
                  className="space-y-1 rounded-md border border-white/[0.08] bg-[var(--surface)] px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <strong className="break-all font-medium text-[var(--text)]">{entry.name}</strong>
                    <span className="rounded-full border border-[var(--accent-border)] px-2 py-0.5 text-[11px] text-[var(--accent-strong)]">
                      {entry.kindLabel}
                    </span>
                    {entry.rarity ? (
                      <span className="rounded-full border border-white/[0.14] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                        {entry.rarity}
                      </span>
                    ) : null}
                  </div>
                  <div className="break-words text-xs text-[var(--muted)]">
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

/** Pick, preview and confirm saving for worldbook, regex and start pack files. Writes only happen on explicit save/submit actions. */
export function AssetPicker({
  worldbook,
  regexAssets,
  startAsset,
  worldbookError,
  regexError,
  startError,
  worldbookUploaded,
  regexUploaded,
  startUploaded,
  projectTitle,
  projectType,
  metadataUnsaved,
  busy,
  onPickWorldbook,
  onPickRegex,
  onPickStart,
  onRemoveWorldbook,
  onRemoveRegex,
  onClearAllRegex,
  onRemoveStart,
  onUploadWorldbook,
  onUploadRegex,
  onUploadStart,
}: {
  worldbook: WorldbookAsset | null;
  regexAssets: readonly RegexAsset[];
  startAsset: StartAsset | null;
  worldbookError: string | null;
  regexError: string | null;
  startError: string | null;
  worldbookUploaded: boolean;
  regexUploaded: boolean;
  startUploaded: boolean;
  projectTitle: string;
  projectType: ProjectType | "";
  metadataUnsaved: boolean;
  busy: boolean;
  onPickWorldbook: (files: FileList) => void;
  onPickRegex: (files: FileList) => void;
  onPickStart: (files: FileList) => void;
  onRemoveWorldbook: () => void;
  onRemoveRegex: (index: number) => void;
  onClearAllRegex: () => void;
  onRemoveStart: () => void;
  onUploadWorldbook: () => void;
  onUploadRegex: () => void;
  onUploadStart: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <WorldbookPickerRow
        worldbook={worldbook}
        worldbookError={worldbookError}
        worldbookUploaded={worldbookUploaded}
        projectTitle={projectTitle}
        projectType={projectType}
        metadataUnsaved={metadataUnsaved}
        busy={busy}
        onPickWorldbook={onPickWorldbook}
        onRemoveWorldbook={onRemoveWorldbook}
        onUploadWorldbook={onUploadWorldbook}
      />
      <RegexPickerRow
        regexAssets={regexAssets}
        regexError={regexError}
        regexUploaded={regexUploaded}
        busy={busy}
        onPickRegex={onPickRegex}
        onRemoveRegex={onRemoveRegex}
        onClearAllRegex={onClearAllRegex}
        onUploadRegex={onUploadRegex}
      />
      <StartPickerRow
        startAsset={startAsset}
        startError={startError}
        startUploaded={startUploaded}
        busy={busy}
        onPickStart={onPickStart}
        onRemoveStart={onRemoveStart}
        onUploadStart={onUploadStart}
      />
    </div>
  );
}
