## MODIFIED Requirements

### Requirement: E-60 callout emoji 持久化

编辑态选择的头部 emoji SHALL 写入首行属性块 `emoji=<字符>`；重开文档、预览与导出 SHALL 读取该属性并显示所选 emoji。**13 类语义标注（注释 / 信息 / 摘要 / 待办 / 提示 / 成功 / 问题 / 警告 / 失败 / 危险 / Bug / 示例 / 引用）的预览态 SHALL 显示用户在编辑态所选 emoji**；块带 `emoji=` 属性时，预览态 SHALL NOT 以按类型绘制的 Unicode 字形（`ⓘ` / `§` / `✓` / `◆` 等）覆盖所选 emoji（`::before` 类型字形 SHALL 被抑制）。纯高亮路径不变。改色与「恢复默认」SHALL 保留 `emoji` 键；恢复类型默认 emoji SHALL 删除该键。属性解析 SHALL 接受同一行的多个属性组并以后者覆盖（兼容历史脏数据），写回 SHALL 收敛为一个属性块。

#### Scenario: 重开仍生效

- **WHEN** 高亮块选择 emoji 后保存并重新打开同一内容
- **THEN** 编辑态头部与预览头部 SHALL 仍显示所选 emoji

#### Scenario: 改色不丢 emoji

- **WHEN** 带 `emoji=` 的块执行随机改色
- **THEN** 首行 SHALL 保留原 `emoji` 值

#### Scenario: 13 类标注预览显示所选 emoji

- **WHEN** 用户在编辑态把某标注块的 emoji 改为 📌，随后切到预览态
- **THEN** 预览对应块 SHALL 显示 📌，SHALL NOT 显示按类型绘制的 Unicode 字形

#### Scenario: 13 类标注覆盖范围

- **WHEN** 文档含 13 类语义标注块且各自带 `emoji=` 属性，用户切到预览态
- **THEN** 13 类块的预览头部 SHALL 分别显示各自所选 emoji；未带 `emoji=` 的块 SHALL 显示类型默认 emoji

### Requirement: E-52 纯高亮预览与编辑同形

预览态渲染 `[!highlight]` SHALL 与编辑态同形：四边 1px 细边（计算 `border-inline-start-width: 1px`）、无标题栏（`.callout-title` 节点数为 0）、1px 全边框（`border-top-width: 1px`）、4px 圆角（`border-radius: 4px`）、强叠底（背景走 `--callout-bg`，缺省为荧光笔黄）。预览态 SHALL 输出类型 emoji（默认 `🖍️`；同一会话内改过 emoji 的块 SHALL 显示改后的 emoji）。纯高亮预览 SHALL NOT 渲染「纯高亮」字样。

标注（13 类）预览态标题未填写时 SHALL 只渲染 emoji、SHALL NOT 渲染默认名称（「注释 / 信息 / …」）；标题已填写时 SHALL 渲染所填标题。**标注（13 类）预览态 SHALL 显示用户在编辑态所选 emoji**（块带 `emoji=` 时），SHALL NOT 以按类型绘制的 Unicode 字形覆盖。纯高亮预览 SHALL NOT 渲染任何标题行。

#### Scenario: 预览态纯高亮与编辑态同形

- **WHEN** 打开含 `> [!highlight]\n> 正文` 的文档并切到预览态
- **THEN** 预览 `.callout-mark` 计算 `border-inline-start-width` SHALL 为 `1px`、`border-top-width` SHALL 为 `1px`、`border-radius` SHALL 为 `4px`，`.callout-title` 节点数 SHALL 为 0，文本 SHALL NOT 含「纯高亮」

#### Scenario: 标注空标题不印默认名

- **WHEN** 打开含 `> [!NOTE]\n> 正文` 的文档并切到预览态
- **THEN** 预览 HTML SHALL NOT 含「注释」，`.callout-title` 节点数 SHALL 为 0，emoji SHALL 可见

#### Scenario: 标注有标题仍渲染

- **WHEN** 打开含 `> [!NOTE] 我的标题\n> 正文` 的文档并切到预览态
- **THEN** 预览 `.callout-title` 文本 SHALL 严格等于「我的标题」

#### Scenario: 会话内改 emoji 对预览可见

- **WHEN** 在编辑态把某高亮块的 emoji 改为 🚀，随后切到预览态
- **THEN** 预览对应块 SHALL 显示 🚀；未改过的块 SHALL 显示类型默认 emoji

### Requirement: 下划线线型扩展与线条位置

下划线线型 SHALL 提供 8 种：实线 / 虚线 / 点线 / 波浪 / 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔。**线型面板 SHALL 分两排渲染**：第一排 4 个基础线型（实线 / 虚线 / 点线 / 波浪），第二排 4 个新增线型（空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔）。线条 SHALL 整体下移（与文字保留更大空隙）。圆点型下划线（空圆心 / 实圆心）SHALL 在每个字下方显示圆点，SHALL NOT 以连续线型呈现。线型选择 SHALL 写回受控 markdown（`text-decoration-style` 或等价内联样式），预览态 SHALL 与编辑态同貌。

#### Scenario: 八种线型可选

- **WHEN** 用户展开下划线二级面板的线型行
- **THEN** SHALL 出现 8 个线型样例，含空圆心、实圆心与 2 种手绘风格

#### Scenario: 线型面板 4+4 两排

- **WHEN** 用户展开下划线二级面板
- **THEN** 线型区 SHALL 分两排：第一排含 实线 / 虚线 / 点线 / 波浪 四项，第二排含 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔 四项

#### Scenario: 圆点在每字下方

- **WHEN** 用户选择空圆心或实圆心线型
- **THEN** 下划线 SHALL 在每个字下方显示圆点，圆点水平位置与该字中心对齐

#### Scenario: 线条下移

- **WHEN** 用户比较新增线型与旧线型的线条位置
- **THEN** 线条 SHALL 比原位置更靠下（与文字基底距离更大）
