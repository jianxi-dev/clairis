# 任务 — table-interaction-v2

> 1 任务 = 1 票；票标题前缀 `[change=table-interaction-v2/任务号]`。
> 视觉锚点：`design-system:§5;design-system:§6;ledger:表格工具条;ledger:表格边界 pin 与列宽`。
> 依赖：1.1–1.3（视觉/几何）同批；1.4–1.5（工具条/背景）共享工具条，顺序；1.6（WYSIWYG）独立；1.7（拖拽）独立；1.8 待决策。

## 1. 视觉与几何

- [x] 1.1 `[change=table-interaction-v2/1.1]` 行纵向居中 + 整表宽度对齐正文
  - 用户可见：所有行内容上下居中；编辑态与预览态表格左右缘与正文文本列对齐
  - `.cm-table th/td { vertical-align: middle }`；`.cm-table-wrap` 水平内缩去掉（保留顶部 28/底部 12）；表格 `width:100%`；pin/条溢出可见、不出滚动条
  - e2e：`vertical-align` = middle；编辑/预览表格左右缘与 `.cm-line`/正文列左右缘差 ≤1px；零滚动条
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格边界 pin 与列宽`

- [x] 1.2 `[change=table-interaction-v2/1.2]` 插入 pin 改 Quiet 蓝色圆形 +
  - 用户可见：悬停表格边缘出现 20px 主色圆形「+」；悬停时 2px 主色线贯穿该边界（列竖线/行横线）
  - pin 圆形 + `::before` 白色 +；`--line-length` 内联为 totalHeight/totalWidth；hover 24×24；线 2px 主色
  - e2e：pin 为圆形、含 `+`、hover 放大；列线高 ≈ 表格高、行线宽 ≈ 表格宽；离开隐藏
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6;ledger:表格边界 pin 与列宽`

- [x] 1.3 `[change=table-interaction-v2/1.3]` 列宽悬停高亮边框
  - 用户可见：指针移到列边界，出现 2px 主色高亮线
  - `.cm-table-resize::after` 2px accent、height 100%、居中、opacity 0→hover 1
  - e2e：hover 热区后计算 `opacity`/背景为 accent；离开消失
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6;ledger:表格边界 pin 与列宽`

## 2. 工具条与格式

- [x] 1.4 `[change=table-interaction-v2/1.4]` 工具条样式与功能复用正文文字工具条
  - 用户可见：表格工具条与正文文字工具条同款视觉；补齐链接、清除格式；按钮集一致
  - 复用 `toolbar-shared.ts` 的 toggleWrap/spanPairs/对齐/清除；横条视觉 token；单元格文本域适配
  - e2e：按钮集/样式一致；链接写入 `[]()`；清除格式去掉 marks
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格工具条`

- [x] 1.5 `[change=table-interaction-v2/1.5]` 单元格背景色
  - 用户可见：工具条背景色板（15 色 + 无）；选色后单元格上色；预览同貌
  - 复用 `BACKGROUND_COLORS`；写 `mdb-bg-*`；`parseCellBackground`/`cellBackgroundClass` 消费
  - e2e：源码 span、编辑态 `<td>` 背景、预览背景、无=清除
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6;ledger:表格工具条`

## 3. 编辑与拖拽

- [x] 1.6 `[change=table-interaction-v2/1.6]` 单元格 WYSIWYG 换行编辑
  - 用户可见：点单元格进入编辑后保留换行、按所见样式（粗/斜/下划线/代码/颜色/背景/公式/链接）显示并编辑；不再变单行源码
  - contenteditable + `renderCellText`；提交序列化回 markdown；IME/撤销/选区原生；`sanitizeCellText` 兜底
  - 单测：序列化（marks/颜色/背景/公式/链接/未知降级）；e2e：多行宽单元格点击后仍换行、粗体显示为粗体、提交源码正确
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格工具条`

- [x] 1.7 `[change=table-interaction-v2/1.7]` 行列条拖拽移动
  - 用户可见：拖列条/行条超过阈值后移动整列/整行，带插入指示，松手一步 undo
  - 3–5px 阈值；列重排 + widths/aligns 同步；行重排；单事务
  - e2e：拖列 0→2 源码列序变化、其余字节不变、一步 undo；拖行同理；小于阈值仍是选中
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格工具条`

## 4. 默认列宽

- [x] 1.9 `[change=table-interaction-v2/1.9]` 表格默认列宽按最少行数优化
  - 用户可见：无列宽注释时，长文本列拿到更大占比、短列被压缩，整表行数（高度）比均分更少
  - `minRowsColumnWidths(header, rows, totalUnits=130)`：按可见文本（剥 `mdb-bg-*` 与 markdown/HTML 标记）计单元，用**连续**行数边际贪心把预算逐 1% 给撑高的长列（短列压到 minPct）；某行各列并列最大时只在关键列间均衡，不匀给短列；每列 ≥ `minPct = min(12, floor(100/count))`，整数和 = 100
  - 单测：短列 ≤15 且压到最小、长列 > 短列、总高 ≤ 均分且 ≤ 旧「最宽单元格」算法；Quiet 中等与真实长行两案；和 = 100、每列 ≥ min；边界（单列 [100]、空行、表头更长、≥9 列动态 min）；可见文本计量
  - e2e：长中列 `<col>` 宽 > 短列、短 `#` 列 ≤15%；同表均分高度 > 默认高度；零滚动条
  - **数据面**: 无
  - **视觉锚点**: `ledger:表格边界 pin 与列宽`

## 5. 待决

- [ ] 1.8 `[change=table-interaction-v2/1.8]` 合并单元格语法方案（待用户裁定，不实现）
  - 选项 A HTML 表格块 / B 扩展语法；输出取舍与迁移影响，待确认后另开 change
  - **数据面**: 无

## 6. 后续增强（2026-12-08 复测）

- [x] 2.1 `[change=table-interaction-v2/2.1]` 行列拖拽缩略图浮层
  - 用户可见：按住拖列条/行条移动时，显示跟随鼠标的半透明内容缩略图；松手按 1.7 的换位逻辑落位
  - 复用 1.7 的拖拽状态；缩略图节点 fixed、pointer-events:none；不影响插入指示
  - e2e：拖动中缩略图可见并跟随；松手消失；换位结果与 1.7 一致
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格工具条`

- [x] 2.2 `[change=table-interaction-v2/2.2]` 表格选区工具条按钮集（单元格/整行/整列）
  - 用户可见：单元格文字选中＝正文文字条按钮集；整行/整列选中＝同一套 + 删除行/列；三者同视觉
  - 与 1.4 协同；spec editing 已定「删除行/列走整行/整列选区 + 现有选区工具条」，不新造按钮
  - e2e：三种选区各自按钮集正确；删除行/列可用
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格工具条`
