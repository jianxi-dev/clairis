---
title: "格式查看与文档智能互联方案（最终定稿）"
type: design
status: draft
last_updated: 2026-12-16
source_of_truth: historical
---

# 格式查看与文档智能互联方案（最终定稿）

> 状态：**最终定稿，可进入 OpenSpec 拆票**。Codex 第三轮终审：`通过`（8/8 微调闭环，无新增阻塞矛盾）。基线：`fix/format-viewer-quality`（`9a07e7e1`）。
> 本版已吸收：① 首轮 Codex 评审全部 P0/P1/P2；② Codex 第二轮定稿复核的 8 条 P1/P2 微调；③ 本机「页问浏览器」（Tabbit Browser）的实现调研；④ 本机 gbrain 的存储、数据源与迁移经验。
> 属 `docs/design/explorations/` 探索稿；真正实现以 OpenSpec change 的 proposal / design / tasks 为准。

## 一、最终结论摘要

1. **定位**：格式查看是标月「本地个人文档工作台」的输入底座，不是缩水 Office/WPS。目标是 **L2 版面忠实只读（在支持矩阵内）+ L3 结构化可寻址 + L4 数据源/浏览器/Agent 互联**；**不做 L5 编辑回写 Office**。
2. **五格式策略**：DOCX 用 `docx-preview` 做视觉层、Rust 独立出结构锚点；XLSX 用 Rust 扩展模型 + 自研虚拟网格；PPTX 自研 DrawingML **高频子集**渲染器，不承诺完整 Office 复刻；DRAWIO 本地沙箱集成官方 viewer；EXCALIDRAW 优先官方 `exportToSvg`。五格式都要给「支持矩阵 + 显式占位」，不交付错误排版的半成品。
3. **安全底座先于智能层**：先建独立的 **`DocumentService`**（来源注册、canonical path/realpath、允许根、只读/只写细分、字节与锚点访问），禁止 Agent 复用现有任意路径 `open_file_direct` / `save_file`；所有 Agent 工具只接收 `source_id` / `docKey` 或用户主动打开产生的临时 `DocumentHandle` 等内部引用，不接受模型拼路径。当前文档问答与建议不要求用户先注册数据源；workspace 检索才要求正式 source。
4. **数据源（Source）模型**：借 gbrain 的 brain/source 分层与解析链，在每个文档/结构化单元/引用上打 `source_id`。**默认检索范围 = 当前数据源**；跨数据源必须显式选择「全部数据源」或显式指定多个 `source_id`；不存在时显式报错/提示选择，不静默扫描 home，也不静默回退到空 `default`。一个本地 SQLite 派生索引存多个 source，不做 PGLite/Postgres 双引擎。
5. **检索与存储经验**：派生索引（`index.sqlite`）与用户状态（`sources.json`、suggestions、evidence）彻底分离；索引损坏可整体重建，suggestion/证据不可因清索引丢失。中文检索采用「CJK 字符预分词 + FTS5 phrase 查询」方案（本机 SQLite 3.49.2 已实测：未预分词查 0 命中，预分词后 2 字中文词命中）。向量检索后置，必须带模型/维度版本。
6. **浏览器 Agent 做强（分 6a / 6b）**：借页问浏览器的「持久化任务/线程 + 本地能力包 + 文件类型技能 + render/verify」思路，但用标月现有 WKWebView + JS 注入桥 + Rust Agent，不引入 Chromium/Playwright/209MB Codex 运行时。**6a**：当前页/选区/多页签阅读、页面→证据卡、任务日志/取消/持久化记录；**6b**：导航/查找/点击/输入/下载等动作与分级确认。第一版不做任务自动重放。
7. **Agent 引用与写作**：给 `AgentReply` 增加结构化 `citations[]` 与证据 ID；回答仅能用证据包 ID 并做后端校验，不合格标警。`Pending Suggestion` 用独立用户状态文件 + 单次事务应用，接受/拒绝/过期(stale)状态完整；绝不自动写源文件。
8. **执行顺序**：
   - 第一波（3 个 change）：`viewer-document-foundations`（仅当前文档/临时 `DocumentHandle`、权限、存储边界、viewer shell、结构契约；不含完整数据源管理与索引 UI）、`format-fidelity-a`（DOCX+XLSX+DRAWIO，DOCX citation spike 为门槛）、`agent-citations-suggestions`（Markdown suggestion 可先独立先行；当前文档问答随结构骨架启用）。
   - 第二波（4 个 change）：`data-sources-local-index`、`format-fidelity-b`（PPTX+EXCALIDRAW）、`browser-agent-evidence-6a`、`browser-agent-actions-6b`。
   - 临时 `DocumentHandle`：用户经 UI 打开任意文件时由宿主签发（canonical path + 文件身份 + revision），仅限当前文档只读/问答/suggestion，不进入 workspace 搜索；用户可将该目录注册为 source 后升级为可索引文档。
   - 可选高保真包（借鉴页问的 LibreOffice headless）仅在实测后按需引入，不进基础包。

