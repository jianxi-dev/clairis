# 设计 — editor-surface-batch21

来源：spec issue #2225；需求四要素 `docs/requirements/editor-surface-batch21/requirements.md`；一手证据 `.artifacts/feedback-2026-12-07/*.md`（8 张截图结构化描述，主 checkout）。

## Context

本批 8 条进入 change（2 条暂缓）。逐条对照代码后，问题分两类：**表面元素该消失/该对齐/该自适应而没做到**，与**行为与预期不符且原因待定位**。设计第一原则是**先真机复现定位、再修根因**，禁止凭静态推断直接改（右缘细线、三层列表、标注标题菜单三项明确要求真机复现）。第二原则是**复用既有干净语义/既有先例**，不另立机制：恢复蓝点复用 `refreshTabContent` 的干净语义；指示条换算复用同文件 resize 路径的 `visualToLocal`；大纲 elevation 复用设计系统 §5 既有 `--shadow-panel`。

## Goals / Non-Goals

**Goals:** 把 8 条反馈落到用户可见行为；三条「需真机定位」项先复现再修；关爱加档走数据面六栏表。

**Non-Goals:** areplayer 澄清（Q-1）；最大化拖拽浮层截图（Q-2）；视频嵌入引擎迁移；重画图标；移动端。

## Decisions

### D1 恢复蓝点：恢复回填改用干净语义（反馈 3）

- **根因假设**：蓝点 = `tab.dirty`（`TabBar.tsx:784-786`）。恢复链 `useConfig.ts:510-586 restorePaneLayout` 先 `openFileSkeleton(path)`（`stores/index.ts:684`，`dirty:false`），再逐格 `open_file_direct` 后调 `updateTabContent(tabId, content, "external")`（`stores/index.ts:819`）——`updateTabContent` 走 `withTabContent(tab, content, writer, true)`，**无条件置 `dirty:true`**。视频/PDF 不跑 CM6，其脏只能来自恢复链。
- **修复方向**：恢复回填改用现成的干净语义 `refreshTabContent`（`stores/index.ts:828`，`withTabContent(..., false)`）——它已是「磁盘内容 == 内存内容」不置脏的先例。规格「dirty SHALL 首次键入置位」与恢复置脏冲突，以干净语义为准。与 #2078 同链路不同根因，修复需协同（不各修一处）。
- **验收**：重启后恢复的页签（含视频/PDF）不带蓝点。

### D2 右缘细线：真机定位后修（反馈 2）

- **根因假设（嫌疑排序）**：① 表格行列拖拽插入线残留（`decorations/table.ts:2279-2348`，`#2180` 引入；`placeLine` 用 `tableRect.height` 画 2px 全高线，取消路径 `clearLine` 无 e2e 覆盖）；② `.cm-table-resize::after` 悬停线（`editor.css:2909-2925`，2px 主色、`height: calc(100% + 12px)`）；③ `.cm-table-pin-col::after`（`2797-2803`，2px 主色、`var(--line-length)`）；④ `.cm-column-gutter-line`（`3748-3758`，1px `--app-border`，位于分栏内部）。
- **二分口径**：线为主色 → 表格交互线（①②③）；线为边框灰 → 分栏 gutter（④）。「一屏高」≈ 贯穿表格全高的线在首屏的表现。
- **修复方向**：真机（`npm run tauri dev`）复现，按线颜色与几何定位到具体元素后修根因（如 drop-line 取消路径漏 `clearLine`、或 resize/pin 热区在首屏残留）。禁止凭静态推断直接改。
- **验收**：MD 右缘只保留窗格边框，不多出一条一屏高细线。

### D3 三层列表：真机复现后修 + 补回归（反馈 4）

- **根因假设**：Enter 由 `smartEnter` 接管（`smart-input.ts:742-747` `Prec.highest` + `906-921` 装配；`291-388` 列表分支）。续写插入点取 `main.head`，`insert = \`\n${indent}${newMarker}\``，`indent` 来自行首正则捕获。截图末行实况「sldkfj -」（文字在 `-` 前）指向**插入位置/缩进捕获错**或**原生续写未被完全压过**。深度判定 `list-number.ts`（`classifyListLine` `floor(indentLen/2)`、`listLineDepths` 树深度、`CAP=6`）无 depth≥3 特判。规格 E-45（`editing/spec.md:1904-1925`）未覆盖 3 层续写口径。
- **修复方向**：真机复现定位（区分①插入位置/缩进捕获错 ②原生续写未被压过 ③悬挂缩进视觉错位），修根因；补 depth=3 续写回归测试（vitest + e2e）。
- **验收**：第 3 层无序列表回车续写时文字跟在 `-` 后面；第 3 层正常显示层级与缩进。

