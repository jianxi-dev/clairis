## Why

batch21 汇集用户 2026-12-07 反馈的第二十一批编辑表面问题（10 条，覆盖 6 个模块，spec issue #2225）。逐条对照代码后，问题集中在两类：**表面元素该消失/该对齐/该自适应而没做到**（右缘细线、恢复蓝点、三层列表、大纲高度/指示条/分层），以及**行为与预期不符且原因待定位**（标注标题空白区弹菜单、最大化按钮与首页签间拖动浮层）。另有 1 条关爱模式加档诉求。原 2 条暂缓项经用户回复已澄清：areplayer 为记错（现状 ArtPlayer，无需改动），最大化拖拽浮层为真实缺陷（转任务 1.3）。

## What Changes

- **右缘细线**：MD 右侧靠近窗格线多出一条只贯穿一屏的细线。真机定位具体元素（表格行列拖拽插入线残留 / resize·pin 悬停线 / 分栏 gutter 1px 线）后修，先按线颜色二分。
- **恢复蓝点**：重启后所有打开文件（含视频/PDF）页签都带蓝点。恢复回填改用干净语义，不再无条件置脏（与 #2078 同链路，需协同）。
- **三层列表**：第 3 层无序列表输入文字回车，文字跑到 `-` 前面，第 3 层不能正常显示。真机复现定位后修，并补 3 层续写回归测试。
- **大纲高度**：窗格高度调整后，大纲高度不能自动适配。去掉写死内联高度，恢复随窗格自适应。
- **大纲指示条**：移动大纲时标示线脱离选中项，脱离距离不定。指示条位置补缩放换算（同文件 resize 路径已有先例）。
- **大纲分层**：大纲窗口与正文糊在一起没有上下层感。按设计系统 §5 浮层档提升 elevation（`--shadow-panel`）+ 边界线，记设计台账。
- **标注标题菜单**：点击标题空白区域会弹出新增菜单。真机复现定位触发链后修（截图证据与代码嫌疑不一致，以真机为准）。
- **拖拽区浮层**：按住最大化按钮与第一个页签名称之间的区域拖动会出现浮层，属异常。真机复现定位触发链后抑制该区域浮层，页签拖拽与窗口移动不受影响。
- **关爱模式**：新增「超大」档，默认 scale 1.4（现边界 [0.8, 1.5] 内，用户确认值）；档位 id 两处硬编码（`useConfig.ts:765`、`SettingsView.tsx:1366`）。数据面改动（DS-10），走六栏表。
- **BREAKING**（内部契约）：恢复回填的脏语义由「无条件置脏」改为「干净回填」（对齐 `refreshTabContent`）；`paneScale` 选中 id 联合类型由 `"small" | "medium" | "large"` 扩为含 `"xlarge"`。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：E-10 编辑器大纲浮层（补高度随窗格自适应、指示条缩放换算口径、浮层 elevation 分层）；E-45 列表层级缩进与编号一致性（补第 3 层续写插入点/缩进口径）。
- `data-surfaces`：DS-10 关爱缩放面（care-scale）默认集合由三档扩为四档，新增「超大」档。

## Impact

- 前端：`src/hooks/useConfig.ts`（恢复链 `restorePaneLayout`、`paneScale` 校验）、`src/stores/index.ts`（`updateTabContent` / `withTabContent` 语义）、`src/components/TabBar.tsx`（蓝点渲染，仅确认不改）、`src/editors/smart-input.ts`（三层续写）、`src/editors/decorations/list.ts` / `list-number.ts`（深度与缩进）、`src/components/Content/OutlineMenu.tsx`（高度/指示条/elevation）、`src/styles/editor.css`（大纲浮层、表格线、列表）、`src/editors/orchestration/floating-toolbar.ts`（标注标题白名单）、`src/editors/decorations/callout.ts`（标题区触发链）、`src/components/SettingsView.tsx`（档位 id）、`src/types/index.ts`（`paneScale` 联合）。
- 配置/后端：`src-tauri/src/resources/care-scale.default.json`（新增档）、`src-tauri/src/surfaces.rs`（`validate_care_scale` 边界/默认）、`src-tauri/src/config.rs`（`paneScale` 校验）。
- 测试：e2e 若干（细线、蓝点、三层列表、大纲三项、标注菜单、关爱档），vitest（`paneScale` / 列表深度）。
- 无新增外部依赖；无数据库迁移。

## Out of Scope

- **暂缓 1：areplayer 澄清**（已澄清为记错）。用户回复「1.记错」：现状内嵌视频与独立媒体页签共用 ArtPlayer 5.4.0（`VideoPlayer.tsx:258`；批准设计 2026-08-30 已完成原生 `<video>`→ArtPlayer 迁移），ArtPlayer 即当前引擎，现状满足，无需改动。
- **暂缓 2：最大化拖拽浮层截图**（已澄清为真实缺陷）。用户回复「9.按住最大化按钮和第一文件名称间位置拖动，出现浮层没有意义，是异常情况，不要出现浮层」——已转任务 1.3 / design D9，不再在 Out of Scope。
- **open-question Q-3**：关爱新档 scale 值已确认为 1.4（用户先写 1.5 后更正「10.更正设定为1.4吧」）；1.4 在 [0.8, 1.5] 内且为 0.05 步长整值，无边界变更。
