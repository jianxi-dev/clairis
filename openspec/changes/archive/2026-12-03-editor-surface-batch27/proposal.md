## Why

batch26 交付后的追加反馈，共 5 条 change 线（spec issue #2015 输入对账行 1 / 3 / 4 / 5 / 6），全部落在 **MD 大纲** 与 **搜索命中高亮** 两块编辑表面。这一批的特征是**已批准规格的增量修订 + 一处规格缺口清偿**：

- 大纲拖拽高度被 CSS 钳制压回（行 1）、缩放把手只暴露右三向（行 3）——batch26 刚落地的 resize 能力不完整。
- 搜索命中高亮在深底色块内近乎不可见（行 4）、编辑态表格内命中无高亮（行 5）、预览态正文无命中高亮（行 6）——`.cm-search-hit` 用 `--app-accent-soft` 半透明底（`search-float.css:4`），表格是 `Decoration.replace` + `TableWidget`（`table.ts:1735`）整体吞掉底层文本，预览态是渲染 HTML 无 CM 装饰层。

均有 spec 条款或实现事实支撑，不是新方向探索。缺陷类条目（行 2 拖动全选 / 行 7 双击收起失效，#2016 / #2017）走缺陷线，不在本 change。

## What Changes

- **MD 大纲（行 1）**：拖拽调高真正生效——拖拽态高度上限改为窗格可用高（默认未拖拽仍 420 上限），可拉高至接近窗格底。
- **MD 大纲（行 3）**：缩放把手从右三向（e / s / se）扩为含左缘与左下角（w / sw）；西缘拖拽左缘跟随指针、右缘锚死，钳制不越窗格左界。
- **搜索命中高亮（行 4）**：命中标记改为实底高对比（`--app-accent-fill` 底 + `--app-on-accent` 反色文字），代码块 / 引用标注 / 高亮块等自带底色块内仍一眼可辨；具体数值走 `docs/design/system/spec.md` §6 新增条款。
- **搜索命中高亮（行 5）**：编辑态表格单元格内命中可高亮——命中区间传入 `TableWidget` 渲染（或等效方案）。
- **搜索命中高亮（行 6）**：预览态（阅读模式）正文命中持久高亮，与编辑态同语义；查询变化 / 清空 / 关闭浮窗 / 切换模式时移除高亮标记。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `capture`：D-1 大纲侧栏（拖拽高度上限改窗格可用高；缩放把手扩为 w / sw 五向）。
- `search-replace-float`：S-2 扫描规则（新增「正文命中持久高亮」条款：实底高对比、表格内命中、清理时机）；S-3 结果列表（命中高亮视觉语义引用设计系统条款）。
- `reading`：新增「预览态正文命中高亮」条款（阅读模式搜索定位处命中词持久高亮，随查询清空 / 关闭 / 切模式清除）。

## Impact

- 前端：`src/components/Content/OutlineMenu.tsx`（高度上限、w / sw 把手样式与拖拽分支）、`src/lib/outlineResize.ts`（暴露 w / sw）、`src/styles/editor.css`（`.biaoyue-outline-resize-handle` 的 w / sw 定位）、`src/styles/search-float.css`（`.cm-search-hit` 实底方案）、`src/editors/searchHighlight.ts`（命中区间契约）、`src/editors/decorations/table.ts`（`TableWidget` 内命中标记渲染）、`src/components/Content/SearchReplacePanel.tsx`（预览态高亮注入与清理）、`src/components/Content/PreviewView.tsx` 或 `src/lib/previewLocate.ts`（预览态命中标记注入）。
- 设计系统：`docs/design/system/spec.md` §6 新增「搜索命中高亮」条款（本 change 已补，归档时并入主文件）。
- 配置 / 后端：本批**无新增配置字段**；命中样式为固定视觉语义，不落配置。
- 测试：e2e `e2e/outline-menu.spec.ts` / `e2e/outline-border.spec.ts`（新增 w / sw 拖拽、拖拽超 420 断言）、`e2e/search-body-highlight.spec.ts`（深底色块内命中可辨、表格内命中、清空 / 关闭清除）、新增预览态命中高亮 e2e。
- 数据面：命中「开关」信号（`search_hover_preview` 已存在，本批不改）与「主题色」信号（命中高亮 token）；本批无新增字段 → design.md「## 数据面」六栏表写明既有落点与本批改动点。
- 无新增外部依赖；无数据库迁移。

## Out of Scope

- 缺陷两条（行 2 大纲拖动全选 / #2016、行 7 浮窗 resize 后双击收起失效 / #2017）走缺陷线单独修复，不进本 change 规格。
- 无新增数据面字段（无新配置开关 / 主题字段；命中样式为固定视觉语义）。
- 不改搜索扫描规则（S-2 子串匹配语义）、不改替换事务语义、不改浮窗形态 / 位置三档。
