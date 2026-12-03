# 设计 — editor-surface-batch27

来源：spec issue #2015（输入对账行 1 / 3 / 4 / 5 / 6）；现状实现 `OutlineMenu.tsx` / `outlineResize.ts` / `previewAnchor.ts` / `search-float.css` / `searchHighlight.ts` / `decorations/table.ts` / `SearchReplacePanel.tsx` / `previewLocate.ts`。

## Context

本批 5 条是「已批准规格的增量修订 + 一处规格缺口清偿」，全部落在编辑表面两块。程序化定位确认：

- **大纲高度（行 1）**：面板 `maxHeight` 取 `min(OUTLINE_MAX_H=420, 窗格高 - 边距)`（`OutlineMenu.tsx:638-645`），拖拽写入的 inline `height`（`size.h`）被该 `max-height` 压回；`OUTLINE_MAX_H` 是模块常量 420（`OutlineMenu.tsx:40`）。拖拽把手只暴露 `OUTLINE_RESIZE_EDGES = ["e","s","se"]`（`outlineResize.ts:25`），西缘无把手。
- **大纲西缘（行 3）**：`previewAnchor` 已支持 8 向 `ResizeEdge` 与 west 分支（`previewAnchor.ts:71/171`），但 `OutlineMenu` 只映射 e / s / se；面板为 CSS `position: absolute`，w 缩放需引入 x 偏移（左缘跟随指针、右缘锚死）。
- **命中高亮（行 4）**：`.cm-search-hit` 用 `background: var(--app-accent-soft)`（`search-float.css:4`），叠在代码块 / 引用标注 / 高亮块的自带底色上近乎不可见。`--app-accent-soft` 是三主题 alpha 不同的半透明（亮 .10 / 暗 .14 / 暖 .08，`tokens.css:22/118/155`）。
- **表格内命中（行 5）**：编辑态表格是 `Decoration.replace({ widget: new TableWidget(table) })`（`table.ts:1735`），替换装饰整体吞掉底层文本，`cm-search-hit` 的 `Decoration.mark` 落在被替换区间内无法渲染；`TableWidget.buildCell` 用 `renderBlockDom(displayText)` 渲染单元格（`table.ts:1035-1041`）。
- **预览态高亮（行 6）**：预览态是渲染 HTML（`PreviewView` 的 `.preview-content` / `.preview-prose`），无 CM 装饰层；`locate` 在预览态只 `findPreviewMatchNode(...).scrollIntoView`（`SearchReplacePanel.tsx:398`），不注入高亮；既有 `setSearchHighlight` effect 在 `mode === "preview"` 时派发 `null`（`SearchReplacePanel.tsx:311`）。

设计第一原则：**收敛到既有 contract、只补差异**；命中高亮视觉语义落设计系统条款，票面引用条款号不复制像素值。

## Goals / Non-Goals

**Goals:** 把 5 条用户可见终态落到既有实现面；大纲拖拽高度 / 把手补全到既有 `previewAnchor` 能力；命中高亮从半透明升级为实底高对比并覆盖表格与预览态；命中高亮视觉数值唯一来源落 `docs/design/system/spec.md` §6。

**Non-Goals:** 缺陷线条目（行 2 / 行 7，#2016 / #2017）；新增配置字段；改搜索扫描规则（S-2 子串匹配语义）；改替换事务语义；改浮窗形态 / 位置三档。

## Decisions

### D1 大纲拖拽高度真正生效（行 1）

- **根因**（#2015 行 1）：batch26 落地 `maxHeight = min(OUTLINE_MAX_H=420, 窗格高 - 余量)`（`OutlineMenu.tsx:638`），CSS `max-height` 把 resize 写入的 inline `height` 压回，拖高无效。
- **方案**：区分「默认态」与「拖拽态」上限。默认态（未拖拽过，`size.h === null`）上限仍为 `OUTLINE_MAX_H`（420，引用 `design-system:§3` 尺寸 token）；一旦用户拖拽过高度（`size.h !== null`），上限改为**窗格可用高**（`paneH - OUTLINE_PANE_MARGIN`），可拉高至接近窗格底。`max-height` 取「当前态上限」与「窗格可用高」的较小者，SHALL NOT 用固定 420 压住拖拽结果。
- 高度状态沿用既有 `size.h`（会话内，重开回默认，`OutlineMenu.tsx:181-186`）；SHALL NOT 新增配置字段、SHALL NOT 改 `paneH` 测量（`ResizeObserver` 既有）。
- **视觉锚点**：`design-system:§3`（尺寸 token）。

