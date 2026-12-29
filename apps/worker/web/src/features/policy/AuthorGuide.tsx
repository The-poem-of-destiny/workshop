import type { ReactNode } from "react";

function GuideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-border bg-white/[0.02] px-3.5 py-2.5">
      <summary className="cursor-pointer text-sm font-medium text-ink">{title}</summary>
      <div className="mt-2 space-y-2 text-compact leading-[1.65] text-muted [&_p]:m-0 [&_strong]:text-ink [&_code]:break-words [&_code]:text-accent-strong">
        {children}
      </div>
    </details>
  );
}

/** Durable guidance shared by help and the authoring form. */
export function AuthorGuide() {
  return (
    <div className="grid gap-2.5">
      <p className="m-0 text-compact leading-relaxed text-muted">
        首次投稿按顺序阅读，日常更新按需展开。进阶声明均选填。
      </p>
      <GuideSection title="1. 作品分类、介绍与展示">
        <p>
          按核心用途而非文件类型分类：纯立绘映射属美化，人物专属剧情属角色，地区、职业及其局部机制属世界与事件，全局通用规则属玩法机制；系统核心是整局主控而非整卡，开局设定是结构化开局包。其他类型和标签便于检索，不会自动重分类世界书条目。
        </p>
        <p>简介一句话说明亮点；详细介绍写用法、触发条件、适配版本与限制（支持 Markdown）。讨论链接限本社区服务器。</p>
        <p>
          封面采用 16:9，手机卡片和发现展示中间
          4:3；请把标题与主体留在中间。详情展示图可放实际效果（最多两张，上传即生效）。
        </p>
      </GuideSection>
      <GuideSection title="2. 世界书、正则、开局">
        <p>
          世界书与正则用酒馆导出的 JSON（正则支持多文件合并）。开局设定使用本体「自定义开局」导出包；开局包或依赖 v4.4
          特性的作品将「适配卡版本」填写为 v4.4+。整局持续生效的设定放世界书。
        </p>
        <p>
          新版上传完整的同类内容，不只传新增条目；其他种类文件会保留。保存前核对「查看明细」。不要打包未改动的本体条目。
        </p>
        <p>试装并测试更新、卸载、触发条件、正则顺序、历史显示及常用模组兼容性。</p>
      </GuideSection>
      <GuideSection title="3. 条目命名与分组">
        <p>
          世界书保存时规范为 <code>[工坊][DLC][类别][组名]描述</code>
          。缺分类采用项目主分类，缺组名采用项目标题；有效的自定义分类和组名会保留并规范化。开局设定配套世界书默认归其他；含{" "}
          <code>[命定系统]</code> 的条目不套 DLC。无需手写旧版 <code>[WS]</code>，兼容客户端自动处理。
        </p>
        <p>
          类别与组名相同的条目可成组开关；合集可拆组。角色查看器按 <code>[DLC][角色]</code>{" "}
          收录，即便没有立绘。配套地点可命名为 <code>[DLC][世界与事件][北境]港口</code>，不要将整个角色项目都标成人物。
        </p>
        <p>正则用清晰稳定的脚本名及唯一 ID。发新版避免意外重命名，以便识别更新。</p>
      </GuideSection>
      <GuideSection title="4. 前置、互斥、覆盖与推荐">
        <p>
          在进阶声明区分必需前置、不可同时开启的冲突、替代目标的覆盖、改善体验的推荐。站内作品可搜索或粘贴链接关联；外部内容写文字说明，可注明适用版本和顺序。
        </p>
        <p>
          原卡冲突/覆盖应选择正确的世界书或正则类型并填写完整原名，安装时由玩家确认关闭；不会自动安装前置，其他声明供详情页参考。
        </p>
        <p>
          单条世界书可用可选 EJS 注释 <code>destined_meta</code>{" "}
          声明署名、介绍及条目之间的依赖、冲突和覆盖；作品依赖仍写进阶声明。旧标题标记 <code>[!目标]</code>、
          <code>[&gt;目标]</code>、<code>[&lt;目标]</code> 也兼容，详见官方工具的投稿手册。
        </p>
      </GuideSection>
      <GuideSection title="5. 脚本与变量">
        <p>
          显示正则尽量只处理展示，隔离 CSS 类名，避免脚本、远程代码和会卡住长文本的匹配；勿将显示内容写进模型提示词。
        </p>
        <p>
          自建状态需要由 AI 更新时必须放在 <code>stat_data.事件</code>{" "}
          的项目专属命名空间。本体默认不向模型或玩家展示这些值，作品需自行读取和展示。只修改自己的状态，不清空共享容器。
        </p>
        <p>
          通常无需手填变量声明；宽范围写入需确认（清空主角核心容器须逐路径确认），覆写核心顶层对象或主角全部字段转人工。未知动态变量名仅提示，可手动补充路径（单段
          *）。EJS、正则、图床详见官方工具手册，先使用同版本本体测试。
        </p>
      </GuideSection>
      <GuideSection title="6. Token 占用估算">
        <p>
          系统仅估算世界书静态文本，不执行
          EJS；常态计默认开启条目（含条件触发），最高计全部条目，不一定等于实际模型占用。
        </p>
        <p>
          动态内容多或只触发部分时，建议填写典型场景实测常态及最高值或范围；可按整包或按条目填写。未填项采用系统估算，不必猜数字。
        </p>
      </GuideSection>
      <GuideSection title="7. 投稿、更新与维护">
        <p>
          加入鸽子窝可投稿。创建草稿、补齐资料文件、保存并自检。本地预检无阻断且服务端复检等条件通过时可自动发布；提示项不阻断，阻断项建议修改，确有需要可转人工。首次过审自动公开，审核期间旧公开版继续生效，审核中可撤回修改。
        </p>
        <p>在原项目中新建或编辑草稿版本，填写版本号、适配卡版本及更新日志。额外迁移步骤写在日志或安装注意事项。</p>
        <p>
          曾公开作品可设仅自己可见或归档，均锁定编辑及发版；恢复状态后可维护，归档不参与发现。保留原始文件，不要删项目重建。
        </p>
      </GuideSection>
      <GuideSection title="8. AI 辅助投稿">
        <p>
          官方工具或创建项目提供工坊 Skill 与 Manifest，可交给 AI
          学习本体规范、内容文件、元数据及本地自检工具。仅编写、自检无需投稿令牌；需要 AI
          直接创建草稿、上传或送审才使用专用令牌。
        </p>
        <p>AI 文件先实装，核对分类、依赖、文件、Token 和自检结果；勿公开投稿令牌。</p>
      </GuideSection>
    </div>
  );
}
