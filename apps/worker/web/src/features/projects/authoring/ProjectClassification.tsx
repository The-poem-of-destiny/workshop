import { PROJECT_TYPES, type ProjectType } from "@workshop/domain";
import { Select } from "../../../components/ui/select";

export function PrimaryClassificationField({
  idPrefix,
  compact = false,
  presentation = "select",
  projectType,
  includedTypes,
  disabled,
  invalid = false,
  ariaDescribedBy,
  className,
  onChange,
}: {
  idPrefix: string;
  compact?: boolean;
  presentation?: "select" | "chips";
  projectType: ProjectType | "";
  includedTypes: readonly ProjectType[];
  disabled: boolean;
  invalid?: boolean;
  ariaDescribedBy?: string;
  className?: string;
  onChange: (projectType: ProjectType | "", includedTypes: ProjectType[]) => void;
}) {
  const describedBy = [ariaDescribedBy, `${idPrefix}-classification-hint`].filter(Boolean).join(" ");
  const changePrimary = (primary: ProjectType) =>
    onChange(
      primary,
      includedTypes.filter((type) => type !== "系统核心" && type !== primary),
    );
  if (presentation === "chips") {
    return (
      <fieldset className="m-0 min-w-0 border-0 p-0" disabled={disabled}>
        <legend className="mb-2 text-compact font-medium text-ink">主要分类（必选）</legend>
        <div className="flex flex-wrap gap-2">
          {PROJECT_TYPES.map((type, index) => (
            <label key={type} className="relative cursor-pointer text-sm">
              <input
                type="radio"
                className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
                name={`${idPrefix}-project-type`}
                id={type === projectType || (!projectType && index === 0) ? `${idPrefix}-project-type` : undefined}
                checked={type === projectType}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                onChange={() => changePrimary(type)}
              />
              <span className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface-raised px-3 text-muted peer-checked:border-accent/60 peer-checked:bg-accent/12 peer-checked:text-accent-strong peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:opacity-50">
                {type}
              </span>
            </label>
          ))}
        </div>
        <p id={`${idPrefix}-classification-hint`} className="sr-only">
          请按作品核心定位选择一项主要分类，可额外勾选兼有的其他类型。
        </p>
      </fieldset>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={`${idPrefix}-project-type`}
        className={className ?? "flex flex-col gap-1.5 text-sm font-medium text-ink"}
      >
        <span>主要分类（必选）</span>
        <Select
          id={`${idPrefix}-project-type`}
          required
          value={projectType}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="rounded-[7px] border-white/[0.16] bg-[#12151c] aria-invalid:border-danger"
          onChange={(event) => {
            const primary = event.target.value as ProjectType;
            changePrimary(primary);
          }}
        >
          <option value="" disabled className="bg-surface text-muted">
            请选择主要分类
          </option>
          {PROJECT_TYPES.map((type) => (
            <option key={type} value={type} className="bg-surface text-ink">
              {type}
            </option>
          ))}
        </Select>
      </label>
      <p
        id={`${idPrefix}-classification-hint`}
        className={compact ? "sr-only" : "m-0 text-compact leading-[1.5] text-dim"}
      >
        请按作品核心定位选择一项主要分类，可额外勾选兼有的其他类型。
      </p>
    </div>
  );
}

export function ClassificationGuideDetails() {
  return (
    <details className="rounded-[6px] border border-border bg-surface-muted px-2.5 py-2 text-compact text-muted">
      <summary className="cursor-pointer font-medium text-ink">查看六大分类边界说明</summary>
      <ul className="mt-2 mb-0 grid gap-1.5 pl-[18px] leading-[1.5]">
        <li>
          <strong>系统核心</strong>：陪伴并主持整局游戏的「命定核心」主控作品。
        </li>
        <li>
          <strong>角色</strong>：具体个体人物（NPC、同伴、宿敌）的人设与个人剧情。
        </li>
        <li>
          <strong>世界与事件</strong>
          ：向世界加入客观存在的事物、职业与故事——地区/地下城、国家/势力/组织、种族、职业与超凡流派、魔物生态、神明宗教、物品装备、社会产业设定及各类事件（配套施法、制作或局部状态机制服务于该特定设定本身时仍归入世界与事件）。
        </li>
        <li>
          <strong>玩法机制</strong>
          ：改变整局游戏运转与判定的通用玩法子系统或全局机制规则（如抽卡系统、底层战斗/检定协议改版、通用生产/经营规则、全局时间/月历机制）。
        </li>
        <li>
          <strong>美化与优化</strong>
          ：不增加新世界观剧情、不改核心规则，仅做视听美化、辅助面板/工具脚本或提示词纠偏补丁。
        </li>
        <li>
          <strong>开局设定</strong>：由角色卡「自定义开局」导出的结构化开局包。
        </li>
      </ul>
    </details>
  );
}

export function IncludedTypesField({
  compact = false,
  chips = false,
  projectType,
  includedTypes,
  disabled,
  onChange,
}: {
  compact?: boolean;
  chips?: boolean;
  projectType: ProjectType | "";
  includedTypes: readonly ProjectType[];
  disabled: boolean;
  onChange: (projectType: ProjectType | "", includedTypes: ProjectType[]) => void;
}) {
  const availableTypes = PROJECT_TYPES.filter((type) => type !== "系统核心" && type !== projectType);
  if (chips) {
    return (
      <fieldset className="m-0 min-w-0 border-0 p-0" disabled={disabled || !projectType}>
        <legend className="mb-2 text-xs text-muted">包含的其他类型（可选）</legend>
        <div className="flex flex-wrap gap-1.5">
          {availableTypes.map((type) => (
            <label key={type} className="relative cursor-pointer text-xs">
              <input
                type="checkbox"
                className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
                checked={includedTypes.includes(type)}
                onChange={(event) =>
                  onChange(
                    projectType,
                    event.target.checked ? [...includedTypes, type] : includedTypes.filter((value) => value !== type),
                  )
                }
              />
              <span className="inline-flex min-h-7 items-center rounded-md border border-border bg-surface-raised px-2 text-muted peer-checked:border-accent/60 peer-checked:bg-accent/12 peer-checked:text-accent-strong peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:opacity-50">
                {type}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  const otherTypes = (
    <fieldset className="m-0 min-w-0 rounded-[6px] border border-border p-2.5" disabled={disabled || !projectType}>
      <legend className="px-1 text-compact text-muted">包含的其他类型（可选）</legend>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {availableTypes.map((type) => (
          <label key={type} className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-sm text-ink">
            <input
              type="checkbox"
              className="m-0 size-4 accent-accent"
              checked={includedTypes.includes(type)}
              onChange={(event) =>
                onChange(
                  projectType,
                  event.target.checked ? [...includedTypes, type] : includedTypes.filter((value) => value !== type),
                )
              }
            />
            {type}
          </label>
        ))}
      </div>
    </fieldset>
  );
  return compact ? (
    <details className="create-included">
      <summary>包含的其他类型{includedTypes.length > 0 ? `（已选 ${includedTypes.length}）` : "（可选）"}</summary>
      {otherTypes}
    </details>
  ) : (
    otherTypes
  );
}