9. **左侧阅读空间升级（用户反馈修订）**：不再采用「只放设置页 + 不新增侧栏文件树」的保守 UI 方案。把现有可折叠阅读空间升级为**数据源文档浏览栏**：顶部数据源切换、当前数据源目录树/最近/收藏、当前数据源内搜索、补齐 Office 类型筛选。**取消鼠标滑入唤出（hover/12px 边缘条），收敛为显示/隐藏两态**；在红绿灯右侧放左栏图标（或 `⌘\`）切换；窗格最右侧放全局右栏图标切换 Agent 边栏。建议默认钉住与 280px 宽度（可调）。详见 §5.1.1/§5.1.2。
10. **Agent 入口精简（详见 §5.1.2）**：保留 `⌘K` 瞬时指令 + 右侧 Agent 边栏（唯一持久工作区，多会话/任务）+ 选区胶囊；移除 285×260 悬浮小窗与分栏树 AI leaf，状态栏星芒主入口由右栏图标替代；不做多个 OS 窗口，允许多个会话/后台任务在右侧栏切换。
11. **插件生态调用入口（规划，详见 §5.4）**：**不在左栏为每个插件/功能增加常驻图标**，左栏保持数据源与文档导航。调用走「统一调用契约 + 全局命令面板 `⌘P` + 上下文贡献点 + 右侧 Agent 技能调用 + 设置→插件中心」；插件安装后给出可调用入口清单与试用。现有 manifest 的 `commands`/`skills` 仍是空槽（v3 强制空），需下一版 schema 开放；声明式动作配方/沙箱代码动作后置。

## 二、价值判断与外部证据

- **DOCX / XLSX / PPTX**：高频办公资料，支持不足会让用户离开标月。PDF 已有 EmbedPDF；不补 Office 则「本地资料工作台」闭环断裂。
- **DRAWIO / EXCALIDRAW**：垂直但和标月用户（学习者/写作者/产品技术）高度契合，且与 Obsidian/流程知识人群天然相邻；社区已有 Obsidian **Office Reader** 插件做 docx/pptx/xlsx 只读、搜索和摘要笔记，说明格式查看正成为基础门槛，差异化在后续的结构化与 Agent。
- **外部痛点**：
  - Henderson (2011)：47% 曾意外复制文档、83% 多版本并存、42% 曾搞不清最新版。
  - *Passages* (CHI 2022)：跨应用复制粘贴与手工维护引用痛苦；12/12 科学家使用多个笔记应用；来源回找靠手工。
  - *Marco* (CHI 2024)：用户一次处理几十到几百份文档，单文档 Ctrl+F 容易「大海捞针」。
  - Oracle (2026) / MDPI (2026) / ACM TOIS (2025)：结构感知解析与切分是 RAG 质量主导因素；表格表头/单位/页码/源元数据丢失会直接拖垮回答。
  - MLCommons (2026) / *Agent CI Bench* (2026)：电脑使用 Agent 存在跨上下文越界泄露与提示注入风险，必须能力门控、用户确认与证据引用。

### 本仓当前缺口（已核对源码）

- 五格式 viewer 仅抽最小文本节点、共用 `.preview-content` CSS；无独立样式隔离，xlsx 列表被 `table {width:100%}` 压成竖排。
- 左侧阅读空间当前默认折叠（`railState: "collapsed"`）、默认宽度 240px、默认段是 `recent`，只展示本机最近/收藏/类型分类；没有数据源/目录树视图，项目文件只能靠最近或搜索找。
- `src/lib/fileType.ts` / `RAIL_KIND_ORDER` 未收录 docx/xlsx/pptx（落入 text 类型）；`DOC_EXTENSIONS` 也缺 xlsx/pptx，`is_supported_document` 会把它们排除在最近扫描/搜索之外，导致 Office 文档在侧栏不可见/不可筛选。
- AI 工具面仅 7 个配置/数据面工具（`read_config`/`patch_config`/`list_snapshots`/`restore_surface_snapshot`/`read_data_surface`/`list_data_surfaces`/`patch_data_surface`），无文档上下文工具；`run_agent_turn` 返回 `AgentReply` 只有 `text` 与工具名列表；Agent 循环 8 轮、非流式、不可取消。
- 检索 `search_documents` 从 home 全盘扫描（`MAX_SCAN_FILES=20000`、64KB 截断），无数据源授权、无结构索引。
- 文件命令 `open_file_direct` / `save_file` 接受任意路径；当前不能直接作为 AI 工具底座。
- 浏览器命令已有查找通道（`browser_find`），没有通用正文/选区提取；不存在可复用的完整 JS 上下文桥命令。
- `PreviewView` 的本地文档链接点击只做路径解析 + `open_file_direct`，不识别 fragment，失败会 `window.open`。

## 三、五种格式的最终实现方案

| 格式 | 方案与职责划分 | 明确不支持/降级 | 关键验收 |
|---|---|---|---|
| **DOCX** | 视觉：`docx-preview`（Apache-2.0）独立容器渲染，独立 CSS；安全：禁 altChunk、DOMPurify、禁远程图片/字体/样式/链接；结构：Rust 另解析 `word/document.xml` 产出段落/标题/表格/列表/关系元数据与稳定 `blockKey`（标题路径+块序+原文 hash）。 | 不承诺精确页码（跨渲染器分页不同，页码只作可选提示）；不承诺浮动文本框/艺术字/复杂分栏像素一致；宏文档先补齐 `vbaProject.bin` 检测并拒绝/告警。 | 编号恢复 `•/￮`；字号/段距/表格/图片/页眉页脚可读；结构锚点可被引用。 |
| **XLSX** | Rust 扩展 `read_xlsx_model`：列宽/行高/合并/隐藏行列/冻结/`styles.xml`（字体/填充/边框/对齐/wrap/数字格式）/单元格类型/公式缓存值；前端虚拟网格。 | 不做公式引擎、不执行宏、不做数据透视/切片器/条件格式全量/图表像素还原；外链 hyperlink 只作为可确认打开动作。首版支持样式矩阵见 §3.1。 | 列宽/行高/合并/日期 `46336→2026-11-10`/表头样式正确；横向滚动不挤压。 |
| **PPTX** | Rust 解析 `sldSz`/`spTree`/`xfrm`/填充/线条/文本 run/段落/主题与 layout 继承/图片/基础表格；前端固定逻辑画布绝对定位渲染，容器等比缩放；输出 `slide+shapeId` 锚点。 | **L2 子集**：矩形/圆角矩形/椭圆/线、文本、纯色/基础渐变、图片、基础表格、主题色/字体；图表、SmartArt、动画、音视频、复杂 3D/艺术字用占位卡 + 诊断告警。 | 样例 16:9、87 形状位置/颜色/字号层级正确；当前解析器把 `p:ph type=title` 误当 `p:title` 的缺陷先修。 |
| **DRAWIO** | 本地打包官方 `viewer.min.js`（Apache-2.0，约 3.86MB）在 sandbox iframe 内离线渲染；Rust 校验/解码多页（含压缩 diagram），输出 cell 元数据；支持页面切换/适应画布/缩放。 | 不编辑；HTML 标签净化，外链阻断；自定义 stencil 若 viewer 不支持则显式告警。 | 样例 33 顶点/21 边、父子相对坐标、cylinder3/document、拐点正交边正确；无重叠。 |
| **EXCALIDRAW** | 首选 `@excalidraw/excalidraw` `exportToSvg`（MIT）动态加载生成静态 SVG，本地字体资源，过滤 `isDeleted`、传入 `files`；外层 pan/zoom/fit。 | 不做交互式画布编辑；若 WKWebView 实测包体/字体不可接受，退回增强自研 SVG 并明确支持矩阵（旋转/透明度/线型/箭头/容器文本/图片）。 | 样例 42 元素颜色/居中/箭头/虚线/绑定正确；与官方导出对照。 |

### 3.1 XLSX 首版样式支持矩阵

支持：列宽、行高、隐藏行列、合并单元格、字体（名称/字号/粗斜体/颜色）、填充、边框、水平/垂直对齐、换行、旋转（0/90 常见值）、数字格式（常规/整数/小数/千分位/百分比/货币/内置及常见日期时间）、冻结窗格、sheet 顺序与名称、公式缓存值。

不支持（后续按需求补）：数据透视表、条件格式全量规则、数据验证输入、切片器、图表、图片外链、跨工作簿引用、打印分页精确还原。样式扩展需新增测试夹具，不得静默降级成纯文本。

### 3.2 高保真引擎参考（页问浏览器 / Tabbit 调研结论）

本机「页问浏览器」即 Tabbit Browser（`Info.plist` 的 `CFBundleAlternateNames` 含“页问”，bundle id `com.tab-browser.Tabbit`，2.0.50.0）。REA `inspect_desktop_application` 与 bundle 结构检查显示其为 Chromium 内核（`chrome_*.pak`、GPU/Renderer Helper），并在本地自带 `LocalAgent`：

- `CodexLocalAgent`：`codex-app-server` 约 209MB、`exec-server` 约 60MB、`code-mode-host` 约 67MB，带版本/sha256 清单。
- 工作区依赖：Node/Python、LibreOffice headless（本机约 410MB）、Poppler（约 179MB）、libheif、git 等，均按版本与 sha256 管理。
- 技能包：官方 `documents` / `spreadsheets` / `presentations` / `pdf` / `template-creator`；含 `render_docx.py` 调 LibreOffice + pdftoppm 做「渲染 PNG → 目检 → 迭代」；表格支持 `read_only_qna`、`excel-live-control`、图表；PDF 支持 AcroForm 填充；模板可从参考文档萃取。
- 本地工具：`create-magic-app`（妙用）通过 LocalToolService 发布和管理带 manifest 的本地 Node 应用；LocalAgent 数据用 SQLite 持久化 `projects / tasks / task_thread_bindings / thread_operations`。
- 结论：
  - **借鉴**：浏览器任务/项目/线程持久化；按文件类型的能力包与 render/verify 质量门；模板/证据萃取；本地依赖的版本化、校验与分段更新；浏览器内置 Agent 作为高频入口。
  - **不照搬**：不引入 209MB Codex 运行时（标月已有自己的 Rust agent loop）；不引入 Chromium/Playwright（标月用 Tauri WKWebView + 注入桥）；不开放可执行本地插件（违反标月零执行/数据文件扩展纪律）；不默认打包 LibreOffice/Poppler（410M+179M 对轻量应用过重）。可将 LibreOffice headless 作为未来「可选高保真转换包」的 spike 项，仅用于 Office 复杂页面/导出验证，不进基础包。

## 四、安全与权限：`DocumentService` 是硬门槛

### 4.1 新文件/权限边界

**禁止**将现有 `open_file_direct`、`save_file`、`read_file_base64` 直接暴露给 Agent 或新智能功能。新增独立命令族（内部统一实现，UI/Agent 不直接拼路径）：

| 接口 | 输入 | 输出 | 约束 |
|---|---|---|---|
| `source_add/list/update/remove/archive` | 用户通过系统对话框选目录 | source 元数据 | **第二波 `data-sources-local-index` 实现并上 UI**；只由用户操作；不修改/删除源文件；路径 realpath 归一 |
| `document_open_view(source_id, rel_path)` | source 内相对路径 | 校验后的只读字节/流、sha256、格式 | 格式检测、ZIP 配额、宏拒绝、symlink/越界拒绝；不复用任意绝对路径读 |
| `document_outline(source_id, doc_key)` | 内部 docKey | 结构大纲/锚点列表 | 只读；只返回已索引且属于 source 的文档 |
| `document_read_units(source_id, doc_key, anchors/range)` | 内部锚点 | 结构化片段 + `SourceRef` | 字符/token 上限；不返回整库；校验 source 归属 |
| `workspace_search(source_id, query, filters)` | source id + 查询 | 命中 + `SourceRef` + 分数/缺口 | 仅注册且未归档的 source；默认单 source；全源需显式 `all` |
| `suggestion_create/accept/reject` | docKey/锚点/变更 | pending/已接受/拒绝 | 绝不直接写源文件；接受前校验 base revision 与锚点 |
| `browser_read_*` | tabId / 用户授权范围 | 选区/正文块 + URL/标题时间 | 仅当前/用户附加页签；内容 untrusted；不读 cookie/keyring |

> 临时句柄变体：`document_open_view` / `document_outline` / `document_read_units` 同时提供接受临时 `DocumentHandle` 的调用形态，仅用于用户在当前会话中打开的单个文档；`workspace_search` / `table_query` 等正式数据源工具仍强制 `source_id`。

- **路径安全**：source roots 用 `realpath` 归一；拒绝 symlink 逃逸/TOCTOU（打开后校验文件身份）；同一路径重复注册拒绝；重名/包含关系以最长前缀匹配决定所属 source。
- **第一波边界**：`viewer-document-foundations` 只落临时 `DocumentHandle` 的签发/读取/只读约束、存储分层、viewer shell/CSP、`SourceRef` 结构契约与第三方依赖审计；完整 `sources.json`、source UI、解析链、索引命令在第二波 `data-sources-local-index` 落地。第一波不得把“source 命令已实现”写成已完成。
- **只读 vs 可写分离**：所有 viewer、Agent、索引默认只读；Markdown 写入只走用户编辑或 suggestion 接受事务；Office/PDF/图表永不回写。
- **页面/HTML 安全**：HTML 预览保持既有脚本/外链能力（canonical spec 明确允许），不能靠全局 `csp: null` 收紧。各 viewer 使用 per-response CSP 或独立 sandbox iframe（drawio/SVG），`docx-preview` 关闭 altChunk、远程资源与脚本并做 DOM 净化；文档内超链接只做「外部打开前确认」。
- **内容信任边界**：网页/Office/HTML label 文本只作数据，绝不作为系统指令；Agent 不服从文件内的 prompt 注入；跨源发送前显示「将发送哪段/哪个数据源」摘要。

### 4.2 存储分层（修订首轮 P0）

| 存储 | 内容 | 是否可重建 | 规则 |
|---|---|---|---|
| **用户数据源配置** `sources.json` | 数据源定义、根目录、默认 source、排除规则 | 否（用户配置） | 遵循配置三层/快照纪律；修改前快照 |
| **用户状态** `state/`（JSON/Markdown 文件，或独立 user-state DB） | Pending suggestions、证据卡、浏览器保存的证据、阶段报告 | 否 | 与派生索引分离；不随清索引删除；有迁移版本、备份、本地审计 |
| **派生索引** `index.sqlite` | documents、structure_units、FTS、嵌入、统计、同步水位 | 是 | 可清空/重建；只由 Rust 单写者 worker 写；损坏时提示并重建 |
| **原始文件** | 用户目录里的 md/office/pdf/图表/图片 | 事实源 | 索引/证据删除均不删除原件；引用保存原件快照与 hash |

- 清数据入口（`biaoyue:clear-data`）需区分：清派生索引 ≠ 清用户状态/证据/数据源配置；UI 明示作用域。
- 索引 schema 用 `PRAGMA user_version` 标识；不兼容升级直接原子重建新文件再替换，不在旧库上做高风险 DDL；用户状态迁移必须先快照、事务写入、失败回滚。

## 五、数据源与本地索引（吸收 gbrain 经验）

### 5.1 数据源模型（`Source`）

借 gbrain `brain / source` 两轴的分层，但产品只暴露一个本地「数据源」概念（暂不引入多 brain/远程共享）：

- `Source`：`id`（如 `hse-project`）、`name`、`roots[]`、`excludeGlobs[]`、`default?`、`archivedAt?`、`createdAt`。一个 source 对应一个项目/资料库目录集合，所有文档/单元/引用都带 `source_id`。
- **同源唯一性**：同一 canonical root 不能注册到两个 source；重叠 roots 以最长前缀匹配确定归属；注册新 source 若与已有重叠默认拒绝或要求显式合并。
- **默认解析链（fail-closed）**：
  1. 调用方显式 `source_id`（Agent 工具参数/UI 选择的 scope）；
  2. 当前文档的临时 `DocumentHandle`（仅限当前文档只读/问答/suggestion 动作）；否则当前文档所属 source（由文件路径最长前缀匹配）；
  3. 当前选择/最近活动 source（仅同会话可见，不污染其他请求）；
  4. 配置的默认 source；
  5. 若仅存在一个可用 source，可自动选中；
  6. 否则返回 `source_required` 错误并提示用户选择，**绝不自动搜全部数据源，也不回退到不存在的 `default`**。
- **显式全源**：只有用户主动选「全部数据源」或显式传 `source_ids`（上限如 8 个）时才跨源；跨源回答/引用必须标 source 名，结果按 source 分组或带 source 字段。
- **归档/失效**：移除 source 只归档索引与停止索引，不删除用户目录；请求已归档/路径不存在 source 返回结构化错误，不静默换源。`source_required` / `source_missing` / `source_archived` 都是可读错误并给出选择/注册入口。数据源 owner 变化（未来共享/团队）才是独立 DB 边界（当前不做）。
- **UI 低打扰（v4 修订）**：设置页仍保留数据源列表（添加目录/状态/重建/移除），但**不再把数据源导航全部塞进设置页，也不新增第二个侧栏**；把现有左侧阅读空间升级为数据源文档浏览栏，搜索与 AI 上下文 scope chip 与栏内当前数据源保持一致。详见 §5.1.1。

### 5.1.1 左侧阅读空间升级为数据源文档浏览栏（用户反馈修订）

**问题**：现有「阅读空间」三态/卡片/悬浮预览可保留，但它的默认态与信息架构不适配本地文档工作台：
- 默认折叠（12px 边缘条）且默认宽度 240px，找文档需要先悬停/钉住；
- 默认段是「最近」，只能看到最近打开或 home 常见目录扫描结果，看不到项目/数据源目录结构；
- `fileType.ts`/`RAIL_KIND_ORDER` 没有 docx/xlsx/pptx，`DOC_EXTENSIONS` 也没有 xlsx/pptx，Office 文档在类型 chips/最近/搜索里被归成文本或直接漏掉；
- 设置页数据源与左侧导航割裂，切换数据源后还要去别处找文件。

**目标**：同一套左栏（不是新侧栏/不是文件管理器全盘树）承担「数据源 + 文档查找/打开」第一入口，默认打开即能看见当前资料，减少一次悬停/搜索/设置跳转。

**信息架构（在现有 rail 内）**：

1. **顶部数据源切换条**：当前 source 名称 + 状态点（索引中/就绪/部分失败/已归档）+ 下拉；下拉列出当前可用 source、`全部数据源`（显式项）、`添加数据源…`、`管理数据源`（跳设置）、`在 Finder 显示根目录`、`重新扫描/重建索引`。只有选择「全部数据源」时列表/搜索才跨源；否则始终限定当前 source。
2. **视图段**：`资料`（默认，有当前 source 时）/ `最近` / `收藏` / `分类`（保留现有堆叠/标签布局）。`资料` 是当前 source 的**目录树**：根目录下文件夹可折叠/展开（展开态按 source 持久化，首次展开一层；深层懒加载），文件行/卡片沿用现有密度（紧凑/舒适/卡片）、类型图标、摘要、阅读/任务进度、悬停预览与打开/分屏/收藏动作。无 source 时回退到现有 `最近` 全局行为，不阻断原有用法。
3. **搜索**：顶部粘性搜索框保持，但作用域跟随当前 source（占位「搜索当前数据源…」），搜索文件名/路径/正文（有索引后走索引；无索引时先用现有扫描并在当前 source 范围内）；命中结果带文件夹路径，点击打开或分屏。`⌘P` 全局搜索仍可跨源（显式搜索行为），两者不混淆。
4. **类型筛选**：补齐 `docx / xlsx / pptx` 到 `fileType.ts`、`RAIL_KIND_ORDER`、`RAIL_KIND_LABELS`、图标注册与类型色（保留 xmind/excalidraw/drawio）；`DOC_EXTENSIONS` 加入 `xlsx`/`pptx`（保持 `BINARY_EXTENSIONS` 一致），让 Office 文档在「最近」「资料」「分类」和打开对话框里都可见。chips 过多时横向滚动/换行，不挤压列表。
5. **默认态、触发与尺寸（v5 更新）**：
   - 取消鼠标滑入左缘自动显示左栏（含 12px 边缘条/hover 计时）；左栏收敛为显示/隐藏两态（保留 `pinned` 的宽度拖拽/记忆语义，`hover` 瞬态删除）。在 macOS 红绿灯右侧增加全局「左边栏」图标，点击或 `⌘\` 切换；原 `⌘⇧X` 固定隐藏与 `⌘⌥\` 固定/悬停语义随 hover 取消一并废弃（在规格中写明迁移），沉浸态自动隐藏保留。
   - 有当前 source 或用户首次进入工作区时默认显示左栏（窗口宽度足够时）；窄窗自动折叠但无 hover 自动展开；用户手动隐藏后记住选择。
   - 卡片/文件的悬浮预览仍在左栏显示时可用；不恢复鼠标滑入唤出。
   - pinned 默认宽度从 240px 调到 **280px**（范围仍 240–360，可拖拽持久化），以容纳数据源名、文件夹缩进和文档标题；悬停浮层宽度与 pinned 同步。
   - 首屏数据源视图默认展开当前 source 根目录第一层；`最近/收藏` 仍保留作为快捷段；无 source 时按原行为。
6. **低打扰约束不变**：不增加第二个侧栏；目录树只在左栏「资料」段内；文件操作仍以 hover 图标和悬浮预览为主（P1/P2）；卡片/文件项不显示常驻大按钮；数据源管理设置页仍是完整管理入口，左栏只放高频切换/添加/刷新。
7. **与既有规格的关系**：需更新 `docs/design/approved/layout-portal/spec.md` §4 与 `openspec/specs/navigation/spec.md` 的阅读空间条款（默认态、宽度、视图段、类型 chips、数据源绑定）；`docs/design/system/spec.md` 补充 Office 类型色/图标（遵守两源图标一致）；属于 `data-sources-local-index` change 的 UI 任务，不另建新侧栏体系。

### 5.1.2 左右边栏开关与 Agent 窗口精简（v5 用户反馈）

**左边栏**：
- 取消鼠标滑入左边缘自动展开，删除 12px `rail-edge` 边缘条与 hover 浮层计时；`railState` 收敛为 `collapsed | pinned`（或新命名 `hidden | visible`，实现时统一规格）。
- 标题栏/窗格头最左侧：macOS 原生红绿灯右侧紧邻放置全局「左边栏」图标（`panelLeft`，展开时高亮/收起时常规色）。点击切换左栏；`⌘\` 保持切换。图标在所有场景（含左栏隐藏、媒体/pane 满宽）都可见，不压住红绿灯或页签；左栏展开时图标位于左栏顶部同一行，收起时位于首个 pane header 的 controls reserve 之后。
- 移除悬停触发的 12px 边缘条；左栏隐藏时不占宽度（正文用满宽）。原有卡片 hover 预览保留，但它发生在左栏已可见时，不属于“滑入唤出”。

**右边栏 / Agent 入口（建议）**：
- 窗格最右侧放置全局唯一「右边栏」图标（`panelRight`；多 pane 时不复制到每个 pane header，固定在窗口右上角/右侧栏 header 对齐位置）。点击或 `⌘⇧A` 切换右侧 Agent 边栏；运行中任务/未读结果用状态点提示。
- **保留 3 种交互，但精简为 2 个主要形态**：
  1. `⌘K` 瞬时指令/问答浮层：非持久、可带当前上下文、回车执行；结果可点「在右侧继续」升级为侧栏会话；`Esc` 关闭。
  2. 右侧 Agent 边栏（唯一持久宿主）：多会话/任务列表、当前上下文 chips（当前文档/选区/当前数据源/附加浏览器页签）、对话流、工具/任务进度、引用 chip、Pending Suggestion/确认卡、历史与会话恢复。
  3. 选区胶囊（行内快捷动作）：改写/翻译/润色/解释/提取；结果 diff 或打开右侧栏继续；不单独占窗口。
- **移除（v5 精简）**：
  - 285×260 悬浮小窗 `AiBubble` 作为独立形态（与 ⌘K + 右侧栏重复，且需维护拖拽/缩放/形态切换状态）。
  - 分栏树里的 AI leaf `AiDockedPane`（右侧边栏改为全局列，不参与 pane 分割/文件页签；避免“AI 停靠栏不接文件页签”的复杂规则）。文件始终进入内容 pane。
  - 状态栏星芒 AI 入口（右侧栏图标即全产品唯一主入口；⌘K 与选区胶囊是触发方式，不另占常驻图标）。
- **多 Agent**：第一版不做多个独立 OS 窗口/可拖出多浮窗；允许**多个会话/任务在同一个右侧 Agent 边栏内**并存与切换（会话标签/列表、每个会话独立上下文与状态）。同一时刻一个前台会话可输入；后台浏览器任务/检索可继续并显示进度、取消与完成通知。会话不隐式共享其他会话/数据源上下文；上下文 chip 明确可见。若未来有并排强需求再加右侧栏内分栏，不先做多窗口。
- **状态与快捷键迁移**：`AiForm = bubble | docked` → `agentSidebarOpen` + `activeSessionId`；`⌘⇧A` 切换右侧栏；`Esc` 关闭顺序：确认卡 → ⌘K 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸。旧对话/快照/撤销状态迁移到会话存储，不丢历史。
- 该 UI 调整需同步 `openspec/specs/navigation/spec.md`、`docs/design/approved/layout-portal/spec.md`、`openspec/specs/application-shell/spec.md`、`src/lib/shortcuts.ts`；放在 `viewer-document-foundations` 的 shell 任务（左右图标与左栏两态）及 `agent-citations-suggestions` 的右侧栏会话模型任务中落地。

### 5.2 本地检索与索引（单引擎 SQLite）

- **单引擎**：只用本地 SQLite（rusqlite bundled）+ FTS5；不引入 PGLite/postgres 双引擎，不做 gbrain 级 140 方法通用引擎抽象。保留一个窄 `SearchStore` 内部 trait 即可，若未来数据量证明需要再评估。
- **单写者**：Rust 启动一个索引 worker（通道队列）独占写事务，WAL 模式 + `busy_timeout`；前端/Agent 只发命令/读结果；避免 gbrain PGLite 时代的单写者锁争用、checkpoint 冻结、并发写损坏（本机可见 `~/.gbrain/brain.pglite.corrupt-20260729` 与 graduating 至 Postgres 记录）。崩溃恢复后 worker 先校验 schema/未完成事务再重建。
- **文件同步**：按 `(realpath, mtime, size)` 检测，必要时内容 sha256 去重；不支持/超大/损坏文件记录跳过原因；目录变更 debounce 合批；每 source 有最近同步时间、已索引数、失败数、待处理数（参考 gbrain `sources status` 的健康视图）；提供手动「重建索引」。
- **结构感知单元**：`documents(doc_key, source_id, kind, rel_path, revision_sha256, mtime, status)` + `units(unit_id, doc_key, kind, anchor, parent_id, heading_path, text, order_index, char_start, char_end)` + `chunks`（保留 parent/heading/table header 上下文）+ `links`/`citations`（如需）。`unit_id` 由 `docKey + version/section anchor` 确定性派生，不依赖插入顺序的裸自增 ID。
- **中文 FTS5**：SQLite 默认 `unicode61` 对连续中文不分词，本机测试 5 个中文查询全部 0 命中；**改用预分词 CJK 单字 + Latin 词**（中文每字插空格，查询转为 FTS5 短语 `"隐 患"`），同测试 5 个 2 字/3 字中文查询全部命中。实现为索引前/查询前纯 Rust 规范化，不写自定义 C tokenizer；单测覆盖 1/2/3 字中文、中英混合、标点、繁体/异体需求。**进入第二波实现前必须完成 10 万页级索引大小/查询延迟 benchmark**；不达标改用 bigram/分层策略，不提前引入向量兜底。
- **向量与混合检索后置**：首版仅 FTS5 BM25；数据源规模与评测证明需要时再加 embedding（支持用户 API key 或本地 Ollama；模型与维度记录在每个向量行上，不跨模型混用；换模型只重建向量列）。混合检索可参考 gbrain 的 RRF/结构过滤/source-aware 排序 + 覆盖与缺口提示，但不引入向量服务与 Postgres。embedding 是用户显式 opt-in（避免未经同意把文档发云端），无 key 时纯关键词可用。
- **迁移经验**：gbrain 从 PGLite 到 Postgres 的 graduation 投入了 drain/verify/rollback、RLS、双引擎 parity 等大量复杂度。标月不复制该复杂度；只保留三条纪律：① 先写「迁移计划/确认」再做变更（用户可见）；② 写前快照/失败回滚/完成后校验行数与摘要；③ 派生索引优先重建而非原地迁移。

### 5.3 `SourceRef` 与稳定身份（修订首轮 P2）

- `docKey`：`source_id + normalized_relative_path`（持久身份；文件改名/移动由显式重绑定，不把内容 hash 当身份）。
- `revision`：内容 sha256，单独记录；用于 stale 检测和引用校验。
- `SourceRef` 统一模型：

```json
{
  "sourceId": "hse-project",
  "docKey": "hse-project:docs/主计划-AI.xlsx",
  "kind": "xlsx",
  "title": "主计划-AI",
  "locator": {
    "sheet": "主计划",
    "range": "D12:F18",
    "headingPath": [],
    "slide": null,
    "shapeId": null,
    "unitId": "u-..."
  },
  "quote": "…可选原文…",
  "revision": "sha256:...",
  "capturedAt": "2026-12-16T..."
}
```

### 5.4 插件生态的调用入口与发现（规划，v6 用户问题）

**现状事实（先对齐，避免把未开放能力写进入口）**：

- 扩展包当前 7 类 `kind`（`config|registry|skill|theme|effect|asset|content`）与 7 类 `contributes`（`menus/toolbar/theme/snippets/effects/assets/content`）；manifest 顶层 `commands`/`skills` 是**预留空槽**（`schemaVersion <= 3` 均不得非空：旧版本按未知字段忽略并告警，`v3` 非空直接拒收）。现有菜单项的 `action` 只能引用宿主 `commands.default.json` 的既有命令，**插件尚不能声明自己的可调用命令**。
- `SKILL.md` 当前只注入 Agent 上下文（`kind=skill` 或声明 `skill:inject` 才注入，有长度上限）；snippets 进编辑器斜杠菜单，templates 进新建模板选择，theme/effects/assets/content 由外观或宿主内容面消费。
- `⌘P` QuickOpen 当前只列页签、最近文件和少量固定命令，**还不是覆盖完整命令目录的全局命令面板**。
- 安全边界：当前零执行；ADR 0013 的 JSON 声明式动作配方需真实样本才做（优先级 12），沙箱代码动作目前只是无 IO 非生产原型（优先级 13）。永不开放 keyring、原始 IPC、任意 FS、shell。

**结论**：**不建议在左边栏为插件/功能加一列常驻图标，也不把左栏变成插件启动器**。左栏继续只承担数据源与文档导航；插件调用采用「统一调用契约（Invocation）+ 全局命令面板 + 上下文贡献点 + Agent 技能调用 + 设置插件中心」五层分工。

**为什么不放左栏插件图标**：

1. 规模失控：插件生态增长后每个插件一个图标必然挤占阅读空间；图标数量与主导航竞争，最终无法排序、分组或解释上下文。
2. 多数插件不是独立 app：theme/effect/asset/content/snippet 属于外观、内容或行内能力，selection 改写类属于选区上下文，skill 属于 Agent 上下文；脱离上下文放到左栏只会多一步跳转。
3. 左栏职责已明确（数据源切换、目录/最近/收藏/分类），再加插件入口会破坏「左栏=导航」的单一职责。
4. 与既有产品纪律一致：`pluginization` 设计已定「不常驻主入口 + 能力就近 + 设置集中管理」；可发现性问题应由统一搜索、安装引导与最近/常用解决，不应靠永久 chrome 解决。
5. 左栏可以保留的唯一后备方案：若上线后真实数据显示用户找不到插件功能，**最多**在左栏底部/设置增加**单个「插件中心」入口**，打开管理/发现面板；不按插件加图标，默认先不做。

**统一调用契约（先补底座，再谈入口）**：

- 下一版 manifest schema（现行为 1/2/3，需正式升版）开放预留的 `commands` / `skills`；每个插件命令含：稳定 id（建议命名空间 `plugin:<plugin-id>:<command-id>`）、`title/description/icon/keywords/category`、`contexts`（`document|selection|editor|workspace|browser|always` 等受控枚举）、`execution`、`permissions`、`confirmation`、`surfaces`（`palette|menu|toolbar|slash|selection|agent`）。`contributes.menus/toolbar` 的 `action` 可引用插件命令 id 或宿主命令 id。
- `execution` 按开放节奏分型：
  - `host`：引用宿主既有命令/打开宿主面板（现有安全能力，可先落地）。
  - `skill`：调用已启用技能的 `SKILL.md`/提示模板；零执行；由 Agent 执行并用现有工具产出建议；需显式技能清单且保留注入门。
  - `recipe`：未来 JSON 声明式动作配方（ADR 0013，固定变量+枚举操作符，无循环/递归/IO/网络，只产出建议补丁）；有真实样本才做。
  - `sandbox`：未来独立信任域代码动作；需要生产级沙箱与七权限面，不直接写文档，只产出建议补丁；当前原型不能当生产。
- 宿主建立统一 `InvocationRegistry`：合并「内置命令目录 + 已启用插件命令/技能」；插件禁用/卸载立即移除其所有入口和快捷键绑定；同 id/冲突按既有 `priority` 规则并聚合告警；未登记 action 过滤；绝不执行未声明内容。
- 命令是调用描述，不重复定义贡献：同一插件命令可出现在 `⌘P`、菜单、工具栏、斜杠菜单、选区胶囊和 Agent 中，但每个入口必须由 manifest 的 `surfaces/contexts` 声明且宿主校验。

**入口分工**：

| 入口 | 定位 | 规则 |
|---|---|---|
| **`⌘P` 全局命令面板（主入口）** | 所有可调用能力的统一启动层 | 把现有 QuickOpen 升级为统一索引：页签/最近文件/全部内置命令/插件命令/技能/片段/模板（可选主题切换）；按分组展示，空态显示最近与常用；结果带插件徽标、快捷键、上下文可用性；上下文不满足时禁用并说明原因（如「先选中文本」）；可搜插件名/别名/中文关键词；可选 `>` 前缀只搜命令。无需左栏图标即可用；用户可固定常用/分配快捷键（走 keybinding 数据面，不默认占用）。 |
| **上下文贡献点（能力就近）** | 在用户正在做事的地方调用 | `contributes.menus`（文档/页签/预览右键）、`toolbar`（相关编辑器工具条）、编辑器斜杠菜单、选区胶囊（选中文本时）；只在插件启用且上下文满足时出现，最多按贡献声明展示，不自动铺到全局工具栏。 |
| **右侧 Agent 边栏 / `⌘K`** | 技能与复合任务 | 插件技能进入 Agent 技能目录：输入框 `/` 可选技能，或自然语言触发；Agent 调用插件动作时展示插件名、所需权限、步骤与确认卡；改文档只生成 Pending Suggestion，接受前不写原文；技能上下文遵循会话 chips，不隐式跨会话/跨数据源。保留 SKILL 注入门，后续可按需展开技能全文，避免长提示常驻。 |
| **设置 → 插件（发现与管理）** | 安装、启停、权限、贡献清单、如何调用、试用 | 插件详情列出「已启用贡献」：命令/菜单/工具栏/技能/主题/片段/内容 + 调用示例 + 「试用」按钮（若有可执行命令，打开命令面板预填查询或直接触发）；安装/更新结果卡一次性列出新增入口与试用入口；冲突/告警可见；导入导出/迁移沿用既有流程。 |
| **外观/宿主内容面** | 非动作型插件 | 主题在外观选择与激活；effect/asset/content 由宿主场景（如节日/灯宠）消费；snippets/templates 留在斜杠/新建模板；不强行塞进插件启动器。 |
| **独立插件视图（未来）** | 确实需要工作区的插件 | 作为 workspace 标签页或右侧栏 view 打开，由宿主渲染（声明式）或沙箱承载（代码型）；不占左栏永久图标。 |

**安装后的可发现性**：

- 安装/启用成功后展示一次「在哪里调用」摘要（命令面板 N 项、右键/工具栏、斜杠、Agent 技能等）与「立即试用」；不需要红点或永久横幅。
- 命令面板记录最近、常用与固定项；插件中心按贡献类型筛选展示已安装能力；插件作者在 manifest 提供 `keywords` 与 `description`，要求可被中文别名搜到。
- 同一能力多处出现时保持同一名称/图标/权限提示，避免命令面板、菜单、Agent 叫法不一致。

**分期与依赖**：

- **P0 契约**：下一版 manifest schema 开放 `commands/skills`；定义 Invocation/命令描述符；扩充本仓命令目录为全局索引（内置命令和插件命令共用）；同步 `openspec/specs/extensions|commands|navigation|ai-entry|application-shell` 规格。
- **P1 主入口**：`⌘P` 升级为全局命令面板（分组、最近/常用、上下文解释、插件徽标）；设置→插件的贡献清单与试用；安装后入口摘要；不新增左栏插件图标。
- **P2 上下文与 Agent**：菜单/工具栏/斜杠/选区贡献点接入统一注册表；Agent 侧技能目录 + `/技能` 选择 + 权限确认 + Pending Suggestion；禁用/卸载即时撤销所有入口。
- **P3 后置**：`recipe` 声明式动作（优先级 12，有样本才做）与 `sandbox` 代码动作/独立插件视图（优先级 13 原型之后）；绝不因为入口规划而提前放开代码执行。
- 立为独立 OpenSpec change **`plugin-invocation`**，不阻塞当前格式查看/右侧 Agent 拆票；它与 `agent-citations-suggestions` 共享右侧栏会话模型，与 `viewer-document-foundations` 共享 shell/命令面板基础。

## 六、浏览器 Agent（借页问浏览器能力，在 WKWebView 上自建）

### 6.1 从页问浏览器吸收的能力

| 页问能力 | 吸收到标月 | 不照搬/边界 |
|---|---|---|
| LocalAgent `projects/tasks/thread_operations` 持久化 | 浏览器/文档任务持久化：`browser_tasks`（用户状态 JSON/DB）、任务步骤、关联页签、证据引用、暂停/恢复/取消；面板仅查看步骤日志，不自动重放动作 | 不引入 Codex app-server 运行时 |
| 本地技能包（documents/spreadsheets/presentations/pdf/template） | 把浏览器/文档操作封装成声明式「能力包」（数据文件 + SKILL.md），宿主内建实现；按文件类型路由工具与质量验证 | 不开放用户代码执行；遵循标月扩展零执行 |
| render→PNG→目检→迭代 | 文档生成/导出/复杂渲染支持先渲染再验证；可作为未来可选高保真包质量门 | 不默认捆绑 410MB LibreOffice/179MB Poppler |
| 本地工具（Magic/妙用）与依赖版本/校验 | 只学「依赖版本化、sha256、分段校验、失败不半装」；可选扩展包按需下载校验后再启用 | 不做 LocalToolService 式可运行本地 Node 应用 |
| 多页签/项目上下文 | 浏览器任务可绑定项目/数据源 + 多个页签/本地文档，形成研究上下文 | 不自动读取未授权页面、不自动上传浏览器历史 |

### 6.2 浏览器能力与工具面（第一期）

复用现有 `browser-tab` 规格中的 WKWebView 子视图、JS 注入桥、历史、查找、导航控制与 pane 布局，新增 `browser_extract` 类命令：

- `browser_read(mode)`：`selection`（选区文本 + rect + 标题/URL）、`page`（Readability 风格正文提取，返回 sections/blocks 与提取质量评分）、可选 `source`（页面源码/资源列表，仅用户请求时）。第一版只做 `selection` + `title` + `url` + `page` 正文块，不做全页无障碍树/截图 OCR。
- `browser_tabs`：当前打开页签摘要（标题/URL/是否可附加）。**仅当前页签默认可见**；其他页签需用户显式附加（最多 N=5）。
- `browser_action`（**仅 6b**，6a 不开放任何点击/输入/下载）：`open` / `navigate` / `find` / `scroll` / `click` / `type` / `download` / `back` / `forward` 等；按风险分级：
  - 只读/导航/查找：用户在该任务中调用后可执行，任务面板显示进度与目标 URL；
  - 点击、输入、下载、上传、提交、购买、删除等外部副作用：必须逐项/批量确认，确认卡展示目标元素 selector+文本+目标 URL+将发送字段摘要；不允许自主绕过登录/CAPTCHA；
  - 永不暴露：cookie、密码管理器、keyring、任意 `file://` 访问、跨源静默发送。
