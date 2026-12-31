import { homeScript } from './home/app';
import { homeShellStyles } from './home/shell-styles';
import { homeStyles } from './home/styles';

function getHomeScriptRevision(source: string): string {
  let left = 2166136261;
  let right = 5381;
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    left = Math.imul(left ^ code, 16777619);
    right = Math.imul(right, 33) ^ code;
  }
  return `${(left >>> 0).toString(36)}-${(right >>> 0).toString(36)}-${source.length.toString(36)}`;
}

export const HOME_SCRIPT_REVISION = getHomeScriptRevision(homeScript);

export const homePage = (): string => {
  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#0f1012">
  <link rel="icon" href="data:,">
  <title>命定创意工坊 · 主页</title>
  <style>html,body{margin:0;min-height:100%;background:#0f1012;color:#ececea}body{min-height:100vh}</style>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/lxgw-wenkai-lite-webfont@1.7.0/style.css">
  <style>${homeStyles}${homeShellStyles}</style>
</head>
<body>
  <aside style="padding:10px 16px;background:#45351f;color:#ffe1ad;text-align:center">
    <strong id="legacyNotice">旧工坊将于北京时间 2027 年 1 月 8 日 00:00 停止服务。</strong>请点击顶部「切换新版」查看换站说明。
  </aside>
  <div class="container" id="app"></div>
  <script src="/assets/home.js?v=${HOME_SCRIPT_REVISION}"></script>
</body>
</html>`;
};

export const homeScriptPage = (): string => homeScript;

// 旧酒馆宿主收到握手才会移除加载遮罩；不再加载旧应用或请求业务数据。
export function retiredPage(nonce: string): string {
  const site = 'https://workshop.poem-of-destiny.3378469.xyz/';
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>旧工坊已停止服务</title>
<style>
  body{margin:8vh auto;padding:0 20px;max-width:36rem;background:#101114;color:#ececea;font:16px/1.7 system-ui;overflow-wrap:anywhere}
  h1{font-size:1.5rem}h2{margin-top:1.6em;font-size:1.1rem}a{color:#ffda98}
  textarea{width:100%;box-sizing:border-box;padding:12px;background:#232428;color:inherit;border:1px solid #666;border-radius:8px;font-size:16px}
</style></head><body>
<main>
  <h1>旧工坊已停止服务</h1>
  <a href="${site}" target="_blank" rel="noopener noreferrer">前往新版命定创意工坊 ↗<br>${site}</a>
  <h2>在酒馆里切换 · v4.3.x 角色卡</h2>
  <p>在酒馆助手里编辑「【命定之诗】创意工坊」，复制下方整行替换原脚本。只启用一份工坊脚本，保存后刷新酒馆。</p>
  <textarea readonly rows="4" aria-label="兼容版脚本">import 'https://assets.poem-of-destiny.3378469.xyz/client/compatibility/index.js';</textarea>
  <h2>找回原来的数据</h2>
  <p>用原 Discord 账号登录新版，按提示完成准入答题。在「我的项目」核对已迁入的作品。已装模组无需重装，在「已安装」勾选对应世界书后点击「开始扫描」。</p>
</main>
<script nonce="${nonce}">if (parent !== window) parent.postMessage({namespace:'creative-workshop-bridge',type:'bridge:handshake'}, '*');</script>
</body></html>`;
}
