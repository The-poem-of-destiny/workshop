import { Trigger as DialogTrigger } from "@radix-ui/react-dialog";
import type { ManualAssociation, ManualCandidatePage, ManualContentScope } from "@workshop/contracts";
import { createContext, type ReactNode, useContext, useState } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { type InstallBridge, MANUAL_ASSOCIATION_PROTOCOL } from "../../lib/install-bridge";
import type { HostContext } from "./hostConnectionStatus";

type Project = { id: string; title: string };
type Connection = { bridge: InstallBridge; context: HostContext };
type Mode = { project: Project; scope?: ManualContentScope };
const enabled = import.meta.env.VITE_WORKSHOP_MANUAL_ASSOCIATION === "1";
const scopeName = (scope: ManualContentScope) =>
  scope.kind === "worldbook" ? `世界书：${scope.name}` : "当前角色卡正则";
const safeError = (reason: unknown) =>
  reason instanceof Error ? reason.message : "当前操作未完成，请重新查找后重试。";
const fieldClass = "min-h-10 w-full min-w-0 rounded-md border border-border bg-panel px-2.5 text-sm text-ink";
const pageSize = 40;
const maxSelection = 200;

function canUseManualContent(bridge: InstallBridge | null, context: HostContext | null): boolean {
  return (
    enabled &&
    Boolean(bridge && context?.connected && context.manualAssociationProtocol === MANUAL_ASSOCIATION_PROTOCOL)
  );
}

