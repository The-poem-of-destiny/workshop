import { copyDiagnosticText, createWebReporter, logHelp, logProblem } from "./diagnostics.js";

export function monitorStartup(card: HTMLElement, frame: HTMLIFrameElement, retry: () => void) {
  const doc = card.ownerDocument;
  const report = createWebReporter();
  let ready = false;
  let loaded = false;
  let panel: HTMLElement | undefined;
  let panelBaseDetail = "";
  let panelDetailPre: HTMLElement | undefined;
  let lastDiagnostic = "";
  const onLoad = () => {
    loaded = true;
  };
  frame.addEventListener("load", onLoad);

  function combinedDetail(baseDetail: string): string {
    if (baseDetail && lastDiagnostic && baseDetail !== lastDiagnostic) {
      return `${baseDetail}\n\n${lastDiagnostic}`;
    }
    return baseDetail || lastDiagnostic;
  }

  function showFailure(text: string, dismissible = false, detail = "") {
    panel?.remove();
    panelBaseDetail = detail;
    panelDetailPre = undefined;
    panel = doc.createElement("section");
    panel.className = "cw-startup";
    panel.setAttribute("role", "alert");
    const message = doc.createElement("p");
    message.textContent = text;
    const again = doc.createElement("button");
    again.type = "button";
    again.textContent = "重试";
    again.onclick = retry;
    const help = doc.createElement("button");
    help.type = "button";
    help.textContent = "查看日志";
    help.onclick = () => {
      message.textContent = logHelp;
    };
    panel.append(message, again, help);
    if (dismissible) {
      const dismiss = doc.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "隐藏提示";
      dismiss.onclick = () => {
        panel?.remove();
        panel = undefined;
        panelDetailPre = undefined;
        frame.focus();
      };
      panel.append(dismiss);
    }
    const fullDetail = combinedDetail(detail);
    if (fullDetail) {
      const details = doc.createElement("details");
      details.className = "cw-diag";
      const summary = doc.createElement("summary");
      summary.textContent = "查看排障详情";
      const actions = doc.createElement("div");
      actions.className = "cw-diag-actions";
      const copyButton = doc.createElement("button");
      copyButton.type = "button";
      copyButton.className = "cw-diag-copy";
      copyButton.textContent = "复制排障详情";
      let resetTimer: ReturnType<typeof setTimeout> | null = null;
      copyButton.onclick = () => {
        const currentText = panelDetailPre?.textContent || fullDetail;
        void copyDiagnosticText(doc, currentText).then((copied) => {
          if (!copyButton.isConnected) return;
          copyButton.textContent = copied ? "已复制" : "复制失败，请手动选中";
          if (resetTimer !== null) clearTimeout(resetTimer);
          resetTimer = setTimeout(
            () => {
              resetTimer = null;
              if (copyButton.isConnected) copyButton.textContent = "复制排障详情";
            },
            copied ? 2000 : 3000,
          );
        });
      };
      actions.append(copyButton);
      const pre = doc.createElement("pre");
      pre.className = "cw-diag-pre";
      pre.textContent = fullDetail;
      panelDetailPre = pre;
      details.append(summary, actions, pre);
      panel.append(details);
    }
    card.append(panel);
    again.focus();
  }

  const timeout = setTimeout(() => {
    if (!frame.isConnected || ready) return;
    const summary = (loaded ? "窗口已挂载，收到网页加载事件" : "窗口已挂载") + "，未收到就绪消息";
    const detail = logProblem("CW-START-TIMEOUT", "等待网页就绪", summary);
    showFailure("工坊未能启动，未收到网页就绪消息。请重试，若仍失败请查看排障详情或日志。", true, detail);
  }, 15000);

  return {
    unsupportedLayout() {
      clearTimeout(timeout);
      const detail = logProblem("CW-LAYOUT", "检查网页布局能力", "缺少工坊必需的 CSS 布局能力，未加载网页");
      showFailure(
        "当前环境无法显示工坊布局。请更新 Android 系统 WebView 或升级 iOS 后重试。建议使用 WebView 111、iOS 16.4 或更高版本。",
        false,
        detail,
      );
    },
    missingHostOrigin() {
      clearTimeout(timeout);
      logProblem("CW-ORIGIN", "检查宿主来源", "无法识别当前宿主地址，跳过就绪等待，仅可浏览工坊", undefined, "warn");
    },
    receiveProbe() {
      ready = true;
      clearTimeout(timeout);
      panel?.remove();
      panel = undefined;
      panelDetailPre = undefined;
    },
    diagnostic(value: unknown) {
      const formatted = report(value, ready);
      if (formatted) {
        lastDiagnostic = formatted;
        if (panelDetailPre) {
          panelDetailPre.textContent = combinedDetail(panelBaseDetail);
        }
      }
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
