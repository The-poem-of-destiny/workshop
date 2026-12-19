# SillyTavern 宿主协议

本参考描述工坊页面与 Tavern 客户端之间的 `postMessage` 协议；服务端认证、获取内容和下载接口见 [Worker API](worker-api.md)。类型定义以 [`install.ts`](../../packages/contracts/src/install.ts) 为准，宿主实现见 [`index.ts`](../../apps/tavern-client/src/index.ts)，页面桥接见 [`install-bridge.ts`](../../apps/worker/web/src/lib/install-bridge.ts)。

## 连接与信任边界

客户端 `showOverlay` 在 SillyTavern 中直接打开工坊 iframe，URL 带 `embed=1`、`hostToolbar=1`（关闭按钮独占一行，不遮挡页内控件）、`clientVersion`、`clientChannel`（宿主协议为 HTTP(S) 或精确 origin 为 `tauri://localhost` 时同时附带 `hostOrigin`），并为 iframe 设置 `referrerpolicy="origin"`，不等待版本探测。服务地址可在宿主设置中修改，仅应使用可信工坊；地址归一化为 HTTP(S) origin，无效值回退到构建时默认值。

页面优先从 `hostOrigin` 查询参数、否则从 `document.referrer` 或会话存储取得允许的宿主 origin（HTTP(S) origin 或精确 `tauri://localhost`）；无有效 origin 或没有父窗口时不创建安装桥。桥要求精确 origin，不接受 `*`、`null` 或其他非允许协议 URL。页面每次向 `window.parent`（目标 origin 为 `hostOrigin`）发送 `cw:ready` 或 `cw:request-context` 均附带一次性 `requestId`，宿主回显同一 `requestId` 返回 `cw:context`；`cw:close` 请求关闭 iframe。宿主对非自身活动 iframe 发来的工坊上下文探测会返回 `duplicateHost: true` 冲突告警，自身实例检查到同一宿主窗口存在多个存活客户端实例时也会拒绝并返回冲突告警；页面一旦收到 `duplicateHost: true`、缺失或未知 `requestId` 的 `cw:context`，或同一 `requestId` 收到超过一份应答，即在当前会话内永久锁死连接并禁用安装，后续消息不能解除锁定。宿主安装请求只接受当前活动 iframe 的 `source` 和配置工坊 origin 均匹配的消息，回复也发送到该 origin。页面仅当 `event.origin === hostOrigin` 且 `event.source` 为 `window.parent` 或 `window.parent` 的同源子 frame（如 TavernHelper 脚本运行所在的 iframe，即 `event.source.parent === window.parent`）时接受宿主上下文与桥接回复；安装响应还必须匹配请求 ID、响应类型和布尔 `ok`。这些校验用于拦截重复或野生套壳脚本并限制通信对象，并不替代对工坊地址的信任或服务端权限检查（因客户端脚本运行在本地浏览器环境，无法从密码学上阻止蓄意逆向提取构建令牌）。

成功的 `cw:context` 包含 `requestId`、`connected: true`、`characterName`、`worldbooks: { primary, additional, available }`、`installationScan`、`clientVersion`、`clientChannel`、`clientBuildToken`、可选 `clientBuiltAt`（客户端构建 ISO 时间）、可选 `canOpenExternalUrl`（宿主具备原生外部打开器如 Tauri `plugin:opener|open_url` 或 TauriTavern 宿主标识/移动端兼容层时为 `true`，普通浏览器 SillyTavern 为 `false`）与 `installCompatibility: { state, required?, publishedAt? }`；获取失败或检测到多脚本冲突时返回 `connected: false`、`error`（冲突时带 `duplicateHost: true`）。上下文与扫描会暴露当前角色名称、世界书名称和安装实例摘要给可信工坊页面；不是完整宿主数据的传输。

`installCompatibility.state` 取值为 `compatible`、`version_mismatch`、`client_unverified`、`channel_unavailable` 或 `unverified`；版本不符时附上 `required`。工坊页面仅在 `state === "compatible"` 且同时具备非空 `clientVersion`、`clientChannel` 与 `clientBuildToken` 时允许发起宿主写入和获取请求；缺少兼容状态时仍可浏览和扫描。

