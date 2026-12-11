## Context

本 change 承接 spec issue #2442（https://github.com/jianxi-dev/clairis/issues/2442）2026-12-11 用户批阅 32 条中对账表分流到需求 / 优化线的 12 条。当前代码基线：分支 `docs/editor-surface-feedback-1211-artifacts`，基于 `origin/main` `dc762630`（含 #2436/#2437/#2431/#2438 与已合并的 #2369/#2364/#2360）。

现状关键点（读码结论）：

- **页签信息窗**：`src/components/TabInfoPopover.tsx` 在 `isActiveTab` 为真时渲染 `tab-info-fields` 行（`eyeOff`/`eye` 图标 + 「隐藏字段 / 显示字段」+「N 个字段」+ `⌘⇧Y`），不区分文档类型。`src/components/TabBar.tsx` 的 `infoAnchor` 是单值 state（`tabId` + `rect`），`openInfo` 在悬停满 `noticeDuration` 后写入；`scheduleInfoClose` 160ms 后清空。横向滑入相邻页签时旧锚点先被 160ms 计时清掉、新锚点再等 `noticeDuration` 才写入，中间出现卸载空窗。
- **字段名录入**：`DocPropertyBar.tsx` 的 `RenameLabel` 用 `widthEm = Math.min(Math.max(draft.length, 8), 16)` 计算输入框宽（`style={{ width: `${widthEm}em` }}`），清除钮 `.dpb-name-clear` 在 `.dpb-rename-row` 内输入框之后（同排右侧，但不在输入框内）。CSS `.dpb-rename` 的 `width: var(--dpb-label-width, 8em)` 被内联 style 覆盖。
- **两处单选**：`src/lib/propFieldTypes.ts` 的 `PROP_FIELD_TYPES` 含 `select`（单选）；新增选择区已用 `PROP_FIELD_TYPES.filter((t) => t.id !== "select")`（`pickerTypes`）隐藏，但类型菜单 `PICKABLE_TYPES = PROP_FIELD_TYPE_IDS` 仍列全部 13 项（含 `select`）。
- **头部添加字段**：`DocPropertyBar.tsx` B 形态头部 `.dpb-b-tools` 内渲染 `.dpb-tpl-btn`（`data-testid="dpb-add-field"`，「+ 添加字段」），与 `MoreMenu` 的「添加字段」项并存。
- **托管日期样式**：`.dpb-date-value` 已斜体；`.dpb-date-sub` 为 `font-size: 0.72em` + `vertical-align: sub`，未斜体；footer 字号取 `--dpb-footer-font-size`（11px，design-system §7.2），与「文档属性」标题（B 变体 12px）不同档。
- **默认折叠**：`DocPropertyBar.tsx` 的 `userFieldCount === 0` 时 `setCollapsed(true)`；`.dpb-panel.dpb-collapsed` 的 `opacity: var(--dpb-collapsed-opacity, 0.35)`，仍渲染折叠标题行（倒三角 + 标题）。#2360 引入的折叠标题行口径即当前行为。
- **标注 emoji**：编辑态 `src/editors/decorations/callout.ts` 读 `this.attrs.emoji` 并写 `data-callout-emoji`；预览态 `src/styles/reader.css` 的 `.callout[data-callout="note"] .callout-title::before { content: "ⓘ" }` 等按类型绘制 Unicode 字形，未读 `emoji=` 属性。`src/editors/callout-types.ts` 的 `CALLOUT_ANNOTATION_TYPES` 含 13 类（note/info/abstract/todo/tip/success/question/warning/failure/danger/bug/example/quote）。
- **下划线面板**：`src/editors/orchestration/capsule-toolbar.ts` 的 `paintUnderlinePanel` 把 `UNDERLINE_STYLES`（8 项）渲染在单个 `.capsule-panel-row`（`styleRow`）内，未分两排。
- **嵌入视频**：`src/components/Content/VideoPlayer.tsx` 的 `controls` 数组对 `embedded` 分支只额外注入 `width`（满页面宽度）项，`prev`/`next`/`fullscreen` 对嵌入态同样渲染；控制条显隐由 ArtPlayer 内置行为（`canplay`/暂停即显示、播放中 3s 自动隐藏）决定，应用未改成 hover-only；旋转适配 `applyRotatedFit` 只在 `rotation % 180 !== 0` 时走 fit，180° 落回 `autoSize`；`src/editors/decorations/image.ts` 的 `beginResize` 已对视频块提供 8 把手拖拽改宽并写回 `{width=…}`，但预览态 `src/renderers/markdown.ts` 的 `applyImageAttributes` 只把 `{width}` 落到 `.preview-media-slot` 的 `width` 属性，无拖拽手柄。

