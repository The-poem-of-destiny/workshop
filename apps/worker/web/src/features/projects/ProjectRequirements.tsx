import type { Requirements } from "@workshop/contracts";
import { WORKSHOP_LIMITS } from "@workshop/domain";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { keyedItems } from "../../lib/keyedItems";
import { Markdown } from "../../lib/markdown";
import { DETAIL_SECTION_CLASS } from "./detailStyles";

type Target = Requirements["dependencies"][number];
type Recommended = NonNullable<Requirements["recommended"]>[number];

/** Collected hard/soft targets, so the whole list resolves in one batch call. */
function projectTargetIds(value: Requirements): string[] {
  const ids = [
    ...value.dependencies,
    ...value.conflicts.map((item) => item.target),
    ...(value.recommended ?? []).map((item) => item.target),
  ]
    .filter((target): target is Extract<Target, { kind: "project" }> => target.kind === "project")
    .map((target) => target.projectId);
  // The batch endpoint caps the batch size; excess targets keep their raw ID.
  return [...new Set(ids)].slice(0, WORKSHOP_LIMITS.projectBatchMaxIds);
}

function useProjectTitles(value: Requirements): Record<string, string> {
  const [titles, setTitles] = useState<Record<string, string>>({});
  const signature = projectTargetIds(value).join(",");
  useEffect(() => {
    if (signature === "") return;
    let active = true;
    const requested = signature.split(",");
    api
      .projectsByIds(requested)
      .then((batch) => {
        if (!active) return;
        setTitles(Object.fromEntries(batch.items.map((item) => [item.id, item.title])));
      })
      // Missing or hidden projects keep the plain ID; a suggestion must not
      // turn into a page-level error.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [signature]);
  return titles;
}

export function ProjectRequirements({ value }: { value: Requirements }) {
  const titles = useProjectTitles(value);
  const recommended = value.recommended ?? [];
  const hasHard = Boolean(value.notes.trim()) || value.dependencies.length > 0 || value.conflicts.length > 0;
  if (!hasHard && recommended.length === 0) return null;
  const targetLabel = (target: Target): string => {
    switch (target.kind) {
      case "project": {
        const title = titles[target.projectId];
        const name = title ? `《${title}》` : `站内项目 ${target.projectId}`;
        return target.versionConstraint ? `${name}（版本声明：${target.versionConstraint}）` : name;
      }
      case "original-entry": {
        const entryKindLabel = target.entryKind === "worldbook" ? "世界书" : "正则";
        const name = target.name?.trim();
        const key = target.key.trim();
        const label = name && name !== key ? `${name} · ${key}` : name || key;
        return `${entryKindLabel}原版条目 ${label}`;
      }
      case "external":
        return target.text;
    }
  };
  return (
    <>
      {recommended.length > 0 ? (
        <section className={`${DETAIL_SECTION_CLASS} border-sky-400/30 bg-sky-950/25`}>
          <h3 className="m-0 text-base font-semibold text-ink">推荐搭配</h3>
          <ul className="m-0 grid list-none gap-1.5 p-0 text-compact leading-relaxed">
            {keyedItems(recommended).map(({ item, key }: { item: Recommended; key: string }) => (
              <li key={key} className="grid gap-0.5">
                <span>{targetLabel(item.target)}</span>
                {item.note ? <span className="text-xs text-muted">{item.note}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {hasHard ? (
        <section className={`${DETAIL_SECTION_CLASS} border-warning/30 bg-warning/10`}>
          <h3 className="m-0 text-base font-semibold text-ink">安装前置与冲突说明</h3>
          {value.notes.trim() ? <Markdown text={value.notes} /> : null}
          {value.dependencies.length ? (
            <>
              <h4 className="m-0 text-sm font-semibold text-ink">前置依赖</h4>
              <ul className="m-0 list-disc pl-[1.4em] text-sm leading-relaxed text-ink">
                {keyedItems(value.dependencies).map(({ item: target, key }) => (
                  <li key={key}>{targetLabel(target)}</li>
                ))}
              </ul>
            </>
          ) : null}
          {value.conflicts.length ? (
            <>
              <h4 className="m-0 text-sm font-semibold text-ink">冲突与覆盖</h4>
              <ul className="m-0 list-disc pl-[1.4em] text-sm leading-relaxed text-ink">
                {keyedItems(value.conflicts).map(({ item, key }) => (
                  <li key={key}>
                    {item.mode === "override" ? "覆盖：" : "冲突："}
                    {targetLabel(item.target)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
