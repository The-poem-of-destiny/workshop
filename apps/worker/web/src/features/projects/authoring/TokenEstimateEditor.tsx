import type { AuthorTokenEstimateContract, EntryAuthorTokenEstimateContract } from "@workshop/contracts";
import {
  changedTokenPeakIsTooLow,
  mergeWorldbookEntryTokenEstimates,
  TOKEN_PEAK_BOUND_ERROR,
  type WorldbookEntryTokenSummary,
  type WorldbookTokenEstimate,
} from "@workshop/domain";
import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "../../../components/ui/input";
import {
  type AuthorTokenEstimateForm,
  EMPTY_ENTRY_TOKEN_ESTIMATE_FORM,
  type EntryTokenEstimateForm,
  parseEntryTokenEstimateForm,
  type TokenEstimateFieldKey,
  type TokenEstimateIssue,
  tokenEstimateError,
} from "../projectMetadata";

const NUM_FMT = new Intl.NumberFormat("zh-CN");

function formatRange(range: { min: number; max: number }): string {
  if (range.min === range.max) return `约 ${NUM_FMT.format(range.min)}`;
  return `${NUM_FMT.format(range.min)} ~ ${NUM_FMT.format(range.max)}`;
}

function isEmptyEntryForm(form: EntryTokenEstimateForm): boolean {
  return !form.constantMin.trim() && !form.constantMax.trim() && !form.peakMin.trim() && !form.peakMax.trim();
}

