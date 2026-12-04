# 设计 — table-interaction-refine

来源：用户 6 项反馈 + `docs/research/competitors/quiet-md/tables.md`（§1.1、§4.1-4.5、§7.1）；需求四要素 `docs/requirements/table-interaction-refine/requirements.md`。

## Context

现状表格交互集中在 `src/editors/decorations/table.ts`：`findTables`（约 158-213 行）解析 GFM 管道表，`buildTableMarkdown`（约 282-287 行）序列化，`renderBoundaries`（约 1450-1656 行）渲染边界层——每个列/行边界一个 `cm-table-boundary`（含 2px 线 + `cm-table-hotspot` 圆点 + `cm-table-hotspot-bubble` 双按钮气泡）。`src/styles/editor.css` 2546-2861 行给 `.cm-table-wrap`（`overflow-x:auto`）、`.cm-table`、边界/热点/气泡定样式。列宽无概念（auto 布局），单元格 input `size=1` 防 min-content 撑宽。

设计第一原则：**结构操作仍走源码事务，交互层只改几何与指针**。列宽是唯一需要新增存储的几何属性，走隐藏注释行（pipe 表无列宽语法）。

## Goals / Non-Goals

**Goals:** 边界插入改 Quiet 式 pin；删除走整行/整列选区 + 工具条；列宽可拖、此消彼长、可持久化；任何方向零滚动条。

**Non-Goals:** 标题行/列开关；删除整表新入口；合并/拆分单元格；行高拖拽；单元格富文本。

## Decisions

### D1 边界插入手柄（Quiet 化）

- 列 pin 默认 15×16，hover 22×24；行 pin 默认 19×15，hover 24×22；0.2s scale 过渡。
- 悬停点亮该边界的 2px 主色插入线（`cm-table-boundary-line` 背景转 `--app-accent`）。
- 点击 pin 直接在该边界插入列/行（不再弹双按钮气泡）。
- pin 位于列/行**边界**（不是中点）：列 pin 在表格上边缘之上，行 pin 在左边缘之左；含首/尾追加边界。
- resize 热区在表格**内部**边界线上（10px 宽，左缘 = 边界 −7px），与 pin 空间分离：pin 管插入、热区管调宽，互不重叠。
- 指针滑入 wrap 显示全部 pin，离开隐藏（沿用 `data-pe-on` 机制）。
- **本条 MODIFIES E-7 的「相邻两列中点」措辞**：pin 落在真实列边界。

### D2 列宽模型

- 表格总宽固定 = 容器宽（`table-layout: fixed` + `width:100%`）。
- 拖动列 i 与 i+1 之间的边界只重新分配这两列：右拖 → i 增宽、i+1 缩窄；左拖相反。
- 最小列宽 50px（`MIN_WIDTH`）；其它列不受影响。
- 拖拽中用 widget 内联样式实时反馈，**不经 CM6 事务**（避免每帧重建 widget）。
- 松手提交**一个** CM6 事务写回注释行 + 列宽，undo 一步还原。

### D3 列宽持久化

- 注释行紧邻表头行上方：`<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100）。
- `findTables` 必须把该注释行关联进表格块，并计入被替换区间（`from` 上移到注释行首）。
- `buildTableMarkdown` 重写注释行（列数变化时同步更新）。
- 缺失 / 非法（非整数、和 ≠ 100、列数不符）→ 回退均分（`evenColumnWidths`）。
- 注释行之外的 pipe 表内容逐字节不变。

### D4 零滚动条与固定布局

- `.cm-table-wrap`：`overflow-x:auto` → `overflow: visible`。
- `.cm-table`：`width:100%; table-layout: fixed`。
- 单元格文本：`overflow-wrap: anywhere; word-break: break-word`（长内容换行，不被裁切）。
- wrap 预留上/左内边距给 pin（`padding-top` / `padding-left`）。
- 断言：`wrap.scrollWidth === wrap.clientWidth` 且 `wrap.scrollHeight === wrap.clientHeight`；文档无横向溢出。
- 保留 E-8 既有 `max-width` 约束（表格不超正文纸宽）。

### D5 删除行/列入入口

- Quiet 模型：通过列/行选区选中整列/整行（`cell-selection.ts` 的矩形选区，行 `-1` = 表头），删除走现有选区工具条。
- 插入手柄旁不再挂「－删除」。
- 最后一列受保护（不可删）；最后一行沿用现状（删到空则补空行保持结构）。

### D6 视觉条款与锚点

- 在 `docs/design/system/decisions.md` **追加一行**（append-only）：表格边界手柄（pin 尺寸/2px 线/0.2s）与表格列宽（此消彼长/最小 50px/注释行持久化）的单点裁决。
- **本任务不编辑该文件**，只把它描述为 1.6 的前置动作（prefactor）：UI 代码落地前先落账。
- 票面视觉锚点：`ledger:表格边界手柄;ledger:表格列宽`。

## 数据面

> 说明：本 change 不改应用配置/主题/图标/菜单注册表；但列宽是**文档级数据面**（写入 markdown 注释、解析后消费），且 design/tasks 引用了 `src/editors/orchestration/block-menu.ts` 触发路径信号。按「误报优先」补六栏，落点指向文档列宽链路。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 | — | 表格边界手柄与列宽几何先落 `decisions.md` 台账行（append-only），票面以 `ledger:` 引用，不复制像素值 |
| 存储 | src/editors/decorations/table.ts | buildTableMarkdown | 列宽以 `<!-- table-widths: 40,35,25 -->` 百分比整数写入表格上一行，和恒为 100 |
| 校验 | src/editors/decorations/table.ts | findTables | 非整数 / 和≠100 / 列数不符一律回落均分（缺省值），绝不因注释损坏丢表格 |
| 桥接 | src/editors/decorations/table.ts | findTables | 注释行并入表格块替换范围并把 widths 传给 widget；无注释时旧解析路径不变 |
| 消费 | src/editors/decorations/table.ts | TableWidget | 渲染用百分比列宽；拖拽改内联宽度、松手一个事务写回 |
| 回滚 | src/editors/decorations/table.ts | buildTableMarkdown | 删除注释行即回退均分（缺省回落），无数据损失；不写任何配置快照 |

机检：`./scripts/cw-data-surface.sh new table-interaction-refine` 应打印「✅ 六栏齐全」。

## 风险与回滚

- **注释行源格式**：`findTables` 上移 `from` 后，命中区间（`hits`）、单元格 `from/to`、`tableCellRange` 全部依赖旧偏移，须同步校正；否则搜索高亮与单元格编辑错位。回滚：保留旧 `from` 计算路径，注释行只作可选前缀。
- **固定布局换行**：`table-layout: fixed` 下列宽由注释行/均分决定，长单词需 `overflow-wrap:anywhere` 才不撑破；须真机确认中文/英文/长 URL 表现。
- **既有 e2e 断言**：现有对圆点/气泡（`cm-table-hotspot-dot` / `cm-table-hotspot-bubble` / `cm-table-boundary-delete`）的断言须**同步修订**，不得删除；删除入口迁移后原有「气泡删除」用例改为「选区 + 工具条删除」。
- **拖拽 vs 点击阈值**：resize 热区与 pin 点击共用指针事件，须设 2-3px 阈值区分拖拽与点击（AGENTS.md 拖拽阈值条款），防止微小移动误触发调宽。
- **undo 合并**：列宽拖拽须释放才 checkpoint（对齐 Quiet「释放才入 undo」），拖拽中零 undo 步。

## Open Questions

- 无（7 项输入已对账，见 `input-alignment.md`）。
