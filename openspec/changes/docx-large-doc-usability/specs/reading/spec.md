## MODIFIED Requirements

### Requirement: A-21 超大文档可用性

超过 16MB 的 docx SHALL NOT 被直接拒绝；打开后首帧 SHALL 在 1.5 秒内呈现**全保真**内容（真实样式 / 表格 / 图片 / 编号，非简化快照；33MB / `document.xml` 45.7MB 量级）；滚动到任意未挂载区域 SHALL 在 2 秒内呈现该处全保真内容；挂载与卸载过程 SHALL NOT 产生超过 1 秒的主线程长任务（测量仪器：50ms tick-gap，仅统计 visible + focused 状态的间隔）；**首帧稳态内存** SHALL ≤512MB（打开后不滚动静置 10 秒，app 进程 + 全部 WKWebView WebContent 进程的 `phys_footprint` 之和，release 构建，每 0.5 秒采样）；**滚动过程内存** SHALL NOT 无界增长，全程滚动（片 0 → 第 101 片）后静置 30 秒的总 footprint SHALL 回落或稳定（不持续爬升）；**滚动采样峰值护栏** SHALL ≤1.6GB（1600MB；33MB / 101 片 release 实测采样峰值 1412.2MB，第二遍 1429.9MB；测量口径：app + 本应用全部 WKWebView WebContent 进程 `phys_footprint` 之和，每 0.5 秒采样；T4 回填）；内存验收断言为「不触发系统内存压力导致 WebContent 崩溃/被杀」且「重复滚动两遍后第二遍峰值不显著高于第一遍（≤1.2×）」；切片扫描失败或首帧片（片 0）组装失败 SHALL 回退全量渲染路径（不拒绝、不白屏）；后续单片（片 1+）组装或渲染失败 SHALL 跳过该片并继续挂载其余片（不整页回退）。常规文件（≤10MB）首屏 SHALL 在 1.5 秒内可读。跨片编号列表编号 SHALL 连续（Rust manifest counter offset + 前端 `counter-reset`）。

#### Scenario: 33MB docx 首帧全保真

- **WHEN** 用户打开 33MB docx（`document.xml` 45.7MB）
- **THEN** 首帧 ≤1.5 秒呈现全保真首屏（含真实样式 / 表格 / 图片 / 编号，无简化占位）；首帧稳态（不滚动静置 10 秒）总 footprint ≤512MB

#### Scenario: 超大文件不拒绝

- **WHEN** 打开 `document.xml` ≤64MB 的 docx
- **THEN** SHALL NOT 显示「文档过大」拒绝提示

#### Scenario: 滚动到任意位置内容完整

- **WHEN** 打开 33MB docx 并滚动到任意未挂载区域（中部 / 底部 / 大纲跳转）
- **THEN** 该处全保真内容 ≤2 秒可见；全程 tick-gap（visible + focused）无 >1s 间隔；滚动过程内存不无界增长（全程滚动后静置 30 秒总 footprint 回落或稳定）

#### Scenario: 重复滚动内存有界

- **WHEN** 打开 33MB docx，从头滚动到第 101 片再回到顶部，重复滚动两遍
- **THEN** 第二遍滚动采样峰值不显著高于第一遍（≤1.2×）；全程不因系统内存压力导致 WebContent 崩溃/被杀

#### Scenario: 跨片编号连续

- **WHEN** 合成测试 docx（编号列表横跨片边界，>3MB）打开后滚动到片 1
- **THEN** 跨片列表编号连续（如片 0 末项 12、片 1 首项 13），无重启

#### Scenario: 首帧切片失败回退

- **WHEN** XML 切片扫描失败或首帧片（片 0）zip 组装失败
- **THEN** SHALL 回退全量渲染路径完成打开（不白屏、不拒绝）；损坏文件仍走既有错误态

#### Scenario: 后续单片失败跳过

- **WHEN** 首帧已呈现后，某后续片（片 1+）取字节、zip 组装或渲染失败
- **THEN** SHALL 跳过该失败片并继续挂载其余片（失败片容器不残留、不整页回退、无整页错误态）
