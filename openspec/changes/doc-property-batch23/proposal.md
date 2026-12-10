## Why

2026-12-10 用户文档属性批阅反馈（spec issue #2399，13 条，1 条取消）：面板头区操作挤在一排、托管日期样式与预览/关爱口径不一致、类型选择区冗余标签、字段名与文本录入手感差、网址不可点、title/tags 不可删、提示噪音、点面板右侧会误触正文光标。本批同时调整上一批 `editor-surface-batch22` 的两项口径（#2362 托管日期样式、#2361 关爱范围），故从该 change 移出归入本批，避免同一规格两处 delta 冲突。

## What Changes

- **托管日期样式**：沿用 #2362 字号，值改斜体；日期后加下角标 C（创建）/ M（修改）；取消「创建」「修改」汉字。
- **头区「更多」菜单**：面板右侧新增「…」，悬入展开二级菜单：添加字段 / 从文件复制 / 从模版复制（原「模版」改名）；顺序固定。
- **从文件复制**：选择本地文件，复制其属性字段到当前文档（同名覆盖值、新名追加）。
- **全选行为**：全选放入「更多」菜单、位于「从模版复制」下方；只做全选（取消反选）；全选含 title。
- **标题与关爱范围**：「文档属性」标题取「添加字段」按钮同色、不加粗、字号不变（17px）、移出关爱缩放；操作控件（添加字段/模板/更多菜单/全选）随关爱缩放；托管日期不缩放。
- **类型选择区**：删「字段类型」四字、关闭按钮保留、胶囊上移收紧头部；选择区胶囊高度 = 标签名胶囊（.dpb-tag）高度。
- **字段名录入**：录入框默认 8 汉字起宽、随内容增长（受既有最大宽约束）；编辑态一键清除，清除后保持焦点。
- **文本值录入**：首次超宽即自动换行（修「须先回车才换行」）；展示去掉两行截断，默认全量显示。
- **网址值**：渲染为可点链接，点击打开系统默认浏览器（仅 http/https）；点击值外空白进入编辑。
- **行删除**：title / tags 行显示删除按钮，可删除（删除后不自动重建）。
- **悬浮提示**：取消最左侧选中图标按钮、字段名、字段值三处 title 提示。
- **光标穿透**：点面板右侧空白/边缘不得让正文编辑器出现光标。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `doc-property-panel`：新增托管日期斜体 + C/M 下角标展示；新增头区「更多」菜单与「从文件复制」；修订全选语义（菜单内、仅全选、含 title）；修订标题样式与关爱缩放范围；修订类型选择区标签与胶囊度量；新增字段名录入宽度 / 清除；修订文本值换行与展示截断；新增网址链接化；放开 title/tags 删除；取消三处提示；修复面板光标穿透。

## Impact

- 前端：`src/components/Content/DocPropertyBar.tsx`、`src/styles/doc-property.css`、`src/styles/editor.css`（关爱白名单）、`src/lib/frontmatter.ts`（managedDateDisplay）、`src/lib/propFieldTypes.ts`。
- 数据面：菜单项集（「更多」菜单四项）与图标消费走组件内渲染，不改 `menus.default.json`；「从文件复制」复用 `@tauri-apps/plugin-dialog` open + 既有 frontmatter 解析写回。
- 测试：`src/__tests__/components/Content/DocPropertyBar.test.tsx` 扩展、`e2e/doc-property-*.spec.ts` 新增；UI 票产出 `state-coverage.json`。
- 无新外部依赖；无数据库迁移；不改 `openspec/specs/` 主规格（只写本 change delta）；上一批 `editor-surface-batch22` 的关爱范围 / 托管日期两项移出。
