# AGENTS.md — Web 前端（`apps/worker/web`）

本文件规定 `apps/worker/web/` 下的前端样式与组件维护规则；通用仓库规则见根目录 [`AGENTS.md`](../../../AGENTS.md)。

## 样式栈与清理规则

- **复用现有样式栈**：继续使用已接入的 Tailwind CSS v4、Radix UI、`class-variance-authority`（CVA）与 [`src/styles/base.css`](src/styles/base.css) 中的设计变量；不引入新的重型 UI 组件库或 CSS-in-JS 方案。
- **新代码不再追加全局 CSS**：新增或重写的界面优先使用 Tailwind CSS v4 与 `src/components/ui/` 基础原语，不向全局 `src/styles/*.css` 继续追加新规则（[`src/styles/intro.css`](src/styles/intro.css) 这类强定制动效与 [`src/styles/noto-serif-sc.css`](src/styles/noto-serif-sc.css) 字体分片声明除外）。
- **改动存量模块时默认顺手清理**：未专门开展集中清理或重写时，只要改动既有页面或功能模块，默认将涉及到的旧全局 CSS 迁出为 Tailwind 或组件样式，并同步删除不再使用的旧规则。

## 组件与状态维护

- **交互减法优先**：当页面或组件因状态分支过多而难以维护时，优先评估是否能简化交互，再决定如何拆分代码；不为单纯压缩行数而重构。
- **按业务归属维护**　筛选、编辑与写入回执的判断留在所属功能。纯规则显式接收数据，调用方协调请求和恢复。外壳负责组装，向功能传入所需数据与回调。多个入口共享同一决策时，提取到负责该决策的模块。通用控件负责展示、焦点和键盘操作，业务请求交给调用方。
- **统一离开保护**　各编辑器上报并清理自己的未保存状态，详情另行区分保存中和未保存。导航统一处理站内离开和 `beforeunload`，宿主关闭查询读取同一状态。按[验证说明](../README.md#verification)选择测试环境。

## PR 截图要求

- 凡涉及前端界面视觉、布局或交互展示的 PR，必须在 PR 描述中附上实际渲染截图（修改已有界面时优先附改前/改后对比，覆盖受影响的桌面端或移动端关键状态）。