function Editor({
  bridge,
  context,
  mode,
  onSave,
}: Connection & { mode: Mode; onSave: (link: ManualAssociation) => void }) {
  const books = context.worldbooks?.available ?? [];
  const scopes: ManualContentScope[] = [
    ...books.map((name): ManualContentScope => ({ kind: "worldbook", name })),
    ...(context.characterAvatar ? [{ kind: "regex" as const, name: context.characterAvatar }] : []),
  ];
  const [scopeValue, setScopeValue] = useState(() => JSON.stringify(mode.scope ?? null));
  const scope = scopes.find((option) => JSON.stringify(option) === scopeValue);
  const [page, setPage] = useState<ManualCandidatePage | null>(null);
  const [tokens, setTokens] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  async function find() {
    if (!scope || working) return;
    setWorking(true);
    setError("");
    setPage(null);
    setTokens([]);
    setQuery("");
    setAppliedQuery("");
    try {
      const result = await bridge.findManual({ projectId: mode.project.id, title: mode.project.title, scope });
      setPage(result);
      setTokens(result.selectedTokens);
    } catch (reason) {
      setError(safeError(reason));
    } finally {
      setWorking(false);
    }
  }

  async function goto(offset: number, search: string) {
    if (!page || working) return;
    setWorking(true);
    setError("");
    try {
      setPage(await bridge.findManual({ scanId: page.scanId, query: search, offset }));
      setAppliedQuery(search);
    } catch (reason) {
      setError(safeError(reason));
      setPage(null);
      setTokens([]);
    } finally {
      setWorking(false);
    }
  }

  async function associate() {
    if (!page || !tokens.length || working) return;
    setWorking(true);
    setError("");
    try {
      const result = await bridge.associateManual(page.scanId, tokens);
      onSave(result.association);
    } catch (reason) {
      setError(safeError(reason));
      // The write may have been saved but its reply lost. Never re-submit an old scan.
      setPage(null);
      setTokens([]);
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="grid gap-3">
      <p className="m-0 text-sm text-muted">{mode.project.title} · 只记住你选中的条目，不改写世界书或角色卡。</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void find();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="grid min-w-48 flex-1 gap-1 text-sm text-ink">
          <span>本地位置</span>
          <select
            aria-label="本地位置"
            className={fieldClass}
            value={scope ? scopeValue : "null"}
            disabled={working}
            onChange={(event) => {
              setScopeValue(event.currentTarget.value);
              setPage(null);
              setTokens([]);
              setError("");
            }}
          >
            <option value="null">选择一本世界书或当前角色的正则</option>
            {scopes.map((option) => (
              <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
                {scopeName(option)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="secondary" disabled={working || !scope}>
          {page ? "重新查找" : "查找本地条目"}
        </Button>
      </form>
      {scope?.kind === "regex" ? (
        <p className="m-0 text-xs text-muted">
          仅列出当前角色卡的正则，不查全局或预设。只读核对各世界书的旧安装记录，排除已归属的规则。
        </p>
      ) : null}
      {error ? (
        <p className="m-0 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {page ? (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void goto(0, query);
            }}
            className="flex items-end gap-2"
          >
            <label className="grid min-w-0 flex-1 gap-1 text-sm text-ink">
              <span>按条目名、组名或编号查找</span>
              <input
                className={fieldClass}
                value={query}
                maxLength={100}
                disabled={working}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
            <Button variant="secondary" type="submit" disabled={working}>
              筛选
            </Button>
          </form>
          <p className="m-0 text-xs text-muted">同组仅是名称线索，尚未和发布内容比对；未加前缀的条目也可手选。</p>
          {page.needsReview ? (
            <p className="m-0 text-sm text-warning" role="status">
              原来关联的 {page.needsReview} 条已变更或找不到，需要重新核对。
            </p>
          ) : null}
          {page.candidates.length ? (
            <ul className="m-0 grid max-h-[36dvh] list-none gap-1 overflow-y-auto p-0">
              {page.candidates.map((candidate) => {
                const selected = tokens.includes(candidate.token);
                return (
                  <li key={candidate.token}>
                    <label className="flex min-h-10 items-start gap-2 rounded-md border border-border bg-panel p-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1 accent-current"
                        checked={selected}
                        disabled={working || (!selected && tokens.length >= maxSelection)}
                        onChange={() =>
                          setTokens((previous) =>
                            previous.includes(candidate.token)
                              ? previous.filter((token) => token !== candidate.token)
                              : [...previous, candidate.token],
                          )
                        }
                      />
                      <span className="min-w-0 break-words">
                        <span>{candidate.label}</span>
                        <span className="block text-xs text-muted">
                          {candidate.group ? `${candidate.group} · ` : ""}编号 {candidate.locator}
                          {candidate.suggested ? " · 组名相同" : ""}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted">
              {scope?.kind === "regex"
                ? "当前角色卡没有符合条件的正则。全局正则和预设不在此范围。"
                : "没有找到此处可手动关联的对应条目。"}
            </p>
          )}
          {page.total > pageSize ? (
            <nav className="flex flex-wrap items-center gap-2" aria-label="候选条目分页">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={working || page.offset === 0}
                onClick={() => void goto(Math.max(0, page.offset - pageSize), appliedQuery)}
              >
                上一页
              </Button>
              <span className="text-xs text-muted">
                {page.offset + 1}–{page.offset + page.candidates.length} / {page.total}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={working || page.offset + pageSize >= page.total}
                onClick={() => void goto(page.offset + pageSize, appliedQuery)}
              >
                下一页
              </Button>
            </nav>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="m-0 text-sm text-muted" role="status">
              已选 {tokens.length} 条（保留原样）
            </p>
            <Button type="button" disabled={!tokens.length || working} onClick={() => void associate()}>
              建立关联，保留原样
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function ManualContentDialog({
  bridge,
  context,
  mode,
  onSave,
  onClose,
}: Connection & {
  mode: Mode;
  onSave: (link: ManualAssociation) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent maxWidth="max-w-[600px]" layout="stack" heightLimit="workflow" compactGutter>
        <div className="grid min-h-0 gap-3 overflow-y-auto p-4 sm:p-5">
          <DialogTitle className="pr-8 text-lg font-semibold">接入已有内容</DialogTitle>
          <DialogDescription className="m-0 text-sm text-muted">
            适用于手动导入或自己粘贴的内容，不影响原有安装及卸载。
          </DialogDescription>
          <Editor bridge={bridge} context={context} mode={mode} onSave={onSave} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ManualContentList({ bridge, context }: Connection) {
  const [links, setLinks] = useState<ManualAssociation[] | null>(null);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");
  const [mode, setMode] = useState<Mode | null>(null);
  const [forget, setForget] = useState<ManualAssociation | null>(null);
  async function refresh() {
    setWorking(true);
    setStatus("");
    try {
      setLinks((await bridge.listManual()).associations);
    } catch (reason) {
      setLinks(null);
      setStatus(safeError(reason));
    } finally {
      setWorking(false);
    }
  }
  async function unlink() {
    if (!forget || working) return;
    setWorking(true);
    setStatus("");
    try {
      await bridge.unlinkManual(forget.id);
      setLinks((previous) => previous?.filter((item) => item.id !== forget.id) ?? null);
      setForget(null);
      setStatus("已解除关联，本地内容未修改。");
    } catch (reason) {
      setStatus(safeError(reason));
    } finally {
      setWorking(false);
    }
  }

  return (
    <section
      className="my-3 grid gap-2 rounded-lg border border-border bg-surface p-3"
      aria-labelledby="manual-associations-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="manual-associations-heading" className="m-0 text-base font-semibold">
            手动接入的内容
          </h2>
          <p className="m-0 text-sm text-muted">
            可从作品详情接入。关联仅保存在此浏览器中的当前酒馆账号；清除站点数据不会删除本地条目。
          </p>
        </div>
        <Button type="button" variant="secondary" disabled={working} onClick={() => void refresh()}>
          {links ? "刷新关联" : "查看关联"}
        </Button>
      </div>
      {status ? (
        <p className="m-0 text-sm text-muted" role="status">
          {status}
        </p>
      ) : null}
      {links?.length === 0 ? <p className="m-0 text-sm text-muted">当前账号没有手动关联。</p> : null}
      {links?.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
              <div className="min-w-0 flex-1 break-words">
                <div className="font-semibold">{link.title}</div>
                <span className="text-xs text-muted">
                  {scopeName(link.scope)} · 上次关联 {link.count} 条 · 版本未知
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={working}
                onClick={() => setMode({ project: { id: link.projectId, title: link.title }, scope: link.scope })}
              >
                核对条目
              </Button>
              <Dialog open={forget?.id === link.id} onOpenChange={(open) => setForget(open ? link : null)}>
                <DialogTrigger asChild>
                  <Button type="button" variant="ghost" disabled={working}>
                    解除关联
                  </Button>
                </DialogTrigger>
                <DialogContent maxWidth="max-w-[440px]" className="gap-3 p-4">
                  <DialogTitle>解除关联？</DialogTitle>
                  <DialogDescription>只忘记「{link.title}」的关联，不移除或修改任何本地条目。</DialogDescription>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" onClick={() => setForget(null)}>
                      取消
                    </Button>
                    <Button type="button" disabled={working} onClick={() => void unlink()}>
                      解除关联，保留内容
                    </Button>
                  </div>
                  {status ? (
                    <p className="m-0 text-sm text-muted" role="status">
                      {status}
                    </p>
                  ) : null}
                </DialogContent>
              </Dialog>
            </li>
          ))}
        </ul>
      ) : null}
      {mode ? (
        <ManualContentDialog
          bridge={bridge}
          context={context}
          mode={mode}
          onClose={() => setMode(null)}
          onSave={() => {
            setMode(null);
            void refresh();
          }}
        />
      ) : null}
    </section>
  );
}

const ManualConnection = createContext<Connection | "unsupported" | null>(null);

export function ManualContentProvider({
  bridge,
  context,
  children,
}: {
  bridge: InstallBridge | null;
  context: HostContext | null;
  children: ReactNode;
}) {
  return (
    <ManualConnection.Provider
      value={
        bridge && context && canUseManualContent(bridge, context)
          ? { bridge, context }
          : enabled && context?.connected
            ? "unsupported"
            : null
      }
    >
      {children}
    </ManualConnection.Provider>
  );
}

export function ManualContentProjectEntry({ project, disabled }: { project: Project; disabled?: boolean }) {
  const connection = useContext(ManualConnection);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!connection) return null;
  if (connection === "unsupported")
    return <p className="m-0 self-center text-xs text-muted">当前酒馆不支持接入已有内容；仍可正常安装和卸载。</p>;
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          setSaved(false);
        }}
      >
        接入已有内容
      </Button>
      {saved ? (
        <span role="status" className="self-center text-xs text-muted">
          已建立关联，本地条目未修改。
        </span>
      ) : null}
      {open ? (
        <ManualContentDialog
          {...connection}
          mode={{ project }}
          onClose={() => setOpen(false)}
          onSave={() => {
            setOpen(false);
            setSaved(true);
          }}
        />
      ) : null}
    </>
  );
}

export function ManualContentWorkspace() {
  const connection = useContext(ManualConnection);
  return connection && connection !== "unsupported" ? <ManualContentList {...connection} /> : null;
}
