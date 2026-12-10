## Context

本 change 承接 spec issue #2359（2026-12-10 用户批阅 29 条）中分流到需求 / 优化线的 11 条。当前代码基线：分支 `test/table-toolbar-e2e-followup`，`origin/main` 已含 `table-interaction-v2`（工具条 / 拖拽 / 单元格编辑）与 `doc-property-feedback-1209`（字段类型还原 5.2）。

现状关键点（读码结论）：

- 关爱缩放由 `src/hooks/useConfig.ts` 把 `care-scale` 面选中项的 `scale` 写到 `<html>` 的 `--pane-scale-factor`，并在因子 ≠ 1 时设 `data-pane-scale-active="true"`；`src/styles/editor.css` 的两块白名单（in-flow `zoom` 与锚定浮层 `scale`）按 class 列举容器。`.dpb-panel` 刻意不在 in-flow 白名单（正文顶端内联卡片，字段字号须随正文，见 #1754），`.dpb-menu` 在锚定浮层白名单内。
- 块菜单二级面板定位在 `src/editors/orchestration/block-menu.ts`：`panelEl.style.top = rowRect.top - own.top`（面板顶与触发行顶对齐）；小三角 `.cm-block-menu-chevron` 在 `.cm-block-menu-item` 内 `margin-inline-start: auto`（靠右）。
- 「对齐与缩进」项集在 `block-menu.ts` 的 `ALIGN_INDENT_ITEMS`（左 / 中 / 右 + 增加 / 减少缩进，5 项）；选区胶囊的对齐面板在 `capsule-toolbar.ts` 已是 7 项（含两端 / 分散）。
- 下划线线型在 `capsule-toolbar.ts` 的 `UNDERLINE_STYLES`（实线 / 虚线 / 点线 / 波浪，4 项）；线型经 `text-decoration-style` 内联写到 `<u>`，渲染靠 `src/styles/editor.css` 的 `.cm-underline`（`text-underline-offset: 0.15em`）。
- 表格选区在 `src/editors/decorations/cell-selection.ts`（视图级矩形选区）+ `table.ts` 的 `beginCellDrag` / `wireCell`（已支持 shift-click 延伸与拖拽延伸，但仅单行 / 单列语义的「整行 / 整列」由 `selectRowFor` / `selectColumnFor` 提供）。
- 页签右键菜单项集来自数据面 `menus` 面的 `tab-context` 组（`src-tauri/src/resources/menus.default.json`），`src/components/TabBar.tsx` 用 `useMenuItems("tab-context")` 渲染并按 `action` 分派；`copyFile` 项受 `canCopyFile()`（仅 macOS + Tauri 环境）过滤。分栏动作 `splitRight` / `splitDown` 走 `splitPaneWithTab("row" | "col", tabId)`；`src/lib/paneTree.ts` 已有 `splitLeafSide(root, leafId, side, newLeaf)` 支持左 / 右 / 上 / 下四向。
- 标注内容区引用行由 `src/editors/decorations/block-dom.ts` 的 `renderBlockLine` 输出 `.cm-quote`（`cm-line` + `QUOTE_CLASS`），CSS `.cm-content .cm-quote` 只有底色 + 内距，**无左竖线**；正文引用卡片 `.cm-quote-container` 才有 `border-inline-start: var(--quote-border-w)`（2px）。

## Goals / Non-Goals

**Goals:**

- 文档属性：仅托管日期 / 无字段时默认折叠，手动展开不被覆盖；面板与「添加字段 / 模板 / 全选」纳入关爱缩放；托管日期不缩放、字号同「添加字段」、靠底对齐。
- 工具条：编辑工具条图标随关爱档位缩放；二级菜单小三角与父图标水平居中、二级菜单与父图标垂直居中。
- 对齐：块菜单「对齐与缩进」补分散 / 两端，与选区工具条 7 项一致。
- 下划线：线型 4→8（+ 空圆心 / 实圆心 / 2 手绘），线条整体下移，圆点型在每字下方显示圆点。
- 表格：shift 区间多选 + 拖拽多选（两者都做），区间内整行 / 整列可一并操作。
- 页签：去省略号硬裁到可用宽度；右键新增「页签迁移」四向子菜单；复制文件放到复制路径下方并复现缺失。
- 标注：标注内引用块补 2px 左竖线。

