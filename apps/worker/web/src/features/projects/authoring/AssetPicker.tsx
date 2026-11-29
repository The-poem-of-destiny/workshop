import { useState } from "react";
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
      <label className="file-button" id={`${id}-label`} htmlFor={id}>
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
  busy,
  onPickWorldbook,
  onRemoveWorldbook,
  onUploadWorldbook,
}: {
  worldbook: WorldbookAsset | null;
  worldbookError: string | null;
  worldbookUploaded: boolean;
  busy: boolean;
  onPickWorldbook: (files: FileList) => void;
  onRemoveWorldbook: () => void;
  onUploadWorldbook: () => void;
}) {
  return (
    <div className="asset-card">
      <div className="asset-card-heading">
        <strong>世界书</strong>
        <span>单个 JSON 文件</span>
      </div>
      <Dropzone
        id="worldbook-file"
        label="选择世界书 JSON"
        hint="也可以把文件拖到这里"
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
          {worldbookUploaded ? <p className="asset-uploaded">已上传到当前版本。</p> : null}
          {worldbook.entries.length === 0 ? (
            <p className="asset-error" role="alert">
              没有识别到条目，请检查 JSON 结构。
            </p>
          ) : (
            <ul className="asset-entry-list">
              {keyedItems(worldbook.entries).map(({ item: entry, key }) => (
                <li className="asset-entry" key={key}>
                  <div className="asset-entry-title">
                    <strong>{entry.name}</strong>
                    <span className={`asset-badge${entry.enabled ? "" : " is-off"}`}>
                      {entry.enabled ? "启用" : "停用"}
                    </span>
                    {entry.hasEjs ? <span className="asset-badge">含 EJS</span> : null}
                  </div>
                  <small>
                    关键词：{entry.keys.length > 0 ? entry.keys.join("、") : "无"} · 位置：{entry.position} · 顺序{" "}
                    {entry.order} · 深度 {entry.depth} · {entry.contentChars} 字
                  </small>
                  {entry.secondaryKeys.length > 0 ? <small>次关键词：{entry.secondaryKeys.join("、")}</small> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="asset-empty">还没有选择世界书。</p>
      )}
      <div className="asset-actions">
        <button type="button" onClick={onUploadWorldbook} disabled={busy || !worldbook}>
          {worldbookUploaded ? "重新上传世界书" : "上传世界书"}
        </button>
      </div>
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
          {regexUploaded ? <p className="asset-uploaded">已上传到当前版本。</p> : null}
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
      ) : (
        <p className="asset-empty">还没有选择正则文件。</p>
      )}
      <div className="asset-actions">
        <button type="button" onClick={onUploadRegex} disabled={busy || regexAssets.length === 0}>
          {regexUploaded ? "重新上传正则" : "上传正则"}
        </button>
      </div>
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
          {startUploaded ? <p className="asset-uploaded">已上传到当前版本。</p> : null}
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
      ) : (
        <p className="asset-empty">还没有选择开局设定包。</p>
      )}
      <div className="asset-actions">
        <button type="button" onClick={onUploadStart} disabled={busy || !startAsset}>
          {startUploaded ? "重新上传开局设定" : "上传开局设定"}
        </button>
      </div>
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
      <p className="field-hint">
        至少上传一份有效的世界书、正则或开局设定 JSON（世界书条目与开局设定包名会自动添加 [工坊]
        前缀，选择文件后可先预览格式化结果并执行本地预检）。
      </p>
      <div className="asset-grid">
        <WorldbookPickerCard
          worldbook={worldbook}
          worldbookError={worldbookError}
          worldbookUploaded={worldbookUploaded}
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
