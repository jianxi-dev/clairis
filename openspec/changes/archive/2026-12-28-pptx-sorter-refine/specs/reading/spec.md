## MODIFIED Requirements

### Requirement: pptx 幻灯片浏览视图与多选

pptx 查看器 SHALL 提供工具条「幻灯片浏览」开关（按钮文案随状态互换：普通态「幻灯片浏览」、浏览态「阅读视图」，`aria-pressed` 保留），进入后主区域显示页网格（每项为缩略图 + 上方页码；解析到 `p14:sectionLst` 分区时按分区标题分组，无分区 / 解析失败时平铺）。页网格 SHALL 支持缩放：工具条 +/- 按钮、⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合在浏览态作用于页网格（缩略图与列宽等比缩放，页码字号不缩放），浏览态与阅读态各自记忆缩放（0.5–3、会话级），互相切换 SHALL NOT 覆写对方记忆，⌘0 复位当前视图 100%。浏览态按 Esc SHALL 退回阅读视图（演示全屏 / 阻断浮层打开时浮层优先）且 SHALL NOT 清除选中集。选中支持单击单选（无修饰键单击 = 替换选中集为该页并切当前页）、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选、点击分组标题选中该分组全部页（并入当前选中集，SHALL NOT 清空其他已选页，忽略修饰键）；选中页 SHALL 仅以一条 `--app-accent` 边框线（outline）标示，当前页 SHALL 以页码高亮 / 底色标记且被选中时 SHALL NOT 再叠加第二条边框。左侧缩略图栏 SHALL 支持同款多选并与幻灯片浏览共享选中集；Ctrl/Shift 选择 SHALL NOT 切页、SHALL NOT 滚动；无修饰键单击其他页后前一页 SHALL NOT 残留选中边框。双击页 SHALL 回到阅读视图并定位该页。改动 SHALL NOT 改变 pptx 只读 / 零执行边界，SHALL NOT 修改原文件字节。

#### Scenario: 幻灯片浏览页网格与分区

- **WHEN** 用户点击工具条「幻灯片浏览」
- **THEN** 页网格 SHALL 出现，页项数 SHALL 严格等于幻灯片总页数，每项含页码；有分区时分区标题文本与数量 SHALL 匹配（按 `p14:sectionLst`）；无分区时分组标题数 SHALL = 0；退出后页网格节点数 SHALL = 0、无残留

#### Scenario: 浏览态缩放与独立记忆

- **WHEN** 用户进入幻灯片浏览后点击工具条 + 按钮（或 ⌘+/⌘-/⌘0、Ctrl+滚轮）
- **THEN** 页网格缩略图与列宽 SHALL 随比例等比缩放（列宽 ≈ 基准 × zoom，页码字号不缩放）；放大后网格 SHALL 按窗格宽自动换行；⌘0 SHALL 复位到 100%（列宽 = 基准）；退出浏览切到阅读态再回到浏览态，浏览态缩放 SHALL 保留且阅读态缩放 SHALL 不被浏览态操作改变

#### Scenario: Esc 退出与开关文案互换

- **WHEN** 用户在浏览态按 Esc，或观察工具条开关按钮文案
- **THEN** Esc SHALL 退回阅读视图（页网格节点数 = 0）且选中数 SHALL 保留；普通态按钮文案 SHALL 为「幻灯片浏览」、浏览态 SHALL 为「阅读视图」，点击 SHALL 互切；演示全屏打开时 Esc SHALL 优先退出演示

#### Scenario: 分组标题字号与整组选择

- **WHEN** 用户观察含分区 PPTX 的分组标题字号，并点击某分组标题
- **THEN** 分组标题字号 SHALL 为设计系统台账所记小一档数值（`ledger:pptx 幻灯片浏览分组标题字号与整组选择`）；点击后该分组全部页 SHALL 进入选中集（已选的其他页 SHALL 保留、计数叠加）、重复点击 SHALL NOT 取消、修饰键 SHALL 被忽略；无分区平铺态 SHALL 无此交互

#### Scenario: 单边框选中语义与单击替换

- **WHEN** 用户单击第 2 页（选中 + 当前页），再无修饰键单击第 3 页
- **THEN** 第 2 页选中时 SHALL 仅显示一条 accent 边框（outline 色 = `--app-accent`，且 border-color 不再叠加 accent）；第 3 页单击后 SHALL 成为唯一选中页（outline = accent）并切为当前页，第 2 页 outline SHALL NOT 为 accent（无残留）；当前页未选中时 SHALL 以页码高亮/底色标记且无 accent 边框

#### Scenario: 多选四态与选中边框

- **WHEN** 用户在页网格中单击第 2 页，再 Ctrl 点第 4 页，再 Shift 点第 6 页，再在空白处拖拽矩形覆盖第 3–5 页
- **THEN** 选中数 SHALL 依次为 1 / 2 / 5（2–6 页）/ 3（3–5 页）；选中项边框线计算样式 SHALL 含 accent（outline 色 = `--app-accent`）；点击空白清除后选中数 SHALL = 0 且无 outline 残留

#### Scenario: 缩略图多选与共享选中集

- **WHEN** 用户在左侧缩略图栏单击第 2 页，再 Ctrl 点第 4 页、Shift 点第 6 页
- **THEN** 选中数 SHALL = 5；当前页 SHALL 仍为第 2 页（不滚动）；切到幻灯片浏览 SHALL 仍见同 5 页选中；选中缩略图边框线计算样式 SHALL 含 `--app-accent`；无修饰键单击其他缩略图后前一页 SHALL NOT 残留选中边框

#### Scenario: 双击页返回阅读视图

- **WHEN** 用户双击页网格第 3 页
- **THEN** SHALL 回到阅读视图且当前页 = 第 3 页；页网格节点数 SHALL = 0；选中残留数 SHALL = 0
