# SillyTavern 宿主协议

本参考描述工坊页面与 Tavern 客户端之间的 `postMessage` 协议；服务端认证、获取内容和下载接口见 [Worker API](worker-api.md)。类型定义以 [`install.ts`](../../packages/contracts/src/install.ts) 为准，宿主实现见 [`index.ts`](../../apps/tavern-client/src/index.ts)，页面桥接见 [`install-bridge.ts`](../../apps/worker/web/src/lib/install-bridge.ts)。

## 连接与信任边界

客户端 `showOverlay` 在 SillyTavern 中通过开放 Shadow DOM 隔离样式后打开工坊 iframe，URL 带 `embed=1`、`hostToolbar=1`（关闭栏独占一行并始终在常规流中位于 iframe 上方，不遮挡页内控件）、`clientVersion`、`clientChannel`（宿主协议为 HTTP(S) 或精确 origin 为 `tauri://localhost` 时同时附带 `hostOrigin`），并为 iframe 设置 `referrerpolicy="origin"`，不等待版本探测。服务地址可在宿主设置中修改，仅应使用可信工坊；地址归一化为 HTTP(S) origin，无效值回退到构建时默认值。

页面优先从 `hostOrigin` 查询参数、否则从 `document.referrer` 或会话存储取得允许的宿主 origin（HTTP(S) origin 或精确 `tauri://localhost`）；无有效 origin 或没有父窗口时不创建安装桥。桥要求精确 origin，不接受 `*`、`null` 或其他非允许协议 URL。页面每次向 `window.parent`（目标 origin 为 `hostOrigin`）发送 `cw:ready` 或 `cw:request-context` 均附带一次性 `requestId`，宿主回显同一 `requestId` 返回 `cw:context`；`cw:close` 请求关闭 iframe。宿主对非自身活动 iframe 发来的工坊上下文探测会返回 `duplicateHost: true` 冲突告警，自身实例检查到同一宿主窗口存在多个存活客户端实例时也会拒绝并返回冲突告警；页面只跟踪最近 32 次探测。缺失、未知或已淘汰的请求号不更新连接，也不触发冲突。仍在跟踪的请求收到 `duplicateHost: true` 或多份应答时，当前会话停止写入，移除重复脚本后重新打开。宿主安装请求只接受当前活动 iframe 的 `source` 和配置工坊 origin 均匹配的消息，回复也发送到该 origin。页面仅当 `event.origin === hostOrigin` 且 `event.source` 为 `window.parent` 或 `window.parent` 的同源子 frame（如 TavernHelper 脚本运行所在的 iframe，即 `event.source.parent === window.parent`）时接受宿主上下文与桥接回复；安装响应还必须匹配请求 ID、响应类型和布尔 `ok`。这些校验用于拦截重复或野生套壳脚本并限制通信对象，并不替代对工坊地址的信任或服务端权限检查（因客户端脚本运行在本地浏览器环境，无法从密码学上阻止蓄意逆向提取构建令牌）。

成功的 `cw:context` 包含 `requestId`、`connected: true`、`characterName`、可选的当前角色卡标识 `characterAvatar`（未打开角色时为 null）、`worldbooks: { primary, additional, chat, global, available }`、`installationScan`、`clientVersion`、`clientChannel`、`clientBuildToken`、`installWriteProtocol`、可选 `worldbookManagerProtocol`（`workshop-wb-manager-v1`）、可选 `clientBuiltAt`（客户端构建 ISO 时间）、可选 `canOpenExternalUrl`（宿主具备原生外部打开器如 Tauri `plugin:opener|open_url` 或 TauriTavern 宿主标识/移动端兼容层时为 `true`，普通浏览器 SillyTavern 为 `false`）与 `installCompatibility: { state, required?, publishedAt? }`；获取失败或检测到多脚本冲突时返回 `connected: false`、`error`（冲突时带 `duplicateHost: true`）。上下文与扫描会暴露当前角色名称及卡标识、世界书名称和安装实例摘要给可信工坊页面；不是完整宿主数据的传输。

`installCompatibility.state` 取值为 `compatible`、`version_mismatch`、`client_unverified`、`channel_unavailable` 或 `unverified`；版本不符时附上 `required`。工坊页面仅在 `state === "compatible"` 且同时具备非空 `clientVersion`、`clientChannel` 与 `clientBuildToken` 且写入协议匹配时允许发起宿主写入和获取请求；缺少兼容状态时仍可浏览和扫描。

获取作品或下载文件时，若服务端返回 HTTP 426 或 `upgrade_required`，页面立即将兼容状态改为 `unverified`，先发送仅含 `type` 的 `cw:invalidate-compatibility`，再用 `cw:request-context` 重新核实。宿主收到失效通知后清除兼容缓存和当前窗口的校验结果，无需回复。即使旧脚本忽略通知，失效前已发出的探测也不能恢复写入权限，其回复仍参与多脚本冲突检测。

## 启动和本地诊断

