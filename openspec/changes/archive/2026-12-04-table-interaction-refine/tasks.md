# 任务 — table-interaction-refine

> 切片原则：竖切，每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=table-interaction-refine/<任务号>]`；1 任务 = 1 票；每票用户可见、可独立验收。
> 依赖：1.2 依赖 1.1；1.3 依赖 1.2；1.4 依赖 1.1；1.5 依赖 1.4；1.6 依赖 1.4、1.5。
> 1.6 是 prefactor：在 UI 代码落地前，先把视觉条款追加到 `docs/design/system/decisions.md`（AGENTS.md 视觉锚点规则要求实现可见 UI 前票面须有视觉锚点；本 change 锚点为 `ledger:表格边界手柄;ledger:表格列宽`）。

## 1. 布局与列宽

- [x] 1.1 `[change=table-interaction-refine/1.1]` 去滚动条与固定布局
  - 用户可见：表格在任何方向都不再出现滚动条；长内容换行、不被裁切
  - `.cm-table-wrap` 不再是滚动容器（`overflow: visible`）；`.cm-table` 改 `table-layout: fixed` + `width:100%`；单元格文本 `overflow-wrap:anywhere; word-break:break-word`
  - 保留 E-8 既有 `max-width` 约束（表格不超正文纸宽）
  - e2e：`wrap.scrollWidth === wrap.clientWidth` 且 `wrap.scrollHeight === wrap.clientHeight`；文档无横向溢出；长单词单元格不撑破列宽
  - **数据面**: 无
  - 依赖：无

- [x] 1.2 `[change=table-interaction-refine/1.2]` 列宽拖拽
  - 用户可见：拖动列边界改变相邻两列宽度，总宽不变，最小列宽 50px，松手可一次撤销
  - 拖列 i 与 i+1 之间边界：右拖 i 增宽 / i+1 缩窄，左拖相反；最小 50px；其它列不动
  - 拖拽中 widget 内联样式实时反馈，不经 CM6 事务；松手提交一个事务
  - e2e：右拖 +40px → 左列 +40、右列 −40、总宽不变；拖到最小列宽 50px 后不再缩；松手一次 undo 还原
  - **数据面**: 无
  - 依赖：1.1

- [x] 1.3 `[change=table-interaction-refine/1.3]` 列宽持久化
  - 用户可见：重开文档后列宽保留；损坏注释回退均分
  - 表格上一行隐藏注释 `<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100）；`findTables` 关联并计入替换区间；`buildTableMarkdown` 重写
  - 缺失 / 非法 / 列数不符 → 均分；注释行外 pipe 内容逐字节不变
  - e2e：重开文档列宽保持 40/35/25；把注释改成非法值后回退均分；注释行之外字节不变
  - **数据面**: 无
  - 依赖：1.2

## 2. 交互

- [x] 1.4 `[change=table-interaction-refine/1.4]` 边界插入手柄 Quiet 化
  - 用户可见：悬停放大并点亮边界，点击插入列/行
  - 列 pin 15×16 → hover 22×24；行 pin 19×15 → hover 24×22；0.2s scale；悬停点亮 2px 主色线；点击在该边界直插
  - pin 落在列/行边界（非中点）；列 pin 在上边缘之上、行 pin 在左边缘之左；resize 热区在表格内部边界线，与 pin 空间分离
  - 指针滑入 wrap 显示全部 pin，离开隐藏
  - e2e：hover 时 pin 尺寸 15→22 且 2px 线点亮；点击边界 2 → 列数 +1 且新列在索引 2；离开 wrap 后 pin 隐藏
  - **数据面**: 无
  - 依赖：1.1

- [x] 1.5 `[change=table-interaction-refine/1.5]` 删除行/列入入口按 Quiet 模型
  - 用户可见：选中整列/整行后可删除；最后一列不可删
  - 整列/整行选区（`cell-selection.ts`，行 `-1` = 表头）+ 现有选区工具条删除；插入手柄旁不再挂「－删除」
  - 最后一列受保护；最后一行沿用现状（删到空补空行）
  - e2e：选中整列 → 删除 → 列数 −1；选中唯一一列时删除入口不可用；原气泡删除用例同步修订（不删除）
  - **数据面**: 无
  - 依赖：1.4

- [x] 1.6 `[change=table-interaction-refine/1.6]` 视觉条款落账 + e2e 回归
  - 用户可见：三主题下边界/拖拽一致，无回归
  - **prefactor**：在 `docs/design/system/decisions.md` 追加一行（append-only）——表格边界手柄与表格列宽的单点裁决；本任务不编辑该文件以外的 UI 代码
  - 同步修订既有对圆点/气泡的 e2e 断言（改为 pin/选区删除），不得删除用例
  - e2e：三主题（亮/暗/跟随系统）下 pin 尺寸、2px 线、列宽拖拽一致；既有表格用例全绿
  - **数据面**: 无
  - 依赖：1.4、1.5
