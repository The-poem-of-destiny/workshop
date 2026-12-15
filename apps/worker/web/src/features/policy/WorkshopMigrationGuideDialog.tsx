import { useId, useState } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";

type GuideAudience = "player" | "author";

export function WorkshopMigrationGuideDialog({
  onCloseAutoFocus,
  onOpenChange,
  communityInviteUrl,
  onOpenFaq,
}: {
  onCloseAutoFocus: (event: Event) => void;
  onOpenChange: (open: boolean) => void;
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
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        className="faq-dialog migration-guide-dialog mobile-sheet"
        maxWidth="max-w-[600px]"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>换站与 v4.3 兼容过渡指南</DialogTitle>
          <DialogDescription>
            适用于当前 v4.3.x 角色卡接入新版创意工坊；待 v4.4 角色卡正式发布后本指南将同步更新
          </DialogDescription>
        </DialogHeader>

        <div className="guide-tabs-bar">
          <div className="guide-tabs" role="tablist" aria-label="选择指南对象">
            <button
              id={playerTabId}
              type="button"
              role="tab"
              aria-selected={audience === "player"}
              aria-controls={playerPanelId}
              className={`guide-tab${audience === "player" ? " is-active" : ""}`}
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
              className={`guide-tab${audience === "author" ? " is-active" : ""}`}
              onClick={() => setAudience("author")}
            >
              作者指南
            </button>
          </div>
        </div>

        {audience === "player" ? (
          <div id={playerPanelId} role="tabpanel" aria-labelledby={playerTabId} className="faq-dialog-body">
            <div className="guide-callout">
              <strong>核心提示：</strong>用原来的 Discord 账号登录即可，<strong>不需要</strong>
              为了换站卸载或重装酒馆里已经装好的模组；当前为 v4.3 兼容过渡期，等 v4.4 角色卡发布后将无缝切换至正式入口。
            </div>

            <details className="faq-item" open>
              <summary>1. 登录与旧数据（点赞、订阅、旧评分去了哪里？）</summary>
              <div className="faq-answer">
                <p>
                  请使用旧工坊的同一个 Discord 账号登录，首次登录需阅读新版使用规范并完成 3
                  道准入题。满足「鸽子窝成员」或「类脑已验证身份组」其一即可登录；如需加入社区，可通过{" "}
                  <a href={communityInviteUrl} target="_blank" rel="noopener noreferrer">
                    Discord 社区邀请入口
                  </a>{" "}
                  前往。
                </p>
                <p>
                  原有账号的点赞与有效订阅已随账号迁移；
                  <strong>旧站的历史评分与短评也已直接并入对应作品当前版本的「我的体验笔记」</strong>
                  ，进入作品详情页即可查看、修改或删除。
                </p>
              </div>
            </details>

            <details className="faq-item" open>
              <summary>2. v4.3 角色卡怎么连接？世界书分类和「开局设定」有什么区别？</summary>
              <div className="faq-answer">
                <p>
                  v4.3.x 角色卡请使用公告提供的<strong>兼容版工坊脚本</strong>，并确保酒馆中
                  <strong>只启用一份</strong>工坊脚本（同时运行多份会自动禁用安装功能）。
                </p>
                <p>
                  <strong>世界书自动兼容：</strong>
                  新工坊已采用六大分类，但兼容版客户端在安装时会自动转换为 v4.3 角色卡可识别的 <code>[WS]</code>{" "}
                  标记与「角色 / 事件 / 扩展」三分类，装完后在角色卡「主页 → DLC 管理」中仍可正常开关，不会消失。
                </p>
                <p>
                  <strong>「开局设定」暂不可在 v4.3 安装：</strong>
                  v4.3
                  角色卡本体尚未支持新版「开局设定包」。兼容版客户端在安装含开局设定的作品时会主动拦截并给出提示，避免写入无效数据；待
                  v4.4 角色卡发布后即可正常安装。
                </p>
                <p>
                  <strong>系统核心与美化正则提醒：</strong>
                  <code>[命定系统]</code> 核心条目在 v4.3 与 v4.4 均可正常识别。若第三方核心附带以{" "}
                  <code>命定核心-</code> 开头的美化正则，在 v4.3
                  卡里执行「强制更新美化」时可能会提示冲突，按需保留即可。
                </p>
              </div>
            </details>

            <details className="faq-item">
              <summary>3. 先分清「我的订阅」与「已安装」，扫描后再决定是否更新</summary>
              <div className="faq-answer">
                <p>
                  <strong>「我的订阅」</strong>是云端关注的收藏列表；<strong>「已安装」</strong>
                  是扫描酒馆本地世界书与当前角色卡读到的真实内容。订阅列表变化不会删除你酒馆里已经装好的模组。
                </p>
                <p>
                  在 SillyTavern 中打开常用角色卡 → 进入「已安装」→ 在「扫描范围设置」勾选装过模组的世界书 →
                  点击「开始扫描」（正则仅扫描当前打开的角色卡）。
                </p>
                <p>
                  换站后即使作者未改动内容，旧装模组也可能出现更新提示或旧格式标识：不必急着批量更新，先点开「更新预览」核对变更。若曾手改过条目，更新会替换该模组所属条目，操作前请先备份角色卡与世界书；也不必为了换站专门去点「一键转换旧格式」或「迁移世界书位置」。
                </p>
              </div>
            </details>

            <details className="faq-item">
              <summary>4. 等 v4.4 角色卡发布后需要重新折腾吗？</summary>
              <div className="faq-answer">
                <p>
                  不需要。v4.4 角色卡会内置新版工坊正式入口，届时原生支持新版六分类 DLC
                  管理与「开局设定包」安装；你在新工坊的订阅、点赞和已装记录都会平滑延续。若遇异常，请保留截图和涉及的世界书名称联系工坊维护者，先不要急着删除本地内容。
                </p>
              </div>
            </details>
          </div>
        ) : (
          <div id={authorPanelId} role="tabpanel" aria-labelledby={authorTabId} className="faq-dialog-body">
            <div className="guide-callout">
              <strong>核心提示：</strong>已迁入的作品<strong>不需要重发</strong>。请直接按新版六分类与规范填写，
              <strong>
                不要为了迁就 v4.3 老卡故意手写旧分类或 <code>[WS]</code> 前缀
              </strong>
              ，兼容转换由 v4.3 兼容版客户端自动完成。
            </div>

            <details className="faq-item" open>
              <summary>1. 核对已迁移作品与新版状态（不用重发）</summary>
              <div className="faq-answer">
                <p>
                  请用原 Discord 账号登录（发布/编辑作品需已加入<strong>鸽子窝</strong>
                  ）。打开「我的项目」若未看到全部作品，请先切换为「全部」并清空搜索词，不要直接新建同名项目。
                </p>
                <p>
                  系统承接了切换时的工作稿与公开版（旧站完整历史版本与旧审核队列不自动接续）。请分别对照工作稿与「预览公开页」确认内容无误；如果状态与文件都正确，无需重新投稿。
                </p>
                <p>
                  留意新版状态区分：<strong>「草稿」</strong>指从未公开过的新作品；已公开但由作者隐藏的作品显示为
                  <strong>「仅自己可见」</strong>；不再打算维护的作品可在危险操作区设为<strong>「归档」</strong>
                  （归档后不再进入发现流并锁定新版本）。
                </p>
              </div>
            </details>

            <details className="faq-item" open>
              <summary>2. 分类与条目命名：直接按新版六分类填写，兼容由客户端处理</summary>
              <div className="faq-answer">
                <p>
                  新工坊采用六大主分类：<strong>系统核心、角色、世界与事件、玩法机制、美化与优化、开局设定</strong>
                  （并可附加包含的其他类型与普通标签）。
                </p>
                <p>
                  服务端上传时会按新版格式统一规范化条目名；当 v4.3 玩家通过兼容版客户端安装时，客户端会自动将其转换为
                  v4.3 角色卡识别的 <code>[WS][DLC][角色/事件/扩展]</code> 格式；等 v4.4
                  发布后，新卡玩家则直接按新版六分类管理。因此你现在直接按新版六分类如实归类即可，无需为 v4.3
                  单独做两份文件。
                </p>
              </div>
            </details>

            <details className="faq-item" open>
              <summary>3. 「开局设定」作品与适配卡版本标注</summary>
              <div className="faq-answer">
                <p>
                  新工坊已支持上传独立的<strong>开局设定包</strong>，你可以现在就创建草稿或作为 v4.4 适配作品发布。
                </p>
                <p>
                  但 <strong>v4.3 角色卡本体不支持新版开局设定包</strong>
                  （兼容版客户端会拦截安装并提示需 v4.4+）。凡是包含开局设定或依赖 v4.4 新特性的作品，请务必在编辑页把
                  <strong>「适配卡版本」</strong>明确标注为 <code>v4.4+</code>，避免 v4.3 玩家误解。
                </p>
              </div>
            </details>

            <details className="faq-item">
              <summary>4. 补齐新版信息：Token 估算、依赖冲突、变量声明与 16:9 封面</summary>
              <div className="faq-answer">
                <p>
                  <strong>Token 占用估算：</strong>
                  系统已为历史世界书自动生成静态估算（「常态」= 默认开启条目之和，「最高」= 全部条目之和）。若作品含大量
                  EJS 模板或动态脚本，建议在编辑页「②
                  依赖与变量」里对具体条目填写实测的常态/最高单值或区间（最高上限不可低于常态上限），系统会自动汇总为项目级估算。
                </p>
                <p>
                  <strong>依赖、冲突与变量声明：</strong>
                  旧版「注意事项」保留为安装说明，不会自动拆成结构化的前置依赖或冲突提示；请按需补齐「前置依赖」「冲突项」「建议搭配」与
                  EJS 读写到的「变量使用声明」。
                </p>
                <p>
                  <strong>封面与预览：</strong>
                  新版卡片与详情统一采用 16:9
                  封面构图，可在编辑页拖动调整裁剪焦点；送审前建议打开内容预览核对条目数量、启用状态和公开页效果。若发现作品缺失或文件异常，先保留原文件和截图联系工坊维护者，不要直接删项目。
                </p>
              </div>
            </details>
          </div>
        )}

        <div className="faq-dialog-footer">
          <button
            type="button"
            className="faq-policy-link"
            onClick={() => {
              onOpenChange(false);
              onOpenFaq();
            }}
          >
            查看常规使用帮助与 FAQ
          </button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
