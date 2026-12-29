## MODIFIED Requirements

### Requirement: A-21 超大文档视口虚拟化

超过 16MB 的 docx SHALL NOT 被直接拒绝；打开后首帧 SHALL 在 1.5 秒内呈现**全保真**内容（真实样式 / 表格 / 图片 / 编号，非简化快照；33MB / `document.xml` 45.7MB 量级）；滚动到任意未挂载区域 SHALL 在 2 秒内呈现该处全保真内容；挂载与卸载过程 SHALL NOT 产生超过 1 秒的主线程长任务（测量仪器：50ms tick-gap，仅统计 visible + focused 状态的间隔）；内存峰值 SHALL ≤512MB（测量仪器：macOS `footprint` / `phys_footprint`）；切片扫描失败或首帧片（片 0）组装失败 SHALL 回退全量渲染路径（不拒绝、不白屏）；后续单片（片 1+）组装或渲染失败 SHALL 跳过该片并继续挂载其余片（不整页回退）。常规文件（≤10MB）首屏 SHALL 在 1.5 秒内可读。跨片编号列表编号 SHALL 连续（Rust manifest counter offset + 前端 `counter-reset`）。

#### Scenario: 33MB docx 首帧全保真

- **WHEN** 用户打开 33MB docx（`document.xml` 45.7MB）
- **THEN** 首帧 ≤1.5 秒呈现全保真首屏（含真实样式 / 表格 / 图片 / 编号，无简化占位）；内存峰值 ≤512MB

#### Scenario: 超大文件不拒绝

- **WHEN** 打开 `document.xml` ≤64MB 的 docx
- **THEN** SHALL NOT 显示「文档过大」拒绝提示

#### Scenario: 滚动到任意位置内容完整

- **WHEN** 打开 33MB docx 并滚动到任意未挂载区域（中部 / 底部 / 大纲跳转）
- **THEN** 该处全保真内容 ≤2 秒可见；全程 tick-gap（visible + focused）无 >1s 间隔；内存峰值 ≤512MB

#### Scenario: 跨片编号连续

- **WHEN** 合成测试 docx（编号列表横跨片边界，>3MB）打开后滚动到片 1
- **THEN** 跨片列表编号连续（如片 0 末项 12、片 1 首项 13），无重启

#### Scenario: 首帧切片失败回退

- **WHEN** XML 切片扫描失败或首帧片（片 0）zip 组装失败
- **THEN** SHALL 回退全量渲染路径完成打开（不白屏、不拒绝）；损坏文件仍走既有错误态

#### Scenario: 后续单片失败跳过

- **WHEN** 首帧已呈现后，某后续片（片 1+）取字节、zip 组装或渲染失败
- **THEN** SHALL 跳过该失败片并继续挂载其余片（失败片容器不残留、不整页回退、无整页错误态）