**Non-Goals:**

- 17 条缺陷的修复（走缺陷线 DQ-1..DQ-5；P0 #2358 已修）。
- #1 字段类型被还原为列表（由 `doc-property-feedback-1209` 5.2 承载）。
- `table-interaction-v2` 已完成的工具条 / 拖拽 / 单元格编辑，不重复实现。
- #5 用户留空的条目。
- 关爱缩放档倍率本身（`care-scale` 面）不做数值调整，只修白名单覆盖。

## Decisions

1. **文档属性默认折叠：按「用户字段数」判定，不按模式默认档**
   - 在 `DocPropertyBar` 挂载 / 文档切换时，若「可编辑用户字段数 = 0 且仅存在托管日期」或「无用户字段」则置 `collapsed = true`；用户手动点折叠三角后写入「已手动」标记，模式切换与宿主重挂载不再覆盖。
   - 备选：改 `displayDefault` 配置默认值。否，那是全局默认，无法表达「只有日期的文档」这一文档级条件，且会改设置页语义。

2. **文档属性关爱：先复现 `.dpb-panel` 未生效的根因，再决定改规则还是改根类**
   - `.dpb-panel` 当前刻意不在 in-flow 白名单（#1754：字段字号须随正文）。用户要求「属性面板纳入关爱」与既有 #1754 裁决冲突，需先复现：若面板整体放大但字段字号不随之放大（相对正文偏大），则属 #1754 语义；用户要的是「面板与三控件随关爱缩放」。
   - 决策：把「添加字段 / 模板 / 全选」等**操作控件**纳入锚定浮层 `scale` 白名单（它们不是正文字号载体）；面板本体维持 #1754（不整体 zoom），改由控件缩放满足「读得清」。若复现证明面板外框 / 图标也需缩放，则只缩 chrome 元素（图标 / 按钮），不动字段文字。
   - 备选：把 `.dpb-panel` 整体加回 in-flow 白名单。否，会重新引入 #1754 的「属性文字比正文大」。

3. **托管日期样式：字号取「添加字段」档，靠底对齐**
   - footer 托管日期字号从 `--dpb-footer-font-size`（11px）改为与「添加字段」控件一致；footer 内日期块改 `align-items: flex-end`（靠底），不再贴上边线；托管日期不纳入关爱缩放（footer 不挂缩放类）。
   - 备选：继续用 footer 11px 档。否，用户实测字号与操作行不统一。

4. **工具条图标随关爱：补白名单选择器，不动 `care-scale` 面**
   - 在 `src/styles/editor.css` 的锚定浮层 `scale` 白名单补 `.app-capsule-toolbar`（选区 / 表格选区胶囊根类）与 `.cm-block-menu`（块菜单，含其二级面板）；`.cm-table-toolbar` 经核查为**已废弃死类名**（`src/styles/` 零定义、`e2e/` 零引用，仅 `table.ts` 注释标「旧类已废弃，路径保留兼容历史残留」），白名单不补它，改为补真实承载类 `.app-capsule-toolbar`。
   - 备选：把 `.cm-table-toolbar` 一并加进白名单。否，死类名进白名单是无效规则，且会掩盖真实承载类未命中。

5. **二级菜单定位：小三角水平居中 + 面板垂直居中**
   - 小三角：`.cm-block-menu-chevron` 与 `.capsule-btn.has-panel::after` 改为相对父图标水平居中（块菜单 chevron 从 `margin-inline-start: auto` 改为在图标列下方 / 与图标同列居中；胶囊三角从右下角改为与图标水平居中）。
   - 面板：`block-menu.ts` 的 `panelEl.style.top` 从「面板顶 = 触发行顶」改为「面板垂直中心 = 触发行垂直中心」（`rowRect.top + rowRect.height / 2 - panel.height / 2`）；胶囊 `placePanel` 同步改为相对按钮垂直居中。
   - 备选：只改小三角。否，用户明确两条都要（#15 确认行）。

