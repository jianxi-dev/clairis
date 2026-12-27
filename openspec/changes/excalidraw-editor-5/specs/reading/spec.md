## MODIFIED Requirements

### Requirement: Markdown 内嵌白板

Markdown 正文 SHALL 支持 `![alt](x.excalidraw)` / `![alt](x.excalidraw.md)` 与裸 `.md` 白板的内嵌只读白板预览（官方引擎只读视图 `viewModeEnabled`）；内嵌块 SHALL 提供「编辑白板」入口进入编辑态。内嵌白板（编辑态与预览态）初始视图 SHALL 按容器宽度等比适配并居中（横向全部图形可见、不越界），容器 resize SHALL 重新适配，用户手动缩放后 SHALL NOT 被强制覆盖；预览态 SHALL 正常显示图形（不空白、不窄条）；点「编辑白板」打开的目标文件进入编辑后 SHALL 按内容适配居中。内嵌白板主题 / 背景 SHALL 跟随当前实际生效应用主题（亮 / 暗 / 暖），切换主题 SHALL 实时刷新。行内代码 span 内的图片 / 内嵌语法 SHALL NOT 被解析为内嵌块；无显式宽度的内嵌**白板**块 SHALL 默认全宽。`.excalidraw.svg` / `.excalidraw.png` SHALL 保持既有图片内嵌。目标缺失 / 损坏 SHALL 显示可读回退，移除后无残留。相对路径引用 SHALL 解析到文档目录并显示白板，不出现读取失败提示。

#### Scenario: 内嵌只读白板与编辑入口

- **WHEN** 文档含 `![alt](x.excalidraw)` 或 `![alt](x.excalidraw.md)`（或裸 `.md` 白板）
- **THEN** 正文 SHALL 内嵌只读白板（官方只读视图，无编辑工具条），块上 SHALL 出现「编辑白板」入口

#### Scenario: 行内代码图片语法不内嵌

- **WHEN** 文档行内代码 span 内含 `![alt](x.excalidraw)` 语法
- **THEN** 该语法 SHALL 渲染为代码文本（含原文），SHALL NOT 生成内嵌白板 widget，SHALL NOT 出现「无法读取白板」

#### Scenario: 无显式宽度内嵌白板全宽

- **WHEN** 文档含独占段的 `![白板](x.excalidraw)` 且未写 `{width=…}` 属性
- **THEN** 内嵌白板 SHALL 全宽显示（宽度等于正文宽度，无窄条），块上 SHALL 出现「编辑白板」入口

#### Scenario: 内嵌缺失与残留

- **WHEN** 内嵌目标缺失 / 损坏，或文档移除该引用
- **THEN** SHALL 显示可读回退；移除后内嵌节点 SHALL 无残留

#### Scenario: 编辑态内嵌按容器宽度适配

- **WHEN** 文档含内嵌白板且用户处于编辑态（CM6 widget 内嵌只读视图）
- **THEN** 内嵌白板初始视图 SHALL 按容器宽度等比适配并居中（横向全部图形可见、右边界不越界）；容器 resize 后 SHALL 重新适配；用户手动缩放后 SHALL NOT 被强制覆盖

#### Scenario: 预览态内嵌显示图形

- **WHEN** 文档含内嵌白板且用户处于预览态
- **THEN** 内嵌白板 SHALL 正常显示图形（canvas 可见且有内容，正常宽度非窄条，无空白，无「无法读取白板」）

#### Scenario: 编辑白板打开适配居中

- **WHEN** 用户在预览态内嵌白板点「编辑白板」
- **THEN** 打开的目标文件 SHALL 进入编辑态且内容按内容适配居中（与直接打开该文件进入编辑一致），SHALL NOT 停在左上角小图

#### Scenario: 内嵌白板主题跟随

- **WHEN** 应用主题为亮 / 暖 / 暗任一时查看内嵌白板（编辑态或预览态）
- **THEN** 内嵌白板主题 / 背景 SHALL 跟随当前实际生效应用主题（亮 / 暗 / 暖），SHALL NOT 在亮 / 暖下显示暗色；切换主题后 SHALL 实时刷新
