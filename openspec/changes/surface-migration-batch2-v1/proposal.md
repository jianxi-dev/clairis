## Why

快捷键的显示真相（`SHORTCUTS` 62 条）与实际派发（App 约 30 条 if、网格键盘、Artplayer 热键、局部上下文）是两套代码，AI 改文件只能改显示、改不动行为，改错还会半生效。数据面迁移后没有门禁阻止常量回潮；导出子菜单缺「改文件立即生效」的证明；新建默认与 C-4 条款不一致。

## What Changes

- 新增 `keybindings` 数据面：62 条默认键位（含显示元数据与命令引用），全部可重映射；Rust 登记与校验，前端统一解析与原子替换。
- App / 网格 / 媒体播放器 / 局部上下文四类派发改读同一面；半生效整体回滚。
- 新增 `check-surface-constants` 反向棘轮门禁（存量基线只减不增，接 `verify.sh`）。
- 导出子菜单沿用 `menus` 面，补「改文件立即生效 + 未知命令过滤」的证明与用例。
- 新增 `new-doc` 数据面（文件名模式 + 初始模板），新建流程改读面；C-4 增 MODIFIED。
- **BREAKING**（行为面）：键位重映射后旧键位不再触发对应动作；默认键位保持不变，故默认用户无感。

## Capabilities

### New Capabilities

（无。键位与新建默认归入既有数据面能力，快捷键行为归入既有导航能力。）

### Modified Capabilities

- `data-surfaces`: 新增 `keybindings` 与 `new-doc` 两个面的登记、形状、校验与回滚；新增反棘轮门禁条款。
- `navigation`: 快捷键家族条款改为「默认键位由数据面提供、全部可重映射、冲突拒绝、原子回滚」，默认键位值不变。
- `file-management`: C-4 新建文档条款改为「默认写最小 frontmatter，不写正文问候语；可由 `new-doc` 面配置文件名模式与初始模板」。

## Impact

- 前端：`src/lib/shortcuts.ts`（改为读面）、新增解析器与派发表、`App.tsx`、`GridView.tsx`、`VideoPlayer.tsx`、`SuggestMenu.tsx`、`SearchReplacePanel.tsx`、`DocPropertyBar.tsx`、`dataSurfaces/loader|store`。
- Rust：`src-tauri/src/surfaces.rs`（两个新形状 + 登记）、`resources/keybindings.default.json`、`resources/new-doc.default.json`、`resources/commands.default.json`（补 App/网格/媒体命令 id）。
- 脚本/门禁：新增 `scripts/check-surface-constants.mjs` 与基线；`scripts/verify.sh` 增段。
- 规格与制品：`data-surfaces` / `navigation` / `file-management` delta；`anchors.md` + `conformance.json` + `conformance.lock`。
- 兼容：默认键位不变；用户现有配置无需迁移；`propertyBar.newDocVisible` 保持原键。