- **BrowserTask**：`{id, title, sourceId?, goal, status(paused|running|done|failed|cancelled), steps[], tabs[], evidenceRefs[], createdAt, updatedAt}`；结果写入 `state/browser-tasks/`；面板支持停止/继续/取消/重放步骤日志；长任务有单步超时与最大步数。
- **页面证据卡**：用户选中正文/选区 → 存入当前数据源或指定 source 的 `state/evidence/`（记录 URL、标题、抓取时间、原文、revision/hash、提取方式）；生成 Markdown 引用块；之后可被搜索、被 Agent 引用。浏览器原始历史仍由现有配置管理，不默认全量入库。
- **浏览器 ↔ 本地联动**：当前网页与打开的文档/表格/幻灯片并排对照；「把当前页和主计划.xlsx 对比」「把网页中的表格区间转 Markdown 证据卡」；下载完成的 docx/xlsx/pptx 在通知里提供「用标月打开」。**下载目标必须由用户在确认卡选择**，默认只落用户下载目录；如提供 inbox，它是独立显式可写的 staging 目录，经用户确认后才成为/移入数据源，**绝不默认写入 source root**（保持既有 source 只读语义）。

### 6.3 浏览器任务示例

1. 「总结当前文章并列出 3 个有出处的结论」→ 读当前页正文块 → 输出结构化摘要 + 引用 chip（点击滚到原文/高亮）。
2. 「对比这个网页的报价和我们 `主计划-AI.xlsx` 的预算」→ 读当前页 + 当前数据源表格范围 → 差异表 + 双来源引用。
3. 「查这个主题的 5 个权威来源并保存证据到 HSE 项目数据源」→ 展示搜索/打开页签计划 → 用户确认/自动只读导航 → 逐页提取 → 生成研究笔记 + 证据卡；不自动登录、不自动提交表单。
4. 「把当前页表格提取成 Markdown 并插入笔记」（6a 证据卡；插入编辑走 Pending Suggestion）→ 提取结构化表格 → 生成证据卡或 suggestion 草稿，用户确认后写入。
5. 「继续上次浏览器调研」→ 恢复任务状态/页签引用/证据列表（不恢复未授权的登录态；由用户当前会话决定）。

