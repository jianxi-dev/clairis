## ADDED Requirements

### Requirement: A-20 二进制查看器首屏可读

打开 docx / pptx / xlsx / pdf 等二进制文件时，首屏内容 SHALL 在 1.5 秒内可读（常规文件 ≤10MB）；打开过程 SHALL NOT 产生超过 1 秒的主线程长任务；常规文件内存峰值 SHALL ≤512MB。

#### Scenario: 常规二进制文件首屏

- **WHEN** 用户打开 ≤10MB 的 docx / pptx / xlsx / pdf
- **THEN** 首屏内容 SHALL 在 1.5 秒内可读，且 `PerformanceObserver('longtask')` 无 >1s 记录

#### Scenario: 传输不放大

- **WHEN** 打开任一二进制文件
- **THEN** 前端 SHALL NOT 使用 base64 逐字节解码路径；xlsx / pptx 模型 JSON SHALL ≤ 文件字节的 8 倍

### Requirement: A-21 超大文档首屏优先

超过 16MB 的 docx SHALL NOT 被直接拒绝；打开后首屏 SHALL 在 12 秒内可读（33MB / `document.xml` 45.7MB 量级；`parseAsync` 解析 XML 约 3s 为硬瓶颈），常规文件（≤10MB）首屏 SHALL 在 1.5 秒内可读且渲染期 SHALL NOT 产生超过 1 秒的主线程长任务；滚动后正文内容 SHALL 完整。超大文件（如 33MB）的 `parseAsync` XML 解析为单条长任务（docx-preview 架构硬底），不受本条长任务约束。

#### Scenario: 33MB docx 首屏

- **WHEN** 用户打开 33MB docx（`document.xml` 45.7MB）
- **THEN** 首屏在 3 秒内可读；滚动到后续页时再渲染该页；内存峰值 ≤512MB

#### Scenario: 超大文件不拒绝

- **WHEN** 打开 `document.xml` ≤64MB 的 docx
- **THEN** SHALL NOT 显示「文档过大」拒绝提示

### Requirement: A-22 HTML 预览外链降级

HTML 预览的外链资源 2 秒未就绪时，页面内容 SHALL 仍可读；外链就绪后 SHALL 增强（样式/字体生效）；SHALL NOT 改变脚本执行与沙箱安全模型。

#### Scenario: 外链超时仍可读

- **WHEN** 打开含外链 CDN 的 HTML 且外链 >2s 未就绪
- **THEN** 页面正文 SHALL 已可见（不阻塞在空白/骨架）

#### Scenario: 外链就绪后增强

- **WHEN** 外链在超时后到达
- **THEN** 样式/字体 SHALL 生效，页面不闪烁或重排到不可读
