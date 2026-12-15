import { formatWorldbookEntryName, type ProjectType } from "@workshop/domain";
import { useMemo, useState } from "react";
import { keyedItems } from "../../../lib/keyedItems";
import { fileKey, formatBytes, type RegexAsset, type StartAsset, type WorldbookAsset } from "./preview";

function Dropzone({
  id,
  label,
  hint,
  accept,
  multiple = false,
  disabled,
  onFiles,
}: {
  id: string;
  label: string;
  hint: string;
  accept: string;
  multiple?: boolean;
  disabled: boolean;
  onFiles: (files: FileList) => void;
}) {
  const [active, setActive] = useState(false);
  return (
    <section
      className={`asset-dropzone${active ? " is-active" : ""}`}
      aria-labelledby={`${id}-label`}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setActive(true);
      }}
      onDragLeave={() => setActive(false)}
      onDrop={(event) => {
        event.preventDefault();
        setActive(false);
        if (!disabled && event.dataTransfer.files.length > 0) onFiles(event.dataTransfer.files);
      }}
    >
      <label
        className="file-button inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3.5 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
        id={`${id}-label`}
        htmlFor={id}
      >
        {label}
        <input
          id={id}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={(event) => {
            const files = event.target.files;
            if (files && files.length > 0) onFiles(files);
            event.target.value = "";
          }}
        />
      </label>
      <span className="asset-dropzone-hint">{hint}</span>
    </section>
  );
}

