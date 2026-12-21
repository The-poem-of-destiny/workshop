import type { AuthorTokenEstimateContract, EntryAuthorTokenEstimateContract } from "@workshop/contracts";
import {
  changedTokenPeakIsTooLow,
  mergeWorldbookEntryTokenEstimates,
  TOKEN_PEAK_BOUND_ERROR,
  type WorldbookEntryTokenSummary,
  type WorldbookTokenEstimate,
} from "@workshop/domain";
import { clsx } from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge } from "../../../components/ui/badge";
import { FieldError, FieldHint } from "../../../components/ui/field";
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

export function SystemTokenEstimate({ estimate }: { estimate?: WorldbookTokenEstimate | null }) {
  if (!estimate) return null;
  const normal = estimate.constantTokens + estimate.conditionalTokens;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5 rounded-lg border border-border bg-surface-muted px-2.5 py-2 text-xs tabular-nums text-muted">
      <span>
        系统估算：常态约 <strong className="text-ink">{NUM_FMT.format(normal)}</strong> · 最高约{" "}
        <strong className="text-ink">{NUM_FMT.format(normal + estimate.disabledTokens)}</strong> Token
      </span>
      {estimate.hasEjs ? <span className="text-warning">不含动态脚本展开后的用量</span> : null}
    </div>
  );
}

