## ADDED Requirements

### Requirement: pptx 查看器页面宽度自适应

pptx 查看器 SHALL 仅在其作用域内去除 `.viewer-scope` 的 1200px 居中列宽上限（对齐 drawio 全幅先例），以 960px 为 100% 基准显示宽；窗格可用宽 <960px 时幻灯片画布 SHALL 自动等比缩到可用宽且不产生横向滚动，≥960px 时 SHALL 保持 960px 居中；既有缩放（0.5–3 zoom、⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合、会话级 zoom 记忆）SHALL 保留，100% 基准为 960px。改动 SHALL NOT 影响其他 viewer 与 Markdown 列宽，SHALL NOT 改变 pptx 只读 / 零执行 / 受控节点边界，SHALL NOT 修改原文件字节。

#### Scenario: 宽窗格全幅与 960px 基准

- **WHEN** 用户在宽窗格（可用宽 ≥1200px）打开 pptx
- **THEN** pptx 的 `.viewer-scope` SHALL 无 1200px 居中上限（内容盒铺满窗格）；幻灯片画布 100% 显示宽 SHALL = 960px 且水平居中（左右留白相等）；画布高 SHALL 按页比例

#### Scenario: 窄窗格自动等比缩小

- **WHEN** 用户把窗格可用宽缩到 <960px
- **THEN** 幻灯片画布宽 SHALL = 可用宽（误差 ≤1px）；SHALL NOT 产生横向滚动（scrollWidth ≤ clientWidth）；窗格恢复到 ≥960px 时画布 SHALL 回到 960px

#### Scenario: 既有缩放与 100% 基准

- **WHEN** 用户使用 ⌘+ / ⌘- / ⌘0 / Ctrl+滚轮 / 捏合缩放
- **THEN** 缩放交互 SHALL 保留；⌘0 回到 100% 时画布宽 SHALL = 960px；⌘+ 放大后画布宽 SHALL = 960×zoom（可超过窗格并产生滚动）；切页 / 卸载 SHALL 无残留监听

### Requirement: pptx 幻灯片浏览视图与多选

pptx 查看器 SHALL 提供工具条「幻灯片浏览」开关，进入后主区域显示页网格（每项为缩略图 + 上方页码；解析到 `p14:sectionLst` 分区时按分区标题分组，无分区 / 解析失败时平铺）；支持单击单选、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选；选中页 SHALL 以 `--app-accent` 边框线标示；双击页 SHALL 回到阅读视图并定位该页。左侧缩略图栏 SHALL 支持同款多选并与幻灯片浏览共享选中集；Ctrl/Shift 选择 SHALL NOT 切页、SHALL NOT 滚动；当前页既有选中标记 SHALL 保留且可与选中态叠加。改动 SHALL NOT 改变 pptx 只读 / 零执行边界，SHALL NOT 修改原文件字节。

#### Scenario: 幻灯片浏览页网格与分区

- **WHEN** 用户点击工具条「幻灯片浏览」
- **THEN** 页网格 SHALL 出现，页项数 SHALL 严格等于幻灯片总页数，每项含页码；有分区时分区标题文本与数量 SHALL 匹配（按 `p14:sectionLst`）；无分区时分组标题数 SHALL = 0；退出后页网格节点数 SHALL = 0、无残留

#### Scenario: 多选四态与选中边框

- **WHEN** 用户在页网格中单击第 2 页，再 Ctrl 点第 4 页，再 Shift 点第 6 页，再在空白处拖拽矩形覆盖第 3–5 页
- **THEN** 选中数 SHALL 依次为 1 / 2 / 5（2–6 页）/ 3（3–5 页）；选中项边框线计算样式 SHALL 含 accent（outline 色 = `--app-accent`）；点击空白清除后选中数 SHALL = 0

#### Scenario: 缩略图多选与共享选中集

- **WHEN** 用户在左侧缩略图栏单击第 2 页，再 Ctrl 点第 4 页、Shift 点第 6 页
- **THEN** 选中数 SHALL = 5；当前页 SHALL 仍为第 2 页（不滚动）；切到幻灯片浏览 SHALL 仍见同 5 页选中；选中缩略图边框线计算样式 SHALL 含 `--app-accent`

#### Scenario: 双击页返回阅读视图

- **WHEN** 用户双击页网格第 3 页
- **THEN** SHALL 回到阅读视图且当前页 = 第 3 页；页网格节点数 SHALL = 0；选中残留数 SHALL = 0

### Requirement: pptx 多选复制页内容

pptx 查看器 SHALL 在选中页后支持把所选页全部可读内容（标题 / 正文 / 形状文本 / 表格单元格 / 图表标题与分类系列 / SmartArt 节点文本）按页内顺序、多页按页序写入系统剪贴板；多页时每页前 SHALL 加「第 N 页」分隔（N 为 1-based），单页不写页头。未选中任何页时 SHALL NOT 拦截原生 ⌘C / Ctrl+C；所选页无可复制文本时 SHALL NOT 写剪贴板并 SHALL 给出可读提示。复制 SHALL NOT 修改原文件字节。发送到 AI 窗口 SHALL NOT 在本要求范围内（后续考虑，仅预留扩展点）。

#### Scenario: 复制选中页全部内容

- **WHEN** 用户选中第 2、4 页后按 ⌘C（或点工具条「复制」按钮）
- **THEN** 剪贴板文本 SHALL 含第 2 页与第 4 页的标题 / 正文 / 形状 / 表格 / 图表文字；SHALL NOT 含未选第 1、3 页文本；页序 SHALL 为第 2 页在前、第 4 页在后（「第 2 页」「第 4 页」分隔）；pptx 文件字节 SHALL 不变

#### Scenario: 未选中不劫持与无文本提示

- **WHEN** 用户未选中任何页时按 ⌘C，或选中纯图片无文本页后点复制
- **THEN** 未选中时剪贴板 SHALL 不被写入、原生复制 SHALL 不被拦截；无文本时剪贴板 SHALL 不被写入且 SHALL 出现可读提示（`role="alert"`）；清空选择后提示 SHALL 清除、选中数 SHALL = 0
