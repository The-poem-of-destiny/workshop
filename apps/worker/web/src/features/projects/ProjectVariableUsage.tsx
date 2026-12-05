import type { VariableUsageContract } from "@workshop/contracts";
import { groupVariableUsage, isWideScopeVariableWrite, type VariableScope, variableEntryKey } from "@workshop/domain";

const SCOPE_BADGE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态变量",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};

export function ProjectVariableUsage({ value }: { value: VariableUsageContract | null | undefined }) {
  if (!value || value.entries.length === 0) return null;
  const groups = groupVariableUsage(value.entries);
  const writeCount = value.entries.filter((entry) => entry.access === "write").length;
  const readCount = value.entries.length - writeCount;

  return (
    <section className="detail-section detail-variables">
      <div className="variable-usage-detail-head">
        <h3>变量使用声明</h3>
        <div className="variable-usage-summary-pills">
          <span className="variable-badge">{groups.length} 组路径</span>
          {writeCount > 0 ? <span className="variable-badge variable-badge-write">{writeCount} 项会修改</span> : null}
          {readCount > 0 ? <span className="variable-badge variable-badge-read">{readCount} 项只读</span> : null}
        </div>
      </div>
      <p className="muted">展示本作品在运行过程中会读取或修改的变量路径，方便玩家判断是否会影响现有存档状态。</p>
      <div className="variable-usage-groups">
        {groups.map((group) => (
          <div key={group.id} className="variable-usage-group">
            <div className="variable-usage-group-header">
              <strong>{group.label}</strong>
              <span className="variable-badge variable-badge-scope">{SCOPE_BADGE_LABELS[group.scope]}</span>
              {group.kind === "custom" ? <span className="variable-badge variable-badge-custom">扩展新增</span> : null}
              {group.hasWrite ? (
                <span className="variable-badge variable-badge-write">含修改</span>
              ) : (
                <span className="variable-badge variable-badge-read">仅读取</span>
              )}
            </div>
            <ul className="variable-usage-detail-list">
              {group.entries.map((entry) => {
                const risk = isWideScopeVariableWrite(entry);
                return (
                  <li key={variableEntryKey(entry)} className="variable-usage-detail-item">
                    <span
                      className={
                        entry.access === "write"
                          ? "variable-badge variable-badge-write"
                          : "variable-badge variable-badge-read"
                      }
                    >
                      {entry.access === "write" ? "会修改" : "只读"}
                    </span>
                    <code className="variable-usage-path">{entry.path === "*" ? "全部游戏状态（*）" : entry.path}</code>
                    {risk === "root" ? (
                      <span className="variable-badge variable-badge-risk">整树写入</span>
                    ) : risk === "core_domain" ? (
                      <span className="variable-badge variable-badge-risk">核心域宽范围写入</span>
                    ) : null}
                    {entry.note ? <span className="detail-suggest-reason">{entry.note}</span> : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
