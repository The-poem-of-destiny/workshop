import type { InstallInstance, InstallPreview, InstallScan } from "@workshop/contracts/install";
import { InstallWriteError } from "./installation.js";

interface LocalManager {
  scan(): Promise<InstallScan>;
  check(character: string | null): void;
  recover(worldbooks: string[], id: string): Promise<{ repaired: number; skipped: number }>;
  previewRemoval(instanceId: string): Promise<InstallPreview>;
  cancel(previewId: string): void;
  confirm(previewId: string): Promise<unknown>;
}

const title = "工坊本地管理";
const states: Record<InstallInstance["state"], string> = {
  clean: "与安装时一致",
  localChanged: "本地有改动",
  baselineUnknown: "无法比对原版",
};

function explain(reason: string) {
  if (reason.includes("workshop_index")) return "工坊安装记录损坏或重复";
  if (reason.includes("workshop_entry")) return "无法确认条目归属";
  if (reason.includes("dp_content")) return "角色卡开局设定格式异常";
  if (!/\p{Script=Han}/u.test(reason)) return "暂时无法读取，请稍后重新扫描";
  return reason.replace(/^Error:\s*/, "");
}

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = "") {
  const el = parent.ownerDocument.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}

function describe(parent: HTMLElement, item: InstallInstance) {
  const { worldbook, character } = item.location;
  const version = item.version === "unknown" ? "版本未知" : `版本 ${item.version}`;
  add(parent, "strong", `${item.projectId} · ${version}`);
  const location = [worldbook && `世界书 ${worldbook}`, character && `角色卡 ${character}`];
  add(parent, "div", location.filter(Boolean).join(" · "));
}