## 七、Agent 引用与建议式写作（修订首轮 P0/P1）

### 7.1 Agent 循环升级

在接入任何慢文档/浏览器工具之前先补：

- **工具面**：`source_list` / `workspace_search`（第二波）/ `doc_outline` / `doc_read_units` / `table_query`（第二波）/ `browser_tabs` / `browser_read`（6a）/ `browser_action`（6b）/ `suggestion_create` / `suggestion_list`。所有参数用 `source_id/doc_key/unitId` 或临时 `DocumentHandle`（仅当前文档），模型不能传绝对路径。第一波只启用当前文档结构与 suggestion 所需工具，`workspace_search` 不在第一波启用。
- **取消与流式**：每次请求带 `turn_id`；UI 可 `agent_cancel(turn_id)`；每个工具单独超时（如 15s）和并发上限；工具结果裁剪到上限（如 8KB/次、总 40KB/轮），超限返回结构化截断标识与摘要；最终回答流式显示（至少输出阶段/工具调用进度与可取消，流式可后续迭代但不阻塞取消）。
- **上下文快照**：用户发出指令时立即快照 `{panelId, activeTabId, sourceId?, docKey?, path, baseRevision, selection/range, beforeText}`；生成期间编辑不改变已捕获基础，应用建议时用 base revision + anchor 校验。**多 pane 时必须记录发起面板 `panelId` 与 `tabId`，所有读/写回路由到发起面板对应的 EditorView，不得使用全局最近聚焦/唯一 active view。** 当前文档的 `DocumentHandle` 与正式 `source_id` 可同时存在于快照，解析器优先用 DocumentHandle 处理当前文档动作。
- **证据包（Context Capsule）**：检索器返回有限证据单元 `{evidenceId, sourceRef, unitKind, text, score, gaps}`；发给模型的 prompt 仅含证据包与问题；要求模型用 `[[ev:ID]]` 引用；后端只保留合法 ID，无法匹配的引用降级、未引用结论标记告警；`AgentReply` 增加 `citations: Array<{evidenceId, sourceRef}>`、`warnings[]`、`toolCalls[]`（含参数摘要/耗时/结果大小）和 `turnId`。UI 将引用渲染为可点击 chip，点击打开来源并定位锚点（未知锚点降级到文档顶部并提示）。

