## MODIFIED Requirements

### Requirement: 预览态图片双击查看

> 条款名保留以维持追溯；自本 change 起语义改为「双击不再进入查看层」。

预览模式与编辑态的图片双击 SHALL NOT 打开任何全屏或浮层查看态；双击 SHALL NOT 改动文档内容，SHALL NOT 触发预览容器既有的缩放复位行为。

#### Scenario: 预览态双击图片无动作

- **WHEN** 用户在预览模式双击文档中的图片
- **THEN** 页面 SHALL NOT 出现 `data-testid="image-maximize"` 或等价查看层节点，文档内容与预览缩放 SHALL 保持不变

#### Scenario: 编辑态双击图片无动作

- **WHEN** 用户在编辑模式双击图片
- **THEN** SHALL NOT 出现查看层；图片选中态与内联工具条行为沿用既有语义

## ADDED Requirements

### Requirement: 独立图片页签窗格内查看

独立图片页签 SHALL 在窗格内直接查看与操作，SHALL NOT 存在双击全屏查看层。

**默认尺寸**：图片初始渲染宽 SHALL 为 `min(960px, 窗格内容宽)`（容差 ±1px），高度 SHALL 按原始纵横比；窗格宽度变化时 SHALL 按新内容宽重算。

**缩放**：SHALL 支持 25%–400% 缩放（步进 <10%）；`Ctrl/⌘+滚轮` 与双指捏合 SHALL 缩放，普通滚轮 SHALL 滚动；缩放以图片中心为锚点。

**旋转**：控制条 SHALL 提供左旋/右旋 90°，连续点击 SHALL 累加。

**复位**：双击画面、点击百分比读数、`⌘/Ctrl+0` 均 SHALL 复位为缩放 100% + 旋转 0°；`⌘/Ctrl+±` SHALL 缩放。

**滚动**：内容尺寸超出窗格时容器 SHALL 双向滚动（`overflow: auto`），SHALL NOT 裁切不可达区域。

**控制条**：窗格顶部居中 SHALL 常驻**浮层**控制条（overlay，水平对齐图片中心）：SHALL NOT 占据布局高度或挤压图片，SHALL 浮在图片之上，滚动/缩放时 SHALL 保持可见；含 6 个控件（− / 百分比 / + / 左旋 / 右旋 / 复位）。**显隐**：默认 SHALL 淡出（`opacity: 0`）；指针进入顶部居中热区或控制条时 SHALL 显示（显示态 `opacity: 0.9`，条上 hover `1.0`），移出后 SHALL 淡出；过渡 SHALL 为 200ms；淡出态 SHALL NOT 关闭 `pointer-events`（仍可点）；`focus-within` 时 SHALL 保持显示。

**右键菜单**：SHALL 保留另存为、打开所在文件夹、复制路径、关闭预览。

#### Scenario: 默认宽度 960px

- **WHEN** 用户打开一个独立图片页签，窗格内容宽 ≥960px
- **THEN** 图片渲染宽 SHALL 为 960px（容差 ±1px），纵横比 SHALL 与原始一致

#### Scenario: 窄窗格按内容宽封顶

- **WHEN** 窗格内容宽小于 960px
- **THEN** 图片渲染宽 SHALL 等于窗格内容宽（容差 ±1px），SHALL NOT 出现横向溢出

#### Scenario: 缩放与百分比读数

- **WHEN** 用户按住 `Ctrl/⌘` 滚动滚轮或用双指捏合
- **THEN** 缩放倍率 SHALL 连续变化且步进 <10%，百分比读数 SHALL 同步，范围 SHALL 限制在 25%–400%

#### Scenario: 缩放后滚动可达

- **WHEN** 缩放使图片尺寸超出窗格
- **THEN** 容器 SHALL 可滚动到图片四边，SHALL NOT 出现不可达区域

#### Scenario: 双击复位

- **WHEN** 用户在任何缩放/旋转状态双击画面
- **THEN** 缩放 SHALL 回到 100%、旋转 SHALL 回到 0°，渲染宽 SHALL 回到基准宽

#### Scenario: 旋转 90°

- **WHEN** 用户点击左旋或右旋
- **THEN** 图片 SHALL 旋转 90°，连续点击 SHALL 累加；旋转后图片 SHALL 仍可滚动可达

#### Scenario: 无全屏查看层

- **WHEN** 用户打开独立图片页签并双击图片
- **THEN** SHALL NOT 出现 `data-testid="image-maximize"` 或等价浮层，页面仅保留窗格内查看器

#### Scenario: 控制条常驻且可操作

- **WHEN** 用户打开独立图片页签
- **THEN** 顶部居中 SHALL 存在 6 控件控制条（水平对齐图片中心）；默认 `opacity` SHALL 为 0，指针进入热区后 SHALL 变为 0.9（条上 hover 1.0），移出后 SHALL 回到 0；点击 `−`/`+`/百分比/左旋/右旋/复位 SHALL 产生对应行为
