# AGENTS.md — Web 前端（`apps/worker/web`）

本文件规定 `apps/worker/web/` 下的前端样式与组件维护规则；通用仓库规则见根目录 [`AGENTS.md`](../../../AGENTS.md)。

## 样式栈与清理规则

- **复用现有样式栈**：继续使用已接入的 Tailwind CSS v4、Radix UI、`class-variance-authority`（CVA）与 [`src/styles/base.css`](src/styles/base.css) 中的设计变量；不引入新的重型 UI 组件库或 CSS-in-JS 方案。
- **新代码不再追加全局 CSS**：新增或重写的界面优先使用 Tailwind CSS v4 与 `src/components/ui/` 基础原语，不向全局 `src/styles/*.css` 继续追加新规则（[`src/styles/intro.css`](src/styles/intro.css) 这类强定制动效与 [`src/styles/noto-serif-sc.css`](src/styles/noto-serif-sc.css) 字体分片声明除外）。
- **改动存量模块时默认顺手清理**：未专门开展集中清理或重写时，只要改动既有页面或功能模块，默认将涉及到的旧全局 CSS 迁出为 Tailwind 或组件样式，并同步删除不再使用的旧规则。

## 组件与状态维护

- **交互减法优先**：当页面或组件因状态分支过多而难以维护时，优先评估是否能简化交互，再决定如何拆分代码；不为单纯压缩行数而重构。
- **随改随抽薄**：改动职责过重的大组件或重复的请求、表单与弹窗逻辑时，顺手沉淀通用 UI 原语到 `src/components/ui/` 或提取共享 hook，不继续往单文件堆叠状态分支。

- **独立验证状态转换**：筛选、编辑和写入回执判断等纯规则放在对应功能目录，显式传入数据。请求和生命周期留在调用方。按 [验证说明](../README.md#verification) 选择测试环境。

## PR 截图要求

- 凡涉及前端界面视觉、布局或交互展示的 PR，必须在 PR 描述中附上实际渲染截图（修改已有界面时优先附改前/改后对比，覆盖受影响的桌面端或移动端关键状态）。