### 7.2 Pending Suggestion 事务（Markdown 先行）

- 存储：第一版用 `state/suggestions/<turnId>.json`（用户状态文件；若后续并发/查询需要再迁独立 user-state DB）— **绝不能放 `index.sqlite`**。字段：`id, docKey, sourceId?, baseRevision, batchId, anchor{kind, ...}, contextBefore, contextAfter, beforeText, afterText, status(pending|accepted|rejected|stale|superseded), createdAt, decidedAt, undoRecord?`。
- 流程：AI 产出一致性 proposal（仅基于快照）；UI 显示 diff/高亮；**接受**前先用 `panelId + tabId` 找到目标 EditorView 并 `flushTabContent`，读取 live document revision/anchor（不能用防抖 store 快照代替），若与 base 不一致或锚点无法唯一定位 → 置 `stale` 并提示重新生成，绝不覆盖新内容；一致则单次 CM6 transaction 应用，记录 before/after 与操作 ID；**拒绝**只改状态不改文档；接受/拒绝各自追加不可变审计事件（append-only）+ 可从快照恢复；支持按 batch/single hunk 接受，首版单 range 也可多 hunk（每 hunk 独立校验）。目标 panel/tab 已关闭时返回结构化失败，不写其他页签。
- 范围：首版只操作 Markdown 文档正文；不写 Office/PDF 原文件；不涉及多用户 CRDT/协作；复现现有 DiffView 与撤销条，不重复造 UI。

