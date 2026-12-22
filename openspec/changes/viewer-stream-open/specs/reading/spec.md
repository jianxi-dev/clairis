## MODIFIED Requirements

### Requirement: A-21 超大文档流式秒开

超过 16MB 的 docx SHALL NOT 被直接拒绝；打开后首帧 SHALL 在 1.5 秒内呈现**全保真**内容（真实样式 / 表格 / 图片 / 编号，非简化快照；33MB / `document.xml` 45.7MB 量级）；完整内容 SHALL 在 8 秒内全部挂载完成，挂载过程 SHALL NOT 产生超过 1 秒的主线程长任务；滚动后正文内容 SHALL 完整；内存峰值 SHALL ≤512MB；切片扫描失败或首帧片（片 0）组装失败 SHALL 回退全量渲染路径（不拒绝、不白屏）；后续单片（片 1+）组装或渲染失败 SHALL 跳过该片并继续挂载其余片（不整页回退）。常规文件（≤10MB）首屏 SHALL 在 1.5 秒内可读。

#### Scenario: 33MB docx 首帧全保真

- **WHEN** 用户打开 33MB docx（`document.xml` 45.7MB）
- **THEN** 首帧 ≤1.5 秒呈现全保真首屏（含真实样式 / 表格 / 图片 / 编号，无简化占位）；完整内容 ≤8 秒全部挂载；内存峰值 ≤512MB

#### Scenario: 超大文件不拒绝

- **WHEN** 打开 `document.xml` ≤64MB 的 docx
- **THEN** SHALL NOT 显示「文档过大」拒绝提示

#### Scenario: 滚动完整且无长任务

- **WHEN** 打开 33MB docx 并滚动到底部
- **THEN** 正文 DOM 增长到全量（>15 万节点）内容不缺失；全程 `PerformanceObserver('longtask')` 无 >1s 记录；滚动到未挂载区时该处内容 ≤2 秒可见

#### Scenario: 首帧切片失败回退

- **WHEN** XML 切片扫描失败或首帧片（片 0）zip 组装失败
- **THEN** SHALL 回退全量渲染路径完成打开（不白屏、不拒绝）；损坏文件仍走既有错误态

#### Scenario: 后续单片失败跳过

- **WHEN** 首帧已呈现后，某后续片（片 1+）取字节、zip 组装或渲染失败
- **THEN** SHALL 跳过该失败片并继续挂载其余片（失败片容器不残留、不整页回退、无整页错误态）