export function TokenEstimateEditor({
  idPrefix,
  value,
  disabled,
  systemEstimate,
  previousEstimate,
  worldbookEntries,
  focusRequest,
  onFocusHandled,
  onChange,
}: {
  idPrefix: string;
  value: AuthorTokenEstimateForm;
  disabled: boolean;
  systemEstimate?: WorldbookTokenEstimate | null;
  previousEstimate?: AuthorTokenEstimateContract | null;
  worldbookEntries?: readonly WorldbookEntryTokenSummary[];
  focusRequest?: { nonce: number; issue: TokenEstimateIssue } | null;
  onFocusHandled?: (nonce: number) => void;
  onChange: (next: AuthorTokenEstimateForm) => void;
}) {
  const [entrySearch, setEntrySearch] = useState("");
  const entries = worldbookEntries ?? [];
  const hasWorldbookEntries = entries.length > 0;
  const tokenError = tokenEstimateError(value, previousEstimate);
  const projectInputRefs = useRef<Partial<Record<TokenEstimateFieldKey, HTMLInputElement | null>>>({});
  const entryInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const handledFocusNonce = useRef<number>(0);

  const merged = useMemo(() => {
    if (!hasWorldbookEntries) return null;
    const map: Record<string, EntryAuthorTokenEstimateContract> = {};
    for (const [key, item] of Object.entries(value.entries ?? {})) {
      const result = parseEntryTokenEstimateForm(item);
      // An unparseable override isn't an instruction to use the static estimate.
      if (result.error) return null;
      if (result.value) map[key] = result.value;
    }
    return mergeWorldbookEntryTokenEstimates(entries, map);
  }, [hasWorldbookEntries, entries, value.entries]);

  const rejectedTotals = tokenError && merged && merged.peak.max < merged.constant.max ? merged : null;
  const annotatedCount = merged?.annotatedCount ?? 0;
  const [entriesOpen, setEntriesOpen] = useState(() => Boolean(tokenError) || annotatedCount > 0);
  const hadAnnotated = useRef(annotatedCount > 0);
  useEffect(() => {
    if (tokenError || (annotatedCount > 0 && !hadAnnotated.current)) setEntriesOpen(true);
    hadAnnotated.current = annotatedCount > 0;
  }, [tokenError, annotatedCount]);

  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === handledFocusNonce.current) return;
    const { issue, nonce } = focusRequest;
    if (hasWorldbookEntries && issue.scope === "entry") {
      if (entrySearch) {
        setEntrySearch("");
        return;
      }
      if (!entriesOpen) {
        setEntriesOpen(true);
        return;
      }
      handledFocusNonce.current = nonce;
      onFocusHandled?.(nonce);
      const target = entryInputRefs.current.get(`${issue.entryKey}:${issue.field}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.focus();
      }
      return;
    }
    handledFocusNonce.current = nonce;
    onFocusHandled?.(nonce);
    if (!hasWorldbookEntries && issue.scope === "project") {
      const target = projectInputRefs.current[issue.field];
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.focus();
      }
    }
  }, [focusRequest, hasWorldbookEntries, entrySearch, entriesOpen, onFocusHandled]);

  function bindEntryRef(entryKey: string, field: TokenEstimateFieldKey) {
    return (node: HTMLInputElement | null) => {
      const key = `${entryKey}:${field}`;
      if (node) entryInputRefs.current.set(key, node);
      else entryInputRefs.current.delete(key);
    };
  }

  const filteredEntries = useMemo(() => {
    const query = entrySearch.trim().toLocaleLowerCase();
    if (!query) return entries;
    return entries.filter(
      (item) => item.name.toLocaleLowerCase().includes(query) || item.entryKey.toLocaleLowerCase().includes(query),
    );
  }, [entries, entrySearch]);

  function updateProjectField(key: "constantMin" | "constantMax" | "peakMin" | "peakMax", next: string) {
    onChange({ ...value, [key]: next });
  }

  function updateEntryField(entryKey: string, field: keyof EntryTokenEstimateForm, nextText: string) {
    const current = value.entries[entryKey] ?? EMPTY_ENTRY_TOKEN_ESTIMATE_FORM;
    const nextEntry: EntryTokenEstimateForm = { ...current, [field]: nextText };
    const nextEntries: Record<string, EntryTokenEstimateForm> = { ...value.entries };
    if (isEmptyEntryForm(nextEntry)) {
      delete nextEntries[entryKey];
    } else {
      nextEntries[entryKey] = nextEntry;
    }

    // Recompute merged project-level constant & peak ranges whenever entry overrides change.
    const nextParsed: Record<string, EntryAuthorTokenEstimateContract> = {};
    let hasAnyEntryOverride = false;
    for (const [k, item] of Object.entries(nextEntries)) {
      if (!isEmptyEntryForm(item)) hasAnyEntryOverride = true;
      const parsedItem = parseEntryTokenEstimateForm(item);
      if (parsedItem.value) nextParsed[k] = parsedItem.value;
    }

    if (!hasAnyEntryOverride) {
      onChange({
        constantMin: "",
        constantMax: "",
        peakMin: "",
        peakMax: "",
        entries: {},
      });
      return;
    }

    const nextMerged = mergeWorldbookEntryTokenEstimates(entries, nextParsed);
    onChange({
      constantMin: String(nextMerged.constant.min),
      constantMax: nextMerged.constant.max !== nextMerged.constant.min ? String(nextMerged.constant.max) : "",
      peakMin: String(nextMerged.peak.min),
      peakMax: nextMerged.peak.max !== nextMerged.peak.min ? String(nextMerged.peak.max) : "",
      entries: nextEntries,
    });
  }

  const systemNormal = systemEstimate ? systemEstimate.constantTokens + systemEstimate.conditionalTokens : null;
  const systemPeak = systemEstimate
    ? systemEstimate.constantTokens + systemEstimate.conditionalTokens + systemEstimate.disabledTokens
    : null;

  return (
    <div className="token-estimate-editor">
      <p className="field-hint">
        {hasWorldbookEntries
          ? "可按条目为常态或最高占用填写单值（仅填左侧）或范围（下限 ~ 上限）；未填写的条目自动使用系统静态估算。项目级常态按默认开启条目累加，最高按全部条目累加。"
          : "均可选填：常态和最高均可填单值（仅填左侧）或范围（下限 ~ 上限）。上传世界书后也可按单个条目分别填写并自动合并。"}
      </p>

      {merged ? (
        <div className="token-estimate-system-ref">
          <span>
            项目级合并结果{tokenError ? "（未保存）" : ""}：常态 <strong>{formatRange(merged.constant)}</strong>（开启{" "}
            {merged.enabledCount} 条）· 最高 <strong>{formatRange(merged.peak)}</strong>（全部 {merged.totalCount} 条）
          </span>
          {merged.annotatedCount > 0 ? (
            <span className="token-estimate-ejs-note">已手填 {merged.annotatedCount} 条</span>
          ) : null}
        </div>
      ) : !hasWorldbookEntries && systemEstimate && systemNormal !== null && systemPeak !== null ? (
        <div className="token-estimate-system-ref">
          <span>
            当前世界书系统估算：常态约 <strong>{NUM_FMT.format(systemNormal)}</strong>（开启{" "}
            {systemEstimate.constantCount + systemEstimate.conditionalCount} 条）· 最高约{" "}
            <strong>{NUM_FMT.format(systemPeak)}</strong>
          </span>
          {systemEstimate.hasEjs ? (
            <span className="token-estimate-ejs-note">含 {systemEstimate.ejsEntryCount} 条 EJS 动态脚本</span>
          ) : null}
        </div>
      ) : null}

      {hasWorldbookEntries ? (
        <details
          open={entriesOpen}
          onToggle={(event) => setEntriesOpen(event.currentTarget.open)}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface-input)]"
        >
          <summary className="cursor-pointer select-none px-3.5 py-2.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)]">
            按单个世界书条目微调（共 {entries.length} 条
            {merged && merged.annotatedCount > 0 ? ` · 已手填 ${merged.annotatedCount} 条` : ""}）
          </summary>
          <div className="token-entry-editor-list border-t border-[var(--border)] p-3">
            {entries.length > 8 || entrySearch.length > 0 ? (
              <Input
                type="search"
                placeholder={`筛选世界书条目（共 ${entries.length} 条）…`}
                aria-label="筛选世界书条目"
                value={entrySearch}
                onChange={(event) => setEntrySearch(event.target.value)}
              />
            ) : null}
            <div className="token-entry-rows">
              {filteredEntries.map((item, index) => {
                const entryForm = value.entries[item.entryKey] ?? EMPTY_ENTRY_TOKEN_ESTIMATE_FORM;
                const entryParsed = parseEntryTokenEstimateForm(entryForm);
                const override = entryParsed.value;
                let entryError = entryParsed.error;
                if (override && changedTokenPeakIsTooLow(override, previousEstimate?.entries?.[item.entryKey])) {
                  entryError = TOKEN_PEAK_BOUND_ERROR;
                } else if (
                  rejectedTotals &&
                  item.enabled &&
                  !override?.constant &&
                  override?.peak &&
                  override.peak.max < item.staticTokens
                ) {
                  const normal = NUM_FMT.format(item.staticTokens);
                  entryError = `常态自动估算为 ${normal}，手填最高上限为 ${NUM_FMT.format(override.peak.max)}。请调至 ${normal} 或以上，或清空最高占用。`;
                }
                const errorId = entryError ? `${idPrefix}-token-entry-error-${index}` : undefined;
                return (
                  <div key={item.entryKey} className={`token-entry-row${entryParsed.value ? " is-annotated" : ""}`}>
                    <div className="token-entry-row-head">
                      <strong title={item.name}>{item.name}</strong>
                      <span className="token-entry-row-tags">
                        <span className={`entry-tag ${item.enabled ? "is-on" : "is-off"}`}>
                          {item.enabled ? "默认开" : "默认关"}
                        </span>
                        {item.hasEjs ? <span className="entry-tag is-ejs">EJS</span> : null}
                        <span className="token-entry-static">
                          {item.isPureDynamic ? "纯动态" : `静态约 ${NUM_FMT.format(item.staticTokens)}`}
                        </span>
                      </span>
                    </div>
                    <div className="token-entry-row-inputs">
                      <div className="token-entry-metric">
                        <span>常态</span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "constantMin")}
                          type="text"
                          inputMode="numeric"
                          placeholder={String(item.staticTokens)}
                          aria-label={`${item.name} 常态下限或单值`}
                          aria-describedby={errorId}
                          disabled={disabled}
                          value={entryForm.constantMin}
                          onChange={(event) => updateEntryField(item.entryKey, "constantMin", event.target.value)}
                        />
                        <span className="token-estimate-sep" aria-hidden="true">
                          ~
                        </span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "constantMax")}
                          type="text"
                          inputMode="numeric"
                          placeholder="上限"
                          aria-label={`${item.name} 常态上限`}
                          aria-describedby={errorId}
                          disabled={disabled}
                          value={entryForm.constantMax}
                          onChange={(event) => updateEntryField(item.entryKey, "constantMax", event.target.value)}
                        />
                      </div>
                      <div className="token-entry-metric">
                        <span>最高</span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "peakMin")}
                          type="text"
                          inputMode="numeric"
                          placeholder={String(item.staticTokens)}
                          aria-label={`${item.name} 最高下限或单值`}
                          aria-describedby={errorId}
                          disabled={disabled}
                          value={entryForm.peakMin}
                          onChange={(event) => updateEntryField(item.entryKey, "peakMin", event.target.value)}
                        />
                        <span className="token-estimate-sep" aria-hidden="true">
                          ~
                        </span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "peakMax")}
                          type="text"
                          inputMode="numeric"
                          placeholder="上限"
                          aria-label={`${item.name} 最高上限`}
                          aria-describedby={errorId}
                          disabled={disabled}
                          value={entryForm.peakMax}
                          onChange={(event) => updateEntryField(item.entryKey, "peakMax", event.target.value)}
                        />
                      </div>
                    </div>
                    {entryError ? (
                      <span id={errorId} className="field-error">
                        {entryError}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </details>
      ) : (
        <div className="token-estimate-rows">
          <div className="token-estimate-row">
            <span className="token-estimate-row-label">常态占用</span>
            <div className="token-estimate-range-inputs">
              <Input
                ref={(node) => {
                  projectInputRefs.current.constantMin = node;
                }}
                id={`${idPrefix}-token-constant-min`}
                type="text"
                inputMode="numeric"
                placeholder="如 800"
                aria-label="常态占用下限或单值"
                disabled={disabled}
                value={value.constantMin}
                onChange={(event) => updateProjectField("constantMin", event.target.value)}
              />
              <span className="token-estimate-sep" aria-hidden="true">
                ~
              </span>
              <Input
                ref={(node) => {
                  projectInputRefs.current.constantMax = node;
                }}
                id={`${idPrefix}-token-constant-max`}
                type="text"
                inputMode="numeric"
                placeholder="上限（可留空）"
                aria-label="常态占用上限"
                disabled={disabled}
                value={value.constantMax}
                onChange={(event) => updateProjectField("constantMax", event.target.value)}
              />
            </div>
          </div>

          <div className="token-estimate-row">
            <span className="token-estimate-row-label">最高占用</span>
            <div className="token-estimate-range-inputs">
              <Input
                ref={(node) => {
                  projectInputRefs.current.peakMin = node;
                }}
                id={`${idPrefix}-token-peak-min`}
                type="text"
                inputMode="numeric"
                placeholder="如 2500"
                aria-label="最高占用下限或单值"
                disabled={disabled}
                value={value.peakMin}
                onChange={(event) => updateProjectField("peakMin", event.target.value)}
              />
              <span className="token-estimate-sep" aria-hidden="true">
                ~
              </span>
              <Input
                ref={(node) => {
                  projectInputRefs.current.peakMax = node;
                }}
                id={`${idPrefix}-token-peak-max`}
                type="text"
                inputMode="numeric"
                placeholder="上限（可留空）"
                aria-label="最高占用上限"
                disabled={disabled}
                value={value.peakMax}
                onChange={(event) => updateProjectField("peakMax", event.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {tokenError ? (
        <span tabIndex={-1} data-metadata-error="" className="field-error" role="alert">
          {rejectedTotals
            ? `合并后最高上限 ${NUM_FMT.format(rejectedTotals.peak.max)} 低于常态上限 ${NUM_FMT.format(rejectedTotals.constant.max)}。${entrySearch.trim() ? "清除筛选可检查全部条目。" : ""}`
            : tokenError}
        </span>
      ) : null}
    </div>
  );
}