工坊网页以 Android System WebView（Chromium 111）和 iOS Safari / WKWebView 16.4 为支持起点。脚本保留 Chromium 83 构建目标。脚本在窗口中实际检测工坊布局所需的 CSS 能力（`@layer`、`@media (width >= 0px)` 与 `@supports (height: 1dvh) and (translate: 0) and (color: color-mix(in oklab, #000, #fff))`，不按 UA 拦截；网页入口使用同一检测）。缺失时显示升级指引并记录 `CW-LAYOUT`，网页尚未加载，不保存首次同意，重试或关闭无需确认；同时向工坊 `POST /api/v1/client/startup-blocked` 发送一次匿名拦截计数（纯文本 JSON `{"source":"script","check":"layout"}`，优先 `sendBeacon` 否则无凭据 `fetch`，不含自定义请求头、Cookie、令牌或任何身份标识，服务端仅从 `User-Agent` 归类内核、主版本与平台；客户端通过 `cw_startup_blocked_reported_day` 按 UTC 自然日去重，存储不可用时每次脚本加载最多上报一次，失败静默）。其他环境均尝试加载。

脚本挂载窗口并核对网页区域宽高（首帧为 0 时最多跨 2 帧 `requestAnimationFrame` 复检）且通过布局检测后才保存首次同意。若宿主地址为不透明来源或未识别协议而无法生成 `hostOrigin`，脚本记录 `CW-ORIGIN` 警告并跳过 15 秒就绪超时等待，避免误挡可浏览页面；已加载网页但缺少 `hostOrigin` 时，关闭窗口跳过 1.5 秒等待并直接弹出未知保存状态确认框。网页入口会在 React 挂载前通告版本，浏览器也可能在脚本加载失败时触发 iframe 的 `load`。两者都不能证明应用已就绪。应用挂载后通过 `cw:ready` 探测宿主，也可通过 `cw:request-context` 重新请求上下文。脚本在 15 秒内未收到当前窗口的有效探测时显示重试、查看日志和隐藏提示按钮；点击查看日志会在原失败提示下方附加日志说明。迟到的有效探测或点击隐藏提示会撤下提示。加载网页后，关闭和重试均先查询未保存状态，未知时要求确认（网页可能已可编辑但无法回复，因此未收到探测时重试也需确认），且点击关闭按钮、遮罩或按 Esc 会取消未完成的重试。收到探测不代表已连接或获准写入。

嵌入网页向指定宿主发送 `cw:diagnostic`，仅含 `type`、类别 `kind`（`startup`、`error`、`rejection` 或版本降级警告 `version`）、有界异常名 `name`（最多 64 字符）、脱敏后的错误消息 `message`（最多 300 字符，剥离 URL 凭据、查询参数与片段）、脱敏后的脚本路径 `source`（仅保留路径名，最多 200 字符）、整数行列号 `line`、`column`（0 至 99999999，0 表示未知）与脱敏后的顶部堆栈 `stack`（最多 6 帧、800 字符，URL 仅保留路径与行列号）。客户端只接受当前活动网页及配置来源，每窗口每分钟最多处理 8 条，10 秒内相同错误去重，且仅写入本地控制台，不上报远端。该消息没有响应，也不进入宿主操作或授权流程。

在酒馆助手的「日志查看器」搜索「命定创意工坊」，刷新或重载脚本前复制对应记录。网页未执行时只能由脚本报告等待阶段，不能由超时推断网络原因或 WebView 版本。若客户端脚本自身未加载或解析失败，日志链路也无法工作。

## 安装消息

当前写入协议为 `workshop-release-v1`。客户端在上下文中声明 `installWriteProtocol`，网页在预览、确认、旧版转换与待核对清理请求中回传自己支持的固定值。双方分别检查，缺失或不匹配时仅保留浏览、扫描、取消和非写入功能。旧网页即使版本字符串相同也不能请求新版客户端按不完整清单执行。协议标记不代替来源、构建或权限校验。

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

批量安装在下载第一件作品前固定当前角色卡标识与目标书。逐件确认前校验动作、目标及绑定。涉及正则或开局时，预览的 `target.character` 须匹配当前批次。网页不请求自动绑定，预览意外包含 `bindingCharacter` 时取消该预览。旧客户端缺少必要标识时改由玩家单独确认。只写世界书时无需角色标识。

确认失败回复可附带 `writeOutcome`：`not_started` 仅用于尚未进入确认处理的拒绝。`content_not_written` 表示尚未调用作品内容写入、建书或绑定，但可能留有登记信息，可重新预览。`partial_write` 表示可能已部分写入；`worldbook_written_binding_unconfirmed` 表示已重读核对目标世界书，但无法确认原角色卡的绑定。后两者都应先在「已安装」选择涉及的世界书并重新扫描，回到原角色卡核对绑定，不自动重试或回滚。旧客户端仅返回写入中断消息时按可能已部分写入处理。批量任务在发出确认后遇到无法判定是否已写入的错误（含旧客户端无明确结果、超时、断连）时暂停余项，不根据错误文案推断未写入。

