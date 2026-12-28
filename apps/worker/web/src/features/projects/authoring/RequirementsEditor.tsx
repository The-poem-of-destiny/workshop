import type { Requirements } from "@workshop/contracts";
import { type ReactNode, useId, useRef } from "react";
import { Button } from "../../../components/ui/button";
import { FieldError, FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { Textarea } from "../../../components/ui/textarea";
import { newId } from "../../../lib/newId";
import { missingTargetHint, type RequirementIssue } from "../projectMetadata";
import { ProjectTargetPicker } from "./ProjectTargetPicker";

const REQUIREMENT_BOX_CLASS =
  "requirement-item-box m-0 grid gap-2.5 rounded-lg border border-border bg-surface-muted px-3.5 py-3";
const REQUIREMENT_ADD_BTN_CLASS =
  "inline-flex h-9 w-fit items-center justify-center justify-self-start rounded-md border border-border-strong bg-surface-raised px-3.5 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-45";

const REQUIREMENT_GROUP_LABELS = { dependencies: "依赖", conflicts: "冲突", recommended: "推荐" } as const;

export function focusRequirementField(container: HTMLElement | null, issue: RequirementIssue): void {
  if (!container) return;
  const box = container.querySelector<HTMLFieldSetElement>(
    `fieldset[data-requirement="${issue.group}-${issue.index}"]`,
  );
  const input = box?.querySelector<HTMLElement>("textarea, input:not([type='hidden'])") ?? box;
  if (input) {
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus();
  }
}

type Target = Requirements["dependencies"][number];

function TargetEditor({
  value,
  disabled,
  onChange,
}: {
  value: Target;
  disabled: boolean;
  onChange: (value: Target) => void;
}) {
  const controlId = useId();
  const missing = missingTargetHint(value);
  const errorId = missing ? `${controlId}-error` : undefined;
  return (
    <>
      <label htmlFor={`${controlId}-kind`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
        <span>声明对象</span>
        <Select
          id={`${controlId}-kind`}
          disabled={disabled}
          value={value.kind}
          onChange={(event) => {
            const kind = event.target.value;
            onChange(
              kind === "project"
                ? { kind, projectId: "" }
                : kind === "original-entry"
                  ? { kind, entryKind: "worldbook", key: "" }
                  : { kind: "external", text: "" },
            );
          }}
        >
          <option value="project" className="bg-surface text-ink">
            站内作品
          </option>
          <option value="original-entry" className="bg-surface text-ink">
            原卡条目
          </option>
          <option value="external" className="bg-surface text-ink">
            外部内容／文字说明
          </option>
        </Select>
      </label>
      {value.kind === "project" ? (
        <>
          <ProjectTargetPicker
            idPrefix={controlId}
            errorId={errorId}
            projectId={value.projectId}
            disabled={disabled}
            onSelect={(projectId) => onChange({ ...value, projectId })}
          />
          <label htmlFor={`${controlId}-constraint`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
            <span>适用版本说明（选填）</span>
            <Input
              id={`${controlId}-constraint`}
              disabled={disabled}
              placeholder="例如：需 v1.2 及以上版本"
              value={value.versionConstraint ?? ""}
              maxLength={200}
              onChange={(event) => onChange({ ...value, versionConstraint: event.target.value })}
            />
          </label>
        </>
      ) : value.kind === "original-entry" ? (
        <div className="grid grid-cols-2 items-start gap-x-4 gap-y-3 max-sm:grid-cols-1">
          <label htmlFor={`${controlId}-entry-kind`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
            <span>条目类型</span>
            <Select
              id={`${controlId}-entry-kind`}
              disabled={disabled}
              value={value.entryKind}
              onChange={(event) =>
                onChange({ ...value, entryKind: event.target.value === "regex" ? "regex" : "worldbook" })
              }
            >
              <option value="worldbook" className="bg-surface text-ink">
                世界书条目
              </option>
              <option value="regex" className="bg-surface text-ink">
                正则脚本
              </option>
            </Select>
          </label>
          <label htmlFor={`${controlId}-key`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
            <span>原卡条目标题</span>
            <Input
              id={`${controlId}-key`}
              aria-invalid={Boolean(missing)}
              aria-describedby={errorId}
              disabled={disabled}
              placeholder="填写与世界书或正则完全一致的条目标题，例如：角色设定"
              value={value.key || value.name || ""}
              maxLength={1000}
              onChange={(event) => onChange({ ...value, key: event.target.value, name: undefined })}
            />
          </label>
        </div>
      ) : (
        <label htmlFor={`${controlId}-text`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
          <span>对象说明</span>
          <Textarea
            id={`${controlId}-text`}
            aria-invalid={Boolean(missing)}
            aria-describedby={errorId}
            disabled={disabled}
            placeholder="例如：需要搭配某款美化主题或特定前置设定"
            value={value.text}
            maxLength={2000}
            onChange={(event) => onChange({ ...value, text: event.target.value })}
          />
        </label>
      )}
      {missing ? <FieldError id={errorId}>{missing}，或移除此条。</FieldError> : null}
    </>
  );
}

export function RequirementsEditor({
  value,
  disabled,
  onChange,
}: {
  value: Requirements;
  disabled: boolean;
  onChange: (value: Requirements) => void;
}) {
  const notesId = useId();
  const recommended = value.recommended ?? [];
  const keys = useRef<{ dependencies: string[]; conflicts: string[]; recommended: string[] }>({
    dependencies: [],
    conflicts: [],
    recommended: [],
  });
  function renderRows<T>(
    group: keyof typeof REQUIREMENT_GROUP_LABELS,
    title: string,
    items: readonly T[],
    initial: NoInfer<T>,
    change: (next: T[]) => void,
    render: (item: T, replace: (item: T) => void, key: string) => ReactNode,
  ) {
    const label = REQUIREMENT_GROUP_LABELS[group];
    const rowKeys = keys.current[group];
    while (rowKeys.length < items.length) rowKeys.push(newId());
    return (
      <div className="grid gap-2">
        <h4 className="m-0 text-sm font-semibold text-ink">{title}</h4>
        {items.map((item, index) => (
          <fieldset key={rowKeys[index]} data-requirement={`${group}-${index}`} className={REQUIREMENT_BOX_CLASS}>
            <legend className="px-1 text-xs font-medium text-muted">
              {label} {index + 1}
            </legend>
            {render(item, (next) => change(items.map((entry, at) => (at === index ? next : entry))), rowKeys[index]!)}
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="justify-self-end"
              onClick={() => {
                rowKeys.splice(index, 1);
                change(items.filter((_, at) => at !== index));
              }}
            >
              移除{label}
            </Button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={disabled || items.length >= (group === "recommended" ? 50 : 100)}
          onClick={() => change([...items, initial])}
          className={REQUIREMENT_ADD_BTN_CLASS}
        >
          + 添加{group === "conflicts" ? "冲突或覆盖" : title}
        </button>
      </div>
    );
  }

  return (
    <fieldset className="m-0 grid gap-3 border-0 p-0" disabled={disabled}>
      <legend className="sr-only">前置依赖与冲突说明</legend>
      <FieldHint>
        声明原卡世界书或正则的冲突/覆盖条目时，填写与原卡完全一致的条目标题，玩家安装时将自动提示并帮忙关闭；其余说明展示在作品详情页，不阻止安装。
      </FieldHint>
      <label htmlFor={notesId} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
        <span>安装注意事项（选填）</span>
        <Textarea
          id={notesId}
          value={value.notes}
          maxLength={2000}
          placeholder="补充前置说明、加载顺序或兼容提醒…"
          onChange={(event) => onChange({ ...value, notes: event.target.value })}
        />
      </label>
      {renderRows(
        "dependencies",
        "前置依赖",
        value.dependencies,
        { kind: "external", text: "" },
        (dependencies) => onChange({ ...value, dependencies }),
        (target, replace) => (
          <TargetEditor value={target} disabled={disabled} onChange={replace} />
        ),
      )}
      {renderRows(
        "conflicts",
        "冲突与覆盖",
        value.conflicts,
        { mode: "conflict", target: { kind: "external", text: "" } },
        (conflicts) => onChange({ ...value, conflicts }),
        (item, replace, key) => (
          <>
            <label htmlFor={`conflict-mode-${key}`} className="flex flex-col gap-1.5 text-xs font-medium text-muted">
              <span>方式</span>
              <Select
                id={`conflict-mode-${key}`}
                value={item.mode}
                onChange={(event) =>
                  replace({ ...item, mode: event.target.value === "override" ? "override" : "conflict" })
                }
              >
                <option value="conflict" className="bg-surface text-ink">
                  存在冲突，不宜同时开启
                </option>
                <option value="override" className="bg-surface text-ink">
                  替代覆盖目标条目
                </option>
              </Select>
            </label>
            <TargetEditor value={item.target} disabled={disabled} onChange={(target) => replace({ ...item, target })} />
          </>
        ),
      )}
      {renderRows(
        "recommended",
        "推荐搭配",
        recommended,
        { target: { kind: "external", text: "" } },
        (recommended) => onChange({ ...value, recommended }),
        (item, replace, key) => (
          <>
            <TargetEditor value={item.target} disabled={disabled} onChange={(target) => replace({ ...item, target })} />
            <label
              htmlFor={`recommendation-note-${key}`}
              className="flex flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>推荐理由 / 搭配效果（选填）</span>
              <Input
                id={`recommendation-note-${key}`}
                disabled={disabled}
                placeholder="例如：一起开启可获得更完整的界面或剧情联动"
                value={item.note ?? ""}
                maxLength={300}
                onChange={(event) => replace({ ...item, note: event.target.value || undefined })}
              />
            </label>
          </>
        ),
      )}
    </fieldset>
  );
}
