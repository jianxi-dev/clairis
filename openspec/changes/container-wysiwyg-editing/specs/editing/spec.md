## MODIFIED Requirements

### Requirement: E-46 分栏富文本内联编辑

分栏单元格 SHALL 使用与正文同款的富文本编辑器（嵌套 CodeMirror 6 `EditorView`）就地编辑，SHALL NOT 退化为纯 `<textarea>` 源码输入：栏内 SHALL 支持标题、列表、任务续行、粗斜体、行内代码、链接、图片、表格、代码围栏等正文块级与行内能力，渲染 SHALL 与正文一致。

同一时刻 SHALL 只有一个容器处于内嵌编辑（`.cm-container-editor` 唯一）；存在内嵌编辑器时 SHALL 冻结该分栏 widget 的销毁/重建，关闭后 SHALL 强制刷新一次。写回 SHALL 用围栏首行内容 + 列数 + 各栏块内容指纹（由块树导出）匹配目标栏，SHALL NOT 只依赖打开时的 `from` 偏移；匹配失败 SHALL 把编辑器文本回填宿主并提示，SHALL NOT 静默丢弃。分栏每栏内容 SHALL 由块树块级切分确定；嵌套 `:::` 围栏 SHALL 被显式处理，SHALL NOT 静默失效。

#### Scenario: 编辑期间位移不丢字

- **WHEN** 用户在分栏单元格 A 输入内容，期间文档在 A 之前插入了一个新块使 A 的偏移改变，然后切走焦点触发提交
- **THEN** A 的新内容 SHALL 落回正确单元格，页面 SHALL 出现可见提示；未匹配到栏位时文本 SHALL 回填且不含丢失

#### Scenario: 只有一个输入窗口

- **WHEN** 用户打开某分栏单元格的内嵌编辑器后再点击同一单元格
- **THEN** `.cm-container-editor` 节点数 SHALL 严格等于 1，且两个窗口不同时接收输入

#### Scenario: 栏内任务续行

- **WHEN** 用户在分栏单元格内输入 `- [ ] 事项` 后回车
- **THEN** 新行 SHALL 自动补出未勾选的任务标记 `- [ ] `，且保持任务列表格式

#### Scenario: 栏内图片渲染

- **WHEN** 用户在分栏单元格内插入 `![说明](path)` 图片语法
- **THEN** 编辑器内 SHALL 渲染为图片，SHALL NOT 只显示图片源码