## Goals / Non-Goals

**Goals:**

- 页签信息窗字段行：保留「仅活动页签」条件，叠加「仅 markdown 文档」AND 过滤。
- 页签信息窗：横向滑入相邻页签时单实例挂载、锚点平移、内容平滑切换，不出现卸载空窗。
- 文档属性：字段名清除钮内嵌输入框右侧；默认 10 汉字宽；清空后宽度不缩窄。
- 文档属性：改类型菜单与新增选择区都隐藏「单选」；存量单选字段仍可用。
- 文档属性：移除头部「+ 添加字段」，添加入口只留「更多」菜单。
- 文档属性：托管日期字号对齐「文档属性」标题；C/M 角标缩小一档并斜体。
- 文档属性：仅创建 / 修改日期的文档面板完全隐藏 + hover 显示，supersede #2360 折叠标题行口径。
- 标注：13 类标注预览态显示用户在编辑态所选 emoji，抑制按类型绘制的 Unicode 字形。
- 下划线：线型面板 4+4 两排。
- 嵌入视频：控制条默认隐藏 + hover 显示；旋转 0/90/180/270 全适配；嵌入态隐藏全屏 / 满宽 / 左右箭头组；两态可调整窗口大小。

**Non-Goals:**

- 16 条缺陷行的修复（#5/#6/#8/#15/#16/#17/#18/#21/#22/#23/#24/#25/#28/#29/#30a/#32，走缺陷线 DQ-1..DQ-5）。
- 3 条基线复验行（#1/#2/#7）：#2369/#2364/#2360 已合并 `origin/main`，本批以 `origin/main` 构建复验，仍缺才补码；本 change 不重复实现。
- 2 条 1209 复用行（#12 数字 123 图标、#19 时分滚轮循环空白）：复用 `doc-property-feedback-1209` 3.2 / 2.2，本批只验收不重复建票。
- 独立视频页签的全屏 / 满宽按钮保留；隐藏只限嵌入态。
- 嵌入视频除「两态可调整窗口大小」外的其他增强（播放列表、画中画、字幕等）。
- 工具条小三角 / 二级面板定位（#1/#2 基线复验，不在本 change）。
- 「更多 / 模板」菜单移出关闭与碰撞翻左（#17 缺陷线）。
- 面板光标穿透与工具条抑制（#15/#16 缺陷线）。
- 网址下划线连续（#18 缺陷线）。
- 下划线四新线型颜色 / 下移 / 每字一点 / 圆点不裁切（#21/#22/#23/#24 缺陷线）。
- 视频滚动抖动 / 退出全屏回位 / 编辑态右键声画同步 / 二级菜单 hover 桥（#25/#28/#29/#30a 缺陷线）。
- 行内加粗斜体残留星号（#32 缺陷线）。

## Decisions

1. **页签信息窗字段行过滤：保留活动页签条件，叠加 markdown 类型判定**
   - `TabInfoPopover.tsx` 的字段行渲染条件从 `isActiveTab` 改为 `isActiveTab && isMarkdownDoc`；`isMarkdownDoc` 由页签 `kind`（或 `tab.path` 扩展名）判定，与 P-11「仅活动页签」条件取 AND。
   - 备选：只按 markdown 过滤、去掉活动页签条件。否，用户明确要求保留 P-11 的活动页签条件（对账 #3 处置列）。

