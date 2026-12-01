## MODIFIED Requirements

### Requirement: 预览态图片双击查看

预览模式下的图片 SHALL 支持双击进入最大化查看层（与编辑态同一放大层实现：缩放、平移、旋转、下载、多图切换）；Esc、再次双击或点击遮罩 SHALL 退出且不改动文档。预览态图片双击 SHALL NOT 触发预览容器既有的缩放复位行为。

**独立图片页签**：独立图片页签 SHALL 默认以内嵌预览呈现（SHALL NOT 打开即自动进入图片查看态）；用户双击内嵌图片 SHALL 进入放大层（复用 `openImageMaximize`），SHALL NOT 另写一套改 `width` 的缩放；放大层关闭（Esc / 关闭按钮）后 SHALL 回到内嵌预览态；图下「滚轮/双指捏合缩放 · 双击复位」提示文案 SHALL NOT 渲染。

**无级缩放与横向滚动**：独立图片查看态 SHALL 支持连续无级放大（步进 <10%，区间 0.2–20×），滚轮/捏合缩放；图片宽度可超出容器宽，容器 SHALL 横向滚动（`overflow-x: auto`）；双击复位保留。

#### Scenario: 预览态双击进入放大层

- **WHEN** 用户在预览模式双击文档中的图片
- **THEN** 放大查看层 SHALL 打开并显示该图（含裁剪呈现），SHALL NOT 改动文档内容

#### Scenario: 预览态双击退出

- **WHEN** 用户在预览态放大层内再次双击或按 Esc
- **THEN** 放大层 SHALL 关闭，预览页面 SHALL 无残留遮罩

#### Scenario: 预览双击不触发容器复位

- **WHEN** 用户在预览模式缩放视图后双击图片再退出放大层
- **THEN** 预览容器自身缩放 SHALL 保持不变，SHALL NOT 被双击复位

#### Scenario: 独立图片页签默认内嵌

- **WHEN** 用户打开一个独立图片页签
- **THEN** 内嵌图片可见，放大查看层容器节点数 SHALL 为 0（不得默认进入查看态）；双击内嵌图片后放大层 SHALL 出现，关闭后 SHALL 回到内嵌预览

#### Scenario: 独立图片双击进入放大层

- **WHEN** 用户双击一个独立图片页签中的内嵌图片
- **THEN** 放大查看层容器 SHALL 出现（`data-testid="image-maximize"` 或等价），图下提示文案节点数 SHALL 为 0

#### Scenario: 独立图片无级放大并横向滚动

- **WHEN** 用户在独立图片查看态用滚轮/捏合放大
- **THEN** 缩放倍率 SHALL 连续变化（步进 <10%）；图片宽度可超出容器宽，容器 `overflow-x` SHALL 为 `auto`

#### Scenario: 独立图片双击复位

- **WHEN** 用户在独立图片查看态双击画面
- **THEN** 缩放倍率 SHALL 回到 1
