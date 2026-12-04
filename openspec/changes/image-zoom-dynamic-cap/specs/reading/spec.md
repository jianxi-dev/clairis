## MODIFIED Requirements

### Requirement: 无级缩放与横向滚动

独立图片查看态 SHALL 支持连续无级放大（步进 <10%，区间 0.2–20×），滚轮/捏合缩放；图片宽度可超出容器宽，容器 SHALL 横向滚动（`overflow-x: auto`）；双击复位保留。

最大倍率 SHALL 按图片 1× 适配基准尺寸动态封顶：`min(20, 12000 / max(baseW, baseH))`，且不低于 0.2×——布局最长边不超过 12000px（规避 WebKit 单图层上限约 16384px 触发的分块重栅格化伪影）；小图仍 SHALL 可达 20×。

上限计算 SHALL 使用纯函数 `effectiveMaxScale(baseW, baseH, naturalWidth?, naturalHeight?)`：基准取 1× 适配基准（`maximizeFitBase` 对 natural 取整后的尺寸），基准 ≤0 时退回 `naturalWidth/Height`，两者都不可用时 SHALL 返回 20×（不因缺基准而锁死小倍率）。缩放上限与 zoomIn 禁用态、百分比读数 SHALL 同源。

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

#### Scenario: 独立图片进入放大层

- **WHEN** 用户双击一个独立图片页签中的内嵌图片
- **THEN** 放大查看层容器 SHALL 出现（`data-testid="image-maximize"` 或等价），图下提示文案节点数 SHALL 为 0

#### Scenario: 独立图片无级放大并横向滚动

- **WHEN** 用户在独立图片查看态用滚轮/捏合放大
- **THEN** 缩放倍率 SHALL 连续变化（步进 <10%）；图片宽度可超出容器宽，容器 `overflow-x` SHALL 为 `auto`

#### Scenario: 独立图片双击复位

- **WHEN** 用户在独立图片查看态双击画面
- **THEN** 缩放倍率 SHALL 回到 1

#### Scenario: 大图最大倍率动态封顶

- **WHEN** 用户在独立图片查看态把一张大图（1× 适配基准最长边使 20× 布局超过 12000px）放大到顶
- **THEN** 布局最长边 SHALL 不超过 12000px（容差内）；继续捏合时缩放读数与图片布局尺寸 SHALL 不再变化；zoomIn 按钮 SHALL 处于禁用态；百分比读数 SHALL 等于按 1× 适配基准独立重算的实际上限

#### Scenario: 小图仍可达 20×

- **WHEN** 用户在独立图片查看态把一张小图（1× 适配基准最长边使 20× 布局不超过 12000px）放大到顶
- **THEN** 缩放倍率 SHALL 可达 20×（2000%）

#### Scenario: 上限与布局同源

- **WHEN** 窗口尺寸变化导致 1× 适配基准重算
- **THEN** 上限倍率 SHALL 按新基准重算，缩放读数、zoomIn 禁用态与实际上限 SHALL 一致