## 八、分期、OpenSpec 与验收

### 8.1 第一波（先开 3 个 change）

1. **`viewer-document-foundations`**：临时 `DocumentHandle` + `DocumentService` 只读权限边界（不含完整数据源 UI/解析链/索引）；派生/用户状态存储分离；viewer shell/CSS 隔离；per-viewer CSP/沙箱；`SourceRef`/结构契约；现有 `reading` spec 零执行口径修订；夹具/视觉测试基建；修复 `detect_docx` 宏检测缺口；第三方渲染依赖 license/版本/sha256/资源审计；**并先落左侧栏低风险修复：补齐 `DOC_EXTENSIONS`/`fileType.ts`/`RAIL_KIND_ORDER` 的 docx/xlsx/pptx 与图标/类型色；落 v5 左右边栏图标/取消 hover/左栏两态（§5.1.2，与 layout/navigation/application-shell/shortcuts spec 同步）**。  
   - 交付门槛：任意路径命令不再被新代码调用；破坏性测试验证越权读/写被拒；docx/xlsx/drawio 契约测试骨架就绪；依赖审计表产出；CSP/沙箱验证不依赖全局 CSP 收紧 HTML 预览；Office 文档在阅读空间类型筛选/最近中可见。
2. **`format-fidelity-a`**：DOCX（docx-preview + Rust 结构锚点，**citation DOM 对齐 spike 为硬门槛；失败则 DOCX 仅保留读取/选中提取，不承诺精确 citation chip**）、XLSX（扩展 Rust 模型 + 虚拟网格 + 样式矩阵）、DRAWIO（官方 viewer 沙箱 + 解码/多页）。三个格式分任务组，但共用同一 change 的夹具与验证基线，避免 3 个 change 重复走 G0–G4。
3. **`agent-citations-suggestions`**：AgentReply 结构化引用、工具超时/取消/结果上限；当前文档问答（基于当前文档 `DocumentHandle` + 结构锚点，不依赖正式 source/索引）；证据卡提取；Markdown Pending Suggestion 事务（可与 A 并行，仅依赖 foundations + 文档结构骨架）；**右侧 Agent 边栏会话模型（多会话/任务、上下文 chips、替代 bubble/docked AI leaf，§5.1.2）**。Markdown suggestion 可先行；当前 docx/xlsx 问答随 A 完成启用；`workspace_search` 不在此 change。

### 8.2 第二波

4. **`data-sources-local-index`**：`sources.json` + 数据源管理 UI/解析链（含 fail-closed 错误与 scope chip）；**左侧阅读空间升级为数据源文档浏览栏（§5.1.1：source 切换、资料目录树/最近/收藏、源内搜索、Office 类型筛选、默认钉住/宽度）**；SQLite 单写者索引 worker + CJK FTS5（先完成 10 万页级 benchmark 门槛）；索引状态/健康/重建；工作区搜索与问答（单源默认、全源显式）；`workspace_search/table_query` 工具在此变更启用；向量后置设计。
5. **`format-fidelity-b`**：PPTX 子集渲染器（含标题占位解析修复、支持矩阵/占位）与 EXCALIDRAW 官方导出/字体评估；同样输出 SourceRef。
6. **`browser-agent-evidence-6a`**：JS 注入桥 `browser_read`（selection/title/url/page 正文块）/`browser_tabs`；页面证据卡与数据源联动；BrowserTask 任务记录/取消/步骤日志；网页↔本地文档只读对照；不开放点击/输入/下载，不做任务自动重放。
7. **`browser-agent-actions-6b`**：`browser_action` 分级权限（navigate/find/scroll/click/type/download/back/forward）；确认卡显示目标/参数/URL/数据外发摘要；下载落盘由用户确认（inbox 独立 staging，不写 source root）；浏览器动作安全审计与单步超时。
8. **`plugin-invocation`（独立 change，规划，§5.4）**：下一版 manifest 开放 `commands/skills`、统一 InvocationRegistry；`⌘P` 升级全局命令面板；设置→插件的贡献清单/试用/安装引导；上下文贡献点与右侧 Agent 技能调用；**不新增左栏插件图标**；动作配方/沙箱代码动作后置。

### 8.3 验收标准（示例）

- **格式**：五样例通过 L2 子集检查（内容、几何、颜色、字体/样式、显式占位无静默丢失）；DOCX 编号/字号正确；XLSX `46336→2026-11-10`；PPTX 87 形状布局；DRAWIO 容器/拐点；EXCALIDRAW 绑定/箭头。
- **安全**：路径遍历/符号链接/超大压缩包/宏文档/远程资源/恶意 HTML 标签/未授权 source 全部有单测；AI 写文档只产生 suggestion；清索引不影响用户状态/证据。
- **中文检索**：中文 1/2/3 字查询在 FTS5 中有预期命中；跨源默认隔离；归档 source 显式报错。
- **Agent**：引用只指向证据包合法 ID；取消在工具运行中生效；超时/结果截断可见；stale suggestion 不覆盖新编辑；点击引用跳到正确锚点（降级有提示）。
- **浏览器**：选区/正文提取在当前页可用；多页签需显式附加；6a 无写动作/自动重放；6b 写动作需确认且下载不写 source root；任务可取消；iframe/Shadow DOM/CSP 站点限制明示。
- **引用与面板路由**：临时 `DocumentHandle` 下当前文档问答可用且不进入 workspace 搜索；多 pane 建议只写回发起 `panelId + tabId`；DOCX citation spike 未通过时无 citation chip 且 UI 明示降级。
- **左右栏与 Agent 入口**：红绿灯右侧左栏图标与窗格最右右栏图标均全局唯一且可点击；左栏无 hover 滑入/12px 边缘条；左栏两态记忆；右侧 Agent 边栏承载多会话/任务且上下文 chips 可见；`⌘K`/选区胶囊可用；旧小窗/分栏 AI leaf/状态栏星芒不再作为入口；`Esc` 顺序正确。
- **左侧栏内容**：有当前数据源时打开工作区可见「资料」目录树与 Office 类型筛选；源内搜索不跨源；切换「全部数据源」才跨源；默认显示/280px 可配置持久化。
- **插件调用**：启用插件的命令/技能可在 `⌘P` 与 manifest 声明的上下文入口搜到并执行；禁用/卸载后入口与快捷键立即消失；左栏无按插件的常驻图标；插件结果带来源/权限/确认提示，改文档只走 Pending Suggestion；冲突与上下文缺失有可读说明；不执行未声明内容。
- **平台**：headless 只做回归，macOS 真机 `npm run tauri dev` 验证 WKWebView 字体/JS 注入/滚动/下载/WebView 生命周期。

