## MODIFIED Requirements

### Requirement: E-7 编排层交互契约

编辑模式 SHALL 提供块手柄、统一菜单栈、锚点化浮层与 hover 门控。浮层生命周期 SHALL 由单一菜单栈管理：滑入即显示、离开整栈即收起、**不 retarget**（栈打开期间指针移动到其它块不得改变锚点，也不得召唤其它手柄）、滚动容器滚动即收起。块菜单位置 SHALL 横向贴触发手柄右缘、纵向以指针所在行为中心；越界时先翻转再夹取，高度 SHALL 封顶到锚点较大一侧并允许滚动，不得被推离锚点。块手柄 SHALL 为 42×26 药丸（块型图标 + 拖拽把手），空行退化为「+」入口；块菜单 SHALL 为 176px 宽、行高 32px、图标 18px，按块型裁剪「转为」项，且每一行 SHALL 带图标。「在下方添加」SHALL 在悬停后向右展开二级面板并保留父菜单，父菜单高度 SHALL NOT 因二级内容变化；点击手柄 SHALL 等价于悬停召唤。

表格行列插入 SHALL 以「边界手柄（pin）」承载：指针滑入表格后，列插入 pin SHALL 显示在表格上边框外、与列边界对齐（含首列前与尾列后追加点），行插入 pin SHALL 显示在表格左边框外、与行边界对齐（含首正文行前与尾行后追加点）；pin 默认小尺寸，悬停 SHALL 放大（列 15×16 → 22×24、行 19×15 → 24×22，0.2s scale）并点亮该边界的 2px 主色插入线；点击 pin SHALL 直接在该边界插入列/行，SHALL NOT 弹出操作气泡。列宽调整热区 SHALL 位于表格内部列边界线上（与插入手柄空间分离）。指针离开表格 SHALL 隐藏全部 pin。删除行/列 SHALL 走整行/整列选区 + 现有选区工具条，插入手柄旁 SHALL NOT 挂「－删除」。

上下文菜单（单元格/容器触发）SHALL 按触发上下文提供命令安全集：单元格上下文 SHALL NOT 出现块级命令（表格/分栏/代码块等在管道表内不合法的命令）；分栏与高亮块容器上下文 SHALL 包含行内命令与可安全落入容器语法的块命令。

任一二級面板（类型 / 颜色 / 对齐与缩进）展开后 SHALL 把当前菜单栈标记为 keep-open：指针离开父菜单与二级面板后 SHALL NOT 触发收起定时器关闭，收起 SHALL 只由选中项、外部 `pointerdown`、`Esc` 或滚动触发。父菜单与二级面板之间的视觉间隙 SHALL 由二级面板自身的透明内边距桥接，SHALL NOT 让空白承担分离。

所有编排操作 SHALL 满足两条红线：
1. **源码无损**：拖拽、插入、关闭浮层后，除目标块外 Markdown 逐字节不变。
2. **显示=源码**：被操作块的可见文本 SHALL 严格等于其在源码中的值。

#### Scenario: 编辑态块菜单贴手柄并居中

- **WHEN** 用户把指针停在某块上召唤手柄并打开块菜单
- **THEN** 菜单 SHALL 贴在手柄右侧，纵向中点与指针所在行中点相差不超过一个行高，且完整落在编辑器可视区内

#### Scenario: 块手柄拖拽重排

- **WHEN** 用户用块手柄把第 2 段拖到第 1 段之前并松手
- **THEN** 源码中两段顺序交换，其余字节不变，且该次重排可被一次撤销还原

#### Scenario: 菜单不 retarget

- **WHEN** 块菜单已打开，用户把指针移到另一个块
- **THEN** 菜单 SHALL 仍锚在原块，且 SHALL NOT 在其它块前冒出新手柄；必须先关闭再打开才能换锚点

#### Scenario: 浮层裁剪

- **WHEN** 用户在接近视口底部的位置打开块菜单
- **THEN** 浮层 SHALL 翻转到锚点上方或夹取到容器内，完整可见且矩形不越出视口

#### Scenario: hover 门控

- **WHEN** 用户正在用键盘输入，或指针只是快速划过
- **THEN** 块手柄与菜单 SHALL NOT 出现；指针停留 300ms 后才显现，离开栈 150ms 后收起
- **AND** 指针移动到新的块时 SHALL 恢复召唤能力（不得因按键结束事件丢失而永久失效）
- **AND** 点击已显现的手柄 SHALL 直接打开块菜单

#### Scenario: 在下方添加向右展开

- **WHEN** 用户把指针移到块菜单的「在下方添加」上
- **THEN** 二级插入面板 SHALL 在父菜单右侧展开，父菜单 SHALL 保留且高度不变

#### Scenario: 类型二级菜单滑出不消失

