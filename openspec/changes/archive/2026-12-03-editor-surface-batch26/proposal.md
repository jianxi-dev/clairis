## Why

batch26 收口 spec issue #1981 中 6 条「优化/规格增量」反馈（输入对账 #3/#5/#6/#9/#10/#11），全部集中在 **MD 大纲** 与 **搜索浮窗** 两块编辑表面。这一批的特征是**已批准规格的增量修订 + 对 batch24 既有交付的显式回退**：大纲面板固定 240px 宽、`max-height: min(50vh, 420px)` 不可调、列表不跟随当前标题；搜索浮窗悬停触发区在左半（batch24 #1852）、面板固定 460px 不随结果行数收缩、重开不清关键词、且 batch24 #1850 交付的右栏停靠/拖离被用户要求注销。均有 spec 条款或实现事实支撑，不是新方向探索。缺陷类条目（#1/#2/#4/#7/#8/#12/#1841）走缺陷线，不在本 change。

## What Changes

- **MD 大纲（#3）**：面板宽度与高度可拖拽调整；最大显示高度可配置；高度随所在窗格高度自适应；内容区可完整滚动。
- **MD 大纲（#5）**：正文滚动、当前标题变化时，大纲列表自动滚动到高亮项（`block: nearest`）。
- **搜索浮窗（#6）**：悬停预览触发区由左半（x < 行宽 50%）改为右 1/3（x ≥ 行宽 2/3）；开关默认关不变。
- **搜索浮窗（#9）**：内容区高度随结果行数收缩、封顶 9 行；空查询/无关键字时内容区收缩不显示，输入后才展开。
- **搜索浮窗（#10）**：重开浮窗时清空搜索关键词。
- **搜索浮窗（#11）**：**BREAKING（规格裁决）** 移除右栏停靠/拖离，浮窗只保留浮窗形态（撤销 batch24 #1850 的 S-1 停靠态条款与对应 e2e）。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `capture`：D-1 大纲侧栏（新增可拖拽宽高、可配置最大高度、随窗格自适应、内容完整滚动、列表跟随当前标题）。
- `search-replace-float`：S-1 浮窗形态与默认位置（移除右栏停靠态，仅浮窗态）；S-3 结果列表与行尾快捷键（内容区高度随行数收缩、空态收缩、9 行上限）；S-4 替换与 diff 预览（悬停触发区改右 1/3；重开清空关键词）。

## Impact

- 前端：`src/components/Content/OutlineMenu.tsx`、`src/styles/editor.css`（`.biaoyue-outline-panel` 及新增 resize 把手/尺寸状态）、`src/components/Content/SearchReplacePanel.tsx`、`src/styles/search-float.css`、`src/lib/searchFloatResize.ts`（尺寸钳制/行高常量）。
- 配置/后端：本批**无新增配置字段**；`search_hover_preview` 已存在且默认 `false`（`src-tauri/src/config.rs:109/325`、`src/hooks/useConfig.ts:734`），仅改触发区判定。
- 测试：e2e `e2e/outline-menu.spec.ts` / `e2e/outline-border.spec.ts` / `e2e/outline-level-font.spec.ts`（新增尺寸/跟随断言）、`e2e/search-float.spec.ts`（删除/改写 #1850 停靠用例、新增重开清空/行数收缩用例）、`e2e/search-hover-preview.spec.ts`（左半改右 1/3）。
- 数据面：命中「开关」信号（`search_hover_preview` 已存在），本批无新增字段 → design.md「## 数据面」六栏表写「无新增」并说明既有落点。
- 无新增外部依赖；无数据库迁移。
