## ADDED Requirements

### Requirement: 只读格式查看的样式隔离

各只读格式 view（docx / xlsx / pptx / xmind / excalidraw / drawio）SHALL 使用独立样式作用域，SHALL NOT 共用 Markdown 预览的通用排版；系统 SHALL 修正「表格被强制撑满宽度」的规则，使 Excel 表格按列横向排布而非竖排。

#### Scenario: Excel 横向排布

- **WHEN** 打开一份多列 `.xlsx`
- **THEN** 表格 SHALL 横向呈现（列并排、可横向滚动），SHALL NOT 被压成单列竖排

#### Scenario: 独立作用域不污染 Markdown

- **WHEN** 打开一份 docx 后再切换到 Markdown 预览
- **THEN** Markdown 预览排版 SHALL 不受 docx view 样式影响

### Requirement: 只读 view 内容安全边界

docx 渲染 SHALL 关闭 altChunk 与远程图片 / 字体 / 样式 / 脚本引用并做 DOM 净化；drawio / SVG SHALL 在独立 sandbox（iframe）内渲染；含 HTML 的预览 SHALL 保持既有脚本 / 外链能力，SHALL NOT 靠全局收紧 CSP。

#### Scenario: 远程资源被阻断

- **WHEN** docx 内含指向远程服务器的图片或字体引用
- **THEN** 渲染 SHALL 不发起该远程请求，内容按净化结果呈现

### Requirement: docx 宏检测

docx 打开流程 SHALL 检测 `word/vbaProject.bin`；命中 SHALL 拒绝打开或显式告警，SHALL NOT 静默当纯文本读取。

#### Scenario: 含宏 docx 被拒

- **WHEN** 打开一份含 `word/vbaProject.bin` 的 docx
- **THEN** 系统 SHALL 拒绝或告警并返回可读错误，SHALL NOT 当作纯文本显示
