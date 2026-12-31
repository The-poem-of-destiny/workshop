# Worker HTTP API 参考

本文描述 Worker 的外部 HTTP 入口，包括 `apps/worker/src/app.ts` 挂载的路由与入口层维护控制，不包含 ContentService 等 Durable Object 的内部接口。部署、绑定和允许的来源见[运行时配置](runtime-configuration.md)；宿主集成见[宿主协议](host-protocol.md)。请求和响应的复杂字段、枚举与限制以 [`packages/contracts/src`](../../packages/contracts/src/) 中的 Zod schema 为准；业务路由解析以 [`apps/worker/src/http/routes`](../../apps/worker/src/http/routes/) 为准，维护控制以 [`write-barrier.ts`](../../apps/worker/src/write-barrier.ts) 为准。表中省略的成功状态为 200；`id`、`versionId`、`submissionId`、`projectId` 等为路径参数。

## 通用约定

- 登录和维护接口以外，受保护请求使用 `Authorization: Bearer <session token>`。角色为 `member`、`reviewer`、`owner`；reviewer 接口也允许 owner。作者操作要求项目作者或 owner（其中修改可见性与软删除也允许 reviewer），权限不足的项目通常表现为 404，而非披露其存在。
- 用户会话除有效令牌外，还必须已同意当前版本的工坊使用政策并通过准入问答（`policy_accepted_version = CURRENT_POLICY_VERSION`）。未完成当前政策确认的登录会话仅允许调用 `GET /api/v1/me`、`POST /api/v1/me/policy-acceptance` 与 `DELETE /api/v1/sessions/current`；访问其余所有需登录接口（互动、预览、下载、作者创作、合集写入、管理与审核、私有资源读取）均返回 403 `forbidden`，匿名公开接口仍可正常作为游客浏览。
- API JSON 错误格式为 `{ "error": { "code": "...", "message": "...", "details": ... } }`，`details` 可省略。状态映射见 [common.ts](../../packages/contracts/src/common.ts)：400 `bad_request`、401 `unauthorized`、403 `forbidden`、404 `not_found`、409 `conflict`、412 `precondition_failed`、413 `payload_too_large`、415 `unsupported_media_type`、426 `upgrade_required`、429 `rate_limited`、500 `internal`、503 `quota_exceeded`。校验错误可能带 Zod details；存储配额超限返回 503 `quota_exceeded`；未捕获异常返回 500。callback 与 launch 返回 HTML 而不是此 JSON 格式。
- 非公开缓存路径默认 `Cache-Control: private, no-store`；入口白名单中的匿名公开响应和静态资源具有不同缓存语义，详见[运行时配置](runtime-configuration.md#公开缓存和私有绕过)。API 的 OPTIONS 仅对 `ALLOWED_ORIGINS` 中精确匹配的 Origin 返回 204，否则 403；允许的方法为 GET、POST、PUT、PATCH、DELETE、OPTIONS，允许的请求头为 `authorization,content-type,if-match,idempotency-key,x-client-version,x-client-channel,x-client-build-token,x-turnstile-token`。普通 API 响应对允许的 Origin 设置 CORS；不应假设预检支持其他头。
- 项目列表使用不透明 `cursor` 和 `nextCursor`；下一页保留原有排序与筛选条件，传入返回的 cursor。`total` 为完整筛选集数量，不是本页数量。管理列表也返回 `nextCursor`；其参数和响应见 [admin.ts](../../packages/contracts/src/admin.ts)。无更多结果时 cursor 为 null。
- 公开项目的 `updatedAt` 只随成功发布更新，保存草稿不会改变公开更新时间或更新时间排序；历史数据优先回填当前已发布版本的审批时间。审核重查采用原子状态转换，同一提交的并发重查只有一个成功排队。

应用运行时的 D1/R2 I/O 经同一 Worker 的 `DataService` 和 `CachedReads` 具名入口；公开读取使用内部 fetch，实时业务使用 RPC，文件通过内部 fetch 流式传输。ContentService 保留 Durable Object 内的检查计算，并通过 `state.exports` 请求数据。入口及客户端类型与静态检查约束代码边界，不是 Cloudflare 绑定权限隔离；发布、备份和迁移工具保留受控运维通道。

## 维护控制

`/api/v1/maintenance` 在入口层处理，只接受独立 `MAINTENANCE_TOKEN` 的 Bearer 凭据，不接受普通用户会话。它不经过业务路由的 CORS 处理；缺失或错误凭据返回无 JSON body 的 401。`POST /api/v1/maintenance/public-images` 同样校验 `MAINTENANCE_TOKEN` Bearer，但挂载在业务路由层且受维护屏障准入约束（须在屏障开放且已配置 `PUBLIC_COVERS` 与 `PUBLIC_ASSETS_BASE_URL` 时调用）。

| 方法和路径 | 输入与结果 |
| --- | --- |
| GET `/api/v1/maintenance` | 返回 `closed`、`drained`、`outstanding`（最多 100 张工作票据）与 `outstandingTruncated`；成功响应为 `no-store`。 |
| POST `/api/v1/maintenance` | JSON `{"action":"close"}` 或 `{"action":"open"}`；返回同样状态。无效 JSON／action 为 400；还有票据时 open 返回 409 `{"error":"not_drained"}`；其他方法为 405。 |
| POST `/api/v1/maintenance/public-images` | JSON `{"target":"project","projectId":"<1..128字符>"}`；按当前公开资格将指定项目的封面与画廊回填至 `PUBLIC_COVERS`，返回 `{"cover": phase, "gallery": [{"kind", "phase"}]}`。凭据缺失或错误返回空体 401，输入不合法返回空体 400，未配置公开图片桶／域名返回空体 503，维护屏障关闭时返回 503 `maintenance`。 |

关闭准入不等于已排空；独立 GET 必须同时确认 `closed`、`drained` 为 true、`outstanding` 为空且 `outstandingTruncated` 为 false。关闭或无法确认准入时，可能写入的请求（包括可能续期会话的读请求）返回 503 `{"error":{"code":"maintenance","message":"Service temporarily unavailable"}}`，带 `Cache-Control: private, no-store` 和 `Retry-After: 30`。静态资源、规范公开读入口及已核对为纯读的 health、客户端分发等不受停写影响；未知路径不按纯读放行。运维步骤和外部写入者限制见[维护屏障操作规范](../operations/deployment-safety.md#maintenance-barrier)。

## 登录和会话

`POST /api/v1/auth/flows` 必须带配置允许的 `Origin` 和 JSON `{"mode":"browser"}`、`{"mode":"device"}` 或 `{"mode":"embed","codeChallenge":"..."}`，成功 201（`no-store`），返回 id、state、url、expiresAt、mode，device 还返回 deviceCode，同时设置浏览器绑定 cookie（HTTPS 下为 `__Host-cw_oauth_binding` 与分区 cookie `cw_oauth_binding_p`，HTTP 下为 `cw_oauth_binding`）并在响应头 `x-oauth-binding` 返回绑定值供跨站弹窗握手。流程有效期 10 分钟。embed 的 challenge 是客户端 verifier 的 SHA-256 base64url 值；Discord 自身 OAuth 使用独立的服务端 PKCE。无效输入 400，来源不允许 403，Discord 身份组配置错误 500。服务端以 Discord 用户、服务器成员身份及可选身份组要求决定登录资格。

| 方法和路径 | 输入、权限和结果 |
| --- | --- |
| GET `/api/v1/auth/flows/:id/launch` | 返回 `no-store` HTML 弹窗启动页；向同源 `window.opener` 发送 `cw:oauth-launch-ready` 并接收 `cw:oauth-launch-bind` 交付的 `binding`，在弹窗上下文调用 `/bind` 后跳转授权地址（用于跨站嵌入 HTTPS 流程）。 |
| POST `/api/v1/auth/flows/:id/bind` | 需允许的 `Origin` 和 JSON `{"binding":"..."}`（1–256 字符）；核对待处理 flow 与原始 `binding` 匹配后写入浏览器绑定 cookie（含 `SameSite=None; Secure; Partitioned` 的 `cw_oauth_binding_p`），返回 `no-store` `{ url }`。输入无效 400，来源不允许或 binding 不匹配 403，不存在 404，非 pending 状态 409。 |
| GET `/api/v1/auth/flows/:id` | 查询状态和过期时间。device 需 `?deviceCode=...` 或 `x-device-secret`，device/embed 还需原浏览器绑定 cookie；不匹配 404。browser 状态查询不要求绑定。浏览器跨源预检不允许 `x-device-secret`，可使用查询参数。 |
| POST `/api/v1/auth/flows/:id/redeem` | JSON 见 `authFlowRedeemSchema`。device 使用 `deviceCode`；embed 使用 callback 交付的 `code` 和原 `verifier`。需原绑定 cookie，成功返回 token、expiresAt、user；错误 secret 403，未授权、过期或已兑换 409。browser 不走此兑换流程。 |
| GET `/api/v1/auth/callback` | Discord 回调的 `state`、`code` 或 `error`；返回 HTML，向 opener 发送消息。browser 的 `oauth-success` 包含 session token 和 state；embed 的 `oauth-code` 包含 code、flowId、state；device 的 `oauth-authorized` 通知授权完成。验证失败（如缺少 Discord 服务器成员身份或身份组）返回 HTML 400 并向 opener 发送 `oauth-error`；当原因为未加入服务器或缺少身份组时，回调页与错误消息附带站点配置的低调社区邀请说明。重复使用可为 409。 |
| DELETE `/api/v1/sessions/current` | Bearer 会话；撤销后 204，无会话 401。 |

例如，同源浏览器创建 browser 流后打开响应中的 URL；校验 callback 消息的来源和 state，使用消息中的 token 请求 `/api/v1/me`。device/embed 必须保留创建流时的绑定 cookie，让 OAuth callback 和兑换请求使用同一浏览器上下文；device 状态查询还要提供 deviceCode。不要把 token、deviceCode 或兑换 code 写入日志。

## 项目分类与标签

项目以 `projectType` 表示恰好一个必填主分类，枚举顺序为 `系统核心`、`角色`、`世界与事件`、`玩法机制`、`美化与优化`、`开局设定`。系统核心指玩家的命定核心伙伴，不表示整套游戏替换；`开局设定`用于角色卡自定义开局剧本与初始行装设定。缺失主分类或使用旧值 `扩展`、`玩法`、`事件` 等非法值返回 400，不提供运行时默认分类或旧值转换。

- `includedTypes` 是独立的“还包含”分类数组，不是普通标签。创建时省略默认为 `[]`；完整项目响应始终包含该数组，按上述分类顺序排列。不得包含主分类自身、系统核心或重复值。
- PATCH 省略 `includedTypes` 时保留已有值。仅修改主分类后若与已有“还包含”冲突，整次更新返回 400，不改变资料或 `rowVersion`；应在同一 PATCH 中明确传入合法的新数组。
- `tags: string[]` 只保存普通标签，预设词与自定义词使用同一字段，不附加子分类。最多 20 个且不得重复；每词为 1–100 个 Unicode code points，而非 UTF-16 code units。API 输入先按 JavaScript `trim()` 规范化，再检查长度和重复；tab、BOM 等边界空白会被移除，U+0085 与 U+0000 不因此被删除或禁止。持久化值必须已经 canonical，数据库不会静默修剪后再存储。
- 创建草稿可以尚无内容；提交时必须至少有一种有效非空内容。全部六类均允许仅世界书、仅正则、仅开局设定（`destiny-start-content` JSON）或任意组合，不因分类增加内容种类限制，也不放宽原有解析、安全、权限和送审检查。世界书在上传保存与草稿变更标题／主分类时会按 `[工坊][DLC][类别][组名]` 规范化条目名（供角色卡端「创意工坊」独立 Tab 展示与分组开关，其中历史 `[玩法]`/`[规则]`/`[机制]` 别名统一映射为 `玩法机制`，`开局设定` 主类默认归入 `[其他]`，含 `[命定系统]` 条目仅保留 `[工坊]` 前缀）；开局设定包在上传保存时统一将外层 `id` 规范化为 `cw:<projectId>`、外层 `name` 规范化为 `[工坊] <包名>`（保留内部开局与行装条目原名，不污染游戏内变量键与正文）。

运行时请求和响应不使用 `extensionType` 等旧子分类字段；这些字段不能替代 `projectType`、`includedTypes` 或 `tags`。字段 schema 见 [catalog.ts](../../packages/contracts/src/catalog.ts) 与 [authoring.ts](../../packages/contracts/src/authoring.ts)，预设词表及分组以 [taxonomy.ts](../../packages/domain/src/taxonomy.ts) 为准。

### 目录筛选与游标

`GET /api/v1/projects` 使用以下组合规则，分类、标签、作者、合集和搜索条件之间为 AND：

- `search` 去除首尾空白后须为 1–200 个 UTF-16 码元，与作品标题的长度限制相同。超长或包含 U+0000 时返回 400，不截断搜索词。
- 可以重复传入 `projectType`。默认 `includeContained=false`，只匹配项目主分类（所选主类之间为 OR，前端目录默认单选）；设为 `true` 时在主分类与 `includedTypes` 的并集中对所有已选分类执行 AND 匹配（用于筛选同时满足多个主要分类的项目）。
- 可以传入 `authorId` 或 `collectionId`（可与分类、标签、搜索、排序组合使用），分别将目录限定为指定作者的公开已发布作品或指定合集内的公开已发布作品。
- 可以重复传入 `tag`。按上述输入规则规范化并去重后，预设词和自定义词合计最多 12 个；第 13 个重复词不增加名额，第 13 个唯一词返回 400。
- 同一预设组内为 OR、不同预设组之间为 AND；每个自定义词各自为 AND。手输词只要命中预设词表，也按其预设组处理，不按输入来源变成自定义词。例如 `tag=人类&tag=精灵/半精灵&tag=温柔&tag=旅程甲` 表示“人类或精灵/半精灵”，且“温柔”，且“旅程甲”。
- 主类集合按枚举顺序、标签集合按规范化后的去重排序生成统一查询身份；参数重排、重复以及显式 `includeContained=false` 不改变其语义。目录查询、cursor scope 和[公开缓存身份](cache-design.md#目录筛选的规范化缓存身份)使用相同的规范化筛选值。
- 同一筛选集合的重排或重复可以继续使用原 cursor。改变主类集合、`includeContained`、标签、作者、合集、搜索、排序或有效统计周期后，旧 cursor 返回 400，应从第一页重新查询。
- `total` 是该次遍历首页的匹配总数，后续页沿用此值；重新从首页查询才重新计数。翻页仍按当前公开资格、筛选和排序读取作品；`total` 不保证期间无上下架或重排。以 `nextCursor` 是否为空判断是否还有下一页，不从 `total` 推断。缺少总数的无效 cursor 返回 400，应从首页刷新。

## 发现、项目和下载

以下路径以 `/api/v1` 为前缀。公开读取不要求会话；私有发布内容的读取权限由各 handler 和 storage 判定。

公开项目的 `updatedAt` 表示当前发布修订的发布时间，草稿编辑不会改变该值或按更新时间的排序。人工批准和自动发布在切换发布版本时原子更新该时间；历史数据按当前修订的最近批准时间回填，缺失时回退至发布时间或修订创建时间。公开缓存可能暂时展示旧值。

| 方法和路径 | 输入、成功结果及特殊错误 |
| --- | --- |
| GET `/health` | 服务版本和 DB、R2、ASSETS 绑定是否存在；不是依赖连通性检查。 |
| GET `/home` | 返回 `site`、`discovery`、`projects` 三段；发现栏读取 `discovery.data`。每段为 `{ok:true,data}` 或 `{ok:false,error}`（存储配额超限时 `error.code` 为 `quota_exceeded`）。全部成功为公开 200；部分失败为 no-store 200；全部失败时若任一段因 `quota_exceeded` 失败则返回 no-store 503 `quota_exceeded`，否则为 no-store 500。`sort` 只影响 `projects` 段：省略或 `published` 等价于无筛选的 `/projects`；工坊首页使用 `updated`，等价于 `/projects?sort=updated`。 |
| GET `/projects` | `limit` 1–50 默认 25；`cursor`、`sort`、`period`、可重复的 `projectType`、`includeContained`、`onlyRecommended`、`authorId`、`collectionId`、可重复的 `tag`、`search`；组合语义和 12 词上限见[目录筛选与游标](#目录筛选与游标)。每项摘要含 `editorialRecommended` 及 `counts.recommendations`（近 90 天当前发布版非作者非空推荐数）。非法查询或 cursor 400。 |
| GET `/collections/:id` | 公开合集摘要（含作者、公开已发布项目数量与更新时间，见 `collectionSummarySchema`）；无公开已发布项目或不存在时返回 404。 |
| GET `/authors/:id` | 作者公开主页摘要（作者资料、公开已发布项目数及名下包含至少 1 个公开已发布项目的公开合集列表）；作者不存在或无公开已发布作品时返回 404。 |
| GET `/projects/batch` | 唯一 `ids` 参数为逗号分隔的 1–50 个 ID，trim、去重并按字典序排列；响应 `{items,missingIds}`，隐藏或不存在的项目只列入 missingIds。空项、重复参数或未知非 tracking 参数为 400。项目可带逐条 Token 标注，每批合计最多 512 KiB。超出预算的作品只返回总量，另附 `tokenEntriesOmitted: true`。 |
| GET `/projects/:id` | 已发布项目详情不含变量清单（含该项目所属的公开合集徽标 `collections`）；不存在或不可公开访问 404。 |
| GET `/projects/:id/entries` | 已发布项目条目索引；不存在 404。 |
| GET `/projects/:id/preview/:kind` | Bearer；kind 为 `worldbook`、`regex` 或 `start` 时返回条目预览，`variables` 返回当前发布版的 `{versionId, variableUsage}`；无会话 401，启用 Turnstile 且缺少或校验失败 `X-Turnstile-Token` 时返回 403 `turnstile_required`，验证服务异常返回 503 `turnstile_unavailable`，kind 无效 400，不存在 404。 |
| POST `/projects/:id/acquisitions` | Bearer、`Idempotency-Key` UUID v4，头 `X-Client-Version`、`X-Client-Channel: stable\|staging` 与非公开构建令牌头 `X-Client-Build-Token` 必须同时匹配当前频道；201 返回 project、release、downloads。若有作者标注，project 包含所选发布版的总量及逐条标注。新版网页用查询参数 `versionId` 指定选中的发布版。若已有其他发布版取代它，返回 409 且不计入获取次数。旧请求省略时取当前发布版。网页核对清单并按原始字节校验每个文件的大小和 SHA-256。启用 Turnstile 且缺少或校验失败 `X-Turnstile-Token` 时返回 403 `turnstile_required`，验证服务异常返回 503 `turnstile_unavailable`；版本或构建令牌缺失、不匹配均返回 426 且不计获取次数，发布版不可访问 404。 |
| GET `/turnstile/config` | 公开；返回 `{enabled, siteKey}`，仅在服务端同时配置 `TURNSTILE_SITE_KEY` 与 `TURNSTILE_SECRET_KEY` 时 `enabled` 为 `true`。 |
| GET `/downloads/:projectId/:versionId/:kind` | Bearer；直接实时验证登录、可见性、当前发布版和文件关联，返回文件流；无登录 401，启用 Turnstile 且缺少或校验失败 `X-Turnstile-Token` 时返回 403 `turnstile_required`，验证服务异常返回 503 `turnstile_unavailable`，不可访问／文件缺失 404。读取可重复，不签发或消费授权票据。 |
| GET `/recommendations` | `{items}` 推荐列表；按更新时间倒序取最多 20 项，不适用下述 discovery 专有的 90 天、非作者、非空评语条件。 |
| GET `/site` | 站点内容（`siteContent`）。 |

含正则的新提交在送审事务中将工坊编号冻结到 `project_versions.regex_keys`。获取接口随 `release.regexKeys` 返回按文件顺序排列的编号。文件哈希相同可完整沿用上一发布版的编号。重传后，在同项目上一发布版与本版中先按双方唯一的完整规范化正则名称（只忽略带工坊标记的当前或上一版项目外层前缀，保留作者未加标记的方括号；更早的旧项目名不再猜测）沿用编号；剩余未配对规则再按双方唯一的行为匹配。行为匹配忽略名称、备注和作者 ID，保留行为选项、数组顺序和未知字段。两轮均不能唯一配对时发新号，不恢复此前已丢失的编号。原始文件和旧版索引格式不变，旧版没有映射时省略此字段。

网页遇到获取请求传输失败、成功响应 JSON 损坏，或无业务码的 502、503、504 时，沿用同一请求号重试一次。重试前检查会话，不重用一次性验证码。登录变化、业务冲突和限流不自动重发。此重试不执行酒馆写入。

一次逻辑获取由客户端生成一个 UUID v4，网络重试必须复用同一键，独立获取使用新键。POST 按用户、版本、UTC 日汇总，重复键不递增；世界书和正则 GET 不额外计数。每用户每版本每日最多 128 次不同逻辑获取，以有界 JSON 保存当天幂等键，达到上限返回 429，既有键重试仍成功。项目累计和日汇总计逻辑获取次数，不宣称字节传输完成。旧项目日指标保留为历史权威，不补造旧用户／版本下载记录。URL 本身不授予权限；每次 GET 都需有效 Bearer，并在打开对象后重查授权和发布指针。

幂等键按用户与项目范围生效。重试只返回原来获取的发布版，不重新计数；当前取件规则仅允许仍可访问的当前发布版，因此新版替代、撤回或权限变化使原版不可取时，返回 409 `conflict`，不发取件链接。刷新后用新键明确发起新获取；没有历史获取且发布版不可访问时仍为 404。

用户日统计记录所有授权逻辑获取；公开下载指标只统计公开项目的非作者普通玩家获取，作者、reviewer／owner 和私有访问不贡献公开指标。

推荐写入使用 `PUT /api/v1/recommendations/:projectId`，Bearer 和 JSON `{projectVersionId,comment,durationDays?}`；已归档项目不接受新增或编辑推荐（404），已有推荐仍可撤回。所有角色均禁止推荐自己的项目（403 `details.reason="self_recommendation"`），且均必须填写非空 `comment`（缺评语 400 `details.reason="comment_required"`）。普通玩家（`member`）仅在当前订阅该项目时可新增或编辑当前公开发布版的推荐，同一用户／版本保留一条，取消订阅立即失去写入资格，但已有推荐不自动删除，仍可以 `DELETE` 携带同一版本 JSON 撤回自己的记录。`reviewer` 与 `owner` 免订阅，支持 `durationDays`（`14` 或 `30`，默认 `30`），仅在首次插入时写入 `expires_at`（修改同版本评语保留原 `created_at` 与 `expires_at` 不延长期限）；`reviewer` 同时生效的公开当前版未到期编辑推荐上限为 5 个，超限返回 409（`details.reason="recommendation_quota_exceeded"`），`owner` 无上限。匿名 401，普通玩家未订阅 403，版本过期或项目不可访问 404。登录时若配置了 `DISCORD_FEATURED_CREATOR_ROLE`，会同步 `users.is_featured_creator`（失败时 fail-open 不阻断登录且不覆盖原值）。

发现每批仅对当前公开、未归档且有当前发布版本的作品评分；若超过 5,000 个，按首次公开时间倒序取最近 5,000 个（无日期排末、同一时间按项目 ID 倒序）。发现响应包含 `batchId`、`scheduledAt` 和项目条目（`five-pool-v2`，五池：`recommended` 编辑推荐、`verified` 口碑佳作、`hot` 近期热门、`new` 新鲜上架、`underexposed` 小众发掘，默认每批 15 项；若批次中含编辑推荐则第 1 位优先展示编辑推荐）。仅 discovery 的 `items[].recommendations` 使用以下投影合同（也适用于 `/home` 中的 discovery 段），不应推广到独立 `GET /recommendations`：

- 完整返回当前仍公开、未归档且未删除项目、对应批次快照 `(project_id, project_version_id)` 的有效推荐：推荐者不是项目作者，记录创建于最近 90 天内，且 `comment.trim()` 非空；编辑评语不刷新创建时间窗口或到期时间。作品在时段内发布新版本时继续完成当前展示时段，并沿用批次快照版本的实时有效推荐投影，下一批次再切换至新版本。
- 每条为 `{id,curator:{id,name,avatarUrl},comment,projectVersionId,tier,expiresAt?}`（`tier` 为 `editorial` / `creator` / `player`），使用推荐者当前名称与头像，按层优先级（生效编辑推荐 > 90 天内已到期编辑推荐 > 认证创作者 > 普通玩家）再按 `created_at DESC, id ASC` 排序；没有符合者时为 `[]`。同一存续记录编辑保留 ID，删除后重建不保证复用原 ID。
- 展示读取不重算批次冻结的选取分数或贡献。撤回、评语、推荐者资料或版本变化在后续源投影读取时使用当前已提交记录；公共缓存 TTL 内仍可能短暂显示旧内容。默认公开 TTL 为 60 秒且可配置，不保证 HTTP 立即可见或全球同步撤回，见[运行配置](runtime-configuration.md#失效与撤回)。

订阅沿用 `project_subscriptions` 的 `(project_id,user_id)` 唯一当前关系：订阅 `INSERT OR IGNORE`，取消订阅 `DELETE`，不保留历史资格行或事件日志。重复操作幂等，重新订阅按新的订阅时间排序；`subscriptions_count`（含公开、作者和管理目录）由同一写入内的插入／删除触发器维护，当前列表使用已有用户／时间索引。推荐写入及审计在同一 D1 batch 内原子校验当前订阅关系与当前公开版本；拒绝时不写推荐或审计，也不重算冻结贡献。取消订阅不修改已有推荐、公共展示条件或冻结贡献。

离线工具保留源中的当前订阅行、计数及非目标字段，拒绝无法解释的源字段；不以下载、安装、评分或过去订阅的猜测补造关系。

可执行示例（设置 `BASE`，需 `curl` 和 `jq`）：

```sh
curl -fsS -G "$BASE/api/v1/projects" --data-urlencode 'limit=10' > /tmp/workshop-page.json
CURSOR=$(jq -r '.nextCursor // empty' /tmp/workshop-page.json)
[ -z "$CURSOR" ] || curl -fsS -G "$BASE/api/v1/projects" --data-urlencode 'limit=10' --data-urlencode "cursor=$CURSOR"
```

## 当前用户与互动

下表均需 Bearer，缺失或失效 401。项目不可互动或不存在时互动操作返回 404。

| 方法和路径（`/api/v1/me` 下） | 输入与结果 |
| --- | --- |
| GET `/` | 当前用户、角色、使用政策确认状态（`policy.currentVersion`、`acceptedVersion`、`acceptedAt`、`accepted`）、创作权限标记 `canAuthor`、未读收件箱计数 `unreadNotificationsCount` 与按类型拆分的 `unreadNotificationsByKind`（上限 100；未签政策或封禁态为 0 / `{}`），见 `meResponseSchema`。未完成政策确认时仍返回 200 供客户端拉起确认流程。 |
| POST `/policy-acceptance` | JSON `policyAcceptanceInputSchema`（`agreed: true`、`version` 为当前要求版本、`answers` 为 3 道单选题选项 ID）；全部答对记录同意版本与时间并写审计事件 `member.policy_accept`，返回 `policyAcceptanceResponseSchema`（`{ policy }`）；版本不匹配或任一题答错返回 400（`details.incorrectQuestionIds`）。 |
| GET `/submission-token` | 只读路由（绕过 `WriteBarrier`）；需真实 Discord 会话（拒绝 `cw_sub_*`）、未封禁且已同意当前政策；返回当前账号唯一投稿令牌的元数据（`{ token: { tokenPrefix, expiresAt, createdAt, updatedAt, lastUsedAt, expired } \| null }`），不回显明文。 |
| PUT `/submission-token` | 需真实 Discord 会话（拒绝 `cw_sub_*`）、未封禁、已同意当前政策，且满足自有 Discord 社区成员资格（配置 `DISCORD_AUTHOR_GUILD_ID` 时）；JSON `{ expiresInDays?: 1..90 }`（默认 30）；原子生成或刷新本账号唯一投稿令牌（旧令牌立即作废），仅本次响应返回明文 `token` 与 `status`。 |
| DELETE `/submission-token` | 需真实 Discord 会话（拒绝 `cw_sub_*`）且未封禁（允许未签新政策用户吊销旧令牌）；立即删除当前账号的投稿令牌，返回 204。 |
| GET `/collections` | 当前作者名下全部合集列表（含项目 ID 顺序与公开项目数）。 |
| GET `/projects` | 当前用户可管理的作者项目列表（每项含 `collectionIds`）。 |
| GET `/projects/:id/submissions` | 项目投稿历史，无权或不存在 404。 |
| GET `/subscriptions` | 当前仍订阅且可公开访问的项目 `{items}`。 |
| GET `/recommendations` | 当前用户生效中的编辑推荐列表 `{limit,items}`（`reviewer` `limit=5`，`owner` `limit=null`，按 `expiresAt` 升序；普通成员返回空列表）。 |
| GET `/notifications` | 只读路由（绕过 `WriteBarrier`）；查询当前用户已生效的站内收件箱消息（`created_at <= now`），参数 `limit`（1–50，默认 20）、`cursor`（畸形返回 400）、`unreadOnly`（`1`/`true`）、`kinds`（逗号分隔的有效消息类型，非法值返回 400），返回 `{items,nextCursor,unreadCount,unreadByKind}`（`unreadCount` 与 `unreadByKind` 均在上限 100 的最新未读集合上统计）。 |
| GET `/notifications/unread` | 只读路由（绕过 `WriteBarrier`）；返回 `{unreadCount,unreadByKind}`（上限 100），供前端长间隔刷新未读提示点。 |
| POST `/notifications/read` | `notificationsReadRequestSchema`（`{all:true,before?:ISO,kinds?:NotificationKind[]}` 或 `{ids:string[]}`，最多 50 条）；`before` 规范化并与当前时间取小，不提前已读未来预构建通知；传入 `kinds` 时仅标读对应类型；返回 `{updated,unreadCount,unreadByKind}`。 |
| GET `/state` | `ids` 为逗号分隔项目 ID，最多 50 个；仅返回可公开访问的项目，含本人互动状态和同次读取的项目总数 `counts.likes`、`counts.subscriptions`（旧版响应可能没有 `counts`），不返回评分或体验文字。`subscribed` 为当前订阅状态，已归档项目返回 `archivedAt`；`recommendationEligible` 为 `!archivedAt && !isAuthor && (isStaff || subscribed)`；`recommendation` 为本人对当前发布版的 `{projectVersionId,comment,expiresAt?}` 或 `null`，取消订阅后仍返回已有记录供撤回。不会返回他人的推荐草稿。 |
| PUT、DELETE `/likes/:id` | 添加或取消点赞，204。 |
| PUT、DELETE `/subscriptions/:id` | 添加或取消当前订阅，204；重复操作幂等。普通玩家订阅未归档的他人作品后获得推荐写入资格，取消订阅立即撤销新增／编辑资格，但不删除已有推荐；本人仍可撤回。 |
| GET `/experience-notes/:id` | 本人版本体验备忘，见 `experienceNotesResponseSchema`；返回当前发布版本（未记录时 `note: null`）及本人已记备忘的历史版本。 |
| PUT `/experience-notes/:id/versions/:versionId` | JSON `experienceNoteInputSchema`：`rating` 为 1–5 整数，`comment` 可选、最多 2000 字符。明确保存该版本，成功 204；无效 JSON 或输入 400。省略 `comment` 保留原文字，显式空串清空。支持下述可选写入条件。 |
| DELETE `/experience-notes/:id/versions/:versionId` | 仅删除本人该项目、该版本的备忘，成功 204；支持下述可选 JSON 写入条件，不可访问时 404。 |

### 个人版本体验备忘

- 只有当前登录者能读取、修改或删除自己的记录；作者、管理员及其他用户不会因此获得读取权限。匿名访问 401，所有备忘响应和写入均 `no-store`。公开详情、列表、计数与推荐没有评分或体验文字投影。
- 项目必须仍为公开、未删除且有已发布版本。新记录只能写当前发布版本；历史版本只能维护本人已经存在的备忘，不枚举其他历史或草稿版本。缺少版本、版本不存在、跨项目版本或未获准版本均不创建记录；不自动采用“最新版”。历史备忘删除后不能凭旧版本 ID 重新创建。
- 版本备忘的 PUT 可附 `expectedNote`，DELETE 可发送 JSON `{ expectedNote }`。值是本人上次读到的完整 `note`（`rating`、`comment`、`createdAt`、`updatedAt`）；`null` 表示该版原无记录，省略则沿用无条件写入的旧客户端行为。条件与写入在同一次数据库操作中比较，不匹配返回 412 `precondition_failed`，不变更记录，也不在错误中附带备忘。版本不再可访问时仍为 404；删除原本就不存在的记录时也为 404。界面可读取最新值并保留本地草稿供用户处理，不自动重试写入。
- `project_experience_notes` 以 `(user_id, project_version_id)` 唯一，以同项目的 `(project_id, project_version_id)` 外键约束版本归属。发布新版本不会复制、覆盖或迁移旧体验；界面默认显示当前版本，使用“查看版本备忘”切回自己的历史记录。

## 作者写入和并发

世界书对象条目按对象键定位为 `object:<键>`。数组条目按 `uid`、`extensions.cw_entry_id`、`extensions.cw_entry_key` 的顺序选取非空标识，已有 `uid:` 前缀不重复拼接，无有效标识时回退到 `index:<下标>`。普通 `id` 不参与世界书定位。上传和安装共用定位规则，历史发布文件保持原样。

同一文件中计算出的条目标识不得重复。世界书的正文、名称和备注若提供须为字符串，`extra` 和 `extensions` 可为空值或对象。导入应移除工坊内部注册表和旧正则清单。仅名称相同的私人笔记不会被视为注册表。

下表均在 `/api/v1/projects` 下，需要 Bearer 和相应项目作者或 owner 权限。请求 JSON schema 见 [authoring.ts](../../packages/contracts/src/authoring.ts)。配置 `DISCORD_AUTHOR_GUILD_ID` 后，普通 `member` 若未加入该自有社区服务器（`users.in_home_guild = 0`），所有创建、编辑、上传、改可见性、提交与合集写入接口（`POST /projects`、`PATCH /projects/:id`、`PATCH /projects/:id/visibility`、`POST /projects/:id/versions`、`PUT /projects/:id/versions/:versionId/files/:kind`、`DELETE /projects/:id/versions/:versionId/entries/:kind/:entryKey`、`PUT/DELETE /projects/:id/gallery/:slot`、`POST /projects/:id/versions/:versionId/submit`、`PUT /projects/:id/collections`、`POST/PATCH /collections`）均返回 403 `forbidden`（`details.reason="author_guild_required"`）；但读取已有草稿／文件、撤回待审提交、删除旧项目（`DELETE /projects/:id`）与删除旧合集（`DELETE /collections/:id`）仍保持放行，`reviewer`/`owner` 不受此限制。项目 `discordThreadUrl` 仅允许 `DISCORD_AUTHOR_GUILD_ID` 对应服务器（未配置时回退至 `DISCORD_ALLOWED_GUILD_IDS`）。所有需要版本的操作发送 `If-Match: <rowVersion>`，接受正整数或加引号的正整数；先读取草稿或使用上次写入响应中的新 `rowVersion`。缺少、格式错误或版本过期通常返回 412；部分版本冲突的 `details` 含 `resource`、`expectedVersion`、`currentVersion`。刷新草稿并重新协调变更，不要盲目覆盖。提交冻结的版本不可编辑；元数据更新和新版本创建可能返回 429。

项目元数据中的建议搭配 `recommended` 最多 50 项，每项可选 `note` 经 trim 后最多 300 字符，见 [catalog.ts](../../packages/contracts/src/catalog.ts)。这些是输入校验上限；“软关系”只表示建议搭配不阻断安装，客户端不会沿该关系自动解析或下载目标。

创建项目、保存草稿或创建新版本时，若新填或改动 `authorTokenEstimate` 中同一项目级或条目级的常态与最高占用，最高上限不得小于常态上限（单值的上下限相同，允许范围交叠）。只填一项或留空仍可；旧标注若未修改可继续读取、保存其他资料或随版本继承。新标注不符合该边界返回 400，`error.details` 指明对应字段，不写入数据。

提交审核时，若有逐条标注但缺少总量，系统用送审版本的世界书补齐可计算的常态或最高占用。已有总量保留。纯动态内容缺少对应估算或合计不符合上述规则时，缺项留空。

| 方法和路径 | 输入及结果 |
| --- | --- |
| POST `/` | `createProjectSchema`，必填主分类，`includedTypes` 省略为 `[]`；201 返回 project、rowVersion、workingVersionId。可选请求头 `Idempotency-Key`（UUID v4，每次新建使用新值）；同一作者用同键和同一份经校验的请求体重试（可选字段的省略与显式传值请保持一致），只返回仍未改动的原草稿。资料不符或原稿已修改、删除或恢复时返回 409，不覆盖或重建；无键仍按每次新建处理。[分类／标签](#项目分类与标签)、其他元数据或 Discord 线程 URL 不合法 400。 |
| GET `/:id/draft` | 返回项目、rowVersion、workingVersionId、latestSubmission、`collectionIds`；不存在或无权 404。 |
| PATCH `/:id` | If-Match、`patchProjectSchema`；省略的分类／标签字段保留原值，合并后仍须满足[分类／标签合同](#项目分类与标签)；成功返回 versionId、rowVersion，需重读 draft 获取完整项目；冻结 409。 |
| DELETE `/:id` | If-Match；项目作者、reviewer 或 owner 软删除，204。 |
| DELETE `/:id/drafts/:workingVersionId` | If-Match 为十进制安全正整数（不带前导零，可用成对双引号包裹）；仅项目作者可快捷软删除从未发布、从未送审的私有草稿，204。含迁移导入版本的项目不提供该操作。工作版本和状态均在写入时重新校验；过期版本 412，不符合草稿条件 409。不删除历史版本或对象存储中的原始文件；不可用于丢弃已发布项目的新版本。 |
| PATCH `/:id/visibility` | If-Match、项目作者、reviewer 或 owner，`{"visibility":"public"}` 或 `private`；返回 rowVersion。 |
| POST `/:id/versions` | If-Match、`patchProjectSchema`；201 返回 versionId、rowVersion。 |
| GET `/:id/gallery` | 作者图片及 rowVersion。 |
| PUT `/:id/gallery/:slot` | If-Match、图片原始字节；slot 为 0 或 1；返回 rowVersion、sha256、bytes、mime。 |
| DELETE `/:id/gallery/:slot` | If-Match；删除图片并返回结果。 |
| GET `/:id/versions/:versionId/files/:kind` | 返回原始文件；kind 为 `worldbook`、`regex`、`start`、`cover`。 |
| PUT `/:id/versions/:versionId/files/:kind` | If-Match、原始文件字节；返回 `uploadResponseSchema`；无效内容 400，非工作版本或已冻结版本 404，前置查询后发生编辑状态竞态可返回 409。 |
| DELETE `/:id/versions/:versionId/entries/:kind/:entryKey` | If-Match，kind 为 `worldbook`、`regex` 或 `start`，entryKey URL 编码；成功返回 `versionId`、`rowVersion` 和 `entryCount`，删除世界书条目时另返更新后 `authorTokenEstimate`（为 `null` 则该版本没有手填估算）。缺少字段代表旧响应，不能据此清空或重写估算。不能从该版本删除时 409。 |
| POST `/:id/versions/:versionId/submit` | If-Match、`submitProjectSchema` JSON；201 返回 submissionId、status、checkStatus、rowVersion。仅工作版本可提交，冻结或状态冲突 409；验证服务不可用 500。 |
| POST `/:id/submissions/:submissionId/withdraw` | If-Match；返回结果，已处理或状态变化 409。 |
| PUT `/:id/collections` | JSON `projectCollectionsUpdateSchema`（`collectionIds`，可选 `expectedCollectionIds`）；项目作者或 owner 可整单替换项目所属合集，不消耗或递增项目 `rowVersion`。当前编辑器随保存提交原始归属集合 `expectedCollectionIds`（不比较顺序），提交时若不匹配则返回 412，不改变关系、合集更新时间或审计；先重新读取并人工核对再保存。旧客户端可省略，省略时无法识别发请求前已过期的编辑。项目不可操作返回 404，合集无效或不属于项目作者返回 403，容量不足返回 400；所有拒绝均不改变已有关系。 |

此外，作者合集管理位于 `/api/v1/collections` 下（需已通过政策确认的 Bearer 会话，契约见 [authoring.ts](../../packages/contracts/src/authoring.ts) 与 [catalog.ts](../../packages/contracts/src/catalog.ts)，上限见 [collections.ts](../../packages/domain/src/collections.ts)）：

| 方法和路径（`/api/v1/collections` 下） | 输入及结果 |
| --- | --- |
| POST `/` | `createCollectionSchema`（标题、可选简介、可选本人项目 ID 列表）；每位作者最多 50 个合集、每合集最多 200 个本人未软删项目；包含非本人项目返回 403；201 返回 `AuthorCollection` 并写审计 `collection.create`。 |
| PATCH `/:id` | `patchCollectionSchema`；合集作者或 owner 可更新标题、简介或有序 `projectIds`（仅限该合集作者拥有的未软删项目，否则 403）；编辑器提交 `expected`（打开编辑时的原始 `title`、`description` 和有序 `projectIds`），在同一事务中核对三项；任何一项不符返回 412，不写入合集、成员关系或审计。应保留草稿，重新读取并人工核对，不能直接重试覆盖。为兼容旧客户端可省略 `expected`，此时无法检测请求前的过期编辑。成功返回更新后的 `AuthorCollection` 并写审计 `collection.update`，不存在或无权 404。 |
| DELETE `/:id` | 合集作者或 owner 软删除合集（设置 `deleted_at` 并清空 `collection_projects` 关联，不删除其中的项目）；204 并写审计 `collection.delete`，不存在或无权 404。 |

上传封面（`PUT …/files/cover`）可同时传入三个查询参数：`coverPositionX`、`coverPositionY`（各 0–100）和 `coverZoom`（1–3）。三项须同时给出且各一次，否则返回 400；全部省略时保留原构图，兼容旧客户端。传入后，封面和构图在同一次版本校验及写入中生效，成功响应的 `coverCrop` 返回这三项；不保存其他草稿资料。

文件上传需正数 `Content-Length`。worldbook、regex 和 start 接受 `application/json` 或 `text/plain`，上限 10 MiB，服务端验证内容（其中 `worldbook` 按项目主分类与标题将条目名规范化为 `[工坊][DLC][类别][组名]` 格式，`start` 严格校验 `destiny-start-content` schemaVersion 1 结构并规范化外层 `id` 与 `[工坊]` 包名）；cover 和 gallery 均接受 PNG、JPEG、WebP，上限 1 MiB，且实际图片格式必须匹配声明 MIME、尺寸上限 4096×4096（gallery 的 slot 为 0 或 1；公开画廊副本撤回未完成时上传或删除返回 409 `conflict`）。字节超限（及 cover 尺寸超限）返回 413，gallery 格式／尺寸／slot 校验失败返回 400，MIME 不支持返回 415。请求体直接为文件，不是 multipart。

示例：已登录且有写入权限，使用一个合法 worldbook JSON 文件，依次读取版本、上传并提交；每次变更后使用返回的新版本：

```sh
DRAFT=$(curl -fsS -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/projects/$PROJECT_ID/draft")
CONTENT_VERSION_ID=$(printf '%s' "$DRAFT" | jq -r '.workingVersionId')
VERSION=$(printf '%s' "$DRAFT" | jq -r '.rowVersion')
UPLOAD=$(curl -fsS -X PUT -H "Authorization: Bearer $TOKEN" -H "If-Match: $VERSION" -H 'Content-Type: application/json' --data-binary @worldbook.json "$BASE/api/v1/projects/$PROJECT_ID/versions/$CONTENT_VERSION_ID/files/worldbook")
VERSION=$(printf '%s' "$UPLOAD" | jq -r '.rowVersion')
curl -fsS -X POST -H "Authorization: Bearer $TOKEN" -H "If-Match: $VERSION" -H 'Content-Type: application/json' -d '{}' "$BASE/api/v1/projects/$PROJECT_ID/versions/$CONTENT_VERSION_ID/submit"
```

提交还受项目元数据、内容检查和确认要求约束，示例文件不满足实际发布要求时会返回校验错误。示例中的空对象使客户端 gate 为 `missing`，成功提交后为 `pending`、`needs_human`，不会排队自动检查；客户端 gate 为 `pass` 或 `warn` 才排队，服务端检查未阻断时可能自动发布。

客户端检查器版本使用 `checkerVersion` 提交，持久化为 `automated_reviews.client_checker_version`；管理详情分别返回 `clientCheckerVersion` 与服务端 `checkerVersion`。

当前工作版本一旦成为已发布版本，即使历史导入没有重建提交／审核记录，也视为冻结：不能原地修改元数据、替换文件、删除条目或重复提交。先创建后继工作版本；新版本号按该项目全部历史版本的最大编号加一分配，并以项目行版本 CAS 阻止并发创建两个后继。未提交且未发布的草稿仍可原地修改元数据。

### 作者投稿专用令牌与 AI Agent 自更新清单

- **投稿专用令牌（`cw_sub_*`）**：每账号同时最多保留 1 个有效令牌（默认 30 天、最长 90 天，仅存 HMAC-SHA256 哈希；不自动续期）。通过 `Authorization: Bearer cw_sub_...` 调用时，网关 `/api/*` 中间件与底层会话查询双重执行严格白名单：仅放行 `GET /api/v1/me`、`GET /api/v1/me/projects`、`GET /api/v1/me/projects/:id/submissions`、`POST /api/v1/projects`、`GET /api/v1/projects/:id/draft`、`PATCH /api/v1/projects/:id`、`POST /api/v1/projects/:id/versions`、版本文件与画廊读写删、草稿条目删除、`POST /api/v1/projects/:id/versions/:versionId/submit` 及 `POST /api/v1/projects/:id/submissions/:submissionId/withdraw`；其余所有接口（含删除项目/草稿、改可见性/归档、合集、互动、下载、审核与管理、管理令牌自身）一律返回 403 `forbidden`（`details.reason="submission_token_scope"`）。
- 投稿令牌鉴权始终将有效角色降级为普通 `member`（即使由 `reviewer`/`owner` 签发，也不能访问或修改他人作品；同时保留管理员投稿本人作品的社区资格），且实时校验封禁状态、最新政策同意与自有社区成员资格。
- **AI Agent 公开只读自更新入口**（均绕过 `WriteBarrier`、`Cache-Control: no-store`、CORS `*`，严禁携带令牌访问）：

| 方法和路径（`/api/v1/agent/submission` 下） | 说明 |
| --- | --- |
| GET `/manifest` | 返回 `skillVersion`、`updatedAt`、`apiBaseUrl`（优先取 `PUBLIC_ORIGIN`）、`cardCompatibility`（明确标注适用本体卡版本与宿主基线）、令牌策略、`skill.md`/`submit.mjs`/`pack.mjs`/`meta.json`/版本化 `browser-checker.js` 以及 `references[]`、`schemas[]` 按需索引（含 URL 与 SHA-256）。 |
| GET `/skill.md` | 作者投稿 Skill 文档（响应时自动注入当前环境 `PUBLIC_ORIGIN`，要求 AI 每次调用前先检查 `/manifest` 更新、创作前与作者确认目标本体卡版本、送审前确认已在酒馆实测）。 |
| GET `/submit.mjs` | 零依赖 Node.js 18+ 投稿辅助脚本（提供 JSON 语法/体积/图片魔数基础校验、`refs`/`ref`/`schemas`/`schema` 按需拉取、`check` 调用工坊官方 `browser-checker.js` 含变量声明检查并生成送审体，以及完整草稿/上传/删条目/送审/撤回命令）。 |
| GET `/pack.mjs` | 零依赖 Node.js 18+ 世界书与正则打包/解包脚本（`unpack-worldbook`/`pack-worldbook`/`unpack-regex`/`pack-regex`，支持文件夹 + Markdown YAML frontmatter 双向无损转换）。 |
| GET `/meta.json` | 由 `@workshop/domain` 实时导出的主分类、预设标签组、大小上限与检查器元数据。 |
| GET `/refs/:id` | 按需读取指定创作者参考文档 Markdown（支持 `/:id` 或 `/:id.md`，严格白名单匹配 `manifest.references[]` 中的 `id`，未知返回 404）。 |
| GET `/schemas/:id` | 按需读取标准 JSON Schema（支持 `/:id`、`/:id.json` 或 `/:id.schema.json`，涵盖 `project-metadata`、`start-pack`、`stat-data`，未知返回 404）。 |

## 审核和管理

路径前缀 `/api/v1/admin`。除标注 owner 的操作外，均需 reviewer 或 owner；未登录 401、角色不足 403。JSON 输入与响应见 [admin.ts](../../packages/contracts/src/admin.ts)。

| 方法和路径 | 输入及结果 |
| --- | --- |
| GET `/submissions` | `status` 为逗号分隔状态，默认 pending；`limit` 默认 20、最大 100，`cursor` 可选。返回 counts、items、nextCursor。 |
| GET `/submissions/:id` | 投稿详情，不存在 404。 |
| GET `/submissions/:id/files/:kind` | worldbook、regex、start、cover 原始文件；无效 kind 400，文件不存在 404。 |
| GET `/submissions/:id/diff` | 投稿 diff，不存在 404。 |
| POST `/submissions/:id/recheck` | 重新排队检查，202；已解决或检查进行中 409。 |
| POST `/submissions/:id/review` | `adminReviewRequestSchema`，approve 或 reject；拒绝必须有非空理由，客户端 gate 为 `block`、`missing` 或服务端 gate 为 `block` 时批准也必须有非空理由，否则 400。成功 201 `{id,status}`，不存在 404，状态冲突 409。审核界面对人工批准要求至少 8 字说明。 |
| GET `/projects` | `limit`、`cursor`、`search`、`projectType`、`includeDeleted=true`；管理项目列表。 |
| POST `/projects/:id/restore` | reviewer 或 owner；需 `If-Match: <rowVersion>`；将软删除项目原子恢复为 `deleted_at = NULL` 且强制 `visibility = 'private'`，`row_version` 自增并写审计 `project.restore`。返回 `{ok:true,rowVersion,visibility:"private"}`；未删除 409，版本冲突 412，不存在 404。 |
| GET `/members` | `limit`、`cursor`；成员列表（含 `bannedAt`、`banReason`）。 |
| PUT `/members/:id/role` | owner；JSON 例如 `{"role":"reviewer"}`，角色取值为 member、reviewer 或 owner；成功 `{ok:true}`；最后一个 owner 不能降级，返回 409。 |
| PUT `/members/:id/ban` | reviewer 或 owner；`adminBanRequestSchema`（`{banned:boolean,reason?:string}`，`reason` 最多 240 字）；禁止封禁自己或 owner，reviewer 仅可封禁/解封 member，owner 可封禁/解封 member 与 reviewer。写审计 `member.ban` / `member.unban`，返回 `{ok:true,bannedAt,banReason}`。被封禁账号保留登录态但除 `GET /api/v1/me`、`DELETE /api/v1/sessions/current`、`GET /api/v1/me/projects`、删除本人项目与删除本人合集外，其余鉴权业务接口一律返回 403 `account_banned`。 |
| GET `/audit-events` | `limit`、`cursor`、`action`；`action` 必须符合 `auditActionSchema`，未知值 400。事件按 action 判别 detail，读写复用 `adminAuditEventSchema`，不接受任意 JSON 冒充已知操作。 |
| PUT `/recommendations/:projectId` | reviewer 或 owner；`adminRecommendationUpdateSchema`，返回推荐内容（`reviewer` 仍受 5 个生效中编辑推荐名额限制）；项目不存在 404。 |
| DELETE `/recommendations/:projectId` | reviewer 或 owner；不传 `id` 时删除本人对该项目的推荐，传入可选查询参数 `?id=<recommendationId>` 时删除该项目下的指定推荐记录（用于内容治理）并写入审计；成功 204，不存在 404，无效参数 400。 |

操作审计不保存项目批准、拒绝或计数重算；批准与拒绝的权威记录属于审查表。迁移明确排除对应三种旧日志，原始备份不变。历史兼容信息修改统一为 `project.patch`，detail 保留来源表、原作者／目标标识及 beforeValue／afterValue；不因此恢复兼容字段。其余保留的历史管理操作使用明确的 `legacy.*` 枚举，不开放任意前缀。

自动检查的状态、尝试次数、租约、门禁、检查器版本、时间、耗时和最终报告键／哈希属于 `automated_reviews`；人工决定属于 `manual_reviews`，decision 是受约束的 approve/reject 文本。报告精确字节写入 `reports/{submissionId}/{sha256}.json` 后才保存引用，读取校验哈希：有 key 但对象缺失或损坏是错误；key、hash、cleaned_at 均为空表示尚未生成；key 为空而 hash 和 report_cleaned_at 有值表示已清理，hash 仅为历史指纹，不证明对象存在。详情保留结构化结论；当前完整报告缺失时 diff 不伪造检查项差异。每次领取有独立租约 token，过期尝试不能覆盖新报告、重新排队或发布。此处不实现报告 GC。

角色基线的 reference-set 读写接口已移除，不再用于内容重复检测；JSON 格式、安全策略、元数据检查和安装 diff 不依赖该接口。

定时清理目前仅生成只读预警：软删除项目、过期会话、已完成或过期 OAuth flow、孤立资产关联数和最老待处理时间。保留策略未定，不物理删除项目、审查证据或 R2 对象。

### 资源生命周期与删除责任（方案，非执行授权）

staging 可单独获准重建不授权清理 legacy、production、备份或用户内容；下面的期限、审批及执行器均未确定，不自动执行。责任人是未来维护者／数据所有者；每次操作需明确环境、账号、数据库和 bucket 身份，并由有权负责人批准候选与不可逆范围。

| 父对象／资源 | 引用与目标删除责任 | 保留及前提 |
| --- | --- | --- |
| 用户 | `projects.author_id`、`collections.author_id`、`project_versions.created_by`、`audit_events.actor_id` 等证据 `ON DELETE RESTRICT`；`sessions` 等纯附属 `ON DELETE CASCADE`；`site_settings.updated_by` `ON DELETE SET NULL` | 作者归属、合集归属、修订创建者、审计和人工决定默认保留，不能删除用户时抹掉证据；隐私／法定义务另行决定 |
| 用户的其他引用 | `submissions.submitted_by`／`withdrawn_by` 默认 `NO ACTION`；`manual_reviews.reviewer_id`、`recommendations.curator_id`、`download_daily_stats.user_id` `ON DELETE RESTRICT`；`oauth_flows.user_id` `ON DELETE SET NULL`；likes、experience notes、subscriptions `ON DELETE CASCADE` | 删除用户必须逐项处理阻断关系并保全证据；OAuth 准入证据及互动删除影响须另审 |
| 合集与成员关系 | `collections` 软删除设置 `deleted_at` 并清空关联；`collection_projects` 对 `collections` 与 `projects` 均为 `ON DELETE CASCADE` | 硬删除合集或项目会级联清理 `collection_projects`；公开视图只统计未软删合集中仍公开已发布的项目 |
| 项目纯派生／互动 | `project_likes`、`project_experience_notes`、`project_subscriptions`、`project_metrics_daily`、`project_search_tags`、`collection_projects` `ON DELETE CASCADE`；FTS 搜索索引由触发器维护 | 可级联不等于已批准硬删除；清理后复核触发器维护的搜索索引与聚合 |
| 项目 | `project_versions`、`submissions`、`assets`、下载、推荐、change signals 等业务记录 `ON DELETE RESTRICT`；纯关系允许 `CASCADE` | 软删除不等于硬删除；先明确恢复期和证据处理，清查全部依赖并人工批准 |
| 公开图片副本表与撤回门禁 | `public_cover_replicas`、`public_gallery_replicas` 记录公开 R2 副本状态；对应触发器（`public_cover_replica_guard`、`public_gallery_replica_*_guard`）在副本未撤回删除前阻断项目可见性／软删除／发布指针变更与画廊资产变更／删除 | 必须先确认公开 R2 副本已删除并移除副本行，才允许变更或回收底层项目或资产记录；`reserving` 等状态未决时保持阻断 |
| 版本 | 项目 working/published 指针是同项目、延迟检查的引用；投稿 version/base、assets、project_experience_notes 和其他业务证据 RESTRICT | 当前工作／发布版本、审核中的冻结版本及基线禁止直接回收；历史版本须先决定保留与可恢复策略 |
| 投稿 | automated_reviews、manual_reviews 是审核证据，RESTRICT | 不能靠父项目删除级联抹除审核结论和人工决定；先完成独立证据政策 |
| 资产与 R2 key | assets 是关联权威，版本可共享同一对象；报告及客户端分发等各自 key 也须纳入完整引用清单 | 不以某版本或前缀无引用断言对象孤儿；失败上传和替换旧图先只读列候选 |
| 自动报告 | checked_at、report_r2_key、report_hash、report_cleaned_at；共享 key 的所有引用均须检查 | 期限及仍待人工审核是否豁免待定；结构化结论和 hash 保留，禁止先删仍依赖原文的报告 |
| recommendation_batches、project_change_signals（历史表） | `recommendation_batches` 可能正在展示或用于机会衰减；`project_change_signals` 已停写停读（保留历史表，不做破坏性删表） | 先确定算法完整历史窗口及审计要求后定期限；已移除的曝光／点击 signals 不恢复 |
| sessions、OAuth flows、author_submission_tokens | session 与 `author_submission_tokens` 均按 `user_id` 关联用户（用户删除时 `ON DELETE CASCADE`）；flow 的状态、有效期和兑换是安全边界 | 过期／撤销后仍须确定安全追溯与秘密最小化期限，分别审批，不记录 secret、授权码或令牌 |
| 下载日记录、互动日汇总、审计 | 日记录可能承担幂等、限额、周期排序及累计统计；audit actor 和 manual review 是证据 | 先证明聚合／归档后的计数、窗口、幂等与追责不变；默认保留审计，不因软删除抹除 |
| 本地备份、冻结计划、临时文件、工作树 | 独立于线上资源；核验唯一恢复副本、输入指纹和未合并工作 | 保留根工作区归档和 legacy 原始备份；单独盘点审批，禁止将 staging 重建许可当成本地删除许可 |

未来执行器先生成只读预演：对象及大小、关联表和引用、资格理由、最老时间、候选数量／成本、保留政策版本、账号／环境／资源身份和可恢复性；冻结清单供负责人审阅。批准后限批、限速、记录每项操作 ID、原始 key/hash/checked_at、结果及错误，逐批复核，成本收益须按真实对象字节和请求量估算而非承诺节省。

D1 与 R2 不跨服务原子：单次 SELECT 无引用不防止删除瞬间重新引用，报告按 hash 相同重查也可能复用 key。执行前必须以覆盖所有写入和引用路径的互斥／删除墓碑等机制阻止新增引用，隔离／宽限后在保护内重新检查所有引用；无法证明保护完整则不删除。报告仅在资格成立且引用安全时删除，随后以 submission_id、原 checked_at、key、hash 条件 CAS 置空 key 并记录清理时间；删除成功而 CAS 失败时保留失败账本并停止相关对象处理，核对并发引用，按已验证备份恢复或在保护下重试；对象已不存在的删除可幂等，绝不吞掉错误或标记成功。若无有效备份，物理删除不可回滚；恢复演练成功前不可宣称可恢复。验收核对 D1 外键、存活引用与 R2 对象／hash、结构化审查、排行和幂等，记录剩余失败并人工处置。

站点和伴随脚本的管理写入不在 admin 前缀：

| 方法和路径 | 输入及结果 |
| --- | --- |
| PUT `/api/v1/site` | reviewer 或 owner；`adminSiteUpdateSchema`，提供 `siteContent`，返回站点设置；无效 400。 |
| GET `/api/v1/companion-scripts/:scriptId` | 公开读取当前伴随脚本版本，不存在 404。 |
| GET `/api/v1/companion-scripts/:scriptId/versions/:version` | 公开读取指定版本，不存在 404。 |
| PUT `/api/v1/companion-scripts/:scriptId/versions/:version` | owner；`companionVersionInputSchema`，创建 201、相同注册 200，不可变版本冲突 409；参数或输入无效 400。 |

## 客户端和静态资源

| 方法和路径 | 权限、结果及缓存 |
| --- | --- |
| GET `/api/v1/client/version` | 公开，`channel=stable\|staging` 默认 stable；返回 D1 当前频道的 `channel`、`revision`、`version` 等公开元数据（剥离 `buildTokenHash`），供发版核对，不判断宿主兼容性。不存在或无效频道 404。成功缓存 5 秒，错误 `no-store`；CORS `*`。 |
| GET `/api/v1/client/compatibility` | 公开，同上 channel、可选 `version` 与构建令牌 `token`；仅当版本与当前频道 `buildTokenHash` 同时匹配时返回 `compatible: true`，否则返回相应 `reason`（`version_required`、`version_mismatch`、`client_unverified`），并附带当前频道 `publishedAt`（响应不回显令牌或其哈希）；频道不存在时返回 200 且 `channel_unavailable`，无效频道 404。已配置频道的成功响应缓存 5 秒，不可用和错误响应 `no-store`。 |
| POST `/api/v1/client/startup-blocked` | 公开匿名计数，CORS `*`、`no-store`；按 `text/plain` 接收不超过 256 字节的 JSON `{"source":"script"\|"web","check":"layout"}`（CORS 简单请求，无自定义头）。仅从 `User-Agent` 归类 `engine`（`chromium`/`webkit`/`gecko`/`other`）、`major`（`0..999`，`0` 为未知）与 `platform`（`android`/`ios`/`desktop`/`other`）按 UTC 日累加 `startup_block_daily`，不保存原始 `User-Agent`、IP、Cookie 或任何个人标识。成功返回 204，请求体不合法返回 400 `bad_request`。 |
| GET `/client/stable/index.js`、`/client/staging/index.js` | 公开频道入口；`no-store`，CORS `*`；对象不存在 404。 |
| GET `/client/checker/v/:revision/:file` | 公开版本化 checker 文件，revision 为 8–64 位小写十六进制；file 仅允许 `browser-checker.js`、`manifest.json`、`NOTICES.txt`。默认一年 immutable，支持 ETag 和 `If-None-Match` 304，CORS `*`；TTL 可配置，设为 0 或非法值时 no-store。 |
| GET `/assets/*` | ASSETS 绑定提供的前端静态文件，成功为一年 immutable；未配置或不存在 404。 |
| GET `/api/v1/public-assets/*` | 仅当前公开发布的 cover/gallery；成功默认最多 60 秒，`stale-if-error=0`，CORS `*`；TTL 可配置，设为 0 或非法值时 no-store。权限不满足或对象缺失 404。 |
| GET `/api/v1/assets/*` | 公开图片也可读取；私有 cover 对作者、owner 及符合待审条件的 reviewer/owner 可见，私有 gallery 对作者或 owner 可见。成功 `private, no-store`、`Vary: Authorization`，无权或不存在 404。 |
| GET `/`、`/index.html` | `wrangler.jsonc` `run_worker_first` 显式包含 `"/"` 与 `"/index.html"`；Worker 从 `ASSETS` 获取 HTML 并在配置有效 HTTPS `PUBLIC_ASSETS_BASE_URL` 时将该源追加进 CSP `img-src`。维护屏障关闭时网关仍作为纯读返回首页 HTML，前端根据首页 API 的 `503 maintenance` 显示维护提示。 |

打开嵌入页面与本地安装门禁分离，见 [SillyTavern 宿主协议](host-protocol.md)。服务端 `/projects/:id/acquisitions` 独立校验当前频道、版本及构建令牌，不兼容或未通过客户端构建校验时拒绝且不记获取次数。

按日与引擎/主版本/平台读取启动拦截计数：

```sh
wrangler d1 execute workshop-prod --remote --command "SELECT day, source, engine, major, platform, count FROM startup_block_daily ORDER BY day DESC, count DESC LIMIT 100"
```

未匹配的 `/api/*` 返回 JSON 404；其他未知路径返回纯文本 404。版本文件设置 immutable 缓存头。响应头不保证平台缓存一定命中。