### D2 大纲缩放把手扩为 w / sw（行 3）

- **根因**（#2015 行 3）：`OutlineMenu` 只暴露 `OUTLINE_RESIZE_EDGES = ["e","s","se"]`（`outlineResize.ts:25`），西缘 / 左下角无把手；`previewAnchor` 的 `resizePreview` 已支持 west 分支（`previewAnchor.ts:171`），能力现成。
- **方案**：`OUTLINE_RESIZE_EDGES` 扩为 `["e","s","se","w","sw"]`；`RESIZE_HANDLE_STYLE` / `RESIZE_HANDLE_CURSOR` 补 w（`left:0` + `ew-resize`）与 sw（`bottom:0; left:0` + `nesw-resize`）两档（`OutlineMenu.tsx:49-56`）。西缘拖拽时 `resizePreview` 的 west 分支让左缘跟随指针、右缘锚死（`previewAnchor.ts:171-185`）；面板需引入 x 偏移（`left` 随拖拽移动），钳制不越窗格左界（复用 `clampPreviewSize` + 既有 `paneH` / 窗格矩形测量）。
- 拖拽阈值沿用 `DRAG_THRESHOLD_PX = 4`（AGENTS.md 硬约定）；SHALL NOT 另写一套缩放数学。
- **视觉锚点**：`design-system:§3`（尺寸 token）；把手命中区厚度沿用既有 `HANDLE_EDGE=4` / `HANDLE_CORNER=10`（`OutlineMenu.tsx:44-45`）。

### D3 命中高亮改实底高对比（行 4）

- **根因**（#2015 行 4）：`.cm-search-hit` 用 `--app-accent-soft` 半透明底（`search-float.css:4`），叠在自带底色的块上对比度不足，近乎不可见。
- **方案**：命中标记底 / 字改取 `--app-accent-fill` 实底 + `--app-on-accent` 反色文字（与 `docs/design/system/spec.md` §7.8「accent 实底文字」同一对，三主题均已定义，对比度 ≥4.5）；圆角沿用 `--radius-4`。具体数值由 §6 新增「搜索命中高亮」条款定夺，票面 / e2e 引用条款号，SHALL NOT 复制像素值、SHALL NOT 新增色 token。
- 亮暗双主题均能辨识：三主题 `--app-accent-fill` / `--app-on-accent` 已成对定义（`tokens.css:26-27/119-120/156-157`），`scripts/check-tokens.mjs` C 项机检该对 ≥4.5。
- **视觉锚点**：`design-system:§6`（搜索命中高亮条款）；`design-system:§7.8`（对比度下限）。

### D4 编辑态表格内命中可高亮（行 5）

- **根因**（#2015 行 5）：编辑态表格是 `Decoration.replace` + `TableWidget`（`table.ts:1735`），替换装饰整体吞掉底层文本，`cm-search-hit` 的 `Decoration.mark` 落在被替换区间内无法渲染。
- **数据流方案**：命中区间（文档偏移，与 `searchHighlight` StateField 同源）在 `TableWidget` 构建单元格时读取，把落在该单元格文本区间内的命中子串包裹为命中标记节点（`<mark class="cm-search-hit">` 或等价类），由 `buildCell` 的 `renderBlockDom` 之后的标记注入实现。`createTableDecorations` 已接收 `docText` 与活动区间（`table.ts:1722-1743`），扩展为接收当前命中区间集合，按 `TableBlock.from/to` 与单元格文本区间求交后注入。
- **与 `searchHighlight` StateField 的契约**：命中区间唯一来源仍是 `setSearchHighlight` effect（`searchHighlight.ts:21`），由 `SearchReplacePanel` 派发（`SearchReplacePanel.tsx:316`）；`TableWidget` **消费**同一份区间，SHALL NOT 另立命中状态源。文档变更时既有 `tr.changes` 映射逻辑不变（`searchHighlight.ts:36`），表格 widget 随装饰重建重读区间。
- 单元格背景 span（`mdb-bg-*`）与命中标记共存：命中标记包裹在显示文本层，SHALL NOT 被背景 span 吞掉；命中在背景 span 内时标记仍可见（实底方案保证）。
- **视觉锚点**：`design-system:§6`（搜索命中高亮条款，与正文同一 token 对）。

### D5 预览态正文命中持久高亮（行 6）

