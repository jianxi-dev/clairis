# 任务 — editor-surface-feedback-1211

> 1 任务 = 1 票；票标题前缀 `[change=editor-surface-feedback-1211/<任务号>]`。
> 视觉锚点：`design-system:§7.2;design-system:§4;design-system:§2.1;ledger:文档属性面板;ledger:页签名信息窗;ledger:标注;ledger:下划线线型面板;ledger:媒体播放器`。
> 依赖：1、2（页签信息窗）独立；3–7（文档属性）互相独立可并行；8（标注）独立；9（下划线）独立；10→11→12→13（视频，共享 `VideoPlayer.tsx`）顺序。
> 范围外：16 条缺陷行（#5/#6/#8/#15/#16/#17/#18/#21/#22/#23/#24/#25/#28/#29/#30a/#32）、3 条基线复验行（#1/#2/#7，#2369/#2364/#2360 已合并 origin/main）、2 条 1209 复用行（#12/#19）。

## 1. 页签信息窗字段行过滤

- [x] 1.1 `[change=editor-surface-feedback-1211/1.1]` 非 markdown 文档的页签信息窗不渲染字段显隐行（保留「仅活动页签」条件）
  - 用户可见结果：打开纯文本 / 图片 / 视频等非 markdown 文档的页签信息窗（即使该页签为当前活动页签），信息窗不显示「隐藏字段 / N 个字段 / ⌘⇧Y」行；markdown 活动页签仍显示该行
  - 在 `src/components/TabInfoPopover.tsx` 把字段行渲染条件从 `isActiveTab` 改为 `isActiveTab && isMarkdownDoc`；`isMarkdownDoc` 由页签 `kind` 或 `tab.path` 扩展名判定，与 P-11「仅活动页签」条件取 AND
  - e2e：非 markdown 活动页签信息窗无 `tab-info-fields` 节点；markdown 活动页签信息窗有该行；非活动 markdown 页签信息窗无该行
  - **数据面**: 无
  - **视觉锚点**: `ledger:页签名信息窗`

## 2. 页签信息窗横向平滑切换

- [x] 2.1 `[change=editor-surface-feedback-1211/2.1]` 横向滑入相邻页签时信息窗保持挂载、锚点平移、内容平滑切换
  - 用户可见结果：信息窗显示在页签 A 上，指针横向滑入相邻页签 B 时，信息窗不消失再出现，而是直接平移并切换为 B 的内容
  - 在 `src/components/TabBar.tsx` 让 `openInfo` 在横向滑入相邻页签时直接更新 `infoAnchor` 的 `tabId` 与 `rect`（取消旧关闭计时，不先清空）；`TabInfoPopover` 保持挂载，锚点经 CSS transition 平移
  - e2e：信息窗从 A 滑入 B 期间不出现「节点数为 0」的空窗；平移过程有过渡；内容切换为 B 的文件名 / 路径
  - **数据面**: 无
  - **视觉锚点**: `ledger:页签名信息窗`

## 3. 字段名清除钮与宽度

- [x] 3.1 `[change=editor-surface-feedback-1211/3.1]` 清除钮移到录入框内右侧；默认 10 汉字宽；清空后宽度不缩窄
  - 用户可见结果：字段名输入框默认宽约 10 个汉字；清除钮在输入框内右侧；点击清除清空内容后，输入框宽度保持 10 汉字不缩窄
  - 在 `src/components/Content/DocPropertyBar.tsx` 的 `RenameLabel` 把输入框宽从 `widthEm`（按 `draft.length`）改为固定 10 汉字（`--dpb-rename-width: 10em`）；清除钮 `.dpb-name-clear` 改为输入框内右侧（包裹层 `position: relative` + 钮 `position: absolute`）；清空后 `draft` 为空但宽度取固定值
  - e2e：空录入框宽度 ≈ 10 汉字；点清除后宽度不变；清除钮在录入框内右侧（`getBoundingClientRect` 在输入框矩形内）
  - **数据面**: 无
  - **视觉锚点**: `design-system:§7.2;ledger:文档属性面板`

## 4. 两处隐藏单选

