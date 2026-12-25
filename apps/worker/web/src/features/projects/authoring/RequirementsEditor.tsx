import type { Requirements } from "@workshop/contracts";
import { useId, useRef } from "react";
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
  const expectedLegend = `${REQUIREMENT_GROUP_LABELS[issue.group]} ${issue.index + 1}`;
  const box = [...container.querySelectorAll<HTMLFieldSetElement>("fieldset.requirement-item-box")].find(
    (fieldset) => fieldset.querySelector("legend")?.textContent?.trim() === expectedLegend,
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
  for (const kind of ["dependencies", "conflicts"] as const) {
    while (keys.current[kind].length < value[kind].length) keys.current[kind].push(newId());
  }
  while (keys.current.recommended.length < recommended.length) keys.current.recommended.push(newId());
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
      <div className="grid gap-2">
        <h4 className="m-0 text-sm font-semibold text-ink">前置依赖</h4>
        {value.dependencies.map((target, index) => (
          <fieldset key={keys.current.dependencies[index]} className={REQUIREMENT_BOX_CLASS}>
            <legend className="px-1 text-xs font-medium text-muted">依赖 {index + 1}</legend>
            <TargetEditor
              value={target}
              disabled={disabled}
              onChange={(next) =>
                onChange({ ...value, dependencies: value.dependencies.map((item, at) => (at === index ? next : item)) })
              }
            />
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="justify-self-end"
              onClick={() => {
                keys.current.dependencies.splice(index, 1);
                onChange({ ...value, dependencies: value.dependencies.filter((_, at) => at !== index) });
              }}
            >
              移除依赖
            </Button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={disabled || value.dependencies.length >= 100}
          onClick={() => onChange({ ...value, dependencies: [...value.dependencies, { kind: "external", text: "" }] })}
          className={REQUIREMENT_ADD_BTN_CLASS}
        >
          + 添加前置依赖
        </button>
      </div>

      <div className="grid gap-2">
        <h4 className="m-0 text-sm font-semibold text-ink">冲突与覆盖</h4>
        {value.conflicts.map((item, index) => (
          <fieldset key={keys.current.conflicts[index]} className={REQUIREMENT_BOX_CLASS}>
            <legend className="px-1 text-xs font-medium text-muted">冲突 {index + 1}</legend>
            <label
              htmlFor={`conflict-mode-${keys.current.conflicts[index]}`}
              className="flex flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>方式</span>
              <Select
                id={`conflict-mode-${keys.current.conflicts[index]}`}
                value={item.mode}
                onChange={(event) =>
                  onChange({
                    ...value,
                    conflicts: value.conflicts.map((entry, at) =>
                      at === index
                        ? { ...entry, mode: event.target.value === "override" ? "override" : "conflict" }
                        : entry,
                    ),
                  })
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
            <TargetEditor
              value={item.target}
              disabled={disabled}
              onChange={(target) =>
                onChange({
                  ...value,
                  conflicts: value.conflicts.map((entry, at) => (at === index ? { ...entry, target } : entry)),
                })
              }
            />
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="justify-self-end"
              onClick={() => {
                keys.current.conflicts.splice(index, 1);
                onChange({ ...value, conflicts: value.conflicts.filter((_, at) => at !== index) });
              }}
            >
              移除冲突
            </Button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={disabled || value.conflicts.length >= 100}
          onClick={() =>
            onChange({
              ...value,
              conflicts: [...value.conflicts, { mode: "conflict", target: { kind: "external", text: "" } }],
            })
          }
          className={REQUIREMENT_ADD_BTN_CLASS}
        >
          + 添加冲突或覆盖
        </button>
      </div>

      <div className="grid gap-2">
        <h4 className="m-0 text-sm font-semibold text-ink">推荐搭配</h4>
        {recommended.map((item, index) => (
          <fieldset key={keys.current.recommended[index]} className={REQUIREMENT_BOX_CLASS}>
            <legend className="px-1 text-xs font-medium text-muted">推荐 {index + 1}</legend>
            <TargetEditor
              value={item.target}
              disabled={disabled}
              onChange={(target) =>
                onChange({
                  ...value,
                  recommended: recommended.map((entry, at) => (at === index ? { ...entry, target } : entry)),
                })
              }
            />
            <label
              htmlFor={`recommendation-note-${keys.current.recommended[index]}`}
              className="flex flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>推荐理由 / 搭配效果（选填）</span>
              <Input
                id={`recommendation-note-${keys.current.recommended[index]}`}
                disabled={disabled}
                placeholder="例如：一起开启可获得更完整的界面或剧情联动"
                value={item.note ?? ""}
                maxLength={300}
                onChange={(event) =>
                  onChange({
                    ...value,
                    recommended: recommended.map((entry, at) =>
                      at === index ? { ...entry, note: event.target.value || undefined } : entry,
                    ),
                  })
                }
              />
            </label>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="justify-self-end"
              onClick={() => {
                keys.current.recommended.splice(index, 1);
                onChange({ ...value, recommended: recommended.filter((_, at) => at !== index) });
              }}
            >
              移除推荐
            </Button>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={disabled || recommended.length >= 50}
          onClick={() =>
            onChange({
              ...value,
              recommended: [...recommended, { target: { kind: "external", text: "" } }],
            })
          }
          className={REQUIREMENT_ADD_BTN_CLASS}
        >
          + 添加推荐搭配
        </button>
      </div>
    </fieldset>
  );
}