### 8.4 若后续需要高保真转换包

基于页问的 LibreOffice/Poppler 组合只做**可选扩展包**（用户显式安装，sha256 校验、按需下载，不随基线分发）：用于复杂 PPTX/图表或导出前校验；不作为默认查看路径；其许可与包体需另立 change/ADR。若实测收益不足则不做。

## 九、风险与待验证 Spike（定稿前必须落结论）

1. **DOCX 锚点映射**：docx-preview 只做视觉，Rust 结构解析的 blockKey 与 DOM 高亮如何对齐？建议 DOM 生成后按标题/段落序号匹配并加 `data-biaoyue-anchor`；spike 验证表格/列表/合并单元格。**失败降级：仅读取/选中提取，不承诺引用 chip，验收按降级路径判定。**
2. **PPTX 子集**：先以样例+10 份真实业务演示验证形状/文本度量/主题继承/图片；不通过就扩大子集范围，不虚报 L2。
3. **浏览器提取覆盖率**：WKWebView 注入在 CSP 强站点、iframe、Shadow DOM、滚动容器上的行为；先 `selection`+主文档正文，iframe 显式列缺口。
4. **FTS5 中文索引体积/性能**：单字预分词索引膨胀率；10 万页级测内存/磁盘/查询延迟；必要时改 bigram 或分层 FTS；不达标不得进入 `data-sources-local-index` 实现，不得用向量掩盖关键词召回问题。
5. **SQLite 单写者与并发**：索引 worker 与 UI 读取、清空/重建、崩溃恢复、WAL 文件清理；避免类似 PGLite 锁死。
6. **Agent 兼容**：不同 provider 对 `[[ev:ID]]` 引用的遵循率；校验失败率与重试策略；工具结果 token 预算；模型中不得出现路径参数。
7. **Suggestion 与 CM6**：多 hunk 定位、用户并发编辑、undo 栈与跨 tab 恢复；决定首版是否只做单 range。
8. **Excalidraw 包体**：`@excalidraw/excalidraw` 动态加载体积与字体本地化，WKWebView 首开耗时。

## 十、参考与本地证据

### 外部资料
- Henderson (2011), *Document duplication: How users (struggle to) manage file copies and versions* — https://asistdl.onlinelibrary.wiley.com/doi/10.1002/meet.2011.14504801013
- Han et al. (CHI 2022), *Passages: Interacting with Text Across Documents* — https://dl.acm.org/doi/fullHtml/10.1145/3491102.3502052
- Fok et al. (CHI 2024), *Marco* — https://acm-prod.literatumonline.com/doi/10.1145/3613904.3641969
- Obsidian Forum, *Integrating Microsoft Office documents* — https://forum.obsidian.md/t/integrating-microsoft-office-documents/32055
- Obsidian Community Plugin, *Office Reader* — https://community.obsidian.md/plugins/word-reader
- Oracle (2026), *RAG Chunking and Parsing for Tables, PDFs, Transcripts, and Media* — https://blogs.oracle.com/developers/rag-chunking-and-parsing-for-tables-pdfs-transcripts-and-media
- MDPI (2026), *From PDF to RAG-Ready* — https://www.mdpi.com/2076-3417/16/10/5069
- ACM TOIS (2025), *Large Language Models in Document Intelligence: A Comprehensive Survey* — https://dl.acm.org/doi/10.1145/3768156
- SQLite FTS5 — https://sqlite.org/fts5.html
- MLCommons (2026), *Agent Privacy Risk Taxonomy v0.1* — https://mlcommons.org/2026/10/agent-privacy-risk-taxonomy-v0-1
- *Capable but Careless: Do Computer-Use Agents Follow Contextual Integrity?* (2026) — https://arxiv.org/html/2606.23189
- Sidenote — https://getsidenote.app/ ；GNO — https://gno.sh/ ；Memorall — https://zrg-team.github.io/memorall/

### 本机/本仓证据
- 页问浏览器（Tabbit Browser 2.0.50.0）`/Applications/Tabbit Browser.app`：`Info.plist` 别名页问；`Contents/Frameworks/.../Resources/CodexLocalAgent/tabbit-runtime-manifest.json`（Codex app-server 0.170.0）；`~/Library/Application Support/Tabbit Browser/LocalAgent/`（skill-bundles、workspace-dependencies、`data/product.sqlite` 的 projects/tasks/thread_operations 表、`endpoint.json` 本地 runtime socket）。REA `inspect_desktop_application` 已检查 3,524 个条目（目录快照，不证明未读运行行为）。
- gbrain 0.60.465.0：`~/.bun/install/global/node_modules/gbrain/docs/architecture/brains-and-sources.md`、`src/core/source-resolver.ts`、`docs/ENGINES.md`、`docs/guides/move-to-postgres.md`；`gbrain engine status --json`（postgres）；`~/.gbrain` 目录可见 `brain.pglite.corrupt-20260729`、`brain.pglite.graduated-*`；`gbrain sources list` 显示 7 个 source。
- 本仓：`src-tauri/src/{docx,xlsx,pptx,drawio,excalidraw}_viewer.rs`、`src-tauri/src/ai_agent.rs`、`src-tauri/src/commands/{ai_agent_cmd,search,browser_cmd,file}.rs`、`src/components/Content/PreviewView.tsx`、`openspec/specs/{reading,browser-tab,ai-agent,ai-entry}/spec.md`、`docs/research/competitors/orca-agent能力迁移分析.md`。

## 十一、首轮 Codex 评审修订对照（已处理）

| 首轮问题 | 本稿处理 |
|---|---|
| P0-1 文件命令无路径权限 | §4.1 `DocumentService` 新命令族 + 禁止复用旧命令 + realpath/只读边界 |
| P0-2 home 扫描无授权 | §4.1 / §5.1 数据源 allowlist + 默认单 source + fail-closed 解析链 + 全源显式 |
| P0-3 Agent 引用协议缺失 | §7.1 `AgentReply.citations[]` + `[[ev:ID]]` 校验 + 证据包 + 工具结果上限 |
| P0-4 suggestion 放派生索引 | §4.2 / §7.2 独立 user-state，索引可重建不伤用户状态 |
| P1-1 安全规格/HTML 冲突 | §4.1 HTML 保持既有能力，viewer 用 per-response CSP/sandbox iframe，docx 禁 altChunk/远程资源 |
| P1-2 FTS5 中文不可用 | §5.2 CJK 单字预分词 + phrase，已在本机 SQLite 实测 5/5 命中；未预分词 0 命中 |
| P1-3 DOCX L3 假设 | §3 表：docx-preview 只做视觉，Rust 另出结构锚点；不承诺跨渲染器页码；补 `vbaProject.bin` 检测 |
| P1-4 PPTX 目标过重 | §3/§3.2 改为 L2 高频子集 + 支持矩阵 + 占位；LibreOffice 仅未来可选包 |
| P1-5 浏览器桥能力不足 | §6 复用 WKWebView 注入桥新增提取/任务/权限模型；先 selection+title+url+正文 |
| P1-6 Agent 不可取消/非流式 | §7.1 turn_id/cancel/超时/并发/结果裁剪；纳入第一波 `agent-citations-suggestions` |
| P1-7 fragment 链接安全 | §4.1 DocumentService 统一解析；本地链接仅走受控 open，未知 fragment 降级并有明确失败态 |
| P2-1 docId 不稳定 | §5.3 docKey = source_id + rel_path，revision = 内容 hash |
| P2-2 XLSX 样式低估 | §3.1 明确样式支持矩阵 + 首版不支持清单 |
| P2-3 OpenSpec 过重 | §8.1 第一波从 9 个收敛为 3 个；后续按依赖拆 |
| P2-4 PPTX 标题解析错误 | §3 表验收项明确先修 `p:ph type=title` 识别 |

---

> 本文件当前为 `draft`。Codex 复核后的最终状态与剩余意见将追加于本节末尾（不覆盖正文）。
---

## 十二、Codex 第二轮定稿复核（2026-12-16）

**最终判定：需微调（不阻塞拆票），可进入拆票。** 无 P0。8 条边界微调已并入 v3：

1. 当前文档问答/建议使用宿主签发的临时 `DocumentHandle`，不强制先注册 source（§一、§4.1、§7.1、§8.1）。
2. 第一波 `viewer-document-foundations` 只落临时 DocumentHandle/权限/存储边界/结构契约，完整 source 管理、UI、解析链、索引归第二波 `data-sources-local-index`（§4.1、§8.1/8.2）。
3. suggestion 快照与写回使用 `panelId + tabId` 路由到发起格的 live EditorView，并先 `flushTabContent`，不使用全局 active view 或防抖 store（§7.1/7.2）。
4. 浏览器下载只落用户确认目录；inbox 为独立显式 staging，不默认写入 source root（§6.2）。
5. 浏览器拆为 6a（只读提取/证据/任务日志/取消）与 6b（导航/点击/输入/下载分级确认），第一版不做任务自动重放（§一、§6.2、§8.2）。
6. DOCX citation DOM 对齐作为硬 spike 门槛；失败则 DOCX 降级为仅读取/选中提取，不承诺精确 citation chip（§3、§8.1、§9）。
7. CJK 单字 FTS5 在第二波实现前完成 10 万页级 benchmark；不达标改 bigram/分层，不提前用向量兜底（§5.2、§9）。
8. 第三方渲染依赖（docx-preview / drawio viewer / Excalidraw）纳入 license、版本、sha256、运行时资源审计；drawio/Excalidraw 必须验证离线渲染不依赖远程资源（§8.1、§9）。