## 安装消息

页面请求都带随机生成的 `requestId`，宿主回复类型为请求类型加 `-result`，回显 `requestId`，成功为 `{ ok: true, result }`，失败为 `{ ok: false, message }`。

| 请求 | 附加载荷 | 成功结果 |
| --- | --- | --- |
| `cw:scan` | 可选 `worldbooks: string[]` | `InstallScan` |
| `cw:convert-legacy` | `worldbooks: string[]` | `{ converted: number, skipped: number }` |
| `cw:repair-ambiguous` | `worldbooks: string[], repairIds: string[]` | `{ repaired: number, skipped: number }` |
| `cw:preview-install` | `intent: InstallIntent` | `InstallPreview` |
| `cw:confirm-install` | `previewId` | `{ instanceId, action, scan }` |
| `cw:cancel-install` | `previewId` | `{ cancelled: boolean }` |
| `cw:open-external-url` | `url: string` | `{ opened: boolean }` |

确认失败回复可附带 `writeOutcome`：`not_started` 仅用于尚未进入确认处理的拒绝；`partial_write` 表示可能已部分写入；`worldbook_written_binding_unconfirmed` 表示已重读核对目标世界书，但无法确认原角色卡的绑定。后两者都应先在「已安装」选择涉及的世界书并重新扫描，回到原角色卡核对绑定，不自动重试或回滚。旧客户端仅返回写入中断消息时按可能已部分写入处理。批量任务在发出确认后遇到无法判定是否已写入的错误（含旧客户端无明确结果、超时、断连）时暂停余项，不根据错误文案推断未写入。

宿主在预览、确认和 `cw:convert-legacy` 前重新探测兼容性。只接受当前频道明确匹配的结果；不符、无频道、请求失败或超时均拒绝，扫描、取消、`cw:open-external-url` 和关闭不受影响。`cw:open-external-url` 仅接受无内嵌凭据、长度不超过 4096 的 `https:` 链接或同源/`localhost`/`127.0.0.1` 的 `http:` 链接；优先调用 Tauri `plugin:opener|open_url` 打开系统浏览器，失败或无该接口时退回无特性参数的 `window.open(url, "_blank")`；在 TauriTavern 宿主下调用失败时，页面不再从 iframe 回退 `window.open`，仅保留可复制登录链接。服务端获取另有独立版本校验。

`InstallIntent.action` 为 `install`、`update`、`uninstall` 或 `migrate`。`instanceId` 指定已有实例；安装和更新提供 `project`（`InstallProject`：`id`、`version`，可选 `title`、`description`、`author`、`versionLabel`）及 `files`（可选 `worldbook`、`regex`、`start` JSON 文本）。目标选择使用 `targetWorldbook`、`createWorldbook` 和 `bindWorldbook`。新安装不能指定已有实例；其他操作须指定有效实例；卸载不能携带项目、文件或变更目标和绑定。具体校验还包括角色匹配、来源和目标可读、目标身份无歧义及不能在同一目标重复安装同一项目（含同一角色下不能重复安装同一项目的 `start` 开局设定槽位）。

`InstallScan` 返回 `instances`、`scope`、`failures` 和 `ambiguous`。实例包含 ID、项目、版本、世界书及角色位置、`native`/`legacy` 来源、`clean`/`localChanged`/`baselineUnknown` 状态和条目数量（`entryCount`、`regexCount`、`startCount`；页面桥接对旧版客户端省略的 `startCount` 兼容读取以便正常完成版本不兼容提示握手）。`scope.worldbooks` 是扫描的世界书名称，`scope.character` 是当前角色；正则与受控角色变量槽位范围为 `current-character-only`，其他角色标记 `not-scanned`（当共享世界书实例登记在另一角色名下时，因未扫描该角色的正则与开局设定，世界书无改动的实例状态报告为 `baselineUnknown`）。读取失败与身份存疑不等同于未安装。