2. **信息窗平滑切换：单实例挂载 + 锚点平移，消除卸载空窗**
   - `TabBar.tsx` 的 `infoAnchor` 单值 state 保留；`openInfo` 在横向滑入相邻页签时（同一条目从 A 移到 B）不先清空再重写，而是直接更新 `tabId` 与 `rect`，并取消旧关闭计时；`TabInfoPopover` 保持挂载，锚点经 CSS transition 平移到新位置。
   - 备选：打开 / 关闭延迟对齐消除空窗。否，单实例平移更直接，且不引入「旧内容显示在新锚点」的错误态。

3. **字段名清除钮与宽度：内嵌右侧 + 固定 10 汉字宽 + 清空不缩窄**
   - `RenameLabel` 的输入框宽从「按 `draft.length` 动态计算」改为固定 10 汉字（`--dpb-label-width` 取 10em 或新增 `--dpb-rename-width: 10em`）；清除钮 `.dpb-name-clear` 移入输入框内右侧（`position: absolute` 或输入框包裹层），清空后 `draft` 变空但宽度取固定值，不缩窄。
   - 备选：保留自适应宽度但设 10 字下限。否，用户明确「默认长度改成 10 个汉字」且「清空后宽度不缩窄」，固定宽最直接。

4. **两处隐藏单选：类型菜单与新增区同源过滤**
   - 类型菜单的 `PICKABLE_TYPES` 从 `PROP_FIELD_TYPE_IDS` 改为 `PROP_FIELD_TYPE_IDS.filter((id) => id !== "select")`，与新增选择区的 `pickerTypes` 口径一致；注册表 `PROP_FIELD_TYPES` 保留 `select`（存量单选字段仍按原类型显示与编辑）。
   - 备选：从注册表删除 `select`。否，会让存量单选字段失去类型图标与语义。

5. **移除头部添加字段：只留「更多」菜单入口**
   - 删除 B 形态头部 `.dpb-b-tools` 内的 `.dpb-tpl-btn`（`data-testid="dpb-add-field"`）；`MoreMenu` 的「添加字段」项保留为唯一入口。A 形态头部按钮同步移除（A 已停用，但代码保留）。
   - 备选：头部保留纯图标按钮。否，用户明确「外面的添加字段就不要显示了」。

6. **托管日期字号与角标：字号对齐标题，角标缩小一档 + 斜体**
   - footer 托管日期字号从 `--dpb-footer-font-size`（11px）改为与「文档属性」标题同档（B 变体 12px，取 `--dpb-title-font-size` 或 design-system §4 对应档）；`.dpb-date-sub` 的 `font-size` 从 `0.72em` 收至 `0.6em`（小一档）并加 `font-style: italic`。
   - 备选：日期跟字段行字号、仅角标斜体。否，用户明确「字号改成与文档属性同大小」。

7. **仅日期完全隐藏 + hover 显示：supersede #2360 折叠标题行**
   - `DocPropertyBar.tsx` 的 `userFieldCount === 0` 分支从 `setCollapsed(true)` 改为「完全隐藏」态（新增 `fullyHidden` 状态或复用 `hidden` 但区分「用户隐藏 ⌘⇧Y」与「仅日期自动隐藏」）；完全隐藏态不渲染折叠标题行，面板整体 `opacity: 0` + `visibility: hidden`，hover 时恢复。本条取代 #2360 的折叠标题行口径，spec delta 显式声明 supersede。
   - 备选：保留折叠标题行（旧口径）。否，用户明确「需要的是完全隐藏，鼠标滑入才显示」。

8. **标注 emoji：预览态读 `emoji=` 渲染真实 emoji，抑制类型字形**
   - 预览态渲染层（`src/renderers/markdown.ts` 或 `reader.css`）在块带 `emoji=` 属性时输出真实 emoji 节点，并抑制 `.callout-title::before` 的 `content` 字形（`content: none` 或不渲染 `::before`）；13 类分支都走此路径。纯高亮路径不变。
   - 备选：仅纯高亮支持改 emoji。否，E-60 要求 13 类预览显示所选 emoji，E-52 的覆盖范围需补齐。