- [x] 4.1 `[change=editor-surface-feedback-1211/4.1]` 修改字段类型菜单隐藏「单选」（与新增选择区一致）
  - 用户可见结果：点击字段行类型图标打开修改类型菜单，菜单不出现「单选」；新增字段选择区同样不出现「单选」；存量单选字段仍按单选显示与编辑
  - 在 `src/components/Content/DocPropertyBar.tsx` 把 `PICKABLE_TYPES` 从 `PROP_FIELD_TYPE_IDS` 改为 `PROP_FIELD_TYPE_IDS.filter((id) => id !== "select")`，与 `pickerTypes` 口径一致；注册表 `PROP_FIELD_TYPES` 保留 `select`
  - e2e：修改类型菜单项数 = 12（不含单选）；新增选择区项数 = 12；存量单选字段类型图标与值区仍按单选渲染
  - **数据面**: 规格,桥接,消费
  - **视觉锚点**: `ledger:文档属性面板`

## 5. 移除头部添加字段

- [x] 5.1 `[change=editor-surface-feedback-1211/5.1]` 移除面板头部「+ 添加字段」按钮，添加入口只留「更多」菜单
  - 用户可见结果：面板头部不再出现「+ 添加字段」按钮；点「更多」菜单内的「添加字段」仍能展开字段选择区
  - 在 `src/components/Content/DocPropertyBar.tsx` 删除 B 形态（与 A 形态）头部 `.dpb-b-tools` / `.dpb-a-tools` 内的 `.dpb-tpl-btn`（`data-testid="dpb-add-field"`）；`MoreMenu` 的「添加字段」项保留
  - e2e：面板头部无 `dpb-add-field` 节点；「更多」菜单含「添加字段」项且点击后展开选择区
  - **数据面**: 无
  - **视觉锚点**: `ledger:文档属性面板`

## 6. 托管日期字号与角标

- [x] 6.1 `[change=editor-surface-feedback-1211/6.1]` 托管日期字号对齐「文档属性」标题；C/M 角标缩小一档并斜体
  - 用户可见结果：footer 创建 / 修改日期字号与「文档属性」标题同大小；日期后 C / M 角标更小且为斜体
  - 在 `src/styles/doc-property.css` 把 footer 托管日期字号从 `--dpb-footer-font-size` 改为与标题同档（B 变体 12px）；`.dpb-date-sub` 的 `font-size` 从 `0.72em` 收至 `0.6em` 并加 `font-style: italic`
  - e2e：footer 日期字号 = 「文档属性」标题字号；C/M 角标字号 < 日期字号且 `font-style: italic`
  - **数据面**: 规格
  - **视觉锚点**: `design-system:§7.2;design-system:§4;ledger:文档属性面板`

## 7. 仅日期完全隐藏 + hover 显示

- [x] 7.1 `[change=editor-surface-feedback-1211/7.1]` 只有创建 / 修改日期的文档，属性面板完全隐藏，鼠标滑入才显示
  - 用户可见结果：打开只有创建 / 修改日期（或没有用户字段）的文档时，属性面板完全不可见（不显示折叠标题行）；鼠标滑入面板区域后显示；有用户字段的文档仍默认展开
  - 在 `src/components/Content/DocPropertyBar.tsx` 把 `userFieldCount === 0` 分支从 `setCollapsed(true)` 改为完全隐藏态（新增 `fullyHidden` 状态或复用 `hidden` 但区分来源）；完全隐藏态不渲染折叠标题行，面板 `opacity: 0` + `visibility: hidden`，hover 恢复；spec delta 显式声明 supersede #2360
  - e2e：仅日期文档默认无面板节点（无折叠标题行）；hover 后面板可见；有用户字段文档默认展开；手动展开后切模式不被覆盖
  - **数据面**: 无
  - **视觉锚点**: `ledger:文档属性面板`

## 8. 标注 emoji 13 类预览

- [x] 8.1 `[change=editor-surface-feedback-1211/8.1]` 13 类标注预览态显示编辑态所选 emoji，抑制按类型绘制的 Unicode 字形
  - 用户可见结果：编辑态给标注选 📌 / 👍 / 🔴 后切到预览态，预览显示同一个 emoji，不再变成 ⓘ / ✓ / ?；未改过的块显示类型默认 emoji
  - 在预览渲染链路（`src/renderers/markdown.ts` 或 `src/styles/reader.css`）读块首行 `emoji=` 属性并输出真实 emoji 节点；带 `emoji=` 时抑制 `.callout-title::before` 的 `content` 字形；13 类分支都走此路径；纯高亮路径不变
  - e2e：13 类标注块各带 `emoji=` 时预览头部显示所选 emoji；未带 `emoji=` 的块显示类型默认 emoji；纯高亮块不受影响
  - **数据面**: 无
  - **视觉锚点**: `ledger:标注`

## 9. 下划线 4+4 两排

