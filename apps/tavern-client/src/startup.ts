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
  function showFailure(text: string) {
    panel = doc.createElement("section");
    panel.className = "cw-startup";
    panel.setAttribute("role", "alert");
    const message = doc.createElement("p");
    message.textContent = text;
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
  }

  const timeout = setTimeout(() => {
    if (!frame.isConnected || ready) return;
    const summary = (loaded ? "窗口已挂载，收到网页加载事件" : "窗口已挂载") + "，未收到就绪消息";
    logProblem("CW-START-TIMEOUT", "等待网页就绪", summary);
    showFailure("工坊未能启动，未收到网页就绪消息。请重试，若仍失败请查看日志。");
  }, 15000);

  return {
    unsupportedLayout() {
      clearTimeout(timeout);
      logProblem("CW-LAYOUT", "检查网页布局能力", "未检测到 CSS 层叠层支持，未加载网页");
      showFailure(
        "当前环境无法显示工坊布局。请更新 Android 系统 WebView 或升级 iOS 后重试。建议使用 WebView 111、iOS 16.4 或更高版本。",
      );
    },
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
