import { PROJECT_TYPES, type ProjectType } from "@workshop/domain";
import { FieldHint } from "../../../components/ui/field";
import { Select } from "../../../components/ui/select";

export function PrimaryClassificationField({
  idPrefix,
  compact = false,
  projectType,
  includedTypes,
  disabled,
  className,
  onChange,
}: {
  idPrefix: string;
  compact?: boolean;
  projectType: ProjectType | "";
  includedTypes: readonly ProjectType[];
  disabled: boolean;
  className?: string;
  onChange: (projectType: ProjectType | "", includedTypes: ProjectType[]) => void;
}) {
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
          aria-describedby={`${idPrefix}-classification-hint`}
          className="rounded-md border-white/[0.16] bg-[#12151c]"
          onChange={(event) => {
            const primary = event.target.value as ProjectType;
            onChange(
              primary,
              includedTypes.filter((type) => type !== "系统核心" && type !== primary),
            );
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
      <FieldHint id={`${idPrefix}-classification-hint`} className={compact ? "sr-only" : undefined}>
        请按作品核心定位选择一项主要分类，可额外勾选兼有的其他类型。
      </FieldHint>
    </div>
  );
}

export function ClassificationGuideDetails() {
  return (
    <details className="rounded-md border border-border bg-surface-muted px-2.5 py-2 text-compact text-muted">
      <summary className="cursor-pointer font-medium text-ink">查看六大分类边界说明</summary>
      <ul className="mb-0 mt-2 grid gap-1 pl-4.5 leading-normal">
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
  projectType,
  includedTypes,
  disabled,
  onChange,
}: {
  compact?: boolean;
  projectType: ProjectType | "";
  includedTypes: readonly ProjectType[];
  disabled: boolean;
  onChange: (projectType: ProjectType | "", includedTypes: ProjectType[]) => void;
}) {
  const availableTypes = PROJECT_TYPES.filter((type) => type !== "系统核心" && type !== projectType);
  const otherTypes = (
    <fieldset className="m-0 min-w-0 rounded-md border border-border p-2.5" disabled={disabled || !projectType}>
      <legend className="px-1 text-compact text-muted">包含的其他类型（可选）</legend>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {availableTypes.map((type) => (
          <label key={type} className="inline-flex min-h-8 cursor-pointer flex-row items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="m-0 size-4 accent-[var(--accent)]"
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
    <details>
      <summary className="cursor-pointer text-compact text-muted">
        包含的其他类型{includedTypes.length > 0 ? `（已选 ${includedTypes.length}）` : "（可选）"}
      </summary>
      {otherTypes}
    </details>
  ) : (
    otherTypes
  );
}

export function ProjectClassification({
  idPrefix,
  compact = false,
  projectType,
  includedTypes,
  disabled,
  onChange,
}: {
  idPrefix: string;
  compact?: boolean;
  projectType: ProjectType | "";
  includedTypes: readonly ProjectType[];
  disabled: boolean;
  onChange: (projectType: ProjectType | "", includedTypes: ProjectType[]) => void;
}) {
  return (
    <div className="mt-3 grid gap-2">
      <PrimaryClassificationField
        idPrefix={idPrefix}
        compact={compact}
        projectType={projectType}
        includedTypes={includedTypes}
        disabled={disabled}
        onChange={onChange}
      />
      <ClassificationGuideDetails />
      <IncludedTypesField
        compact={compact}
        projectType={projectType}
        includedTypes={includedTypes}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