9. **下划线 4+4 两排：面板结构分两行**
   - `capsule-toolbar.ts` 的 `paintUnderlinePanel` 把 `UNDERLINE_STYLES` 拆为两排：第一排 4 个基础（solid/dashed/dotted/wavy），第二排 4 个新增（hollow-dot/filled-dot/sketch-pencil/sketch-marker）；用两个 `.capsule-panel-row` 承载。
   - 备选：两排各 4 但圆点与手绘顺序互换。否，用户明确「第一排基础、第二排新增」。

10. **嵌入视频控制条默认隐藏：hover-only 显隐**
    - `VideoPlayer.tsx` 的 embedded 分支控制条初始 `opacity: 0`（或 ArtPlayer `bar` 显隐配置），指针移入视频区域时显示、移出延时隐藏；编辑态与预览态共用。
    - 备选：播放时才显示。否，用户明确「默认不要显示，鼠标滑入再显示」。

11. **旋转 180° 适配：四向都走 fit 计算**
    - `applyRotatedFit` 的调用条件从 `rotation % 180 !== 0` 改为「rotation ≠ 0 即 fit」，180° 也按旋转后比例适配容器；0° 才回 `autoSize`。
    - 备选：180° 重置为 0 再 fit。否，用户要求旋转 180° 后画面仍倒置适配，不是重置。

12. **嵌入态隐藏全屏 / 满宽 / 左右箭头组：按 `embedded` 分支裁剪按钮**
    - `VideoPlayer.tsx` 的 `controls` 数组在 `embedded` 分支下移除 `prev` / `next` / `fullscreen`（保留 `width` 档）；独立视频页签（`embedded=false`）保留全部按钮。
    - 备选：隐藏全屏但保留左右箭头。否，用户明确「左右箭头图标包括的全屏和满页面宽度的按钮先隐藏」。

13. **嵌入视频两态可调整窗口大小：复用 `{width=…}` + 拖拽手柄**
    - 编辑态复用 `image.ts` 的 `beginResize`（已对视频块提供 8 把手）；预览态在 `.preview-media-slot` 上补拖拽手柄，拖拽改宽并写回 `{width=…}`（经 `applyImageSize` 或等价路径）。两态都持久化到文档语法。
    - 备选：仅提供预设宽度档。否，用户明确「都可以调整窗口大小」，拖拽手柄更直接。

## Risks / Trade-offs