6. **对齐项：块菜单与选区胶囊同源 7 项**
   - `ALIGN_INDENT_ITEMS` 扩为 7 项（左 / 中 / 右 / 两端 / 分散 + 增加 / 减少缩进），与 `capsule-toolbar.ts` 的 `ALIGN_ITEMS` 同值同序；`alignBlock` / `toggleBlockAlignmentText` 已支持 `justify` / `distribute`（`block-alignment.ts` 正则已含）。
   - 备选：新建一套块菜单专用对齐项。否，两处口径必须一致，否则用户在不同入口看到不同项集。

7. **下划线：线型集 4→8，圆点按字分布**
   - `UNDERLINE_STYLES` 扩为 8 项（实线 / 虚线 / 点线 / 波浪 / 空圆心 / 实圆心 / 手绘-铅笔 / 手绘-马克笔）；新线型经 `text-decoration-style` 与 `text-decoration-color` 内联写到 `<u>`，渲染层 `.cm-underline` 的 `text-underline-offset` 加大（线条整体下移）。
   - 圆点型（空圆心 / 实圆心）与手绘型无法用 CSS `text-decoration-style` 原生表达，采用 `background-image`（径向渐变圆点 / 手绘波浪）+ `background-repeat: repeat-x` + `background-position: 0 100%` 自绘，圆点按字分布用 `background-size` 与 `text-underline-offset` 配合；每字下方圆点用 `background-repeat: repeat` + 字宽对齐。
   - 备选：只用 CSS 原生 `text-decoration-style`。否，原生只有 solid / dashed / dotted / wavy / double，无法表达圆心 / 手绘。

8. **表格多选：复用现有矩形选区，补「整行 / 整列」批量入口**
   - `cell-selection.ts` 的矩形选区已支持 shift-click 与拖拽延伸（`beginCellDrag` / `wireCell`）；本条补「区间内整行 / 整列可一并操作」：当选区覆盖某行全部列 / 某列全部行时，工具条删除入口与既有整行 / 整列选区一致；同时补 shift 区间多选（shift-click 从 anchor 延伸到目标单元格，已存在，需验证多行多列矩形）与拖拽多选（已存在，需验证跨行跨列）。
   - 决策：不新造选区状态，复用 `CellSelection` 矩形；整行 / 整列操作沿用 `selectRowFor` / `selectColumnFor` 与 `deleteSelectionFor`。
   - 备选：引入独立的多选状态机。否，现有矩形选区已能表达，新造会与既有单选 / 整行 / 整列语义冲突。

9. **页签去省略号：硬裁到可用宽度**
   - `TabBar.tsx` 的 `.tab-title` 从 `text-ellipsis` 改 `overflow-hidden`（硬裁，无省略号）；完整名仍由 `TabInfoPopover` 承载。`design-system:§7.5` 的「长名以省略号收尾」条款需同步修订（本 change 的 spec delta 覆盖）。
   - 备选：保留省略号。否，用户明确「显示到哪截到哪」。

10. **页签迁移：四向子菜单 + 复制文件位置**
    - `menus.default.json` 的 `tab-context` 组：把「向右分栏 / 向下分栏」两项收进新增的「页签迁移」子菜单项（含左 / 右 / 上 / 下四个子项）；「复制文件」项 order 调到「复制路径」下方（当前已在 order 8，复制路径在 order 7，位置已对，需复现为何实测缺失）。
    - 四向动作：左 / 上 → `splitLeafSide(root, leafId, "left" | "top", newLeaf)`，右 / 下 → 既有 `splitPaneWithTab("row" | "col", tabId)`；新增 store action `moveTabToSide(tabId, side)`。
    - 四向图标：`splitLeft` / `splitUp` 未在两套图标表注册；按 DS-6 同步登记 `src/ui/icons.ts`（`IconName` + path）、`src-tauri/src/resources/icons.default.json`（数据面默认集）与 `e2e/mocks/tauri-mock.js`（e2e 默认集），否则菜单项图标渲染为空。
    - 复制文件缺失复现：`canCopyFile()` 依赖 `isTauriEnv()`（`window.__TAURI_INTERNALS__`）+ macOS UA；先按数据面 / 加载链路复现（菜单面是否加载、`canCopyFile` 在真机是否返回 true），再定修复。
    - 备选：把四向分栏继续平铺为 4 项。否，用户明确收进「页签迁移」子菜单。