function counts(item: InstallInstance) {
  return [
    item.entryCount && `${item.entryCount} 条世界书条目`,
    item.regexCount && `${item.regexCount} 条正则`,
    item.startCount && `${item.startCount} 条开局设定`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function renderScan(
  body: HTMLElement,
  result: InstallScan,
  preview: (item: InstallInstance) => void,
  recover: (id: string) => void,
) {
  const { scope, failures, ambiguous, instances } = result;
  const books = add(body, "details");
  add(books, "summary", `扫描范围 · ${scope.worldbooks.length} 本世界书`);
  for (const name of scope.worldbooks) add(books, "div", name);
  add(body, "p", scope.character ? `正则和开局设定仅扫描 ${scope.character}` : "未选择角色卡，仅扫描世界书");

  if (failures.length) {
    add(body, "h3", `读取失败 · ${failures.length} 处`);
    for (const item of failures) add(body, "p", `${item.location} · ${explain(item.reason)}`);
  }
  if (ambiguous.length) {
    add(body, "h3", `待核对 · ${ambiguous.length} 项`);
    const shown = new Set<string>();
    for (const item of ambiguous) {
      const repair = item.repair;
      if (repair && shown.has(repair.id)) continue;
      const row = add(body, "article");
      add(row, "strong", item.targetName || item.location);
      add(row, "p", explain(item.reason));
      if (repair?.kind === "recover-record") {
        shown.add(repair.id);
        add(row, "p", repair.summary);
        if (repair.warning) add(row, "p", repair.warning);
        add(row, "button", repair.label).onclick = (event) => {
          if (event.isTrusted && row.isConnected) recover(repair.id);
        };
      } else if (repair) {
        add(row, "p", "如需处理，请打开工坊网站，在已安装页面核对影响范围。");
      } else add(row, "p", item.guidance);
    }
  }
  if (!instances.length) {
    if (!ambiguous.length)
      add(body, "p", failures.length ? "本次未能确认安装情况。" : "本次扫描范围内没有发现工坊作品。");
    return;
  }

  add(body, "h3", `安装记录 · ${instances.length} 份`);
  for (const item of instances) {
    const row = add(body, "article");
    describe(row, item);
    const summary = counts(item);
    add(row, "div", summary ? `${states[item.state]} · ${summary}` : "仅找到登记，未读到对应内容");
    if (!summary) continue;
    if (item.location.character && item.location.character !== scope.character) {
      add(row, "p", "请切换到对应角色卡后重新扫描。");
      continue;
    }
    add(row, "button", "预览卸载").onclick = () => preview(item);
  }
}

function renderRemoval(
  body: HTMLElement,
  preview: InstallPreview,
  scan: InstallScan,
  action: HTMLButtonElement,
  choose: (remove: boolean) => void,
) {
  const item = preview.instance!;
  const removesStart = preview.changes.some((change) => change.kind === "start");
  const removesRules = preview.changes.some((change) => change.kind === "regex");
  const summary = counts({
    ...item,
    regexCount: removesRules ? item.regexCount : 0,
    startCount: removesStart ? item.startCount : 0,
  });
  body.replaceChildren();
  add(body, "h3", "卸载预览");
  describe(body, item);
  for (const warning of preview.warnings ?? []) add(body, "p", warning);
  if (!summary) {
    add(body, "p", "没有可确认归属的内容，请重新扫描。");
    return;
  }
  add(body, "p", `将删除 ${summary}。`);
  if (removesStart) add(body, "p", "此角色卡的所有聊天都会失去这些开局设定。");
  if (item.state === "baselineUnknown") {
    add(body, "p", "无法比对原版。如果你手动修改过这些内容，修改也会被删除。");
  } else if (item.state === "localChanged" || preview.playerChanges.length) {
    add(body, "p", "检测到本地改动。卸载会一并删除这些修改，无法自动恢复。");
  }
  if (scan.failures.length || scan.ambiguous.length) {
    add(body, "p", `上次扫描有 ${scan.failures.length} 处读取失败、${scan.ambiguous.length} 项待核对。`);
  }
  add(body, "p", "请先备份相关世界书和角色卡。");

  const choices = add(body, "fieldset");
  add(choices, "legend", "如何处理以上内容？");
  action.textContent = "确认选择";
  action.disabled = true;
  action.hidden = false;
  for (const remove of [false, true]) {
    const label = add(choices, "label");
    const radio = add(label, "input");
    radio.type = "radio";
    radio.name = "cw-local-removal";
    label.append(remove ? "删除内容" : "保留内容");
    radio.onchange = (event) => {
      if (!event.isTrusted || !radio.checked) return;
      action.disabled = false;
      action.textContent = remove ? "确认删除" : "保留并返回";
      action.onclick = (click) => {
        if (click.isTrusted && radio.checked && action.isConnected) choose(remove);
      };
    };
  }
}

function openManager(doc: Document, manager: LocalManager) {
  const dialog = doc.createElement("dialog");
  dialog.id = "cw-local-manager";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `
    <style>
      #cw-local-manager {
        box-sizing: border-box; width: min(540px, 94vw); max-height: 88dvh; height: fit-content;
        margin: auto; padding: 0; border-radius: 14px; border: 1px solid #484035;
        background: #17191f; color: #f4f0e8; font: 15px/1.6 system-ui; text-align: left;
      }
      #cw-local-manager[open] { display: flex; flex-direction: column }
      #cw-local-manager::backdrop { background: rgb(0 0 0 / .65) }
      #cw-local-manager header, #cw-local-manager footer {
        display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; gap: 8px;
      }
      #cw-local-manager section { overflow: auto; overflow-wrap: anywhere; padding: 14px 16px;
        border-block: 1px solid #393b41; color: #d3d3d7; overscroll-behavior: contain }
      #cw-local-manager p { margin: 4px 0 }
      #cw-local-manager h3 { color: #e8c680; font: 600 15px/1.5 system-ui; margin: 16px 0 4px }
      #cw-local-manager article { border-top: 1px solid #393b41; padding: 12px 0 }
      #cw-local-manager article button { margin-top: 8px }
      #cw-local-manager fieldset { border: 1px solid #595b64; border-radius: 8px; margin: 12px 0; padding: 4px 8px }
      #cw-local-manager label { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 8px }
      #cw-local-manager strong { font-size: 17px; color: #f4f0e8 }
      #cw-local-manager summary { cursor: pointer }
      #cw-local-manager button {
        cursor: pointer; font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid #595b64;
        background: transparent; color: inherit; min-height: 44px; width: auto;
      }
      #cw-local-manager footer:has(button:last-child:not([hidden])) small { display: none }
      #cw-local-manager footer button { color: #17191f; background: #e8c680; border: none; flex-shrink: 0 }
      #cw-local-manager button:disabled { opacity: .55; cursor: not-allowed }
      #cw-local-manager footer button:not([hidden]) + button:not([hidden]):enabled { background: #f1b498 }
    </style>
    <header><strong>${title}</strong><button type="button">关闭</button></header>
    <section aria-live="polite"></section>
    <footer><small>只管理本地内容</small><button type="button">重新扫描</button><button type="button" hidden></button></footer>`;
  const body = dialog.querySelector("section")!;
  const refresh = dialog.querySelector<HTMLButtonElement>("footer button")!;
  const action = dialog.querySelector<HTMLButtonElement>("footer button:last-child")!;
  const close = dialog.querySelector("button")!;
  let pending: string | undefined;
  function discard() {
    action.hidden = true;
    action.onclick = null;
    if (pending) manager.cancel(pending);
    pending = undefined;
  }
  function report(error: unknown) {
    body.textContent = error instanceof InstallWriteError ? error.receipt : explain(String(error));
  }
  async function rescan(notice = "") {
    if (refresh.disabled) return;
    discard();
    refresh.disabled = true;
    body.textContent = notice + "正在扫描世界书和当前角色卡…";
    try {
      const result = await manager.scan();
      if (!dialog.open) return;
      body.replaceChildren();
      if (notice) add(body, "p", notice);
      renderScan(
        body,
        result,
        (item) => void previewRemoval(result, item),
        (id) => void recover(result, id),
      );
    } catch (error) {
      body.textContent = `${notice}扫描失败。\n${explain(String(error))}`;
    } finally {
      refresh.disabled = false;
    }
  }
  async function recover(scan: InstallScan, id: string) {
    if (!dialog.open || refresh.disabled || pending) return;
    close.disabled = refresh.disabled = true;
    body.textContent = "正在核对并恢复安装记录…";
    try {
      manager.check(scan.scope.character);
      const result = await manager.recover(scan.scope.worldbooks, id);
      if (result.repaired !== 1) throw new Error("现场内容已改变，没有恢复记录。请重新扫描。");
    } catch (error) {
      report(error);
      return;
    } finally {
      close.disabled = refresh.disabled = false;
    }
    if (dialog.open) await rescan("已恢复安装记录，作品内容保持不变。");
  }
  async function previewRemoval(scan: InstallScan, item: InstallInstance) {
    if (!dialog.open || refresh.disabled || pending) return;
    refresh.disabled = true;
    body.textContent = "正在核对卸载范围…";
    try {
      manager.check(scan.scope.character);
      const preview = await manager.previewRemoval(item.instanceId);
      pending = preview.previewId;
      if (!dialog.open) return discard();
      manager.check(scan.scope.character);
      const actual = preview.instance;
      if (
        !actual ||
        actual.instanceId !== item.instanceId ||
        actual.projectId !== item.projectId ||
        actual.location.character !== item.location.character ||
        actual.location.worldbook !== item.location.worldbook ||
        actual.version !== item.version ||
        actual.entryCount !== item.entryCount ||
        actual.regexCount !== item.regexCount ||
        actual.startCount !== item.startCount
      )
        throw new Error("安装内容已改变，请重新扫描。");
      renderRemoval(
        body,
        preview,
        scan,
        action,
        (remove) => void decide(preview.previewId, scan.scope.character, remove),
      );
    } catch (error) {
      discard();
      report(error);
    } finally {
      refresh.disabled = false;
    }
  }
  async function decide(id: string, character: string | null, remove: boolean) {
    if (!dialog.open || refresh.disabled || pending !== id) return;
    if (!remove) return rescan();
    action.hidden = true;
    close.disabled = refresh.disabled = true;
    body.textContent = "正在核对并卸载，请勿切换角色卡。";
    try {
      manager.check(character);
      await manager.confirm(id);
    } catch (error) {
      report(error);
      return;
    } finally {
      discard();
      close.disabled = refresh.disabled = false;
    }
    if (dialog.open) await rescan("已卸载所选内容。");
  }
  refresh.onclick = () => void rescan();
  close.onclick = () => dialog.close();
  dialog.oncancel = (event) => {
    if (close.disabled) event.preventDefault();
  };
  dialog.addEventListener("close", discard);
  doc.body.append(dialog);
  dialog.showModal();
  void rescan();
  return dialog;
}

// Register in the host menu only. Persisting another script button may trigger a character save.
export function mountLocalManager(doc: Document, manager: LocalManager, fallback: { name: string; run: () => void }[]) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "list-group-item flex-container flexGap5";
  button.style.cssText = "background:transparent;border:0;color:inherit;font:inherit;padding:5px;cursor:pointer";
  button.innerHTML = '<i aria-hidden="true" class="fa-fw fa-solid fa-box-archive extensionsMenuExtensionButton"></i>';
  const links = fallback.map(({ name, run }) => {
    const link = button.cloneNode(false) as HTMLButtonElement;
    link.textContent = name;
    link.onclick = run;
    return link;
  });
  button.append(title);
  let dialog: HTMLDialogElement | undefined;
  button.onclick = () => {
    if (dialog?.open) return;
    const opened = openManager(doc, manager);
    dialog = opened;
    opened.onclose = () => {
      opened.remove();
      if (dialog === opened) dialog = undefined;
    };
  };
  // SillyTavern appends the menu to the body asynchronously.
  const observer = new MutationObserver(attach);
  function attach() {
    const menu = doc.getElementById("extensionsMenu");
    if (!menu) return;
    observer.disconnect();
    menu.append(...links, button);
  }
  observer.observe(doc.body, { childList: true });
  attach();
  return () => {
    observer.disconnect();
    for (const link of links) link.remove();
    button.remove();
    dialog?.close();
    dialog?.remove();
  };
}