- [#14 完全隐藏与「⌘⇧Y 隐藏」语义重叠] → 区分「用户主动隐藏」与「仅日期自动隐藏」两态，前者仍走 `hidden` + 恢复提示，后者走新的 `fullyHidden` + hover 显示；spec delta 显式声明 supersede #2360。
- [#13 字号改动与 design-system §7.2 `--dpb-footer-font-size`] → 本 change 的 doc-property-panel delta 修订该 token 语义（footer 托管日期字号对齐标题），不改 §7.2 其他行；若 §7.2 需同步，走 spec delta 而非直接改主规格。
- [#7 完全隐藏后用户如何发现面板] → hover 显示即发现入口；鼠标不可用的键盘场景由 ⌘⇧Y 与页签信息窗字段行承担。
- [#3 信息窗过滤后非 markdown 文档无字段入口] → 非 markdown 文档本就不渲染字段行（用户要求），属性面板仍由 ⌘⇧Y 与「更多」菜单承担。
- [#10 预览态 emoji 节点与 DOMPurify] → emoji 是文本节点，不经 DOMPurify 过滤；需确认 `emoji=` 属性解析路径（`callout-attrs.ts`）在预览渲染链路可读。
- [#13 预览态拖拽手柄与 DOMPurify / 水合顺序] → 手柄在 `hydratePreviewMediaSlots` 之后挂载，需确认不破坏既有 `{width}` 内联样式。
- [WKWebView 真机差异] → 控制条 hover、旋转适配、拖拽手柄在 headless 可能不复现；交付说明标注「需真机确认」。

## Migration Plan

- 无配置迁移。改动均落在组件内渲染与代码内常量；`{width=…}` 语法为既有持久化路径，无新存储字段。
- 回滚策略：按票级 PR 独立回滚；本批无数据面写路径，回滚即回到当前行为。
- 主规格同步：本 change 的 spec delta 在归档时经 `/opsx-sync` 并入 `openspec/specs/`（仅合并后）。
- 基线复验：#2369/#2364/#2360 的修复已合并 `origin/main`，实现分支基于 `origin/main`；三条基线 issue 随基线生效，本 change 不重复实现。

## 数据面

<!-- 落点契约（docs/agents/data-surface.md §三）；本批命中信号：菜单项 / 图标 / 工具条按钮集 / 字段名与文档属性字段 -->

本批命中数据面信号（菜单项 / 图标 / 工具条按钮集 / 字段名与文档属性字段），但改动均落在组件内渲染与代码内常量（`PICKABLE_TYPES` / `UNDERLINE_STYLES` / 控制条 `controls` 数组 / `pickerTypes`），不改 `menus.default.json` / `icons.default.json` / `config.rs`。六栏登记真实落点：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§7.2;design-system:§4;design-system:§2.1 | — | 托管日期字号 / 角标、字段名宽度、控制条按钮集先有条款，不复制像素值 |
| 存储 | src/lib/propFieldTypes.ts | PROP_FIELD_TYPES / PROP_FIELD_TYPE_IDS | 注册表保留 `select`；类型菜单与新增区按同源过滤隐藏单选，存量单选字段仍按原类型渲染 |
| 校验 | src/lib/propFieldTypes.ts | isPropFieldType / TYPE_LABEL | 注册表项形状与标签唯一；`select` 仍在注册表（存量可用），但不在新增 / 改类型菜单的可选项集 |
| 桥接 | src/components/Content/DocPropertyBar.tsx | PICKABLE_TYPES / pickerTypes | 类型菜单与新增区都从注册表派生并过滤 `select`，不留第二份清单 |
| 消费 | src/components/Content/DocPropertyBar.tsx;src/editors/orchestration/capsule-toolbar.ts;src/components/Content/VideoPlayer.tsx | RenameLabel / paintUnderlinePanel / controls | 字段名宽度 / 清除钮、下划线两排、嵌入态按钮集由组件与代码内常量消费，顺序即显示顺序 |
| 回滚 | git revert 本 change 各票 PR | 缺省回落上一批行为 | 无数据面写路径，回退后字段名宽度、单选可见性、控制条按钮集回到当前口径 |

## Open Questions

- 无。12 条需求 / 优化的处置均已在对账表确认（确认行：全按默认），无 `待确认` / `需你裁决` 项。

## 附：基线复验行（不在本 change 实现）

- #1 / #2（工具条小三角与二级面板定位）：#2364/#2437 已合并 `origin/main`（`e5e0ad8b`），当前工作区落后 49 提交、用户构建未含；以 `origin/main` 构建复验，仍缺则补码。
- #7（页签迁移四向子菜单）：#2369/#2436 已合并 `origin/main`（`14d24ef5`）；以 `origin/main` 复验。
- #2360（文档属性默认折叠）：已合并 `origin/main`；本 change 的 #14 取代其折叠标题行口径（完全隐藏 + hover），spec delta 显式声明 supersede。

## 附：一致性制品限制

本批无原型稿，锚点来源为用户 2026-12-11 反馈截图与对账表（见 anchors.md）。`cw-conformance.sh lock` 要求 `perceptual` 锚点有 `baseline/*.png`；本批不伪造 baseline，若 `lock` 因缺 baseline 退 1，按脚本语义记录为「无原型 baseline，锚点走 exact / state-machine」，不阻断 change 交付。