- **WHEN** 用户展开块菜单并悬停「转为」→「类型」，二级面板出现后把指针移到编辑器空白处 600ms
- **THEN** 类型二级面板与父菜单 SHALL 仍可见

#### Scenario: 二级菜单 Esc 关闭

- **WHEN** 类型二级面板与父菜单同时可见时用户按 `Esc`
- **THEN** 二级面板与父菜单 SHALL 同时消失，且源码不变

#### Scenario: 行列插入 pin 形态

- **WHEN** 用户把指针滑入表格
- **THEN** 上边框外每个列边界 SHALL 出现插入手柄、左边框外每个行边界 SHALL 出现插入手柄，手柄矩形 SHALL 与表格边框外缘相邻且在表格矩形之外

#### Scenario: pin 悬停放大并点亮边界

- **WHEN** 用户悬停任一插入 pin
- **THEN** 该 pin SHALL 放大（列 15×16 → 22×24、行 19×15 → 24×22）并点亮该边界的 2px 主色插入线；指针离开表格后全部 pin SHALL 隐藏

#### Scenario: pin 点击直插

- **WHEN** 用户点击某列边界 pin
- **THEN** 该边界 SHALL 直接新增一列，表格其余内容逐字节不变；行边界 pin 同规则作用于行

#### Scenario: 单元格上下文命令安全集

- **WHEN** 用户在表格单元格内打开插入菜单
- **THEN** 菜单 SHALL NOT 出现块级命令（表格/分栏/代码围栏等），SHALL 包含行内命令，且每个菜单项 SHALL 完整可见

#### Scenario: 容器上下文命令集

- **WHEN** 用户在分栏内容区或高亮块内容区打开插入菜单
- **THEN** 菜单 SHALL 包含行内命令与表格等容器内合法的块命令，且每个菜单项 SHALL 完整可见

## ADDED Requirements

### Requirement: 表格列宽与零滚动条

表格 SHALL 采用固定布局：表格容器 `.cm-table-wrap` SHALL NOT 是滚动容器（`overflow: visible`），`.cm-table` SHALL 为 `width:100%` + `table-layout: fixed`，单元格文本 SHALL 换行（`overflow-wrap:anywhere; word-break:break-word`）；任何方向 SHALL NOT 出现滚动条，表格渲染宽度 SHALL NOT 超过正文纸宽（保留 `max-width` 约束）。

列宽拖拽 SHALL 只在相邻两列间重新分配宽度：拖动列 i 与 i+1 之间的边界线时，右拖 SHALL 使列 i 增宽、列 i+1 缩窄，左拖相反；表格总宽 SHALL 保持不变（等于容器宽）；任一列宽 SHALL NOT 小于 50px；拖拽过程 SHALL 不经 CM6 事务（用 widget 内联样式实时反馈），松手 SHALL 提交一个事务并可被一次撤销还原。

列宽 SHALL 持久化到表格上一行的隐藏 HTML 注释 `<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100）；解析时该注释行 SHALL 被关联进表格块并计入被替换区间；序列化时 SHALL 重写该注释行；注释缺失、非法（非整数 / 和 ≠ 100 / 列数不符）SHALL 回退均分；注释行之外的管道表内容 SHALL 逐字节不变。

#### Scenario: 表格不出滚动条

- **WHEN** 文档含一个宽表格或长内容单元格，用户进入编辑模式
- **THEN** 表格容器 `scrollWidth === clientWidth` 且 `scrollHeight === clientHeight`，文档无横向溢出

#### Scenario: 长内容换行

- **WHEN** 某单元格含长单词或长 URL
- **THEN** 该内容 SHALL 在列宽内换行，SHALL NOT 撑破列宽或触发横向滚动

#### Scenario: 列宽拖拽此消彼长

- **WHEN** 用户拖动列 i 与 i+1 之间的边界向右 40px
- **THEN** 列 i 增宽 40px、列 i+1 缩窄 40px，表格总宽不变，其它列不受影响

#### Scenario: 最小列宽

- **WHEN** 用户把某列拖到接近 0
- **THEN** 该列宽 SHALL 停在 50px，SHALL NOT 继续缩小

#### Scenario: 松手一次撤销

- **WHEN** 用户完成一次列宽拖拽并松手
- **THEN** 该次调宽 SHALL 为一个可撤销步，一次撤销 SHALL 还原拖拽前宽度

#### Scenario: 列宽持久化

- **WHEN** 用户调好列宽后重开文档
- **THEN** 各列宽度百分比 SHALL 保持（如 40/35/25）

#### Scenario: 损坏注释回退均分

- **WHEN** 表格上一行的 `<!-- table-widths -->` 注释缺失或非法（非整数 / 和 ≠ 100 / 列数不符）
- **THEN** 各列 SHALL 回退均分，且注释行之外的管道表内容逐字节不变