预览返回 `previewId`、`instanceId`、`action`、原 `instance` 或 null、`target`、`playerChanges`、`changes` 及可选非阻塞提示 `warnings`（例如酒馆助手版本低于 `4.13.1` 或检测到特殊正则高级字段时的备份提醒）。差异项有 `kind`（`worldbook`、`regex` 或 `start`）、`key`、`before`、`after`，null 表示该侧不存在。`playerChanges` 是相对基线的差异；基线未知时列出当前归属内容，并不证明全是玩家修改。预览不写入宿主数据。

世界书条目名称与开局设定包外层 `name` 在服务端保存时分别按 `[工坊][DLC][类别][组名]`（对应角色卡端「创意工坊」独立 Tab 按分类与 `[组名]` 展示，其中 `类别` 取 `系统核心`、`角色`、`世界与事件`、`玩法机制`、`美化与优化`、`其他`，`开局设定` 主类默认归入 `[其他]`，历史 `[玩法]`/`[规则]`/`[机制]` 别名统一映射为 `玩法机制`；含 `[命定系统]` 的核心条目仅保留 `[工坊]` 前缀，注册表条目原样保留）和 `[工坊]` 规范化（开局设定包外层 `id` 同时规范化为 `cw:<projectId>`，内部开局与行装条目名称保持原样），作者上传预览与玩家详情预览均显示规范化后的名称；客户端在安装或更新世界书时也会以相同幂等规则规范化待写入与基线对比条目名（兼容尚未重传的历史发布项目，且不破坏 `clean`/`localChanged` 基线比对），迁移与本地注册表转换保留已有实例中的名称；作者负责相应修改按名称查找的世界书引用，动态 EJS 无法完全自动检查。宿主客户端不提供任意变量写入接口，仅通过受白名单约束的受控槽位引擎（`pack-host.ts`，当前开放 `start` 对应角色变量 `dp_content.external["cw:<projectId>"]`）写入，严格透传保留 `dp_content.user` 与非 `cw:` 第三方包；若玩家曾通过角色卡界面手动导入带 `cw:<projectId>` 的工坊包，扫描会识别为 `baselineUnknown` 并允许通过更新或卸载纳管。故障拦截按作用域最小化隔离：仅标题带 `[工坊]`/`[WS]` 但无工坊元数据的条目或正则按普通未纳管内容放行；世界书异常只拦截同世界书同 `projectId` 的冲突写入，损坏或重复的项目注册表在安装/更新/迁移/转换时自动按健康条目安全重建；角色卡异常按正则与开局设定槽位分别隔离，不连坐纯世界书操作与世界书绑定；损坏的 `dp_content` 容器或单个 `cw:` 槽位、重复副本、冗余本地记录、旧版隐藏正则记录及已删书/跨卡中断残留均在「待核对内容」中提供可逐项勾选确认的一键修复/清理。位置判断按世界书完整名称和角色范围区分。

## 世界书归属数据

每本含工坊项目的世界书使用名为 `[工坊]创意工坊项目注册表` 的条目记录项目索引（读取时兼容旧名 `[WS]创意工坊项目注册表`）；同一本世界书中同一项目最多安装一份。注册表正文整体是 EJS 注释，注释内为 YAML，顶层命名空间是 `workshop_index`，包含 `version: 1` 和 `projects` 列表。列表元素包含 `project_id`、`title`、`description`、`author`（含 `id`、`name`）、`version_id` 和 `version_label`，缺失的资料为 null，`project_id` 在同一本书内唯一。项目内容条目以 EJS 注释包裹 YAML 元数据，顶层 `workshop_entry` 包含 `version: 1`、`project_id`、`entry_key` 和 `version_id`。这些标记用于识别归属，不应手工补写或按名称推断归属。
仅 YAML 根映射中的键是工坊命名空间；其他命名空间内的同名键或文本不是归属标记。损坏或重复的工坊根命名空间不能用于识别或写入。

