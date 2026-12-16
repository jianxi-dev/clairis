# requirements.md — viewer-document-foundations

> 需求定义面见 spec issue [#2760](https://github.com/jianxi-dev/clairis/issues/2760)。本文为四要素映射（What / Why / Scope / Non-goals），供 OpenSpec proposal 输入。

## What（做什么）

交付「格式查看基座」这一层，共 6 组：

1. **安全底座**：新增受控的「文档服务」通路——用户经界面打开文件时宿主签发**临时 `DocumentHandle`**（canonical 路径 + 文件身份 + 内容 sha256 revision），只读、只对当前文档；新智能代码不再复用任意绝对路径命令（`open_file_direct`/`save_file`/`read_file_base64`）。
2. **存储分层**：可重建的派生索引与不可重建的用户状态（建议/证据/数据源配置）分离；清数据入口区分作用域。
3. **只读格式查看外壳**：各只读 view 独立样式作用域（不再共用 `.preview-content` 通用排版），修正表格被强制撑满导致的 Excel 竖排；per-viewer CSP / sandbox。
4. **左栏两态 + 左右栏图标**：左栏三态收敛为显示/隐藏两态，删 12px 边缘条与 hover 唤出；标题栏红绿灯右侧加「左边栏」图标（点击/`⌘\`），窗格最右侧加「右边栏」图标（点击/`⌘⇧A`）。
5. **Office 类型可见 + 宏检测**：前端类型表与 Rust 文档扩展名清单补齐 docx/xlsx/pptx；docx 补 `vbaProject.bin` 检测。
6. **契约与基建**：统一 `SourceRef` 结构契约；viewer e2e + 夹具；第三方渲染依赖审计；相关规格修订。

## Why（为什么）

标月定位是「本地个人文档工作台」，Office/图表文档是高频本机资料。现状：Office 文档在阅读空间不可见（类型表/文档扩展名缺 xlsx/pptx）、各格式读起来不像原格式（无样式隔离、Excel 竖排）、左栏查看要多一步悬停、智能层底座不安全（任意路径命令可直接读整机）。这一层不扎实，后续每一层都把它当假设，缺陷从底座长出来。先把**权限边界 / 存储分层 / 外壳 / 契约 / 左栏两态 / 类型可见**做扎实，为格式保真与文档智能提供可验收的地基。

## Scope（范围）

- 六格式只读 view 的**外壳**（样式隔离、CSP/sandbox、排版修正），不升级其**保真**（保真归 `format-fidelity-a`/`b`）。
- 左栏两态 + 左右栏图标（shell）；**不含**右侧 Agent 边栏的会话模型（归 `agent-citations-suggestions`）。
- 临时 `DocumentHandle` + 只读约束 + `SourceRef` 契约；**不含**完整数据源管理与索引（归 `data-sources-local-index`）。
- 类型可见性（docx/xlsx/pptx 进入最近/分类/搜索/打开框）+ docx 宏检测对齐。
- 规格修订：`reading`（零执行口径）、`navigation`（左栏两态、左右图标、快捷键迁移）、`application-shell`、`docs/design/approved/layout-portal`、快捷键表；顺带修 `ai-agent` AI-1 陈旧工具计数。

## Non-goals（明确不做）

- 编辑 / 回写任何 Office/PDF/图表原文件；任何写路径（Markdown 写只走用户编辑或后续 suggestion 事务）。
- 完整数据源管理（`sources.json`、source 命令族、解析链、scope chip）、SQLite 索引 worker、CJK FTS5、`workspace_search`/`table_query`。
- 格式保真像素级还原（DOCX 页码/浮动文本框、XLSX 公式引擎/图表、PPTX 图表/SmartArt/动画、EXCALIDRAW 交互编辑）。
- Agent 结构化引用 / 取消 / 流式 / Pending Suggestion 事务；浏览器 Agent；插件调用入口。
- 移除悬浮小窗 / 分栏 AI leaf / 状态栏星芒本体（随会话模型在 `agent-citations-suggestions` 落地）。