### D4 大纲高度自适应（反馈 5）

- **根因假设**：面板尺寸 `OutlineMenu.tsx:770-801`，拖后 `size.h !== null` 时内联 `height: ${size.h}px` 写死（`:799`）；窗格 resize 只更新 `maxHeight`（`:781-789`），`ResizeObserver`（`:247-262`）被 `visible` 门禁。拖过下缘后高度不再随窗格自适应。
- **修复方向**：去掉写死内联 `height`，恢复随窗格自适应（保留 `maxHeight` 取配置上限与窗格可用高较小者的既有逻辑）。
- **验收**：调整窗格高度后大纲高度自动适配，不需手动再调。

### D5 大纲指示条缩放换算（反馈 6）

- **根因假设**：指示条 `OutlineMenu.tsx:547-556`，`pointerTop = event.clientY - ulRect.top`，**未除 `panelZoom`**；ghost（`:559-564`）是 `fixed` +12/+14 不缩放。缩放 ≠1 时间距随指针漂移。同文件 resize 路径（`:458-459` / `:793-797`）已有 `visualToLocal(..., zoom)` 先例。
- **修复方向**：指示条 `top` 补 `visualToLocal(pointerTop, panelZoom)`（或等价换算），与 ghost/条目对齐。
- **验收**：开启关爱缩放时拖动大纲，标示线始终贴住选中项，不随缩放漂移。

### D6 大纲浮层 elevation（反馈 7）

- **根因假设**：面板已浮于正文（`z-index:30`），但 `.biaoyue-outline-panel`（`editor.css:4390-4404`）用存量 `--app-shadow` 而非设计系统 5 档之一，且与正文纸面同 `--app-surface` 底色、未钉住 `border:0` → 无分层感。规范缺口：现状用 `--app-shadow`，设计系统 §5（`docs/design/system/spec.md:143-166`）规定浮层应取 `--shadow-panel`。
- **修复方向**：面板阴影改 `--shadow-panel`（§5），钉住态保留 1px `--app-border` 边界（既有 `[data-pinned="true"]` 规则），未钉住态维持无边框；记 `docs/design/system/decisions.md` 台账一行。
- **验收**：大纲窗口与正文有清晰上下层感，不糊在一起。
- **视觉锚点**：`design-system:§5`

### D7 标注标题空白区点击：真机定位触发链（反馈 8）

- **根因假设**：`floating-toolbar.ts:1273` document capture `pointerdown`；`isCalloutControl` 白名单（`:292-299`）豁免 `.cm-callout-icon/.cm-callout-editor/.cm-callout-add-handle/input/textarea`，**漏 `.cm-callout-title/.cm-callout-header`**；`showCalloutBar`（`:1159-1200`）弹颜色浮条。`callout.ts:607-650` 卡片 `mousedown` 的 `stopPropagation` 挡不住 capture 期。**但截图显示的是插入菜单（基础：H1/引用/代码块），与代码嫌疑（颜色浮条）不一致**。
- **修复方向**：真机复现定位触发链（区分①白名单漏标题区 → 颜色浮条；②插入菜单另有触发链），以真机为准；候选修复为白名单豁免 `.cm-callout-title/.cm-callout-header`。
- **验收**：点击标题空白区域不再弹出新增菜单。

### D8 关爱模式新增「超大」档（反馈 10，Q-3）

- **现状**：`care-scale.default.json` 三档（small 0.9 / medium 1.0 / large 1.2）；边界 [0.8, 1.5] 步长 0.05（`surfaces.rs:376-379`、`loader` 归整）；档位 id 两处硬编码（`useConfig.ts:765-769`、`SettingsView.tsx:1366`，类型 `"small"|"medium"|"large"`）；`types/index.ts:166` `paneScale?` 同联合。
- **修复方向**：默认集合新增 `{id:"xlarge", label:"超大", scale:1.4}`（Q-3 用户确认为 1.4，可改；1.4 在 [0.8, 1.5] 内且为 0.05 步长整值，无边界变更）；同步 `care-scale.default.json`、`useConfig.ts` 校验、`SettingsView.tsx` 类型、`types/index.ts` 联合、`surfaces.rs` 默认档测试。数据面改动，走六栏表（见下）。
- **验收**：关爱模式可选「超大」档；选中后界面 chrome 放大到 1.4；档位值可在设置中改。
- **视觉锚点**：`design-system:§4.1`

