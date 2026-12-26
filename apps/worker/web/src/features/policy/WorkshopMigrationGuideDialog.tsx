import { clsx } from "clsx";
import { useId, useState } from "react";
import { Button } from "../../components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { WorkshopLink } from "../../lib/WorkshopLink";
import { FAQ_ANSWER_CLASS, FAQ_DIALOG_BODY_CLASS, FAQ_ITEM_CLASS, FAQ_SUMMARY_CLASS } from "./WorkshopFaqDialog";

type GuideAudience = "player" | "author";

const GUIDE_CALLOUT_CLASS =
  "rounded-lg border border-accent/35 bg-accent/8 px-3.5 py-2.5 text-compact leading-relaxed text-ink [&_code]:rounded [&_code]:bg-white/7 [&_code]:px-1.25 [&_code]:py-px [&_code]:text-[0.92em] [&_code]:text-accent-strong";

export function WorkshopMigrationGuideDialogContent({
  onClose,
  communityInviteUrl,
  onOpenFaq,
}: {
  onClose: () => void;
  communityInviteUrl: string;
  onOpenFaq: () => void;
}) {
  const [audience, setAudience] = useState<GuideAudience>("player");
  const baseId = useId();
  const playerTabId = `${baseId}-player-tab`;
  const authorTabId = `${baseId}-author-tab`;
  const playerPanelId = `${baseId}-player-panel`;
  const authorPanelId = `${baseId}-author-panel`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>换站与 v4.3 兼容过渡指南</DialogTitle>
        <DialogDescription>适用于当前 v4.3.x 角色卡接入新工坊，待 v4.4 发布后同步更新</DialogDescription>
      </DialogHeader>

      <div className="px-5 pt-3">
        <div
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white/3 p-1"
          role="tablist"
          aria-label="选择指南对象"
        >
          <button
            id={playerTabId}
            type="button"
            role="tab"
            aria-selected={audience === "player"}
            aria-controls={playerPanelId}
            className={clsx(
              "min-h-8 cursor-pointer rounded-full border px-4 py-1 text-sm font-medium transition-colors",
              audience === "player"
                ? "border-accent/45 bg-accent/16 text-accent-strong"
                : "border-transparent bg-transparent text-muted hover:text-ink",
            )}
            onClick={() => setAudience("player")}
          >
            玩家指南
          </button>
          <button
            id={authorTabId}
            type="button"
            role="tab"
            aria-selected={audience === "author"}
            aria-controls={authorPanelId}
            className={clsx(
              "min-h-8 cursor-pointer rounded-full border px-4 py-1 text-sm font-medium transition-colors",
              audience === "author"
                ? "border-accent/45 bg-accent/16 text-accent-strong"
                : "border-transparent bg-transparent text-muted hover:text-ink",
            )}
            onClick={() => setAudience("author")}
          >
            作者指南
          </button>
        </div>
      </div>

      {audience === "player" ? (
        <div id={playerPanelId} role="tabpanel" aria-labelledby={playerTabId} className={FAQ_DIALOG_BODY_CLASS}>
          <div className={GUIDE_CALLOUT_CLASS}>
            <strong>核心提示：</strong>用原 Discord 账号登录即可，<strong>无需</strong>
            为换站卸载或重装已装模组；当前为 v4.3 兼容过渡期，v4.4 发布后将平滑切换至正式入口。
          </div>

          <details className={FAQ_ITEM_CLASS} open>
            <summary className={FAQ_SUMMARY_CLASS}>1. 登录与旧数据（点赞、订阅、旧评分）</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                用旧工坊同一个 Discord 账号登录并完成 3 道准入题（满足「鸽子窝成员」或「类脑已验证身份组」其一即可，
                <WorkshopLink href={communityInviteUrl}>社区入口</WorkshopLink>
                ）。
              </p>
              <p>
                原有赞、有效订阅与旧评分已随账号迁移；
                <strong>旧评分已直接并入对应作品当前版本的「我的评分」</strong>
                ，进详情页可查看、修改或删除。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS} open>
            <summary className={FAQ_SUMMARY_CLASS}>2. v4.3 兼容说明（分类、开局设定与正则）</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                请使用公告提供的<strong>兼容版脚本</strong>，且酒馆内<strong>只启用一份</strong>
                工坊脚本（多开会禁用安装）。
              </p>
              <p>
                <strong>世界书自动兼容：</strong>安装时会自动转为 v4.3 识别的 <code>[WS]</code> 与「角色 / 事件 /
                扩展」三分类，装完可在角色卡「主页 → DLC 管理」正常开关。
              </p>
              <p>
                <strong>「开局设定」暂不可在 v4.3 安装：</strong>v4.3
                本体尚未支持新版开局设定包，客户端会主动拦截提示；待 v4.4 发布后即可安装。
              </p>
              <p>
                <strong>系统核心提醒：</strong>
                <code>[命定系统]</code> 核心在 v4.3/v4.4 均正常；若附带 <code>命定核心-</code> 美化正则，在 v4.3
                执行「强制更新美化」时按提示保留即可。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>3. 订阅、扫描、安装与更新行为变化</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                「我的订阅」是云端收藏，「已安装」是本地扫描结果；订阅变化不会删除酒馆里的模组。扫描改为手动触发，默认只扫当前角色卡绑定世界书（
                <strong>不再默认扫全局世界书</strong>）；装在其他世界书的模组可在「已安装 →
                扫描范围设置」勾选后再点「开始扫描」。
              </p>
              <p>
                <strong>安装与更新边界：</strong>原版条目冲突<strong>不再在安装时自动禁用</strong>
                （详情页仅作提示，需自行调整）；更新会<strong>整体替换该模组条目</strong>
                （不再保留单条目本地开关或手改），且无自动回滚。
              </p>
              <p>
                旧格式版本识别已修复，无需为换站专门点「一键转换旧格式」或「迁移世界书位置」；若「已安装」页提示旧格式迁移或发现更新，请先看「更新预览」再确认，手改过条目务必先备份。需要离线互转新旧格式
                JSON 时，可使用侧栏免登录的「官方工具」。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>4. 首页「发现」、版本推荐与「我的评分」</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                <strong>首页「发现」取代旧版每日抽卡与随机发现：</strong>
                按「编辑推荐、口碑佳作、近期热门、新鲜上架、小众发掘」5 类分池、按时段轮换并做曝光均衡。
              </p>
              <p>
                <strong>公开「版本推荐」：</strong>
                详情页可对当前版本写公开推荐（需先订阅，发新版后不自动继承；填了推荐语才会参与发现流加权并在首页轮播展示）。
              </p>
              <p>
                <strong>私密「我的评分」：</strong>
                承接了旧站评分，仍为仅自己可见、不参与排序，但改为按版本独立保存且支持删除。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>5. 等 v4.4 发布后需要重装吗？</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                不需要。v4.4
                内置正式入口，原生支持新版六分类与开局设定包，订阅与已装记录均平滑延续。遇异常请保留截图联系维护者，先别删本地内容。
              </p>
            </div>
          </details>
        </div>
      ) : (
        <div id={authorPanelId} role="tabpanel" aria-labelledby={authorTabId} className={FAQ_DIALOG_BODY_CLASS}>
          <div className={GUIDE_CALLOUT_CLASS}>
            <strong>核心提示：</strong>已迁入作品<strong>无需重发</strong>。请直接按新版六分类填写，
            <strong>
              不要为迁就 v4.3 手写旧分类或 <code>[WS]</code>
            </strong>
            ，兼容由客户端自动处理。
          </div>

          <details className={FAQ_ITEM_CLASS} open>
            <summary className={FAQ_SUMMARY_CLASS}>1. 核对已迁移作品、审核与新版状态</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                用原 Discord 账号登录（投稿需已加入<strong>鸽子窝</strong>
                ）。在「我的项目」切到「全部」并清空搜索核对作品，勿新建同名项目；工作稿与公开页无误即可，无需重投。
              </p>
              <p>
                <strong>自动发布与人工审核：</strong>
                旧版全部人工审核；新版提交后通过自动检查即直接发布，仅命中拦截项时转人工（审核结果可在「我的项目」随时查看）。
              </p>
              <p>
                <strong>状态与锁定边界：</strong>
                <strong>草稿</strong>（从未公开）、<strong>仅自己可见</strong>（已公开但手动隐藏）、
                <strong>归档</strong>（不再维护并退出发现流）。注意：把已发布作品设为<strong>「仅自己可见」</strong>
                同样会锁定编辑与新版本提交（不只是「归档」）。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS} open>
            <summary className={FAQ_SUMMARY_CLASS}>2. 请逐个核对作品分类</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                <strong>迁入作品的分类由 AI 初步整理</strong>，可能不准确。请在「我的项目」逐个点开作品，到「编辑项目 →
                作品资料」核对「主要分类」和「包含的其他类型」。拿不准时可点「查看六大分类边界说明」。
              </p>
              <p>
                <strong>分类正确，无需重投。</strong>
                如需调整，请在草稿中修改，点「保存草稿」。若当前版本已公开且冻结，先点「新建版本」。要让玩家看到更正，还需提交审核并通过。
              </p>
              <p>
                六大主分类：<strong>系统核心、角色、世界与事件、玩法机制、美化与优化、开局设定</strong>
                。服务端统一按新版格式规范化；v4.3 玩家安装时兼容客户端会自动转成 <code>[WS][DLC][角色/事件/扩展]</code>
                ，v4.4 玩家则直接按六分类管理，无需做两份文件。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS} open>
            <summary className={FAQ_SUMMARY_CLASS}>3. 「开局设定」与适配卡版本标注</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                已支持上传独立开局设定包，但 <strong>v4.3 本体无法读取</strong>（客户端会拦截提示需
                v4.4+）。含开局设定或依赖 v4.4 特性的作品，请把<strong>「适配卡版本」</strong>标为 <code>v4.4+</code>。
              </p>
            </div>
          </details>

          <details className={FAQ_ITEM_CLASS}>
            <summary className={FAQ_SUMMARY_CLASS}>4. 变量声明、Token 估算、依赖与封面</summary>
            <div className={FAQ_ANSWER_CLASS}>
              <p>
                <strong>不用为变量声明或 Token 估算单独重投。</strong>下次更新时，在「编辑项目 → 进阶声明」核对即可。
              </p>
              <p>
                <strong>变量影响与宽范围确认：</strong>普通变量读写（含 <code>命运点数</code>、<code>事件.信号</code>
                、自定义事件命名空间与常规对话/全局变量）由系统自动识别并直接放行，无需手动填表。仅涉及主角共享容器、复合状态块、批量动态路径或单个角色完整对象时，在「进阶声明」确认即可自动过审（清空主角核心容器须逐项单独确认，并在详情页标注「清空容器」）；直接覆写全部游戏状态、6
                个核心顶层对象域或 <code>主角.*</code> 会固定转人工审核。
              </p>
              <p>
                如需针对动态变量名补充说明或更具体路径，可在「手动补充变量声明」中增补（支持整段单级通配符{" "}
                <code>*</code>，如 <code>关系列表.*.好感度</code>
                ）；无法确定变量名的动态写入仅作提示，不会阻断自动发布。
              </p>
              <p>
                <strong>Token 占用标注（选填）：</strong>旧作品可能没有估算。系统只估算世界书静态文本，不执行
                EJS。「常态」计入默认开启的条目（含条件触发），「最高」计入全部条目（含停用）。动态输出较多时，可按条目填写典型场景的实测值或范围。
              </p>
              <p>
                <strong>依赖与封面：</strong>按需补齐前置依赖、冲突项与建议搭配；封面以 16:9 为基准（PC
                卡片、列表、详情与发现页完整展示，中间 4:3
                区域用于移动端卡片与发现页），可在新建页或编辑页拖动调整焦点与缩放。发现文件缺失请保留原文件联系维护者，勿删项目。
              </p>
            </div>
          </details>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border px-5 py-3">
        <button
          type="button"
          className="border-0 bg-transparent p-0 text-compact text-muted underline underline-offset-3 hover:text-ink"
          onClick={() => {
            onClose();
            onOpenFaq();
          }}
        >
          查看常规使用帮助与 FAQ
        </button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          关闭
        </Button>
      </div>
    </>
  );
}