- [x] 9.1 `[change=editor-surface-feedback-1211/9.1]` 线型面板第一排 4 基础、第二排 4 新增
  - 用户可见结果：展开下划线二级面板，线型区分两排——第一排实线 / 虚线 / 点线 / 波浪，第二排空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔
  - 在 `src/editors/orchestration/capsule-toolbar.ts` 的 `paintUnderlinePanel` 把 `UNDERLINE_STYLES` 拆为两个 `.capsule-panel-row`：第一排 `solid/dashed/dotted/wavy`，第二排 `hollow-dot/filled-dot/sketch-pencil/sketch-marker`
  - e2e：线型区含两排；第一排 4 项顺序为 实线 / 虚线 / 点线 / 波浪；第二排 4 项顺序为 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔
  - **数据面**: 无
  - **视觉锚点**: `ledger:下划线线型面板`

## 10. 嵌入视频控制条默认隐藏

- [x] 10.1 `[change=editor-surface-feedback-1211/10.1]` 编辑态 / 预览态嵌入视频控制条默认隐藏，鼠标滑入显示
  - 用户可见结果：打开含 MD 内嵌视频的文档，控制条默认不显示；鼠标移入视频区域后显示，移出后延时隐藏；独立视频页签控制条不受影响
  - 在 `src/components/Content/VideoPlayer.tsx` 的 embedded 分支把控制条初始 `opacity: 0`（或 ArtPlayer `bar` 显隐配置），指针移入显示、移出延时隐藏；`src/styles/player.css` 补 embedded hover 显隐规则
  - e2e：嵌入态默认控制条 `opacity: 0` / 不可见；hover 后可见；移出后恢复隐藏；独立视频页签控制条保持既有行为
  - **数据面**: 无
  - **视觉锚点**: `ledger:媒体播放器`

## 11. 旋转 180° 适配

- [x] 11.1 `[change=editor-surface-feedback-1211/11.1]` 旋转 0/90/180/270 都按容器适配，180° 不出现黑边错位
  - 用户可见结果：MD 内嵌视频旋转 180° 后画面仍铺满容器并保持比例，不出现黑边或错位
  - 在 `src/components/Content/VideoPlayer.tsx` 把 `applyRotatedFit` 的调用条件从 `rotation % 180 !== 0` 改为「rotation ≠ 0 即 fit」；180° 也按旋转后比例适配；0° 才回 `autoSize`
  - e2e：旋转 180° 后视频外框按容器适配（无黑边）；旋转 90°/270° 行为不变；旋转 0° 回原比例
  - **数据面**: 无
  - **视觉锚点**: `ledger:媒体播放器`

## 12. 嵌入态隐藏全屏 / 满宽 / 左右箭头组

- [x] 12.1 `[change=editor-surface-feedback-1211/12.1]` MD 内嵌视频控制条隐藏全屏 / 满页面宽度 / 上一集下一集按钮
  - 用户可见结果：MD 内嵌视频控制条不出现全屏、满页面宽度、左右箭头（上一集 / 下一集）按钮；独立视频页签控制条保留这些按钮
  - 在 `src/components/Content/VideoPlayer.tsx` 的 `controls` 数组对 `embedded` 分支移除 `prev` / `next` / `fullscreen`（保留 `width` 档）；独立页签（`embedded=false`）保留
  - e2e：嵌入态控制条无 `data-name="fullscreen"` / `data-name="prev"` / `data-name="next"`；独立页签控制条这些按钮存在
  - **数据面**: 无
  - **视觉锚点**: `ledger:媒体播放器`

## 13. 嵌入视频两态可调整窗口大小

- [x] 13.1 `[change=editor-surface-feedback-1211/13.1]` 编辑态与预览态嵌入视频都可拖拽调整窗口大小并写回 `{width=…}`
  - 用户可见结果：编辑态与预览态的 MD 内嵌视频都出现宽度拖拽手柄；拖拽改变视频窗口宽度；重新打开文档后宽度保持
  - 编辑态复用 `src/editors/decorations/image.ts` 的 `beginResize`（已对视频块提供把手）；预览态在 `src/renderers/markdown.ts` 的 `.preview-media-slot` 水合后补拖拽手柄，拖拽改宽并写回 `{width=…}`（经 `applyImageSize` 或等价路径）；`src/components/Content/mediaSlotHydrate.tsx` 补预览态手柄挂载
  - e2e：编辑态拖拽视频块手柄后源码出现 `{width=…}`；预览态拖拽后同一文档源码出现 `{width=…}`；重开文档后预览宽度与写回值一致
  - **数据面**: 规格
  - **视觉锚点**: `ledger:媒体播放器`
