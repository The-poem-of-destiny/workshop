import type { WorldbookTokenEstimate } from "@workshop/domain";
import { Input } from "../../../components/ui/input";
import { type AuthorTokenEstimateForm, parseAuthorTokenEstimateForm } from "../projectMetadata";

const NUM_FMT = new Intl.NumberFormat("zh-CN");

export function TokenEstimateEditor({
  idPrefix,
  value,
  disabled,
  systemEstimate,
  onChange,
}: {
  idPrefix: string;
  value: AuthorTokenEstimateForm;
  disabled: boolean;
  systemEstimate?: WorldbookTokenEstimate | null;
  onChange: (next: AuthorTokenEstimateForm) => void;
}) {
  const parsed = parseAuthorTokenEstimateForm(value);

  function update(key: keyof AuthorTokenEstimateForm, next: string) {
    onChange({ ...value, [key]: next });
  }

  return (
    <div className="token-estimate-editor">
      <p className="field-hint">
        均可选填：单值只需填左侧输入框，范围可填两侧（下限 ~ 上限）。适用于含 EJS
        动态脚本、实际消耗与源码差异较大的项目；不填则默认展示系统估算。
      </p>

      {systemEstimate ? (
        <div className="token-estimate-system-ref">
          <span>
            当前世界书系统估算：常驻约 <strong>{NUM_FMT.format(systemEstimate.constantTokens)}</strong>（
            {systemEstimate.constantCount} 条）· 按需约{" "}
            <strong>{NUM_FMT.format(systemEstimate.conditionalTokens)}</strong>（{systemEstimate.conditionalCount} 条）
          </span>
          {systemEstimate.hasEjs ? (
            <span className="token-estimate-ejs-note">含 {systemEstimate.ejsEntryCount} 条 EJS 动态脚本</span>
          ) : null}
        </div>
      ) : null}

      <div className="token-estimate-rows">
        <div className="token-estimate-row">
          <span className="token-estimate-row-label">常驻占用（蓝灯）</span>
          <div className="token-estimate-range-inputs">
            <Input
              id={`${idPrefix}-token-constant-min`}
              type="text"
              inputMode="numeric"
              placeholder="如 800"
              aria-label="常驻占用下限或单值"
              disabled={disabled}
              value={value.constantMin}
              onChange={(event) => update("constantMin", event.target.value)}
            />
            <span className="token-estimate-sep" aria-hidden="true">
              ~
            </span>
            <Input
              id={`${idPrefix}-token-constant-max`}
              type="text"
              inputMode="numeric"
              placeholder="上限（可留空）"
              aria-label="常驻占用上限"
              disabled={disabled}
              value={value.constantMax}
              onChange={(event) => update("constantMax", event.target.value)}
            />
          </div>
        </div>

        <div className="token-estimate-row">
          <span className="token-estimate-row-label">最高占用（峰值）</span>
          <div className="token-estimate-range-inputs">
            <Input
              id={`${idPrefix}-token-peak-min`}
              type="text"
              inputMode="numeric"
              placeholder="如 2500"
              aria-label="最高占用下限或单值"
              disabled={disabled}
              value={value.peakMin}
              onChange={(event) => update("peakMin", event.target.value)}
            />
            <span className="token-estimate-sep" aria-hidden="true">
              ~
            </span>
            <Input
              id={`${idPrefix}-token-peak-max`}
              type="text"
              inputMode="numeric"
              placeholder="上限（可留空）"
              aria-label="最高占用上限"
              disabled={disabled}
              value={value.peakMax}
              onChange={(event) => update("peakMax", event.target.value)}
            />
          </div>
        </div>
      </div>

      {parsed.error ? (
        <span className="field-error" role="alert">
          {parsed.error}
        </span>
      ) : null}
    </div>
  );
}
