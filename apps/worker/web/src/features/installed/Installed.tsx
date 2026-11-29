import type { InstallInstance, InstallScan } from "@workshop/contracts";
import { BookOpen, RefreshCcw } from "lucide-react";
import { useState } from "react";
import type { ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";

export interface InstalledItem {
  instance: InstallInstance;
  project: ProjectSummary | null | undefined;
  failed: boolean;
}

function scanEntryKeys<T extends { location: string; reason: string; guidance?: string }>(entries: T[]) {
  const occurrences = new Map<string, number>();
  return entries.map((entry) => {
    const identity = JSON.stringify([entry.location, entry.reason, entry.guidance]);
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    return { entry, key: `${identity}:${occurrence}` };
  });
}

type InstalledRowProps = {
  item: InstalledItem;
  mutating: boolean;
  onRetry: () => void;
  onOpen: (item: InstalledItem) => void;
  onUpdate: (item: InstalledItem) => void;
  onUninstall: (item: InstalledItem) => void;
  onMigrate: (item: InstalledItem) => void;
};

function InstalledRow({ item, mutating, onRetry, onOpen, onUpdate, onUninstall, onMigrate }: InstalledRowProps) {
  const instance = item.instance;
  const removed = !item.failed && item.project === null;
  const update = Boolean(item.project?.publishedVersionId && item.project.publishedVersionId !== instance.version);
  const currentVersionText = item.project?.versionLabel ? `v${item.project.versionLabel}` : "当前线上版本";
  const installedVersionText =
    item.project?.publishedVersionId === instance.version ? currentVersionText : update ? "旧版本快照" : "本地记录版本";

  return (
    <li className="installed-item">
      <div className="installed-main">
        <h2 className="installed-title">{item.project?.title ?? (removed ? "项目已下架" : "未知工坊项目")}</h2>
        <p className="installed-meta">
          <span>世界书：{instance.location.worldbook ?? "无"}</span>
          <span>当前角色：{instance.location.character ?? "无"}</span>
          <span>
            规模：{instance.entryCount} 条世界书 / {instance.regexCount} 条正则
            {(instance.startCount ?? 0) > 0 ? ` / ${instance.startCount} 项开局设定` : ""}
          </span>
        </p>
        <p className="installed-meta">
          <span>已装状态：{installedVersionText}</span>
          {item.project?.publishedVersionId ? <span>线上最新：{currentVersionText}</span> : null}
        </p>
        <div className="installed-badges">
          <span className="installed-badge">{instance.source === "legacy" ? "旧版实例" : "标准实例"}</span>
          <span className={`installed-badge ${instance.state === "clean" ? "clean" : "local"}`}>
            {instance.state === "clean"
              ? "与安装内容一致"
              : instance.state === "localChanged"
                ? "本地条目已修改"
                : "需核对完整内容"}
          </span>
          {update ? <span className="installed-badge update">有新版本可更新</span> : null}
          {item.failed ? <span className="installed-badge warn">项目信息加载失败</span> : null}
        </div>
        <details className="installed-tech-details">
          <summary>查看版本与实例标识</summary>
          <p className="installed-meta">
            <span>实例：{instance.instanceId}</span>
            <span>安装快照：{instance.version}</span>
            {item.project?.publishedVersionId ? <span>最新快照：{item.project.publishedVersionId}</span> : null}
          </p>
        </details>
        {removed ? <p className="hint">项目已下架，无法获取更新。</p> : null}
        {item.failed ? <p className="hint">网络失败不代表下架；本地实例不受影响。</p> : null}
      </div>
      <div className="installed-actions">
        {item.failed ? (
          <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
            重试项目信息
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="secondary" disabled={!item.project} onClick={() => onOpen(item)}>
          项目详情
        </Button>
        {update ? (
          <Button type="button" size="sm" disabled={mutating || !item.project} onClick={() => onUpdate(item)}>
            预览更新
          </Button>
        ) : null}
        {instance.location.worldbook ? (
          <Button type="button" size="sm" variant="secondary" disabled={mutating} onClick={() => onMigrate(item)}>
            迁移世界书位置
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" disabled={mutating} onClick={() => onUninstall(item)}>
          预览卸载
        </Button>
      </div>
    </li>
  );
}

export function Installed({
  scan,
  items,
  installBlock,
  loading,
  scanning,
  converting,
  onConvertLegacy,
  mutating,
  error,
  onScan,
  onRetry,
  onOpen,
  onUpdate,
  onUninstall,
  onMigrate,
  onReinstall,
}: {
  scan: InstallScan | null;
  items: InstalledItem[];
  installBlock: string | null;
  loading: boolean;
  scanning: boolean;
  converting: boolean;
  onConvertLegacy: (worldbooks: string[]) => Promise<void>;
  mutating: boolean;
  error?: string | null;
  onScan: () => void;
  onRetry: () => void;
  onOpen: (item: InstalledItem) => void;
  onUpdate: (item: InstalledItem) => void;
  onUninstall: (item: InstalledItem) => void;
  onMigrate: (item: InstalledItem) => void;
  onReinstall?: () => void;
}) {
  const [onlyUpdates, setOnlyUpdates] = useState(false);
  const updateItems = items.filter((item) =>
    Boolean(item.project?.publishedVersionId && item.project.publishedVersionId !== item.instance.version),
  );
  const visibleItems = onlyUpdates ? updateItems : items;

  return (
    <section className="installed" aria-labelledby="installed-title">
      <header className="installed-head">
        <div>
          <h1 id="installed-title">已安装实例</h1>
          <p className="installed-sub">同一项目在每本世界书中最多安装一份；更新、迁移和卸载只针对你选择的实例。</p>
        </div>
        <div className="installed-head-actions">
          {items.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant={onlyUpdates ? "default" : "secondary"}
              onClick={() => setOnlyUpdates((prev) => !prev)}
            >
              仅看可更新（{updateItems.length}）
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={onScan} disabled={scanning || mutating}>
            <RefreshCcw aria-hidden="true" className={scanning ? "spin" : undefined} />
            {scanning ? "扫描中…" : "重新扫描"}
          </Button>
        </div>
      </header>
      {error || installBlock ? (
        <p role={error ? "alert" : "status"} className="install-warning">
          {error ?? installBlock}
        </p>
      ) : null}
      {scan ? (
        <section className="installed-scope" aria-label="扫描范围">
          <h2>当前扫描范围</h2>
          <p>
            世界书：{scan.scope.worldbooks.join("、") || "无"} · 当前角色：{scan.scope.character ?? "未选择角色"}
          </p>
          <p className="hint">转换旧格式前请先备份相关世界书。</p>
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(installBlock) || scanning || mutating || converting || scan.scope.worldbooks.length === 0}
            onClick={() => {
              const worldbooks = [...scan.scope.worldbooks];
              if (
                window.confirm(
                  `将转换以下世界书中可安全识别的工坊旧格式：\n${worldbooks.join("、")}\n\n有歧义或冲突的项目会跳过。此操作会写入世界书，请先备份。继续吗？`,
                )
              ) {
                void onConvertLegacy(worldbooks);
              }
            }}
          >
            {converting ? "转换中…" : "一键转换旧格式"}
          </Button>
          {scan.failures.length ? (
            <>
              <h3>读取异常项</h3>
              <ul>
                {scanEntryKeys(scan.failures).map(({ entry: failure, key }) => (
                  <li key={key}>
                    {failure.location}：{failure.reason}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {scan.ambiguous.length ? (
            <>
              <h3>待核对内容</h3>
              <ul>
                {scanEntryKeys(scan.ambiguous).map(({ entry: item, key }) => (
                  <li key={key}>
                    <strong>{item.location}</strong>：{item.reason}
                    <p>{item.guidance}</p>
                  </li>
                ))}
              </ul>
              <p className="hint">
                不支持手工认领。请先备份并检查疑似内容，避免重复条目。
                {installBlock ? null : "如需重新安装，请从项目详情选择明确的目标。"}
              </p>
              {onReinstall ? (
                <Button type="button" variant="secondary" onClick={onReinstall} disabled={mutating}>
                  {installBlock ? "浏览项目" : "浏览项目并重新安装"}
                </Button>
              ) : null}
            </>
          ) : null}
        </section>
      ) : !loading ? (
        <p className="installed-empty">尚无扫描记录，请点击右上角「重新扫描」。</p>
      ) : null}
      {loading ? (
        <p role="status">正在读取实例及项目信息…</p>
      ) : scan && visibleItems.length === 0 ? (
        <div className="installed-empty">
          <BookOpen aria-hidden="true" />
          <p>{onlyUpdates ? "当前没有待更新的已安装实例。" : "扫描范围内没有确定的安装实例。"}</p>
          <p className="hint">
            {onlyUpdates
              ? "切换「仅看可更新」即可查看全部已安装实例。"
              : installBlock
                ? "检查上方扫描范围、失败和疑似内容。"
                : "检查上方扫描范围、失败和疑似内容；可从项目详情新建安装。"}
          </p>
        </div>
      ) : (
        <ul className="installed-list">
          {visibleItems.map((item) => (
            <InstalledRow
              key={item.instance.instanceId}
              item={item}
              mutating={mutating || Boolean(installBlock)}
              onRetry={onRetry}
              onOpen={onOpen}
              onUpdate={onUpdate}
              onUninstall={onUninstall}
              onMigrate={onMigrate}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