### D9 窗口拖拽区浮层抑制（反馈 9，Q-2 转立票）

- **根因假设**：最大化按钮（原生红黄绿灯簇）与第一个页签名称之间的区域是格头留白，`PaneTreeView.tsx` 的 `onHeaderPointerDown`（`:350-361`）把「非 button / 非 `[data-tab-id]` / 非 input / select / a」的格头留白一律交给 `startPaneDrag`（`usePaneDragController.ts:138`）——该区域按下移动超过 4px 阈值即进入格拖拽态并渲染落区浮层（`PaneDropIndicators`，`:65-124`，`pane-drop-overlay` / `pane-root-drop`）。用户在该区域按住拖动看到浮层，属格拖拽误判：此处 SHALL NOT 产生任何浮层。需真机复现定位触发链（区分页签拖拽误判 / 窗格浮动入口）后修根因。
- **修复方向**：最大化按钮与第一个页签之间的区域 SHALL NOT 产生任何浮层；页签本身的拖拽与窗口移动行为 SHALL 不受影响。候选：把该区域排除出格拖拽入口（同 `onHeaderPointerDown` 的 `closest` 豁免口径），或让 `window-controls-reserve` 保留区及其右侧到首个页签之间的留白不进入 `startPaneDrag`。
- **验收**：该区域按住拖动后浮层节点数 = 0；页签拖拽换位与窗口移动仍可用。
- **视觉锚点**：`一手观察:截图#9（最大化按钮右侧按住拖动浮层）`

## 数据面

> 本批命中信号：配置字段（`paneScale` / `care-scale`）。按 `docs/agents/data-surface.md` 六栏表登记（落点|位置|载体/符号|判据）。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§4.1 | DS-10 `care-scale` | 默认集合由三档扩为四档（新增 超大 1.4）；边界/步长不变 |
| 存储 | `src-tauri/src/resources/care-scale.default.json` | `care-scale.default.json` | 默认集合含 4 项，新档 `{id:"xlarge",label:"超大",scale:1.4}` |
| 校验 | `src-tauri/src/surfaces.rs` | `validate_care_scale` | 新档 id/scale 合法；越界仍过滤并告警；默认档测试同步 |
| 桥接 | `src/hooks/useConfig.ts` | `paneScale` | 选中 id 联合含 `xlarge`；非法 id 回落 `medium` |
| 消费 | `src/components/SettingsView.tsx` | `choosePaneScale` / `careScaleItems` | 设置列出 4 档；选中写 `paneScale` 并 `applyPaneScale` |
| 回滚 | `src-tauri/src/surfaces.rs` | `restore_surface_snapshot` | `patch_data_surface {"items": null}` 回落 4 档默认，可快照恢复 |

## Risks / Trade-offs

- [右缘细线/三层列表/标注菜单/拖拽区浮层需真机] → 四项先 `npm run tauri dev` 复现定位再修；e2e 只作防退化守卫，交付说明写明「需真机确认」。
- [恢复蓝点与 #2078 协同] → 与 #2078 同链路不同根因，G0-POST 拆票时标注协同关系，避免各修一处。
- [关爱加档 Q-3 已确认 1.4] → 按 1.4 落地；1.4 在 [0.8, 1.5] 内且为 0.05 步长整值，无边界变更。
- [大纲三项同文件] → D4/D5/D6 同改 `OutlineMenu.tsx` + `editor.css`，G0-POST 拆票标注同文件冲突，串行（Blocked by 链）。
- [指示条换算影响既有 e2e] → 同步修订既有大纲拖拽 e2e 的间距断言。
- [拖拽区浮层与页签拖拽/窗口移动互斥] → D9 抑制该区域浮层时不得破坏页签拖拽换位与窗口移动；真机复现先区分页签拖拽误判 / 窗格浮动入口，再动豁免口径。

## Open Questions

- Q-1 areplayer 指代（已澄清为记错：现状即 ArtPlayer，无需改动，见 proposal Out of Scope）。
- Q-2 最大化浮层截图意图（已澄清为真实缺陷，转任务 1.3 / D9）。
- Q-3 关爱新档 scale 值（已确认 1.4，用户可改）。