> 本文档状态：**最终方案 v3，可进入 OpenSpec 拆票**；具体实现以各 change 的 proposal / design / tasks 为准。

### Codex 第三轮终审（2026-12-16）

**最终判定：通过，可正式标记最终方案 v3，可进入 OpenSpec 拆票。** 8/8 微调闭环，无新增阻塞矛盾。两条非阻塞文案项已在 v3 收口：§4.1 补临时 `DocumentHandle` 调用变体；§6.1 任务面板改为“查看步骤日志，不自动重放动作”。

---

## 十三、v4 左侧阅读空间修订（2026-12-16 用户反馈）

用户指出「左侧边栏考虑要调整功能，目前查看文档很不方便」。本版撤销「不新增侧栏文件树」的保守方案，改为**把现有阅读空间升级为数据源文档浏览栏**（§5.1.1）：顶部 source 切换、资料目录树/最近/收藏、源内搜索、补齐 Office 类型筛选、建议默认钉住与 280px 宽度；仍保持单侧栏、三态、悬浮预览与低打扰约束。同步在 `viewer-document-foundations` 加入 Office 类型/扩展名与默认态低风险修复，在 `data-sources-local-index` 加入完整侧栏浏览任务；落地前需更新 `layout-portal`、`navigation`、`design system` 规格并走 OpenSpec。

---

## 十四、v5 侧栏开关与 Agent 窗口精简（2026-12-16 用户反馈）

用户提出取消鼠标滑入左侧显示左边栏；在红绿灯右侧增加左栏图标、窗格最右侧增加右栏图标；并询问 Agent 的 ⌘K / 小窗 / 右侧边栏是否精简、是否多开 Agent 窗口。本版按此更新 §5.1.1/§5.1.2：左栏改两态（显示/隐藏）并由红绿灯右侧图标或 `⌘\` 切换；右栏图标放窗格最右侧切换全局 Agent 边栏；保留 `⌘K` 瞬时指令 + 右侧边栏（多会话/任务）+ 选区胶囊，移除 285×260 悬浮小窗、分栏树 AI leaf 与状态栏星芒入口；第一版不做多个 OS 窗口，后台任务与多会话在同一右侧栏切换。落地需更新 navigation / layout-portal / application-shell / shortcuts 规格并走 OpenSpec。

---

## 十五、v6 插件生态调用入口规划（2026-12-16 用户问题）

用户提出后续插件功能如何方便调用、是否要在左边栏增加功能图标。本版新增 §5.4：不在左栏按插件/功能添加常驻图标；采用「统一调用契约 + `⌘P` 全局命令面板（主入口）+ 上下文贡献点 + 右侧 Agent 技能调用 + 设置→插件中心（贡献清单/试用/权限）」；依据现行扩展 manifest（`commands/skills` 仍为预留空槽、菜单只能引用宿主命令目录、零执行与 ADR 0013 边界）明确先开放下一版 schema 与统一 InvocationRegistry，再做面板/上下文/Agent；声明式动作配方与沙箱代码动作后置。左栏最多在真实可发现性数据不足时增加单个「插件中心」入口（非每插件图标），默认不做。

---

## 十六、v7 GenOffice 参考修订（2026-12-17）

> 依据：`docs/research/technical/genoffice-format-engine-reference-analysis.md`（对照 `genspark-ai/genoffice` 本地快照）。本版仅在**只读范围**内采纳其**跨格式工程原则**与**三格式实现契约**来改进落地方案；**不引入**其 Electron 外壳与编辑器栈。research 属第 6 层（不参与裁定），采纳项以本节及各 change 的 proposal/design/tasks 为准。

### 16.1 采纳的跨格式原则（映射到各 change）

1. **解析 / 渲染 / 编辑器三层分离** → 我方只读链路 = Rust 解析层 + 前端渲染层；解析层产出**纯数据结构**，不得漏出渲染器专用类型；**不引入编辑器层**。
2. **原始文件即真相源 + 窄补丁 + 字节保留** → 只读阶段不涉及写；作为**未来生成/编辑**的保留原则（记录，不在本轮实现）。
3. **流式 / 稀疏 / 有界数据** → XLSX / PPTX 必须有明确的行 / 区间 / 单元格上限与超时、旧区间可释放、解析可取消（见 16.2）。
4. **兼容性矩阵 + 显式占位符 + fail-closed** → 每个 viewer 给「支持矩阵 + 不支持项显式占位 / 诊断 + 不安全即整体失败、不静默降级成纯文本」。
5. **ZIP / 路径 / 大小 / 媒体安全** → 沿用既有（`is_safe_entry_name` + 三条 `MAX_ZIP_*` 配额 + 宏拒绝）；补**真 OOXML 特性回归夹具**。
6. **真 OOXML 特性回归夹具** → viewer 测试从「平文本」升级为「按 OOXML 特性逐项」（列表编号、合并单元格、数字格式、主题 tint、占位符继承…）。

### 16.2 各格式计划修订

**XLSX（收益最大；映射 `format-fidelity-a` / `data-sources-local-index`）**
- 在 Rust XLSX 模型与前端虚拟网格之间落**分块流式 + 有界稀疏视口契约**：约 **256 行/块**；单次区间单元格上限约 **100k**；区间等待超时约 **750ms**；滚动只加载可见区间 + 缓冲并**释放旧区间**；后台解析**可取消**。
- 用 GenOffice 兼容性矩阵（数字格式、字体、填充、边框、对齐、RGB/索引/主题+tint、富文本、合并、冻结、隐藏行列、自定义行列尺寸、标签色、条件格式/数据条、图表缓存、内嵌图片）**补全** §3.1 的样式支持矩阵与不支持清单。
- fail-closed：超限 / 不安全即整体失败 + 聚合告警，不静默降级成纯文本。
- **不引入** Univer 与 Node-only `xlsx-gateway`；保持自研轻量虚拟网格 + Rust 只读。

**PPTX（映射 `format-fidelity-b`）**
- 在 Rust 解析器与前端绝对定位渲染器之间加一层**纯数据 RenderTree / 场景树**（EMU→px 坐标、填充 / 描边 / 阴影 / 发光 / 反射 / 渐变 / 图案、字体度量、文本排版（换行 / CJK 逐字断行 / 段落间距 / 垂直对齐 / 二分 autofit 收缩）、预设几何、连接线、表格、图表数据；不支持元素 → **显式占位 chip / 诊断**）。几何**可脱离 canvas 做单测**。
- 参考其 `coords / fill / text-layout / metrics` 的**类型设计与算法**，**移植而非直接复用** `pptx-render`（依赖 `pptx-engine` 类型 + Node 依赖 + Electron main 边界；Tauri / WKWebView 无 Node）；**先做独立 spike** 再决定。
- 保持 L2 子集与「不承诺像素级一致」；WKWebView 字体度量**真机验证**。先修 `p:ph type=title` 误判（§3 验收项）。

**DOCX（映射 `format-fidelity-a`）**
- 采用**块锚点 / 原始 XML 身份**作为权威引用结构（`scanBody` 顶层元素区间 + `docxIndex` + `originalXml` 思路）：引用可定位、可回溯到原文件；与 §5.3 的 `blockKey`/`SourceRef` 对齐。
- 强化 docx-preview 的 **DOM 对齐 spike**；若对齐失败，借鉴块模型概念或退化为结构化提取（**维持既有硬门槛与降级路径，不新增保证**）。
- **不引入** Tiptap / 完整 Word 排版（只读链路）。

**EXCALIDRAW / DRAWIO**：无 GenOffice 对应；沿用 §3 既有方案。

### 16.3 许可证 / 合规（补齐依赖审计范围）

- GenOffice 核心 Apache-2.0，但 `ee/` 为**独立企业许可**（不适用 Apache-2.0，生产 / 分发需企业协议）；GenOffice / Genspark 商标不在授权范围（Apache §6）。
- vendored 组件（`mtx`、`emf-converter`）各有许可；字体 / Unicode / npm 依赖各有许可；`jszip` 为 `MIT OR GPL-3.0-or-later`。
- 我方**依赖审计**（`viewer-document-foundations` task 5.2）范围**扩展**为：license / 版本 / sha256 + **NOTICE / 字体 / Unicode / 商标**审计；跨许可（含 `ee/`、GPL 链接）一律**不复制**。
- **不复制任何 GenOffice 源码**；采纳前**固定 commit / tag**（上游可能变化）。

### 16.4 明确不照搬

Electron 7 应用外壳与 IPC；Tiptap Docs 编辑器 / 分页；Univer Sheets 与应用补丁；Konva Slides 编辑器；Node-only `xlsx-gateway` 或未改造的 Node 依赖 `pptx-engine` 直接进渲染进程；更宽的编辑 / 宏范围；GenOffice / Genspark 品牌、logo、icons；`ee/` 企业代码。

### 16.5 与各 change 的关系

- **`viewer-document-foundations`**（进行中）：其 viewer 外壳任务（task 3.1）补充口径——viewer 须给「支持矩阵 + 不支持项显式占位 / 诊断 + fail-closed」；依赖审计（task 5.2）范围含 license / NOTICE / 字体 / Unicode。作为对应 task 的**验收补充**，不新增票。
- **`format-fidelity-a` / `format-fidelity-b`**（未开工）：按 16.2 修订后的方案创建——XLSX 有界流式契约、PPTX 纯数据 RenderTree 层、DOCX 块锚点模型；创建前以本节为输入。
- **`data-sources-local-index`**（未开工）：XLSX 索引 / 虚拟网格沿用 16.2 的界约束与取消语义。
