import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";

export function WorkshopFaqDialog({
  onCloseAutoFocus,
  onOpenChange,
  communityInviteUrl,
  onOpenPolicy,
}: {
  onCloseAutoFocus: (event: Event) => void;
  onOpenChange: (open: boolean) => void;
  communityInviteUrl: string;
  onOpenPolicy: (opener: HTMLButtonElement) => void;
}) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="faq-dialog mobile-sheet" maxWidth="max-w-[600px]" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>使用帮助与常见问题</DialogTitle>
          <DialogDescription>关于账号验证、模组安装机制、反馈渠道与工坊规范的简要说明</DialogDescription>
        </DialogHeader>

        <div className="faq-dialog-body">
          <details className="faq-item">
            <summary>为什么 Discord 登录提示不在允许的服务器或缺少身份组？</summary>
            <div className="faq-answer">
              <p>
                创意工坊面向社区成员开放互动与下载功能。登录时会校验你的 Discord
                账号是否已加入社区服务器并完成基础验证。
              </p>
              <p>
                若尚未加入，可通过{" "}
                <a href={communityInviteUrl} target="_blank" rel="noopener noreferrer">
                  Discord 社区邀请入口
                </a>{" "}
                加入服务器并按指引领取身份组后再回到工坊重试登录。
              </p>
            </div>
          </details>

          <details className="faq-item">
            <summary>点击作品的 Discord 讨论链接提示无访问权限怎么办？</summary>
            <div className="faq-answer">
              <p>
                作品讨论帖位于社区服务器内部频道。请先确认当前浏览器或客户端登录的 Discord 账号已加入{" "}
                <a href={communityInviteUrl} target="_blank" rel="noopener noreferrer">
                  社区服务器
                </a>{" "}
                并拥有对应频道浏览权限。
              </p>
            </div>
          </details>

          <details className="faq-item">
            <summary>在 SillyTavern 中安装、更新、卸载模组会修改哪些本地内容？</summary>
            <div className="faq-answer">
              <p>
                安装模组时，客户端会向你选择的目标世界书或当前角色卡<strong>追加</strong>
                该模组拥有的世界书、正则或开局设定内容，不会清空原有的其他条目与个人自建开局。
              </p>
              <p>
                更新已安装的模组时，会整体替换该模组拥有的条目（你对该模组条目做过的本地修改不会保留）；卸载则移除该模组拥有的条目。为避免误操作造成存档损失，
                <strong>操作前请务必自行备份角色卡与世界书</strong>。
              </p>
            </div>
          </details>

          <details className="faq-item">
            <summary>使用某个模组时遇到报错、设定冲突或质量问题应该找谁？</summary>
            <div className="faq-answer">
              <p>
                工坊中的模组均由创作者独立制作并负责，官方不对第三方模组的内容、兼容性或使用后果承担担保责任。遇到问题时，请先阅读作品详情说明并联系该模组作者反馈，或先在「已安装」中卸载该模组排查。
              </p>
            </div>
          </details>

          <details className="faq-item">
            <summary>提交审核后发现还要修改，或者想暂时隐藏已发布作品怎么办？</summary>
            <div className="faq-answer">
              <p>
                在「我的项目」打开编辑页，审核中的版本可在顶部状态栏一键「撤回审核并继续修改」，不会影响线上已发布的旧版本。若想暂时隐藏项目，可在编辑页底部的可见性设置中切换为「仅自己可见」，无需删除项目。
              </p>
            </div>
          </details>

          <details className="faq-item">
            <summary>上传世界书时，条目名称为什么会被格式化为 [工坊][DLC][类别][组名]？</summary>
            <div className="faq-answer">
              <p>
                为了在角色卡的「创意工坊」独立 Tab 中按分类与作品分组开关，工坊会在保存世界书时自动将条目名规范为{" "}
                <code>[工坊][DLC][类别][组名]条目描述</code>（<code>开局设定</code> 主类默认归入 <code>[其他]</code>
                ；含 <code>[命定系统]</code> 的核心条目仅保留 <code>[工坊]</code> 前缀而不套用 <code>[DLC]</code>）。
              </p>
              <p>
                若你的作品是合集，想在角色卡中拆分为多个独立开关，或为条目指定独立子分类，可在原文件中按{" "}
                <code>[DLC][类别][子组名]描述</code> 命名，工坊会保留你指定的子组名与尾缀。
              </p>
            </div>
          </details>

          <details className="faq-item">
            <summary>「世界与事件」和「玩法机制」等六大分类应该如何区分？</summary>
            <div className="faq-answer">
              <p>
                <strong>系统核心</strong>指陪伴并主持整局游戏的「命定核心」主控作品；<strong>角色</strong>
                指具体个体人物的人设与个人剧情；<strong>世界与事件</strong>
                指向世界加入客观事物、职业与故事（地区、势力、种族、职业与超凡流派、魔物、神明、物品装备、产业设定及各类事件，配套局部机制若服务于该设定本身仍归世界与事件）；
                <strong>玩法机制</strong>指改变整局游戏运转与判定的通用玩法子系统或全局机制规则；
                <strong>美化与优化</strong>指视听美化、辅助面板/工具脚本或提示词纠偏补丁；<strong>开局设定</strong>
                指从角色卡「自定义开局」导出的结构化开局包。
              </p>
            </div>
          </details>
        </div>

        <div className="faq-dialog-footer">
          <button type="button" className="faq-policy-link" onClick={(event) => onOpenPolicy(event.currentTarget)}>
            查看《创意工坊使用政策》全文
          </button>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