网页请求预览、确认、转换和清理时，客户端检查多脚本冲突和写入协议。安装或更新在预览和确认前均检查兼容性，可复用[有效的兼容结果](cache-design.md#客户端和资源)，无法核实则不写。卸载、迁移、旧格式转换和待核对清理可复用当前窗口已通过的兼容检查，关闭窗口、收到失效通知或明确收到版本、频道、构建不符时失效。确认按客户端保存的预览判定动作，忽略网页补传的动作。扫描、取消、`cw:open-external-url` 和关闭不要求兼容性检查。`cw:open-external-url` 仅接受无内嵌凭据、长度不超过 4096 的 `https:` 链接或同源/`localhost`/`127.0.0.1` 的 `http:` 链接；优先调用 Tauri `plugin:opener|open_url` 打开系统浏览器，失败或无该接口时退回无特性参数的 `window.open(url, "_blank")`；在 TauriTavern 宿主下调用失败时，页面不再从 iframe 回退 `window.open`，提示用户手动复制链接。登录、讨论帖、社区邀请、Markdown 和作品外链均使用该能力，普通浏览器保留链接原生跳转。服务端获取另有独立版本校验。

`InstallIntent.action` 为 `install`、`update`、`uninstall` 或 `migrate`。`instanceId` 指定已有实例；安装和更新提供 `project`（`InstallProject`：`id`、`version`，可选 `title`、`description`、`author`、`versionLabel`）及 `files`（可选 `worldbook`、`regex`、`start` JSON 文本）。目标选择使用 `targetWorldbook`、`createWorldbook` 和 `bindWorldbook`。新安装不能指定已有实例；其他操作须指定有效实例；卸载不能携带项目、文件或变更目标和绑定。具体校验还包括角色匹配、来源和目标可读、目标身份无歧义及不能在同一目标重复安装同一项目（含同一角色下不能重复安装同一项目的 `start` 开局设定槽位）。

网页在获取后先核对发布版、文件种类、逐文件字节数与 SHA-256，全部取得后才发起预览。新版网页同时发送 `project.entries`，其中 `worldbook`、`regex` 和 `start` 分别为该版条目数，开局按开场和内容合计。客户端解析后核对这三个数字，任一不符则整件拒绝。网页安装和更新必须携带计数，缺失时不能预览。显式空文件、坏行不能按零条处理。单条正则优先按顶层字段读取，不能因附带空 `scripts` 等字段被解释为删除。

恢复安装记录与清理残留是两种操作。网页请求 `recover-record` 时，每次只恢复一份记录，不与删除任务混选。客户端会再次检查原角色、安装位置、条目数量、版本与保存的内容。世界书需要核对宿主存盘结果，正则与开局设定复用各自的写前检查。完整匹配才解除中断标记，不改作品、绑定或玩家预设。这只能说明实物符合当时的记录，无法证明远端仍在发布该版。脚本变量的旧快照不能单独证明安装完成。中断迁移另按两本书核对，保留所有副本。网页清理涉及内容删除或重置时，即使只有一项也不预选。

清理操作的 `repair.id` 由当前客户端保存在内存。重扫后相同目标和内容可保留编号，目标变化或关闭窗口后需重新确认。执行时复核角色及受影响的原始内容，不能按同名、同键执行之前的删除。没有工坊索引数据的同名私人笔记不参与索引维护。旧正则清单须整份有效才能认领其中的规则。

`InstallScan` 返回 `instances`、`scope`、`failures` 和 `ambiguous`。实例包含 ID、项目、版本、世界书及角色位置、`native`/`legacy` 来源、`clean`/`localChanged`/`baselineUnknown` 状态和条目数量（`entryCount`、`regexCount`、`startCount`；页面桥接对旧版客户端省略的 `startCount` 兼容读取以便正常完成版本不兼容提示握手）。`ambiguous` 条目可附带可选 `projectId`，便于网页在项目详情中提示「修复并重新安装」。`scope.worldbooks` 是扫描的世界书名称，`scope.character` 是当前角色；正则与受控角色变量槽位范围为 `current-character-only`，其他角色标记 `not-scanned`（当共享世界书实例登记在另一角色名下时，因未扫描该角色的正则与开局设定，世界书无改动的实例状态报告为 `baselineUnknown`）。读取失败与身份存疑不等同于未安装。网页「已安装」手动扫描默认选择当前生效世界书（主、附加、聊天、已启用的全局世界书，去重并排除已知不可用的书）；显式选择范围或不扫描世界书时不改为默认。

预览返回 `previewId`、`instanceId`、`action`、原 `instance` 或 null、`target`、`playerChanges`、`changes`、可选结构化异常清单 `anomalies`（`InstallPreviewAnomaly[]`，列出确认后将覆盖或移除的目标副本旧内容）、可选结构化提示 `notices`（`InstallPreviewNotice[]`，区分 `host_write_risk`、`unknown_ownership`、`shared_scope`）及兼容旧版网页的 `warnings`。差异项有 `kind`（`worldbook`、`regex` 或 `start`）、`key`、`before`、`after`，null 表示该侧不存在。`playerChanges` 是相对基线的差异（世界书与正则比对均先做规范化投影并剥离工坊身份元数据，避免格式转换或旧字段漂移触发误报）；基线未知时列出当前归属内容，并不证明全是玩家修改。预览不写入宿主数据。

客户端将 `notices` 的提示、`anomalies` 的摘要以及需要手动核对的冲突（`will_disable` 或 `unmatched`）提示去重后写入 `warnings`。旧网页在单项预览中显示这些警示，批量安装和更新时跳过该项。新版网页按结构化字段逐项判断，只去除与这些字段对应的重复警示。其余文字警示均按 `host_write_risk` 处理。

操作按选中的实例和目标位置确定范围。

1. **可确认的旧内容**。预览列出目标副本中的旧格式、重复条目、中断记录和本地修改。玩家确认后可以替换这些内容。同一项目的其他独立副本仍保留。存在多个候选副本且无法确定目标时，须先在「已安装」选择副本。
2. **身份不明或相互矛盾**。同一条目含无法解析的身份块、多个作品同时认领一条正则、正则编号与全局规则冲突等情况下，原内容保留。可安全追加时，新正则使用独立编号并在预览中提示。若无法安全分开写入，例如目标开局槽位被其他作品占用，则停止本次操作。预览后切卡或相关内容变化也需要重新预览。
3. **共用内容**。仅引用或保留当前角色卡上已有的正则和开局设定时，客户端用 `shared_scope` 提示。若将改写其他世界书也在使用的正则或开局设定，客户端用 `host_write_risk` 提示，需逐项预览并确认。
4. **批量操作**。批量更新可显式确认覆盖基线未知或有本地修改的内容。批量安装可显式确认替换目标位置已有的同作品内容。仅有 `unknown_ownership` 或 `shared_scope` 提示时，结果中显示提示。存在 `host_write_risk`、未确认的异常或需选择的原卡冲突时，跳过该项并提示单独预览。

世界书条目名称与开局设定包外层 `name` 在服务端保存时分别按 `[工坊][DLC][类别][组名]`（对应角色卡端「创意工坊」独立 Tab 按分类与 `[组名]` 展示，其中 `类别` 取 `系统核心`、`角色`、`世界与事件`、`玩法机制`、`美化与优化`、`其他`，`开局设定` 主类默认归入 `[其他]`，历史 `[玩法]`/`[规则]`/`[机制]` 别名统一映射为 `玩法机制`；含 `[命定系统]` 的核心条目仅保留 `[工坊]` 前缀，注册表条目原样保留）和 `[工坊]` 规范化（开局设定包外层 `id` 同时规范化为 `cw:<projectId>`，内部开局与行装条目名称保持原样），作者上传预览与玩家详情预览均显示规范化后的名称；客户端在安装或更新世界书时也会以相同幂等规则规范化待写入与基线对比条目名（兼容尚未重传的历史发布项目，且不破坏 `clean`/`localChanged` 基线比对），迁移与本地注册表转换保留已有实例中的名称；作者负责相应修改按名称查找的世界书引用，动态 EJS 无法完全自动检查。宿主客户端不提供任意变量写入接口，仅通过受白名单约束的受控槽位引擎（`pack-host.ts`，当前开放 `start` 对应角色变量 `dp_content.external["cw:<projectId>"]`）写入，严格透传保留 `dp_content.user` 与非 `cw:` 第三方包；若玩家曾通过角色卡界面手动导入带 `cw:<projectId>` 的工坊包，扫描会识别为 `baselineUnknown` 并允许通过更新或卸载纳管。故障拦截按作用域最小化隔离：仅标题带 `[工坊]`/`[WS]` 但无工坊元数据的条目或正则按普通未纳管内容放行；世界书异常只拦截同世界书同 `projectId` 的冲突写入，损坏或重复的项目注册表在安装/更新/迁移/转换时自动按健康条目安全重建；角色卡异常按正则与开局设定槽位分别隔离，不连坐纯世界书操作与世界书绑定；损坏的 `dp_content` 容器或单个 `cw:` 槽位、重复副本、冗余本地记录、旧版隐藏正则记录及已删书/跨卡中断残留均在「待核对内容」中提供可逐项勾选确认的一键修复/清理。位置判断按世界书完整名称和角色范围区分。

## 世界书归属数据

每本含工坊项目的世界书使用名为 `[工坊]创意工坊项目注册表` 的条目记录项目索引（读取时兼容旧名 `[WS]创意工坊项目注册表`）；同一本世界书中同一项目最多安装一份。注册表正文整体是 EJS 注释，注释内为 YAML，顶层命名空间是 `workshop_index`，包含 `version: 1` 和 `projects` 列表。列表元素包含 `project_id`、`title`、`description`、`author`（含 `id`、`name`）、`version_id` 和 `version_label`，缺失的资料为 null，`project_id` 在同一本书内唯一。项目内容条目以 EJS 注释（同时兼容 `<%# ... %>` 与 `<%# ... -%>` 闭合符）包裹 YAML 元数据，顶层 `workshop_entry` 包含 `version: 1`、`project_id`、`entry_key` 和 `version_id`。这些标记用于识别归属，不应手工补写或按名称推断归属。
仅 YAML 根映射中的键是工坊命名空间；其他命名空间内的同名键或文本不是归属标记。读取先按目标命名空间做正文与注释块两级子串剪枝，不解析无关人类注释；损坏或重复的工坊根命名空间不能用于识别或写入。`destined_meta`（`version: 1`，可选 `relations` 依赖/冲突/覆盖声明）可与 `workshop_entry` 作为平级顶层命名空间同块或分块共存：写入 `workshop_entry` 时原样保留 `destined_meta`，剥离工坊身份或基线比对时仅移除 `workshop_entry` 键并保留同块中的 `destined_meta` 与其他顶层命名空间。

安装或更新下载的副本时，只在单个闭合的 EJS 注释内移除位于边界的旧版 v1 标记。仅含旧身份字段的 JSON 可随标记去掉，其他内容保留在原注释内。分隔在不同注释之间的正文、普通文字中引用的标记前缀和原始下载文件均保留。新归属来自当前安装。无法确定注释边界时不写入。扫描玩家已有的旧条目仍须校验原归属，不能凭损坏的身份块认领内容。

宿主写入使用上述格式；读取兼容旧的 `extra`/`extensions` 元数据和 `poem-workshop-meta:v1` 注释，并通过 `cw:convert-legacy` 提供旧格式一键转换。转换范围为当前可见世界书，按项目转换，跳过歧义或冲突；写入失败可能已有部分写入，完成后需重新扫描。转换和写入必须保留 YAML 中其他顶层命名空间；处理注释正文时也须保证数据中的 `%>` 不会提前结束 EJS 注释。身份冲突或无法可靠识别时不要猜测归属或覆盖内容，应先备份并按提示处理。注册表和元数据不是对其他角色正则的扫描或管理能力。
转换请求须携带用户确认的世界书名单；宿主比对当前扫描范围，范围变化时拒绝并要求重新扫描、重新确认。转换期间范围变化也会中止，但先前世界书可能已经写入。
修复或转换世界书时，写入前后分别核对酒馆缓存和持久化内容。写入后还要比对目标条目，无法核实时停止，不继续处理后续世界书、角色内容或登记。
转换不重写历史安装基线；元数据格式变化可能使实例显示本地修改，预览时应核对实际差异。仅含角色正则、未安装世界书内容的项目不会创建世界书注册表。

## 生命周期与失败

预览保存在宿主内存；取消只删除对应待确认预览，`cancelled: false` 表示没有删除到预览，并不撤销已开始的写入。确认会消费预览，不能重复确认；宿主同一时间只执行一个确认。确认前重新采集快照，检测到变化则要求重新预览；世界书写入前比较并在写入后重读，但宿主更新并非原子比较交换，不能防止外部并发编辑被覆盖。写入可能部分成功，失败不自动回滚，应重新扫描并核对实际内容。

新版宿主在所有视口下均把关闭栏固定在 iframe 上方的常规 Flex 流中（由宿主自身处理安全区与样式隔离），不再悬浮覆盖 iframe 顶部。页面在 `hostToolbar=1` 时仍发送 `{ type: "cw:toolbar-space", reserved: false }`，仅用于通知尚未更新的旧版宿主切回顶部常规流；新版宿主忽略该消息。

用户点击宿主的“关闭工坊”、按宿主窗口的 Esc、点击遮罩或页面发送 `cw:close` 时，宿主先发送 `{ type: "cw:request-close-state", requestId }`。页面按上述来源规则校验，向父窗口返回 `{ type: "cw:close-state", requestId, dirty: boolean }`，不传草稿内容。宿主只接受当前工坊 iframe、准确来源、匹配本次请求的回复。无待保存内容则直接关闭；有未保存修改或待上传文件，或 1.5 秒内未收到有效回复（如旧版页面），由宿主询问是否关闭，选择留下会保留原页面。关闭不是退出登录。旧版宿主会直接移除 iframe，须更新酒馆脚本才有关闭保护。

关闭或替换宿主覆盖层会清除该会话所有待确认预览，并取消仍在采集的预览和确认；已经开始写入的操作不会回滚。旧 iframe 的异步回复不会发给新 iframe。

页面桥默认等待 30 秒；超时只结束本地等待，不取消宿主操作，迟到的响应被忽略。尤其确认超时表示**写入结果未知**：关闭并重新扫描，核对目标实例和实际内容，勿重复确认。页面关闭或桥释放会拒绝本地待处理请求，也不保证中止宿主写入。对尚未确认的预览，页面关闭对话框时尝试取消；取消失败须按提示处理。

## 宿主数据与权限

新版网页把发布清单中的可选 `release.regexKeys` 原样传入 `project.regexKeys`。显式传入时，每条规则须对应一个唯一的 32 位小写十六进制编号且与数量一致，否则整件拒绝。历史迁移版省略 `regexKeys`（`undefined`）时不再硬拦截，客户端按规则规范化行为与出现序号确定性合成 32 位十六进制跟踪键并生成可追踪的 `cw2_` 编号（若所选副本包含已跟踪正则，会在 `anomalies` 中披露变更）。原生正则写入保留 `substituteRegex` 宏替换设置与数值化的触发位置/深度，并在磁盘与内存读回一致后同步刷新 `card.json_data` 与 `#character_json_data` 编辑器镜像，防止后续保存角色卡或组合写入开局设定时回滚新装正则。

新规则的酒馆 ID 是 `cw2_<项目号>_<副本号>_<规则号>`。无世界书的新正则与开局组合使用 `cw2s_<项目号>_<副本号>_<规则号>`。同一副本的规则全部明确关联开局时，扫描才按当前卡的 `cw:<项目号>` 槽位核对组合。普通编号不凭相同项目号认领独立开局。重开后无法据此确认版本，缺失组件须重新预览整版。宿主 ID 不含版本。扫描只管理当前卡内规则，另读取全局编号用于避撞（碰撞的旧规则原样保留不删除，新规则避开全部角色与全局编号写入）。完整复制卡片后按当前角色区分实例。单条导入换号不凭名称认领。更新时保留仍在使用的编号、开关和玩家顺序，新增规则尽量插在后续保留项之前。旧 UUID 有可信基线且行为双方唯一匹配时原位沿用。同一作品在多本世界书中可安全共用同一份角色卡正则副本（`regex_copy`），避免在角色卡产生重复正则。旧格式一键转换（`cw:convert-legacy`）与世界书迁移在写入世界书后同步升级可写的本地安装基线与来源标记，并由规范化比对确保未手改的旧版模组转换后保持 `clean` 与 `native` 状态。

世界书单独安装以索引和实际条目为准。混合安装用 `workshop_index.projects[].regex_copy`、每个 `workshop_entry.regex_copy` 和当前卡的正则 ID 交叉核对。卸载时如果另一本书无法读取，或其索引或正文仍引用相同副本，保留角色正则并在预览中说明。残缺引用只能用于保留内容，不能授权删除。若索引缺失而正文引用的正则副本仍在当前卡上，更新前须从备份恢复索引，避免重复创建。没有备份时可先卸载该书中这份作品，再核对并移除不再使用的独立组件后重装。单独卸载扫描出来的正则或开局时，若仍有世界书引用或相关书无法读取，预览提示先核对。新世界书与当前卡新格式正则或开局关联后，无需绑定、迁移或历史登记时可跳过持久登记。会话中的比较副本只用于差异提示，关闭后失效。重开后纯正则版本为 `unknown`，混合安装以书内版本定位，不能据此证明卡内规则与原版相同。缺少比较副本时为 `baselineUnknown`。卸载后允许保留项目列表为空的注册表。

纯开局设定按当前角色与 `dp_content.external["cw:<项目号>"]` 中经过结构校验的实际包定位。新的独立开局设定无需持久登记，重开后版本未知，重试相同内容不写角色变量。世界书与开局使用索引项目和每个实际条目中的 `start_slot` 交叉核对，值必须匹配当前角色卡的 `cw:<项目号>`。开始写入前扩大扫描范围，检查同一角色卡上的其他引用。迁移后的更新保留已核实的开局关联，不因迁移登记而移除。共用相同开局无需重写角色卡，移除一本书时保留其他书仍引用的开局，更新时明确提示全卡影响。

在[已验证的助手版本](../../apps/tavern-client/src/opening-host.ts)（4.8.14 至 4.13.1 中的 22 个发行版，排除存在[上游加载故障](https://github.com/N0VI028/JS-Slash-Runner/blob/4.9.5/CHANGELOG.md)的 4.9.4）且宿主提供必要接口时，开局写入先比对助手脚本树、变量、选中角色、编辑器中的扩展字段与酒馆独立读回。仅向 `/api/characters/merge-attributes` 提交一个头像和开局变量的变化部分。对象按键合并，数组整体替换，删除键用酒馆约定的删除标记。遇到无法无损表示的类型变化或标记冲突时，在整件作品第一笔写入前报告。确认持久化后用 `getOneCharacter` 刷新当前记录，只同步编辑器 JSON 中的助手字段，不重选角色。只有整个扩展与预期相符时才调用 `replaceVariables` 同步助手，随后再次读盘。预检和同步失败不会自动改走整卡保存。

这一适配依赖助手在内容相同时跳过整卡保存，以及酒馆 1.19.1 的编辑器 JSON 镜像。以实际发行版本逐个核验，未知版本不猜测兼容性。缺少开局写入能力时仍可读取，涉及修改开局的预览会报告原因，不会先写入书或正则。清理待核对内容前先检查所选开局与正则能否写入，同批开局删除合成一次写入。外部脚本和其他设备仍可能并发修改。写入前核对角色文件名能否由酒馆无损往返，文件名异常时不自动改名。即使重试的预览没有变化，已支持独立读回的组件仍要先核实已保存。

纯世界书新安装（含新建书）不把正文写入站点存储。已完成、唯一且没有角色组件的原生纯书登记仅供定位和同版比较。更新、卸载和原位置重装不改旧表。查不到实物时旧登记不会单独生成安装项。版本变化后，当前会话可比较刚写入的内容，重载后没有同版基线时交给玩家核对。迁移后的原位置可另装独立副本。需要持久登记的新安装或迁移完成时，同一项目同一位置失效的纯书基线由新记录替换。中断后只在确认恢复记录时完成替换。

旧格式或带角色内容的迁移、显式绑定请求和缺少明确关联的旧组合仍可能需要站点存储。保存旧登记在建书或内容写入前失败时返回 `content_not_written`，配额耗尽时用固定文案说明空间不足，不转发原始异常。登记只写并回读共享站点存储。历史脚本登记仅作兼容读取，清除存储后可能重新读到旧快照或丢失旧 UUID 关联。没有对应实物的已完成脚本快照不会生成已安装项，未完成记录仍可核对。重装时仅在原位置能确认旧组件全部缺失时替换该快照，无法确认归属时在写入前提示核对。正则原生写入用 `writeExtensionFieldBulk`，仅传一个复核过的非空头像文件名。提交前后用酒馆 `/api/characters/get` 检查磁盘内容与内存。回执丢失只重读，不自动重发。旧环境只能整卡保存正则时，若无法确认角色数据中的 `system_prompt` 和 `post_history_instructions` 都为空，预检会拒绝整件修改。未改变的正则无需整卡保存。原生路径保留未知触发位置。旧接口若能从原始数据确认会丢失保留规则的高级字段，预检拒绝整件修改。宿主不提供原始字段时无法保证无损，也不能独立核实旧接口的磁盘结果。单件预览提示，批量遇到非空警告会跳过整件，留待手工确认。

确认时先用可用的独立读取接口核对涉及的已有世界书和正则，再新建书或写登记。原生正则保存时会再次核对。只完成世界书或正则步骤的混合安装，可以扫描后针对原来的书和同一整版重新预览。已保存且内容一致的组件不会再写，角色卡和多本书之间没有原子事务。

客户端启动只绑定已有脚本事件，缺失的按钮以临时菜单项补充，不写角色脚本。服务地址使用酒馆 `accountStorage`，按频道、默认地址和脚本 ID 隔离。保存后回读账号设置，持久化由宿主调度。旧脚本变量 `cw_worker_origin` 只读，显式重置以空字符串遮盖旧值。没有账号接口或脚本 ID 时仅在当前脚本运行期间生效。服务地址没有变化时不写入。无法使用本地存储时，仍须同意使用说明，下次打开会再询问。

迁移要求可从酒馆单独核实持久化。写入目标书后核实持久化，在删除来源前再次比对目标内容和持久化结果。原书写失败时两处可能都有正文。原生纯书没有角色关联、存疑记录或绑定请求时，迁移无需站点登记。预览和确认回执的 `instanceId` 始终指向玩家确认的来源，之后按返回扫描中的项目、版本及目标书获取新实例号。来源的已知比较基线可在本次会话中跟随迁移，不将手改内容当成新基线。中断后保留两处实物，玩家核对后可独立卸载。

需登记的迁移在临时记录中保留来源书名和作品条目键。迁移中断后，只有两本书均可读、原角色匹配、条目版本和键集合可核对，且至少一边完整时才提供「恢复迁移记录」。确认前重新核对两边。操作只更新记录，保留原比较基线和正则归属，不重写任何作品内容。两边都完整时记录回到来源，目标副本仍在。旧中断记录缺少来源信息，无法据此推断迁移。最终扫描未能核对相关条目时不能显示已完成。扫描与写入之间仍有外部并发窗口。

新建世界书时，客户端在预览阶段拒绝半角字符「/ \ ? : < > * | "」、控制字符（U+0000–001F、U+007F–009F）和系统保留名（CON、PRN、AUX、NUL、COM0–9、LPT0–9，忽略大小写，带扩展名也适用）。名称按 UTF-8 最多 250 字节，加上系统追加的 .json 后缀最多 255 字节。不会自动删字符或截断名称。

扫描读取所有可用世界书、当前角色绑定及当前角色正则、受控角色变量槽位（`dp_content.external`）和客户端安装记录；不扫描其他角色正则或变量。世界书内容写入所选目标，正则与开局设定仅写入当前角色；可选择新建世界书。新版网页的单件和订阅批量安装均不请求自动绑定。酒馆助手的绑定接口会重新提交整张角色卡，可能覆盖其他编辑。需要附加时由玩家在酒馆角色管理中完成。兼容执行器收到显式绑定请求时，先核实整件内容并完成登记，再报告 `worldbook_written_binding_unconfirmed`。手动附加后重新扫描即可，无须再次安装。更新整体替换实例拥有的内容，卸载删除其拥有内容，迁移移动实例的世界书内容（当前角色正则与开局设定保持不动）；玩家修改不会自动合并或恢复。身份存疑、读取失败或角色变化可能阻止操作。应先备份角色卡及相关世界书，再确认完整差异。

同意使用说明是宿主本地操作，并非服务端授权；从工坊网页发起的安装、更新、迁移和卸载均要求登录，审核等服务端操作还受账号角色权限限制。协议不提供绕过权限的安装地址或其他角色扫描能力。

## 手动关联（实验）

手动关联使用独立的 `manualAssociationProtocol: workshop-manual-association-v1`，首版网页须以 `VITE_WORKSHOP_MANUAL_ASSOCIATION=1` 编译。只在主动打开手动操作时，宿主以同源 `GET /api/users/me` 从当前酒馆会话核对账号；没有可靠账号、浏览器本地存储、写入锁或宿主摘要能力时无法保存。不改变已有安装、卸载和重新安装。

- `cw:manual-find` 接受明确的作品和单个本地位置；后续页只接受这次查找的 `scanId` 和文字筛选。按名称提示候选，不验证历史版本，不读取发行下载，不请求整站扫描。只返回短期候选、名称与定位摘要。正则候选只来自当前角色卡；为排除由未绑定世界书里的旧清单管理的 UUID，仅在用户主动查找正则时检查可用世界书的旧清单。读不到或无法验证旧记录时提示核对后重试；普通扫描与手动世界书入口不增加扫描范围。
- `cw:manual-associate` 仅接受同一次查找中的确切选择。保存关联前重读选定内容，在锁内重验当前酒馆账号，并检查所有权冲突。失效、改写或重复编号不自动切换到同名条目。
- `cw:manual-list` 和 `cw:manual-unlink` 只读／移除此浏览器中当前酒馆账号的关联。账号键只留在酒馆来源下；不使用兼容账号回退，也不使用每标签缓冲、延迟保存的 Tavern 设置存储。关联不进入安装日志、自动更新、卸载或迁移，不改写角色卡、正则或世界书，不把账号键、本地名称或摘要上传到工坊服务器。清除浏览器站点数据只会清掉关联。存储失败时先重开核对，不自动重试。
- 世界书沿用既有命名。新手工正则可采用 `[工坊][组名]规则名`，组名只是查找线索；不批量重命名、无前缀的规则也可以手选。宿主不需要支持真实可折叠分组。

## 世界书与正则管理（`workshop-wb-manager-v1`）

世界书与正则管理使用独立协议 `worldbookManagerProtocol: "workshop-wb-manager-v1"`（类型定义见 [`worldbook-manager.ts`](../../packages/contracts/src/worldbook-manager.ts)），与安装写入协议 `workshop-release-v1` 独立协商，不依赖联网安装兼容校验，但仍执行来源/活动 iframe 校验、协议版本校验与多脚本实例冲突阻断。本地世界书与正则正文仅在浏览器宿主与本地工坊页面之间按需传递，绝不上传工坊服务端。

| 请求 | 附加载荷 | 成功结果 |
| --- | --- | --- |
| `cw:wb-snapshot` | `worldbookManagerProtocol`、可选 `worldbooks: string[]` | `WorldbookManagerSnapshot`（含每本摘要与不含正文的轻量条目目录） |
| `cw:wb-read-entry` | `worldbookManagerProtocol`、`bookName: string`、`uid: number` | `WorldbookManagerEntryDetail`（按需返回单条完整只读详情与 `content`） |
| `cw:wb-toggle` | `worldbookManagerProtocol`、`changes: WorldbookToggleChange[]` | `WorldbookToggleResult`（`updated`、`skipped`、`failures`、`booksSaved`） |
| `cw:regex-snapshot` | `worldbookManagerProtocol` | `RegexManagerSnapshot`（当前角色与只读全局正则摘要、`rewriteWarning`） |
| `cw:regex-toggle` | `worldbookManagerProtocol`、`expectedCharacter: string`、`changes: RegexToggleChange[]` | `RegexToggleResult`（`character`、`updated`、`skipped`、`failures`） |

- **读取与裁剪**：`cw:wb-snapshot` 默认扫描当前生效绑定书（`primary`、`additional`、`chat`、`global` 去重；全空时回退 `available`），条目摘要不含长正文，附带静态 token 估算、工坊归属 ID、`destined_meta` 解析结果与首行正文缩进层级 `indentLevel`。`cw:regex-snapshot` 仅返回截断后的 `replaceStringPreview`（最多 160 字符）与 `replacementLength`，不传输超大替换 HTML。
- **世界书开关**只在 `withInstallLock` 内按书串行执行。`cw:wb-toggle` 核对 `uid` 和 `expectedName`，不匹配时记入 `skipped`。原生路径只改目标条目的 `disable`，用 `saveWorldInfo(name, data, true)` 立即保存。手动切换和安装后关闭冲突条目都要在写入前后核对缓存与独立读取的持久化内容。写前无法核实时跳过写入，写后无法核实时提示重新加载核对。
- **安装时关闭冲突正则**会核对所有可用世界书的旧版归属记录，包括未绑定书。涉及其他作品的声明、归属有争议或无法完整核对时，保留对应正则并提示手动处理。
- **角色正则安全开关**：`cw:regex-toggle` 在 `withInstallLock` 内严格校验当前选中角色卡 `avatar === expectedCharacter`（切卡即拒绝），核对每条目标 `id` 唯一且 `script_name === expectedName`（不匹配记入 `skipped`），复用 `characterRegexHost` 的 `preflightRegex` 与 `updateRegex` 仅更新 `enabled`，绝不修改全局正则。
