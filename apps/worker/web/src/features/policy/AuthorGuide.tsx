import type { ReactNode } from "react";

function GuideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-border bg-white/[0.02] px-3.5 py-2.5">
      <summary className="cursor-pointer text-sm font-medium text-ink">{title}</summary>
      <ul className="mt-2 mb-0 list-disc space-y-2 pl-4 text-compact leading-[1.65] text-muted [&_strong]:text-ink [&_code]:break-words [&_code]:text-accent-strong">
        {children}
      </ul>
    </details>
  );
}

/** Durable guidance shared by help and the authoring form. */
export function AuthorGuide() {
  return (
    <div className="grid gap-2.5">
      <p className="m-0 text-compact leading-relaxed text-muted">从创作、投稿到维护，一步步做好你的作品。</p>
      <GuideSection title="1. 作品分类、介绍与展示">
        <li>
          <strong>按用途分类：</strong>
          纯立绘映射属美化；人物专属剧情属角色；地区、职业及其局部机制属世界与事件；全局通用规则属玩法机制。系统核心是整局主控，开局设定是结构化开局包。
        </li>
        <li>
          <strong>其他类型和标签：</strong>标记作品兼具的内容，方便玩家检索；单个世界书条目的类别独立命名。
        </li>
        <li>
          <strong>介绍：</strong>简介用一句话写亮点。详情写用法、触发条件、适配版本，支持
          Markdown。讨论帖使用本社区链接。
        </li>
        <li>
          <strong>封面：</strong>16:9，手机卡片和发现页取居中
          4:3，主体与标题放中间。详情展示图推荐放实装效果（最多两张，上传即生效）。
        </li>
      </GuideSection>
      <GuideSection title="2. 世界书、正则、开局">
        <li>
          <strong>世界书和正则：</strong>上传酒馆导出的 JSON；多份正则会合并。
        </li>
        <li>
          <strong>开局：</strong>上传本体「自定义开局」导出包。开局包或依赖 v4.4 特性的作品，适配卡版本填
          v4.4+。整局生效的设定放世界书。
        </li>
        <li>
          <strong>替换文件：</strong>
          上传这一版完整的同类内容；其他种类文件会保留。只打包自制条目及修改过的本体条目，在对应文件页的条目明细中核对。
        </li>
        <li>
          <strong>作者先试装：</strong>检查触发条件、正则顺序、历史显示，试一遍更新、卸载及常用模组搭配。
        </li>
      </GuideSection>
      <GuideSection title="3. 条目命名与分组">
        <li>
          世界书保存时规范为 <code>[工坊][DLC][类别][组名]描述</code>
          。缺类别用项目主分类，缺组名用项目标题；有效的自定义分类和组名会保留并规范化。
        </li>
        <li>类别与组名相同的条目可成组开关。合集按用途拆组。</li>
        <li>
          <strong>角色页：</strong>
          在「世界书」的条目明细中，只为需要独立成页的角色主条目勾选「角色页」，每个角色选一条。作品分类和条目类别不限。
        </li>
        <li>
          <code>[角色页]</code>{" "}
          供支持该标记的角色管理器识别。工坊会自动识别标题中已有的标记并保留原位。新标记放在所有前置标签之后、描述之前，例如{" "}
          <code>[DLC][世界与事件][北境][角色页]莉亚</code>。
        </li>
        <li>
          角色管理器拟按作品整包识别：没有标记时沿用旧规则；只要有一个标记，就只收录标题中任意位置含此标记的条目。因此请标全需要独立成页的角色。此规则待角色管理器支持。
        </li>
        <li>
          <strong>特殊命名：</strong>开局配套世界书默认归其他；<code>[命定系统]</code> 不套 DLC；旧版 <code>[WS]</code>{" "}
          由兼容客户端处理。
        </li>
        <li>
          <strong>正则：</strong>选清晰稳定的脚本名和唯一 ID，后续版本沿用，方便识别更新。
        </li>
      </GuideSection>
      <GuideSection title="4. 前置、互斥、覆盖与推荐">
        <li>
          <strong>前置</strong>是必需内容，<strong>冲突</strong>不宜同时启用，<strong>覆盖</strong>表示替代，
          <strong>推荐</strong>表示搭配更好。
        </li>
        <li>
          按需填写「搭配与冲突」，可搜索或粘贴站内作品链接，外部内容写文字说明；补充适用版本、加载顺序。玩家按详情安装前置。
        </li>
        <li>原卡冲突或覆盖选对应世界书/正则类型，填写完整原名，安装时玩家可确认关闭。</li>
        <li>
          单条世界书可用 EJS 注释 <code>destined_meta</code> 写署名、介绍和条目关系。作品依赖写在「搭配与冲突」。旧标题{" "}
          <code>[!目标]</code>、<code>[&gt;目标]</code>、<code>[&lt;目标]</code> 同样支持，详见官方工具手册。
        </li>
      </GuideSection>
      <GuideSection title="5. 脚本与变量">
        <li>
          <strong>显示正则：</strong>只做展示，使用专属 CSS 类名和高效匹配；脚本逻辑另行实现，模型上下文留给实际内容。
        </li>
        <li>
          <strong>自建状态：</strong>需要 AI 更新的状态放在 <code>stat_data.事件</code>{" "}
          下的项目专属命名空间。本体默认隐藏这些值，作品自行读取和展示，只修改自己的状态。
        </li>
        <li>
          <strong>变量声明：</strong>
          通常自动识别。宽范围写入在「变量与
          Token」确认，清空主角核心容器逐路径确认；覆写核心顶层对象或主角全部字段转人工。未知动态变量名仅提示，可手动补充路径（单段
          *）。
        </li>
        <li>使用目标版本本体测试，EJS、正则、图床详见官方工具手册。</li>
      </GuideSection>
      <GuideSection title="6. Token 占用估算">
        <li>
          <strong>推荐作者填写实测值。</strong>按典型游玩场景测量常态和最高占用，可填写数值或范围、整包或单条值。
        </li>
        <li>
          系统估算通常偏高：常态加总默认开启条目（含未触发），最高加总全部条目。EJS
          动态展开不计入，动态内容多的作品尤其需要实测。
        </li>
        <li>未填写的部分使用系统估算。真实用量更能让玩家判断作品是否适合自己的上下文预算。</li>
      </GuideSection>
      <GuideSection title="7. 投稿、更新与维护">
        <li>
          <strong>投稿：</strong>
          加入鸽子窝，创建草稿、补齐资料文件、保存并自检。预检及服务端复检等条件通过可自动发布；提示项不阻断，阻断项可修改或转人工。
        </li>
        <li>
          <strong>审核：</strong>首次过审自动公开。审核期间旧公开版继续生效，审核中可撤回修改。
        </li>
        <li>
          <strong>发新版：</strong>
          沿用原项目、新建或编辑草稿。写版本号、适配卡版本、更新日志，迁移步骤放日志或安装注意事项。
        </li>
        <li>
          <strong>暂停维护：</strong>
          可设仅自己可见或归档，均锁定编辑及发版，恢复后可维护；归档不参与发现。保留项目和原始文件。
        </li>
      </GuideSection>
      <GuideSection title="8. AI 辅助投稿">
        <li>从官方工具或创建项目获取工坊 Skill 和 Manifest，交给 AI 学习本体规范、文件、元数据及本地自检工具。</li>
        <li>本地编写与自检无需令牌；让 AI 创建草稿、上传或送审时使用自己的投稿专用令牌，仅用于工坊。</li>
        <li>生成内容先实装，再核对分类、依赖、文件、Token 和自检报告。</li>
      </GuideSection>
    </div>
  );
}