宿主写入使用上述格式；读取兼容旧的 `extra`/`extensions` 元数据和 `poem-workshop-meta:v1` 注释，并通过 `cw:convert-legacy` 提供旧格式一键转换。转换范围为当前可见世界书，按项目转换，跳过歧义或冲突；写入失败可能已有部分写入，完成后需重新扫描。转换和写入必须保留 YAML 中其他顶层命名空间；处理注释正文时也须保证数据中的 `%>` 不会提前结束 EJS 注释。身份冲突或无法可靠识别时不要猜测归属或覆盖内容，应先备份并按提示处理。注册表和元数据不是对其他角色正则的扫描或管理能力。
转换请求须携带用户确认的世界书名单；宿主比对当前扫描范围，范围变化时拒绝并要求重新扫描、重新确认。转换期间范围变化也会中止，但先前世界书可能已经写入。
转换不重写历史安装基线；元数据格式变化可能使实例显示本地修改，预览时应核对实际差异。仅含角色正则、未安装世界书内容的项目不会创建世界书注册表。

## 生命周期与失败

预览保存在宿主内存；取消只删除对应待确认预览，`cancelled: false` 表示没有删除到预览，并不撤销已开始的写入。确认会消费预览，不能重复确认；宿主同一时间只执行一个确认。确认前重新采集快照，检测到变化则要求重新预览；世界书写入前比较并在写入后重读，但宿主更新并非原子比较交换，不能防止外部并发编辑被覆盖。写入可能部分成功，失败不自动回滚，应重新扫描并核对实际内容。

支持独立关闭栏的页面在加载及布局模式变化时发送 `{ type: "cw:toolbar-space", reserved: boolean }`。窄屏或以触摸为主的页面（含横屏）为宿主在顶部预留位置，保持 iframe 与屏幕左上角对齐，避免触摸偏移；未收到信号时，此类宿主把关闭栏放在 iframe 下方。宽屏鼠标设备的关闭栏在 iframe 上方。

用户点击宿主的“关闭工坊”、按宿主窗口的 Esc、点击遮罩或页面发送 `cw:close` 时，宿主先发送 `{ type: "cw:request-close-state", requestId }`。页面按上述来源规则校验，向父窗口返回 `{ type: "cw:close-state", requestId, dirty: boolean }`，不传草稿内容。宿主只接受当前工坊 iframe、准确来源、匹配本次请求的回复。无待保存内容则直接关闭；有未保存修改或待上传文件，或 1.5 秒内未收到有效回复（如旧版页面），由宿主询问是否关闭，选择留下会保留原页面。关闭不是退出登录。旧版宿主会直接移除 iframe，须更新酒馆脚本才有关闭保护。

关闭或替换宿主覆盖层会清除该会话所有待确认预览，并取消仍在采集的预览和确认；已经开始写入的操作不会回滚。旧 iframe 的异步回复不会发给新 iframe。

页面桥默认等待 30 秒；超时只结束本地等待，不取消宿主操作，迟到的响应被忽略。尤其确认超时表示**写入结果未知**：关闭并重新扫描，核对目标实例和实际内容，勿重复确认。页面关闭或桥释放会拒绝本地待处理请求，也不保证中止宿主写入。对尚未确认的预览，页面关闭对话框时尝试取消；取消失败须按提示处理。

## 宿主数据与权限

扫描读取所有可用世界书、当前角色绑定及当前角色正则、受控角色变量槽位（`dp_content.external`）和客户端安装记录；不扫描其他角色正则或变量。世界书内容写入所选目标，正则与开局设定仅写入当前角色；可选择新建世界书并绑定到当前角色。更新整体替换实例拥有的内容，卸载删除其拥有内容，迁移移动实例的世界书内容（当前角色正则与开局设定保持不动）；玩家修改不会自动合并或恢复。身份存疑、读取失败或角色变化可能阻止操作。应先备份角色卡及相关世界书，再确认完整差异。

同意使用说明是宿主本地操作，并非服务端授权；工坊界面的安装、更新、迁移和卸载均要求登录，审核等服务端操作还受账号角色权限限制。协议不提供绕过权限的安装地址或其他角色扫描能力。
