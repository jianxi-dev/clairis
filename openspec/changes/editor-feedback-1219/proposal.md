# editor-feedback-1219 — 编辑器反馈 2026-12-19（需求/优化 7 条）

spec issue: #2875

## Why

2026-12-19 用户编辑器测试反馈 11 条 / 14 对账行（batch 对账见 spec issue #2875 `## 输入对账`，确认：全按默认）。其中 7 条缺陷走缺陷线；本 change 承载 7 条需求/优化：文档属性恢复「单选」字段入口并排在开关前、标题栏高度减半；编辑态表格上方不再预留大块空白；引用块默认宽度与正文一致；格头关闭按钮与预览/编辑切换收进「更多」菜单；页签文件名间距取消；跨格式粘贴按目标文档格式规范化。

## What Changes

- **文档属性「单选」入口恢复**：`PICKABLE_TYPES` 不再过滤 `select`，新增字段选择区与修改类型菜单重新列出「单选」并排在「开关」之前（恢复注册表原序：标签→单选→多选→开关）；同步修订 P-3（反向 #2338/#2447 隐藏条款）及相关 e2e。
- **文档属性标题栏高度减半**：B 精排标题栏（`.dpb-b-head`）高度减至约一半（新增 `--dpb-head-height` token，先补 design-system §7.2 与 decisions 台账）；折叠三角与更多按钮热区保持可点，A 一行条不变。
- **编辑态表格顶部不占位**：`.cm-table-wrap` 顶部 `padding: 28px` 的 pin 预留改为溢出定位（顶部内边距归零），并核对列宽注释行不额外占行高；pin 显示与命中保持。
- **引用块默认宽度同正文**：编辑态 `.cm-quote-container` 与预览态 `blockquote` 的 `max-width` 从 `calc(--type-measure + 2em + 2px)` 改为 `var(--type-measure)`（`border-box` 语义），内边距在卡片内收敛；同步修订 E-8 引用条款与场景。
- **格头菜单收编**：移除格头独立的模式切换按钮与关闭按钮，在 `menus.default.json` 的 `pane-header` 组新增「预览或编辑切换」「关闭此格」项并接线条目动作；`PaneTreeView` / `paneHeaderMenu` / `surfaces.rs` action 白名单 / mock 同步；修订 navigation 规格与场景。
- **页签间距取消**：`.tab-strip` 相邻页签 gap 由 32px 改为 0（保留页签内边距与图标/标题间距），修订 navigation 规格「页签间距为指针尺寸」场景并改相关 e2e。
- **跨格式粘贴按目标格式规范化**：新增粘贴规范化纯函数，按目标面（MD 编辑态 / HTML 可视化编辑 / 表格单元格 / 属性字段）清洗与转换剪贴板 `text/html`+`text/plain`，控制输入规模防卡住；不出现裸露格式符号。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `doc-property-panel`：修订 P-3（恢复「单选」在新增与改类型菜单中，排在开关前）；新增「文档属性标题栏高度」要求（B 精排标题栏减半）。
- `editing`：修订 E-8 引用块默认宽度（与正文同宽，去掉 +2em 外扩补偿）；新增「编辑态表格顶部无预留留白」要求；新增「跨格式粘贴按目标文档格式规范化」要求。
- `navigation`：修订「页签条与格头」要求（相邻页签间距 32px→0；格头关闭与预览/编辑切换收进 ⋯ 菜单、菜单项集更新及对应场景）。

## Impact

- 前端：`src/components/Content/DocPropertyBar.tsx`、`src/styles/doc-property.css`、`src/styles/tokens.css`、`src/styles/editor.css`、`src/styles/reader.css`、`src/components/Content/PaneTreeView.tsx`、`src/components/TabBar.tsx`、`src/lib/paneHeaderMenu.ts`、`src/components/Content/ContentArea.tsx`、`src/components/Content/HtmlVisualEditor.tsx`、`src/editors/decorations/table.ts`、新增粘贴规范化模块。
- 数据面：`src-tauri/src/resources/menus.default.json`（`pane-header` 组新增关闭与模式切换项）、`src-tauri/src/surfaces.rs`（菜单 action 白名单）、`e2e/mocks/tauri-mock.js`。
- 设计系统：`docs/design/system/spec.md` §7.2（`--dpb-head-height`）、`docs/design/system/decisions.md`（台账一行）。
- 测试：`src/__tests__/**`、`e2e/**`（doc-property-panel / pane-header / tab / paste 相关用例更新与新增）；中汽文档作回归样本。
- 不改动 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）；无新外部依赖；无数据库迁移。
