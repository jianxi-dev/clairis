## Why

2026-12-10 用户批阅反馈（spec issue #2359，29 条）中 11 条需求 / 优化落在编辑器界面上：文档属性面板在「只有托管日期 / 无字段」的文档里默认展开制造噪音、关爱缩放下属性面板与工具条不放大、托管日期字号与对齐不统一；工具条图标不随关爱缩放、二级菜单小三角与弹出位置不符合「三角贴图标、菜单跟图标」的直觉；转换手柄「对齐与缩进」缺分散 / 两端对齐，与选区工具条口径不一致；下划线只有 4 种线型且线条偏上、圆点未按字分布；表格只能选单行 / 单列，批量操作效率低；页签名以省略号截断难以辨认、分栏只有右 / 下、复制文件实测缺失；标注内引用块缺左竖线，与正文引用视觉不一致。本 change 只承载这 11 条需求 / 优化，17 条缺陷走缺陷线（P0 #2358 已修），#1 字段类型还原由 `doc-property-feedback-1209` 5.2 承载，不重复。

## What Changes

- **文档属性默认折叠**：文档只有创建 / 修改日期字段、或没有用户字段时，属性面板默认折叠；用户手动展开后不被模式切换或重挂载覆盖。
- **文档属性关爱范围**：属性面板与「添加字段 / 模板 / 全选」纳入关爱缩放；`.dpb-panel` / `.dpb-menu` 已在 zoom 白名单却未生效，先复现再修规则 / 根类。
- **托管日期样式**：创建 / 修改日期不纳入关爱缩放；字号改成与「添加字段」一致；上下靠底对齐，不再贴上边线。
- **工具条图标随关爱**：编辑工具条图标随关爱档位缩放；补未命中白名单的选择器（`.app-capsule-toolbar` / `.cm-block-menu`）。
- **工具条二级菜单定位**：小三角与父图标水平居中对齐；二级菜单与父图标垂直居中对齐。
- **转换手柄对齐项**：「对齐与缩进」补「分散对齐」「两端对齐」，块菜单 5 项 → 7 项，与选区工具条对齐面板一致。
- **下划线线型 4→8**：在实线 / 虚线 / 点线 / 波浪基础上增加空圆心、实圆心、2 种手绘风格；线条整体下移；圆点型下划线在每字下方显示圆点。
- **表格多行多列选区**：支持 shift 区间多选 + 拖拽多选（两者都做），区间内的整行 / 整列可一并操作。
- **页签去省略号**：页签名显示到哪截到哪，不用「…」；完整名仍由页签信息窗承载。
- **页签迁移**：右键菜单新增「页签迁移」子菜单，含左分栏 / 右分栏 / 上分栏 / 下分栏；「复制文件」放在「复制路径」下方。实测复制文件缺失——先按数据面 / 加载缺陷复现。
- **标注引用块左竖线**：标注内引用块补 2px 左竖线（与正文引用一致）。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `doc-property-panel`：修订面板默认折叠策略（仅托管日期 / 无字段时折叠、手动展开不被覆盖）；修订关爱缩放范围（面板与添加字段 / 模板 / 全选纳入）；修订托管日期字号与对齐。
- `editing`：修订工具条图标关爱缩放白名单；修订块菜单二级面板定位（小三角水平居中、面板垂直居中）；修订「对齐与缩进」项集（补分散 / 两端）；修订下划线线型集（4→8）与线条位置 / 圆点分布；新增表格多行多列选区（shift 区间 + 拖拽）；修订标注内引用块左竖线。
- `navigation`：修订页签名截断策略（去省略号、硬裁到可用宽度）；修订页签右键菜单（新增「页签迁移」四向子菜单、复制文件位置与可见性）。

## Impact

- 前端：`src/components/Content/DocPropertyBar.tsx`、`src/stores/docPropertyPanel.ts`、`src/styles/doc-property.css`、`src/styles/editor.css`、`src/editors/orchestration/block-menu.ts`、`src/editors/orchestration/capsule-toolbar.ts`、`src/editors/orchestration/floating-toolbar.ts`、`src/editors/decorations/table.ts`、`src/editors/decorations/cell-selection.ts`、`src/editors/decorations/block-dom.ts`、`src/components/TabBar.tsx`、`src/lib/paneTree.ts`、`src/stores/index.ts`、`src/lib/clipboard.ts`。
- 数据面：`src-tauri/src/resources/menus.default.json`（页签右键菜单项集 / 顺序 / 启停）、`src-tauri/src/resources/icons.default.json`（页签迁移四向图标）、`src-tauri/src/surfaces.rs`（菜单 / 图标面校验）、`src/lib/dataSurfaces/store.ts`（`getMenuItems` / `getIconSpec`）、`src/ui/icons.ts`（四向图标兜底注册）、`e2e/mocks/tauri-mock.js`（图标面与菜单 mock 同步）。
- 测试：`src/__tests__/**`、`e2e/**`（UI 票产出 `state-coverage.json`）。
- 无新外部依赖；无数据库迁移；不改动 `openspec/specs/` 主规格（只写本 change delta）。