export function TokenEstimateEditor({
  idPrefix,
  value,
  disabled,
  systemEstimate,
  previousEstimate,
  worldbookEntries,
  wholeTarget,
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
  wholeTarget?: HTMLDivElement | null;
  focusRequest?: { nonce: number; issue: TokenEstimateIssue } | null;
  onFocusHandled?: (nonce: number) => void;
  onChange: (next: AuthorTokenEstimateForm) => void;
}) {
  const [entrySearch, setEntrySearch] = useState("");
  const entries = worldbookEntries ?? [];
  const hasWorldbookEntries = entries.length > 0;
  const hasEntryValues = Object.values(value.entries).some((item) => !isEmptyEntryForm(item));
  const hasWholeEstimate = !hasEntryValues && !isEmptyEntryForm(value);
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

  const rejectedTotals =
    tokenError && hasEntryValues && merged && merged.peak.max < merged.constant.max ? merged : null;
  const annotatedCount = merged?.annotatedCount ?? 0;
  const [entriesOpen, setEntriesOpen] = useState(() => hasEntryValues);
  const hadAnnotated = useRef(annotatedCount > 0);
  useEffect(() => {
    if (hasEntryValues && (tokenError || (annotatedCount > 0 && !hadAnnotated.current))) setEntriesOpen(true);
    hadAnnotated.current = annotatedCount > 0;
  }, [tokenError, annotatedCount, hasEntryValues]);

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
    if (!hasEntryValues && issue.scope === "project") {
      const target = projectInputRefs.current[issue.field];
      if (target) {
        const details = target.closest("details");
        if (details) details.open = true;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.focus();
      }
    }
  }, [focusRequest, hasWorldbookEntries, hasEntryValues, entrySearch, entriesOpen, onFocusHandled]);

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

  const wholeFields = !hasEntryValues ? (
    <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
      {(
        [
          ["常态占用", "constantMin", "constantMax", "800"],
          ["最高占用", "peakMin", "peakMax", "2500"],
        ] as const
      ).map(([label, min, max, example]) => (
        <div key={min} className="flex flex-col gap-1.5">
          <span className="text-compact font-medium text-ink">{label}</span>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
            <Input
              ref={(node) => {
                projectInputRefs.current[min] = node;
              }}
              id={`${idPrefix}-token-${min === "constantMin" ? "constant" : "peak"}-min`}
              type="text"
              inputMode="numeric"
              placeholder={`如 ${example}`}
              aria-label={`${label}下限或单值`}
              disabled={disabled}
              value={value[min]}
              onChange={(event) => updateProjectField(min, event.target.value)}
            />
            <span className="text-sm text-dim" aria-hidden="true">
              ~
            </span>
            <Input
              ref={(node) => {
                projectInputRefs.current[max] = node;
              }}
              id={`${idPrefix}-token-${max === "constantMax" ? "constant" : "peak"}-max`}
              type="text"
              inputMode="numeric"
              placeholder="上限（可留空）"
              aria-label={`${label}上限`}
              disabled={disabled}
              value={value[max]}
              onChange={(event) => updateProjectField(max, event.target.value)}
            />
          </div>
        </div>
      ))}
      {wholeTarget ? (
        <div className="col-span-full">
          <FieldHint>两项都不填就用系统估算；只填左边可记录单值。</FieldHint>
          {tokenError ? <FieldError role="alert">{tokenError}</FieldError> : null}
        </div>
      ) : null}
      {hasWholeEstimate && hasWorldbookEntries && !wholeTarget ? (
        <div className="col-span-full">
          <FieldHint>要改为逐条微调，请先清空整包实测值。</FieldHint>
        </div>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {hasEntryValues ? (
        <FieldHint>已按条目标注，未填写的条目使用系统估算。清空条目标注后可填写整包实测值。</FieldHint>
      ) : (
        <FieldHint>
          {wholeTarget
            ? "整包实测值可在版本更新与文件填写。"
            : "整包实测值可填一个数字或范围。两项都不填就使用系统估算：常态计默认开启的条目，最高计全部条目。"}
        </FieldHint>
      )}
      {merged && hasEntryValues ? (
        <div className="token-estimate-system-ref flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border border-border bg-surface-muted px-2.5 py-2 text-xs tabular-nums text-muted">
          <span>
            项目级合并结果{tokenError ? "（未保存）" : ""}：常态{" "}
            <strong className="text-ink">{formatRange(merged.constant)}</strong>（开启 {merged.enabledCount} 条）· 最高{" "}
            <strong className="text-ink">{formatRange(merged.peak)}</strong>（全部 {merged.totalCount} 条）
          </span>
          {merged.annotatedCount > 0 ? <span className="text-warning">已手填 {merged.annotatedCount} 条</span> : null}
        </div>
      ) : (
        <SystemTokenEstimate estimate={systemEstimate} />
      )}

      {wholeTarget && wholeFields ? createPortal(wholeFields, wholeTarget) : wholeFields}

      {hasWorldbookEntries && !hasWholeEstimate ? (
        <details
          open={entriesOpen}
          onToggle={(event) => setEntriesOpen(event.currentTarget.open)}
          className="rounded-lg border border-border bg-surface-input"
        >
          <summary className="cursor-pointer select-none px-3.5 py-2.5 text-xs font-medium text-muted hover:text-ink">
            按单个世界书条目微调（共 {entries.length} 条
            {merged && merged.annotatedCount > 0 ? ` · 已手填 ${merged.annotatedCount} 条` : ""}）
          </summary>
          <div className="flex flex-col gap-2 border-t border-border p-3">
            {entries.length > 8 || entrySearch.length > 0 ? (
              <Input
                type="search"
                placeholder={`筛选世界书条目（共 ${entries.length} 条）…`}
                aria-label="筛选世界书条目"
                value={entrySearch}
                onChange={(event) => setEntrySearch(event.target.value)}
              />
            ) : null}
            <div className="flex max-h-90 flex-col gap-2 overflow-y-auto pr-1">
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
                  <div
                    key={item.entryKey}
                    className={clsx(
                      "flex flex-col gap-1.5 rounded-md border px-2.5 py-2",
                      entryParsed.value ? "border-accent-border bg-accent-soft/50" : "border-border bg-surface-muted",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="min-w-0 truncate text-compact text-ink" title={item.name}>
                        {item.name}
                      </strong>
                      <span className="inline-flex flex-none items-center gap-1.5">
                        <Badge tone={item.enabled ? "success" : "muted"} size="xs">
                          {item.enabled ? "默认开" : "默认关"}
                        </Badge>
                        {item.hasEjs ? (
                          <Badge tone="warning" size="xs">
                            EJS
                          </Badge>
                        ) : null}
                        <span className="text-xs tabular-nums text-muted">
                          {item.isPureDynamic ? "纯动态" : `静态约 ${NUM_FMT.format(item.staticTokens)}`}
                        </span>
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
                      <div className="flex items-center gap-1.5">
                        <span className="flex-none text-xs text-muted">常态</span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "constantMin")}
                          className="min-h-8 min-w-0 flex-1 px-2 py-1 text-xs"
                          type="text"
                          inputMode="numeric"
                          placeholder={String(item.staticTokens)}
                          aria-label={`${item.name} 常态下限或单值`}
                          aria-describedby={errorId}
                          disabled={disabled}
                          value={entryForm.constantMin}
                          onChange={(event) => updateEntryField(item.entryKey, "constantMin", event.target.value)}
                        />
                        <span className="text-sm text-dim" aria-hidden="true">
                          ~
                        </span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "constantMax")}
                          className="min-h-8 min-w-0 flex-1 px-2 py-1 text-xs"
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
                      <div className="flex items-center gap-1.5">
                        <span className="flex-none text-xs text-muted">最高</span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "peakMin")}
                          className="min-h-8 min-w-0 flex-1 px-2 py-1 text-xs"
                          type="text"
                          inputMode="numeric"
                          placeholder={String(item.staticTokens)}
                          aria-label={`${item.name} 最高下限或单值`}
                          aria-describedby={errorId}
                          disabled={disabled}
                          value={entryForm.peakMin}
                          onChange={(event) => updateEntryField(item.entryKey, "peakMin", event.target.value)}
                        />
                        <span className="text-sm text-dim" aria-hidden="true">
                          ~
                        </span>
                        <Input
                          ref={bindEntryRef(item.entryKey, "peakMax")}
                          className="min-h-8 min-w-0 flex-1 px-2 py-1 text-xs"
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
                    {entryError ? <FieldError id={errorId}>{entryError}</FieldError> : null}
                  </div>
                );
              })}
            </div>
          </div>
        </details>
      ) : null}

      {tokenError && (!wholeTarget || hasEntryValues) ? (
        <FieldError tabIndex={-1} data-metadata-error="" role="alert">
          {rejectedTotals
            ? `合并后最高上限 ${NUM_FMT.format(rejectedTotals.peak.max)} 低于常态上限 ${NUM_FMT.format(rejectedTotals.constant.max)}。${entrySearch.trim() ? "清除筛选可检查全部条目。" : ""}`
            : tokenError}
        </FieldError>
      ) : null}
    </div>
  );
}
