## ADDED Requirements

### Requirement: E-57 容器内富文本编辑原语

所有以 block widget 渲染的内容容器（分栏、高亮/标注块）在进入编辑态时 SHALL 提供与正文一致的富文本编辑能力：SHALL 复用正文编辑器的块级装饰（标题 / 列表 / 任务续行 / 引用 / 代码 / 链接 / 图片 / 表格）与智能输入（`# ` `- ` `> ` `1. ` `- [ ] ` 自动转换与续行），SHALL NOT 仅显示 Markdown 源码。嵌套编辑器 SHALL 复用与主视图同一套图片 / mermaid 解析器，SHALL 排除分栏自身装饰以避免递归。容器内容 Markdown 仍是唯一真相源；提交 SHALL 只改目标容器，其余字节不变。表格单元格由 `table-interaction-v2/1.6`（#2148）覆盖，运行时行为为 contenteditable 行内富文本编辑；引用块已在文档流中，天然满足本要求。

#### Scenario: 容器内任务续行

- **WHEN** 用户在高亮块正文或分栏单元格内输入 `- [ ] 事项` 后回车
- **THEN** 新行 SHALL 自动补出任务标记，任务格式 SHALL 保持

#### Scenario: 容器内图片渲染

- **WHEN** 用户在高亮块正文或分栏单元格内插入 `![说明](path)`
- **THEN** 编辑器内 SHALL 渲染为图片

#### Scenario: 容器内块级格式

- **WHEN** 用户在高亮块正文或分栏单元格内输入 `## 标题`、`- 列表`、围栏代码
- **THEN** 编辑器内 SHALL 按正文渲染为标题 / 列表 / 代码块，SHALL NOT 显示源码标记

#### Scenario: 源码无损

- **WHEN** 用户在容器内编辑后提交
- **THEN** 除目标容器外 Markdown 其余字节 SHALL 不变

#### Scenario: 引用块天然富文本

- **WHEN** 用户在引用块内输入与编辑
- **THEN** 引用内容 SHALL 与正文一样所见即所得（已在文档流，无需额外编辑器）
