## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §3「PPT」裁定（44 行）把「打开 .pptx」（只读，优先级 7，已交付）与「Markdown 演示」（优先级 9，独立立项）拆成两个需求；§4 优先级表（59 行）明确「**Markdown 演示（独立立项）——与 .pptx 无替代关系**」。现状标月能编辑、预览、只读打开 `.pptx`，也能把 Markdown 导出为 HTML/PDF，但**没有「把一篇 Markdown 文档按幻灯片呈现」的演示模式**：用户拿到一份 Markdown 讲稿，想投影或全屏逐页讲，只能导出再切，或手动在预览里滚动——没有分页、没有翻页、没有全屏演示视图。

本 change 交付优先级 9：**Markdown 演示模式**——把当前 Markdown 文档按分页规则切成若干「幻灯片」，以只读全屏视图逐页呈现，键盘翻页（←/→/空格）、`Esc` 退出，可选演讲者视图。演示**复用现有 Markdown 渲染管线**（`src/renderers/markdown.ts` 的 `renderMarkdown`），不进 CM6 编辑器、不改文档本身、不新增常驻 UI（无边栏、零弹窗），零执行（不跑脚本、不加载外链资源）。

## What Changes

- **分页规则 + 演示数据模型**：把 Markdown 源切成有序幻灯片列表——`---`（ thematic break / 水平分隔线）为默认分页符，其次 ATX 标题分节（`#` / `##`）作为无 `---` 时的回退分节；每张幻灯片携带其源区间与渲染后的 HTML。分页只读、不改写文档。
- **全屏演示视图（复用渲染管线）**：新增只读全屏演示视图，逐页渲染幻灯片 HTML（复用 `renderMarkdown` + 既有 sanitize / 媒体解析 / 主题变量注入），铺满视口、居中、按视口缩放；不挂载 EditorView、不进编辑 / 源码模式、不出现保存入口。
- **键盘翻页 / 退出 / 演讲者视图**：`→` / `空格` / `PageDown` 下一页，`←` / `PageUp` 上一页，`Home` / `End` 跳首尾，`Esc` 退出演示；右下角轻量页码指示（`n / N`），无其它 chrome。可选演讲者视图（双窗格：当前页 + 下一页 + 备注）作为可开关项。
- **入口 + e2e**：从当前 Markdown 页签进入演示（格头 ⋯ 菜单 / 快捷键），仅在有内容时可进入；空文档不可进入（无内容可演示）。新增 e2e 覆盖分页、翻页、退出、只读不可编辑。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `reading`：新增「Markdown 演示模式」requirement——分页规则（`---` 优先，标题分节回退）、只读全屏演示视图（复用渲染管线）、键盘翻页与退出、可选演讲者视图、入口与只读约束、零执行；明确不做 `.pptx` 打开 / 解析（优先级 7 已独立交付）、不做导出 pptx、不做模板市场、不改文档本身。

## Impact

- 规格：`openspec/specs/reading/spec.md`（新增 Markdown 演示模式 requirement：分页规则 / 只读全屏视图 / 键盘翻页与退出 / 演讲者视图 / 入口与只读约束 / 零执行）。
- 代码：新增 `src/renderers/markdownSlides.ts`（分页规则 + 演示数据模型，纯函数，无副作用）、`src/components/Content/PresentationView.tsx`（只读全屏演示视图，复用 `renderMarkdown`）、`src/components/Content/ContentArea.tsx`（演示态接线：进入 / 退出 / 键盘）、`src/stores/editorStore.ts` 或 `src/stores/index.ts`（演示态状态，与 `editorMode` 正交）、`src/lib/fileType.ts` 之外的入口登记（格头 ⋯ 菜单项 + 快捷键）。
- 数据面：演示模式不引入新的可配置字段（分页规则为固定规则、无新增配置项、无新增图标 / 主题 / 菜单数据面文件）；若实现中发现需要用户可配置分页规则，再按 `docs/agents/data-surface.md` 补六栏表。依据见 design.md「## 数据面」。
- 无破坏性 schema 变更（不改 manifest / 配置字段 / 既有包行为）；无数据库迁移。用户可见改动：Markdown 页签可进入全屏演示；全屏下键盘翻页；`Esc` 退出回到原视图；文档字节不变。
- 明确不做：`.pptx` 打开 / 解析（优先级 7 已独立交付，与本需求无关）、导出 pptx、模板市场、编辑 / 保存演示、脚本与外链资源执行（零执行铁律）、常驻演示 UI（无边栏、零弹窗）。
