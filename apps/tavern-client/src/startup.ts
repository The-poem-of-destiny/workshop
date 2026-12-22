import { createWebReporter, logHelp, logProblem } from "./diagnostics.js";

export function monitorStartup(card: HTMLElement, frame: HTMLIFrameElement, retry: () => void) {
  const doc = card.ownerDocument;
  const report = createWebReporter();
  let ready = false;
  let loaded = false;
  let panel: HTMLElement | undefined;
  const onLoad = () => {
    loaded = true;
  };
  frame.addEventListener("load", onLoad);
  const timeout = setTimeout(() => {
    if (!frame.isConnected || ready) return;
    const summary = (loaded ? "窗口已挂载，收到网页加载事件" : "窗口已挂载") + "，未收到就绪消息";
    logProblem("CW-START-TIMEOUT", "等待网页就绪", summary);
    panel = doc.createElement("section");
    panel.className = "cw-startup";
    panel.setAttribute("role", "alert");
    const message = doc.createElement("p");
    message.textContent = "工坊未能启动，未收到网页就绪消息。请重试，若仍失败请查看日志。";
    const again = doc.createElement("button");
    again.textContent = "重试";
    again.onclick = retry;
    const help = doc.createElement("button");
    help.textContent = "查看日志";
    help.onclick = () => {
      message.textContent = logHelp;
    };
    panel.append(message, again, help);
    card.append(panel);
    again.focus();
  }, 15000);

  return {
    receiveProbe() {
      ready = true;
      clearTimeout(timeout);
      panel?.remove();
      panel = undefined;
    },
    diagnostic(value: unknown) {
      report(value, ready);
    },
    focus() {
      (panel?.querySelector("button") ?? frame).focus();
    },
    dispose() {
      clearTimeout(timeout);
      frame.removeEventListener("load", onLoad);
    },
  };
}