- **根因**（#2015 行 6）：预览态是渲染 HTML，无 CM 装饰层；`locate` 仅滚动（`SearchReplacePanel.tsx:398`），既有 `setSearchHighlight` effect 在预览态派发 `null`（`SearchReplacePanel.tsx:311`），无任何高亮标记。
- **方案**：预览态在 `.preview-content` 内按命中序数注入高亮标记（复用 `findPreviewMatchNode` 的序数语义，`previewLocate.ts:18`），命中词包裹为与编辑态同语义的标记节点（同一 `--app-accent-fill` / `--app-on-accent` 对）。注入走独立 effect：查询变化时重算、清空时移除、关闭浮窗时移除、切换模式（preview ↔ edit/source）时移除；SHALL NOT 在预览态残留标记。
- **清理时机**（明确）：① 查询变化（`query` 变且非空 → 重算注入；变空 → 移除）；② 清空关键词（一键清空 / 重开清词 → 移除）；③ 关闭浮窗（`open` 变 false → 移除）；④ 切换模式（`mode` 变化 → 移除并交由目标模式的高亮机制接管）。既有 `appliedKeyRef` 去抖语义保持（`SearchReplacePanel.tsx:302-317`）。
- 预览态标记与编辑态 `cm-search-hit` 视觉语义一致（同一 token 对），SHALL NOT 另立预览专用色。
- **视觉锚点**：`design-system:§6`（搜索命中高亮条款）。

### D6 数据面

见下节六栏表。本批**无新增配置字段**：命中样式为固定视觉语义，不落配置；`search_hover_preview` 已存在且本批不改。

## 数据面

> 本批命中信号：开关（`search_hover_preview`，已存在，本批不改）、主题色（命中高亮 token，已由设计系统 §6 承载）。按 `docs/agents/data-surface.md` 六栏表登记；**无新增字段**，仅列既有落点与本批改动点。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | `design-system:§6` | 搜索命中高亮条款 | 命中底 / 字取 `--app-accent-fill` + `--app-on-accent`，三主题对比度 ≥ §7.8 的 4.5；不新增色 token |
| 存储 | `src-tauri/src/config.rs` | `search_hover_preview` | 既有字段本批不改；命中样式为固定视觉语义，不落配置 |
| 校验 | `src-tauri/src/config.rs` | `validate_config` | 无新增配置值需校验；既有布尔校验不变 |
| 桥接 | `src/hooks/useConfig.ts` | `searchHoverPreview` | 既有桥接本批不改；无新增字段 |
| 消费 | `src/styles/search-float.css` | `.cm-search-hit` | 底 / 字改取 `--app-accent-fill` / `--app-on-accent`；表格与预览态复用同一对 |
| 回滚 | `snapshots/` | `restore_config_snapshot` | 本批无配置写入，回滚语义不变（写前快照 10 份，一步恢复） |

## Risks / Trade-offs

- [D1 拖拽态上限改窗格可用高] → 窗格变矮时拖拽高度随之收缩，真机确认矮窗格下面板不溢出；本地绿灯不作验收证据。
- [D2 w / sw 引入 x 偏移] → 面板 `position: absolute` 的 `left` 需随拖拽更新，钳制不越窗格左界；复用 `previewAnchor` west 分支，不另写数学。
- [D3 实底高对比] → 命中词文字改反色，需确认亮暗双主题下命中词可读（`--app-on-accent` 三主题均定义）；`check-tokens.mjs` C 项机检兜底。
- [D4 表格内命中] → `TableWidget` 消费命中区间，需确认文档变更后装饰重建时区间重算；命中标记与单元格背景 span 共存不互吞。
- [D5 预览态高亮] → 注入 / 清理时机多（查询 / 清空 / 关闭 / 切模式），需逐项 e2e 覆盖；预览态标记不得残留到编辑态。
- [D3/D4/D5 视觉数值] → 票面 / anchors 引用 `design-system:§6` / `§7.8` 条款号，不写像素值。

## Open Questions

- D4 表格内命中标记的节点类名是否复用 `cm-search-hit`（与正文同一选择器）还是另立 `cm-table-hit`？倾向复用 `cm-search-hit`（同一视觉语义、同一 token 对），实现时按 CSS manifest 校验确认。
- D5 预览态标记注入是走 `PreviewView` 渲染层还是 `SearchReplacePanel` effect？倾向 `SearchReplacePanel` effect（与既有 `setSearchHighlight` effect 同层，清理时机集中），实现时按既有 `findPreviewMatchNode` 序数语义落地。
