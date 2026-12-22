function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char]!,
  );
}

function safeScriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export function htmlResponse(body: string, status = 200, allowConnectSelf = false) {
  const connectSrc = allowConnectSelf ? " connect-src 'self';" : "";
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none';${connectSrc} script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

export function launchHtml(flowId: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>创意工坊登录</title>
<body style="font:14px/1.6 system-ui;background:#111215;color:#e5e1d8;padding:24px;margin:0">
<main style="max-width:440px;margin:0 auto">
<p id="status" style="margin:0 0 12px">正在连接创意工坊准备登录…</p>
<div id="confirm-box" hidden style="padding:16px;border:1px solid #3a3222;border-radius:10px;background:#18191e">
<p style="margin:0 0 8px;color:#b8b0a0;font-size:13px">你正在为 SillyTavern 内的创意工坊页面授权登录，请先核对下方确认码是否与酒馆内提示一致：</p>
<p id="verify-code" style="margin:0 0 12px;font:700 22px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:2px;color:#e5c882"></p>
<p style="margin:0 0 14px;color:#9c9689;font-size:12px">切勿确认他人发来的登录链接。</p>
<button id="confirm-btn" type="button" style="cursor:pointer;border:0;border-radius:8px;padding:10px 16px;font:600 14px system-ui;background:#d4b36a;color:#141310">确认并前往 Discord 登录</button>
</div>
</main>
<script>
(() => {
  const flowId = ${safeScriptJson(flowId)};
  const statusEl = document.getElementById("status");
  const confirmBox = document.getElementById("confirm-box");
  const verifyCodeEl = document.getElementById("verify-code");
  const confirmBtn = document.getElementById("confirm-btn");
  const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  function extractHashBinding() {
    const rawHash = location.hash.startsWith("#") ? location.hash.slice(1) : "";
    if (!rawHash) return "";
    const params = new URLSearchParams(rawHash);
    const value = (params.get("binding") || "").trim();
    try {
      history.replaceState(null, "", location.pathname + location.search);
    } catch {}
    return value;
  }

  async function deriveVerifyCode(binding) {
    if (!crypto || !crypto.subtle) return "";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("cw-oauth-code-v1:" + flowId + ":" + binding));
    const bytes = new Uint8Array(digest);
    let out = "";
    for (let i = 0; i < 6; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    return out.slice(0, 3) + "-" + out.slice(3);
  }

  async function bindAndRedirect(binding) {
    statusEl.textContent = "正在前往 Discord 登录…";
    confirmBox.hidden = true;
    try {
      const response = await fetch("/api/v1/auth/flows/" + encodeURIComponent(flowId) + "/bind", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ binding }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || typeof result.url !== "string") {
        statusEl.textContent = "登录状态无效或已过期，请返回创意工坊重新发起登录。";
        return;
      }
      location.replace(result.url);
    } catch {
      statusEl.textContent = "登录跳转失败，请关闭此窗口并返回创意工坊重试。";
    }
  }

  async function showManualConfirm(binding) {
    const code = await deriveVerifyCode(binding).catch(() => "");
    statusEl.textContent = "请确认本次登录请求：";
    verifyCodeEl.textContent = code || "（请确认由本人从酒馆发起）";
    confirmBox.hidden = false;
    confirmBtn.onclick = () => {
      confirmBtn.disabled = true;
      void bindAndRedirect(binding);
    };
  }

  const hashBinding = extractHashBinding();
  if (!window.opener) {
    if (hashBinding) {
      void showManualConfirm(hashBinding);
      return;
    }
    statusEl.textContent = "未检测到原创意工坊页面，请返回创意工坊重新发起登录。";
    return;
  }
  let done = false;
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    window.removeEventListener("message", onMessage);
    if (hashBinding) {
      void showManualConfirm(hashBinding);
      return;
    }
    statusEl.textContent = "登录连接超时，请关闭此窗口并返回创意工坊重新发起登录。";
  }, 4000);
  async function onMessage(event) {
    if (done || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.type !== "cw:oauth-launch-bind" || data.flowId !== flowId || typeof data.binding !== "string" || !data.binding) {
      return;
    }
    done = true;
    clearTimeout(timer);
    window.removeEventListener("message", onMessage);
    await bindAndRedirect(data.binding);
  }
  window.addEventListener("message", onMessage);
  window.opener.postMessage({ type: "cw:oauth-launch-ready", flowId }, location.origin);
})();
</script></body>`;
}

export function callbackHtml(payload: Record<string, unknown>, requiresOpener = false): string {
  const viewport =
    payload.type === "oauth-authorized" ? '<meta name="viewport" content="width=device-width,initial-scale=1">' : "";
  return `<!doctype html><meta charset="utf-8">${viewport}<title>创意工坊登录</title>
<body style="font:14px system-ui;background:#111;color:#ddd;padding:24px">
<p id="status">正在完成登录…</p>
<script>
try {
  const payload = ${safeScriptJson(payload)};
  const requiresOpener = ${requiresOpener ? "true" : "false"};
  if (requiresOpener && !window.opener) {
    document.getElementById("status").textContent = "未检测到原创意工坊页面，请返回创意工坊重新发起登录。";
  } else {
    if (window.opener && payload.targetOrigin) window.opener.postMessage(payload, payload.targetOrigin);
    if (payload.type === "oauth-authorized") {
      document.getElementById("status").textContent = "Discord 已授权。请返回原来打开的创意工坊（酒馆内请切回酒馆）完成登录。";
    } else {
      document.getElementById("status").textContent = "登录结果已发送，可以关闭此页面。";
      setTimeout(() => window.close(), 400);
    }
  }
} catch (error) {
  document.getElementById("status").textContent = "登录结果发送失败，请回到创意工坊重试。";
}
</script></body>`;
}

export function errorHtml(
  message: string,
  options?: { inviteUrl?: string; openerPayload?: Record<string, unknown> },
): string {
  const inviteBlock = options?.inviteUrl
    ? `<div style="margin-top:16px;padding:12px 14px;border:1px solid #3a3222;border-radius:8px;background:#1a1814;max-width:440px">
<p style="margin:0 0 8px;color:#b8b0a0;font-size:13px">尚未加入社区服务器，或尚未完成服务器内身份验证？</p>
<a href="${escapeHtml(options.inviteUrl)}" target="_blank" rel="noopener noreferrer" style="color:#d4b36a;text-decoration:none;font-weight:600">前往 Discord 社区服务器 →</a>
</div>`
    : "";
  const scriptBlock = options?.openerPayload
    ? `<script>
try {
  const payload = ${safeScriptJson(options.openerPayload)};
  if (window.opener && payload.targetOrigin) window.opener.postMessage(payload, payload.targetOrigin);
} catch {}
</script>`
    : "";
  return `<!doctype html><meta charset="utf-8"><title>登录失败</title>
<body style="font:14px/1.6 system-ui;background:#111215;color:#e5e1d8;padding:24px">
<p style="margin:0 0 8px;font-weight:600">${escapeHtml(message)}</p>
<p style="margin:0;color:#9c9689">可以关闭此页面并回到创意工坊重试。</p>
${inviteBlock}${scriptBlock}</body>`;
}