11. **标注引用块左竖线：复用正文引用 token**
    - `.cm-content .cm-quote` 补 `border-inline-start: var(--quote-border-w) solid var(--reader-accent)`（2px，与 `.cm-quote-container` 同 token），并保留底色 / 内距。
    - 备选：新立 token。否，`--quote-border-w` 已是正文引用左竖线的唯一真源，标注内引用应与正文一致。

## Risks / Trade-offs

- [文档属性关爱与 #1754 冲突] → 先复现，只缩操作控件与 chrome 元素，不动字段文字；若复现证明面板外框也需缩放，落决策到 `decisions.md` 并同步 #1754 的取舍说明。
- [死类名 `.cm-table-toolbar` 进白名单] → 核查确认 `src/styles/` 与 `e2e/` 零引用，白名单改补真实承载类 `.app-capsule-toolbar`；`table.ts` 的死类名残留另开缺陷票，不在本 change 处理。
- [下划线新线型无 CSS 原生支持] → 用 `background-image` 自绘，需真机复核圆点按字分布与手绘笔触；headless 不验收像素，交付说明标注「需真机确认」。
- [页签去省略号与 §7.5 条款冲突] → 本 change 的 `navigation` delta 显式修订该条款；`design-system:§7.5` 的 spec 条款同步（走 spec delta，不改主规格）。
- [页签迁移四向与既有拖拽四向落区语义重叠] → 菜单四向是「把页签移到目标侧新格」，拖拽四向是「移动格位置」，两者共用 `splitLeafSide`，但入口与语义不同，需在 spec 明确区分。
- [复制文件缺失根因未明] → 先复现（菜单面加载 / `canCopyFile` 真机返回），若属缺陷线则转缺陷票，不在本 change 静默改。

## Migration Plan

- 无配置迁移。页签右键菜单项集来自数据面 `menus` 面，改动走默认文件 + 用户覆盖合并；旧用户覆盖若含「向右分栏 / 向下分栏」平铺项，由消费端 `TabBar.tsx` 的 action 分派兼容（保留 `splitRight` / `splitDown` action 支持）。
- 回滚策略：按票级 PR 独立回滚；数据面改动走 `restore_surface_snapshot`（写前快照）。
- 主规格同步：本 change 的 spec delta 在归档时经 `/opsx-sync` 并入 `openspec/specs/`（仅合并后）。

## 数据面

<!-- 落点契约（docs/agents/data-surface.md §三）；本批命中信号：菜单项 / 图标 / 白名单 / 工具条按钮集 -->

本批有两个真实数据面：`menus`（页签右键菜单项集）与 `icons`（页签迁移四向图标）。「白名单」（关爱缩放选择器清单）与「工具条按钮集」（`ALIGN_INDENT_ITEMS` / `UNDERLINE_STYLES`）是代码内常量，不是用户可配置面，对应票写 `**数据面**: 无`；六栏只登记真实面，不为它们新建数据文件。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§7.5;design-system:§4.1;design-system:§2.3 | — | 页签截断、关爱缩放白名单、四向图标语义先有条款，不复制像素值 |
| 存储 | `src-tauri/src/resources/menus.default.json`；`src-tauri/src/resources/icons.default.json` | `tab-context`；`splitLeft` / `splitUp` | 页签右键菜单项集与四向图标分别以两文件为唯一默认源；新增「页签迁移」子菜单项与左 / 上图标条目 |
| 校验 | `src-tauri/src/surfaces.rs` | `validate_menu_item` / `validate_icon_item` | 菜单 group ∈ MENU_GROUPS、字段完整、未知 action 过滤；图标键与 path 形状合法，违规项过滤并聚合告警 |
| 桥接 | `src/lib/dataSurfaces/store.ts` | `getMenuItems` / `getIconSpec` | 菜单按 group、图标按 key 取生效项；顺序即渲染顺序 |
| 消费 | `src/components/TabBar.tsx`；`src/components/Icon.tsx` | `tabMenuItems` / `getIconSpec` | 菜单项从数据面渲染、代码只按 action 分派；图标面优先、`ICONS` 兜底（DS-6），无一次性内联 SVG 常量兜底 |
| 回滚 | `src-tauri/src/config.rs` | `restore_surface_snapshot` | 菜单 / 图标面写前快照，可一步恢复 |