function WorldbookPickerCard({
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

  return (
    <div className="asset-card">
      <div className="asset-card-heading">
        <strong>世界书</strong>
        <span>单个 JSON 文件</span>
      </div>
      <Dropzone
        id="worldbook-file"
        label="选择世界书 JSON"
        hint="自动规范为 [工坊][DLC][分类][组名]，也可把文件拖到这里"
        accept=".json,application/json,text/plain"
        disabled={busy}
        onFiles={onPickWorldbook}
      />
      {worldbookError ? (
        <p className="asset-error" role="alert">
          {worldbookError}
        </p>
      ) : null}
      {worldbook ? (
        <div className="asset-preview">
          <div className="asset-file-chip">
            <span title={worldbook.file.name}>{worldbook.file.name}</span>
            <b>{worldbook.entries.length} 条</b>
            <span>{formatBytes(worldbook.file.size)}</span>
            <button
              type="button"
              aria-label={`清除 ${worldbook.file.name}`}
              title="清除"
              disabled={busy}
              onClick={onRemoveWorldbook}
            >
              ×
            </button>
          </div>
          {worldbookUploaded ? (
            <p className="asset-uploaded">已上传到当前版本。</p>
          ) : (
            <p className="field-hint">仅在本地预览，尚未上传。</p>
          )}
          {worldbook.entries.length === 0 ? (
            <p className="asset-error" role="alert">
              没有识别到条目，请检查 JSON 结构。
            </p>
          ) : (
            <>
              <div className="worldbook-format-summary">
                <p className="field-hint">
                  <strong>名称预览</strong> · {changedCount} 条将自动格式化 · {formattedEntries.length - changedCount}{" "}
                  条已符合规范
                </p>
                <details className="field-hint">
                  <summary>条目如何分组？</summary>
                  安装到角色卡后将在「创意工坊」独立 Tab 的对应分类下按 [组名]
                  分组开关；若想拆分为多个独立开关或指定子分类，可在原文件中按 <code>[DLC][类别][子组名]描述</code>{" "}
                  命名（<code>[命定系统]</code> 核心条目不会套用 <code>[DLC]</code>）。
                </details>
                {metadataUnsaved ? (
                  <p className="worldbook-format-unsaved">
                    当前表单中的标题或主要分类尚未保存；上传或点击「保存草稿资料」后，服务端将按已保存的标题与主要分类同步写入最终条目名。
                  </p>
                ) : null}
              </div>
              <ul className="asset-entry-list">
                {keyedItems(formattedEntries).map(({ item, key }) => {
                  const { entry, formattedName, changed } = item;
                  return (
                    <li className="asset-entry" key={key}>
                      <div className="asset-entry-title">
                        <strong title={formattedName}>{formattedName}</strong>
                        <span className={`asset-badge${changed ? "" : " is-ok"}`}>
                          {changed ? "将格式化" : "已符合规范"}
                        </span>
                        <span className={`asset-badge${entry.enabled ? "" : " is-off"}`}>
                          {entry.enabled ? "启用" : "停用"}
                        </span>
                        {entry.hasEjs ? <span className="asset-badge">含 EJS</span> : null}
                      </div>
                      {changed ? (
                        <small className="asset-entry-diff">
                          <span>原名称：{entry.rawName || "（空名称）"}</span>
                          <span>→ 格式化后：{formattedName}</span>
                        </small>
                      ) : null}
                      <small>
                        关键词：{entry.keys.length > 0 ? entry.keys.join("、") : "无"} · 位置：{entry.position} · 顺序{" "}
                        {entry.order} · 深度 {entry.depth} · {entry.contentChars} 字
                      </small>
                      {entry.secondaryKeys.length > 0 ? (
                        <small>次关键词：{entry.secondaryKeys.join("、")}</small>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      ) : null}
      {worldbook && !worldbookUploaded ? (
        <div className="asset-actions">
          <button
            type="button"
            onClick={onUploadWorldbook}
            disabled={busy}
            className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            上传所选世界书
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RegexPickerCard({
  regexAssets,
  regexError,
  regexUploaded,
  busy,
  onPickRegex,
  onRemoveRegex,
  onUploadRegex,
}: {
  regexAssets: readonly RegexAsset[];
  regexError: string | null;
  regexUploaded: boolean;
  busy: boolean;
  onPickRegex: (files: FileList) => void;
  onRemoveRegex: (index: number) => void;
  onUploadRegex: () => void;
}) {
  const regexCount = regexAssets.reduce((total, asset) => total + asset.entries.length, 0);
  return (
    <div className="asset-card">
      <div className="asset-card-heading">
        <strong>正则</strong>
        <span>可一次选择多个 JSON 文件</span>
      </div>
      <Dropzone
        id="regex-file"
        label="选择正则 JSON"
        hint="也可以把多个文件拖到这里"
        accept=".json,application/json,text/plain"
        multiple
        disabled={busy}
        onFiles={onPickRegex}
      />
      {regexError ? (
        <p className="asset-error" role="alert">
          {regexError}
        </p>
      ) : null}
      {regexAssets.length > 0 ? (
        <div className="asset-preview">
          <div className="asset-chip-row">
            {regexAssets.map((asset, index) => (
              <span className="asset-file-chip" key={fileKey(asset.file)}>
                <span title={asset.file.name}>{asset.file.name}</span>
                <b>{asset.entries.length} 条</b>
                <button
                  type="button"
                  aria-label={`移除 ${asset.file.name}`}
                  title="移除"
                  disabled={busy}
                  onClick={() => onRemoveRegex(index)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <p className="field-hint">
            合计 {regexCount} 条正则
            {regexAssets.length > 1 ? `；上传时会合并成一份 JSON 数组。` : "。"}
          </p>
          {regexUploaded ? (
            <p className="asset-uploaded">已上传到当前版本。</p>
          ) : (
            <p className="field-hint">仅在本地预览，尚未上传。</p>
          )}
          {regexAssets.map((asset) => (
            <details className="asset-regex-file" key={`file-${fileKey(asset.file)}`}>
              <summary>
                {asset.file.name} · {asset.entries.length} 条
              </summary>
              <ul className="asset-entry-list">
                {keyedItems(asset.entries).map(({ item: entry, key }) => (
                  <li className="asset-entry" key={key}>
                    <div className="asset-entry-title">
                      <strong>{entry.scriptName}</strong>
                      {entry.disabled ? <span className="asset-badge is-off">停用</span> : null}
                    </div>
                    <small>匹配规则：{entry.findRegex}</small>
                    <small>替换内容 {entry.replaceChars} 字</small>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      ) : null}
      {regexAssets.length > 0 && !regexUploaded ? (
        <div className="asset-actions">
          <button
            type="button"
            onClick={onUploadRegex}
            disabled={busy}
            className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            上传所选正则
          </button>
        </div>
      ) : null}
    </div>
  );
}

function StartPickerCard({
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
  return (
    <div className="asset-card">
      <div className="asset-card-heading">
        <strong>开局设定</strong>
        <span>从角色卡自定义开局导出的 JSON 包</span>
      </div>
      <Dropzone
        id="start-file"
        label="选择开局设定 JSON"
        hint="自动附上 [工坊] 包名前缀并绑定项目标识"
        accept=".json,application/json,text/plain"
        disabled={busy}
        onFiles={onPickStart}
      />
      {startError ? (
        <p className="asset-error" role="alert">
          {startError}
        </p>
      ) : null}
      {startAsset ? (
        <div className="asset-preview">
          <div className="asset-file-chip">
            <span title={startAsset.file.name}>{startAsset.file.name}</span>
            <b>{startAsset.entries.length} 项</b>
            <span>{formatBytes(startAsset.file.size)}</span>
            <button
              type="button"
              aria-label={`清除 ${startAsset.file.name}`}
              title="清除"
              disabled={busy}
              onClick={onRemoveStart}
            >
              ×
            </button>
          </div>
          <p className="field-hint">
            保存后包名：<strong>{startAsset.packName}</strong> · 适配参考 {startAsset.officialContentVersion}
          </p>
          {startUploaded ? (
            <p className="asset-uploaded">已上传到当前版本。</p>
          ) : (
            <p className="field-hint">仅在本地预览，尚未上传。</p>
          )}
          <ul className="asset-entry-list">
            {startAsset.entries.map((entry) => (
              <li className="asset-entry" key={entry.key}>
                <div className="asset-entry-title">
                  <strong>{entry.name}</strong>
                  <span className="asset-badge">{entry.kindLabel}</span>
                  {entry.rarity ? <span className="asset-badge">{entry.rarity}</span> : null}
                </div>
                <small>
                  {[entry.category ? `分类：${entry.category}` : null, entry.bindingSummary, `${entry.contentChars} 字`]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {startAsset && !startUploaded ? (
        <div className="asset-actions">
          <button
            type="button"
            onClick={onUploadStart}
            disabled={busy}
            className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            上传所选开局设定
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Pick, preview and confirm upload for worldbook, regex and start pack files. Uploads only happen on explicit buttons. */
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
  onRemoveStart: () => void;
  onUploadWorldbook: () => void;
  onUploadRegex: () => void;
  onUploadStart: () => void;
}) {
  return (
    <section className="asset-picker">
      <p className="field-hint">选择新文件只会预览。上传后将替换当前版本中同类文件，不影响其他类型。</p>
      <div className="asset-grid">
        <WorldbookPickerCard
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
        <RegexPickerCard
          regexAssets={regexAssets}
          regexError={regexError}
          regexUploaded={regexUploaded}
          busy={busy}
          onPickRegex={onPickRegex}
          onRemoveRegex={onRemoveRegex}
          onUploadRegex={onUploadRegex}
        />
        <StartPickerCard
          startAsset={startAsset}
          startError={startError}
          startUploaded={startUploaded}
          busy={busy}
          onPickStart={onPickStart}
          onRemoveStart={onRemoveStart}
          onUploadStart={onUploadStart}
        />
      </div>
    </section>
  );
}
