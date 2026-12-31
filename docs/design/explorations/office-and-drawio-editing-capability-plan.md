---
title: "Office 与 Draw.io 编辑能力补齐方案"
type: design
status: draft
last_updated: 2026-12-25
source_of_truth: historical
---

# Office 与 Draw.io 编辑能力补齐方案

> 状态：**探索稿，未进入 OpenSpec**。本文只做「现状核对 → 对标拆解 → 差距矩阵 → 分阶段方案」，不替代 ADR 与 change。
> 工作区：`/Users/mason/ToHighs/clairis-office-research`（分支 `auto/office-edit-research`，基于 `origin/main` `e0520b35`）。
> 对标来源：orca 生态四个插件（spreadsheet / docx / pptx-viewer / drawio-plugin）+ GitHub 同类开源编辑器。

## 一、结论摘要

**先纠正一个前提**：用户给的四个 orca 插件里，**只有两个真的具备编辑能力**。

| 插件 | 版本 | 编辑能力 | 证据 |
|---|---|---|---|
| `orca-plugins/plugins/spreadsheet` | 2.0.2 | ✅ **有**（单元格/公式/行列增删/撤销/窄补丁保存） | README「Editing」整节 + `build/src/xlsx-writer.js`（22KB） |
| `lindoo67/drawio-plugin` | — | ✅ **有**（官方 draw.io 编辑器全功能内嵌） | README「在 Orca 桌面版编辑器内离线编辑」 |
| `orca-plugins/plugins/docx` | 2.0.1 | ❌ **无**（纯只读） | README 明写「There is no editing」 |
| `thailoc-dev/orca-pptx-viewer` | — | ❌ **无**（纯只读） | README「It never writes to the file」 |

所以「从 orca 插件学习 office 编辑」的实际可借鉴面是：**spreadsheet 的编辑模型 + drawio 的编辑器内嵌模型**。docx / pptx 只能借鉴它们的**只读增强**（find / 修订 / 批注 / 缩略图 / 备注）。

**三条主结论**：

1. **本仓六格式当前是硬锁只读**：`openspec/specs/reading/spec.md` 有 **84 处「只读」**，docx / xlsx / pptx / xmind / drawio 的 requirement 逐条写死「SHALL NOT 编辑、SHALL NOT 存回」。要做编辑**必须先走 OpenSpec change 解锁**，这是硬约束，不是技术问题。
2. **本仓已有可直接复用的编辑会话外壳**：`excalidraw` 是唯一的「默认只读 + 显式编辑入口」例外（opt-in 编辑态、动态 chunk、手动保存、`base_sha256` 冲突拒收、原子写、脏守卫、32MB 上限、保真 merge）。**这就是模板**，不需要新发明。
3. **推荐顺序：drawio → xlsx（受限版）→ docx/pptx 不做编辑、改补只读增强**。drawio 路径最短（官方 viewer 与 editor 同源同 license，本仓已有 sandbox iframe + postMessage + 净化链路）；xlsx 的保存路径建议走 Rust 窄补丁而非 SheetJS writer；docx/pptx 编辑 orca 自己都不做，性价比最低。

## 二、对标插件能力拆解

### 2.1 Spreadsheet（唯一真编辑的 office 插件）

**能做什么**（README 原文归纳）：

- 打开 `.xlsx` / `.xlsm` / `.xlsb` / `.xls` / `.ods`；`.xlsx` / `.xlsm` / `.ods` **可编辑**，`.xls` / `.xlsb` 只读（二进制格式写了会丢数据）。
- 单元格：覆盖输入、F2 / 双击进编辑、公式栏编辑；值继承单元格数字格式（`12` 输入货币格显示 `$12.00`）；`=` 开头为公式，`'` 开头强制文本。
- 行列：右键菜单插入/删除行、插入/删除列、清除内容；**公式、合并单元格、条件格式、数据校验、超链接、命名区域随行列移动**（Excel 语义）；引用被删单元格变 `#REF!`。
- 公式重算：算术、比较、文本连接、引用、区间 + 常用函数（`SUM` / `AVERAGE` / `MIN` / `MAX` / `COUNT` / `COUNTA` / `COUNTIF` / `SUMIF` / `IF` / `IFERROR` / `AND` / `OR` / `ROUND` / `CONCAT` / `LEFT` / `MID` / `LEN` 等）。不支持的函数保留文件里的旧结果并标「stale」，保存时**不写结果**，让下一个桌面表格软件自己算。
- 撤销 / 重做、复制粘贴（TSV + HTML 双格式）、状态栏 count/sum/average、多 sheet 页签。
- 限制：**只能改单元格内容**，字体/颜色/边框/数字格式保留但不可改；Excel 表格的标题/汇总行不可编辑；不能增删重命名 sheet；宏永不执行；上限 64 MiB，zip 解压后 ≤256 MB 且 ≤4000 条目。

**架构上真正值得抄的三点**：

1. **编辑日志 + 窄补丁保存**（`build/src/workbook-edits.js` + `xlsx-writer.js`）：文档 = 文件字节 + 自那以后的操作日志（set cells / insert-delete rows/cols）。每个操作同时改内存模型并**返回逆操作**给 undo。编码时把日志**重放到文件自己的 XML 上**，所以保存只改被编辑的部分——样式、列宽、图表、图片、批注、宏、其他所有 part **保持原始压缩字节**。`.xlsm` 宏原样保留。
2. **保存前的取舍守卫**：`xlsxShiftBlocker` —— 某 sheet 含 writer 不会移动的 part（drawing / comments / tables / pivot / `extLst` / 非超链接的 linked part），或被别的 sheet 的图表 / 透视缓存 / 表格公式 / 扩展（sparkline、新规则）读取时，**拒绝行列变更**并在状态栏说明原因。`xlsxLockedRanges` 拒绝编辑 Excel 表格的标题/汇总格。
3. **`merge(base, outside, mine)` 三方合并契约**：Orca 的 document session 持有 buffer / dirty / 保存，编辑器只提供 `decode` / `encode` / `merge`。外部改动只在「明确安全」时合并（本侧无行列变更，且外部未改 sheet 数量/尺寸/合并、未动本侧编辑过的行列）；否则保留外部版本 + 把本侧编辑放进 `rejected`，UI 提供「在原地址重放」或「丢弃」。**行列变更永不自动重放。**

**安全基线**（可直接照搬的数值）：zip 解压前走中央目录**不 inflate**，声明解压 >256 MB 或 >4000 条目即拒；非 zip / CFB / BIFF / markup 的字节判为损坏（否则 SheetJS 会当 CSV 读成一列垃圾）；加密包与密码保护 `.xls` 从 SheetJS 错误里识别。

### 2.2 Draw.io 插件（编辑路径最短的参照）

**能做什么**：

- 在桌面编辑器内**离线**编辑 `.drawio` / `.drawio.xml`，用 draw.io 的**真实编辑器**（不是在线 diagrams.net，不发远程请求）。
- 形状拖放、连线、文本、样式、图层；常用矢量库（通用 / UML / ER / BPMN / 流程图 / 基础形状箭头）；多页图表；压缩与未压缩 XML 都支持，保留自定义 `mxfile` 属性。
- 撤销重做、缩放、网格、背景色、页面设置；默认无界画布，可「查看 → 页面视图」恢复纸张边界且**不擅自改写文件原有页面设置**。
- 左右侧栏可折叠 + 专注模式；选区/整图复制为 4× PNG 或 SVG；14 种界面语言跟随 Orca。
- **同步模型**：约 **200 ms 防抖**把变化同步到宿主文本缓冲区；脏状态、磁盘保存、⌘S 全由宿主管；保存前等 `editor.flush`；版本冲突由宿主拒绝；失败显示状态提示，**不冒充保存成功**。
- **无效文件显示错误并保留源文，不用空图覆盖。**
- 安全上限：单文件 / 解压后页面 **16 MB**，压缩数据 **8 MB**，同时最多 **100 页** / **100,000 个 XML 元素**（防恶意文件冻结编辑器）。
- 只读文档禁止写回。

**实现要点**（`build/src/editor.js` 实测结构）：

```js
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
const MAX_COMPRESSED_BYTES = 8 * 1024 * 1024;
const MAX_DOCUMENT_ELEMENTS = 100000;
const MAX_PAGES = 100;
const ui = new EditorUi(new Editor());
const serialize = () => ui.getFileData(true);
const flush = (commitEditing = true) => { /* 同步到宿主 buffer */ };
const changed = () => { if (!loading && !readOnly) { clearTimeout(timer); timer = setTimeout(() => flush(false).catch(() => {}), 200); } };
// 屏蔽上游菜单里宿主不支持的动作
for (const name of ['save', 'saveAs', 'new', 'open', 'export', 'print']) {
  const action = ui.actions.get(name);
  if (action) { action.funct = () => flush(); action.setEnabled(name === 'save'); }
}
window.orca.on('editor.flush', flush);
```

关键点：**它没有复制官方插件源码，用的是官方 `sandboxed-ui` / `customEditors` 隔离帧接口**，内嵌 draw.io 32.6.1（固定上游提交 `84487b48`），Apache-2.0。构建脚本核对上游固定提交，产物在 `editor/`，安装后无需 npm 或联网。

### 2.3 docx / pptx 插件（无编辑，但只读增强可借鉴）

**docx 2.0.1 有、我们没有的**：

- **页内查找**（⌘F）：跨 formatting 分片匹配，匹配计数 + 上一个/下一个，⌘G / F3 步进。
- **修订与批注展示**：插入蓝色下划线、删除红色删除线、批注文本阴影可 hover/focus 阅读；有修订时页脚出现 **Markup** 开关，切到「全部接受」后的文档。
- **链接**：web / mailto 经宿主打开（首次询问），bookmark 链接滚动到目标；不能打开时显示地址供复制。
- **按文档记忆视图**：用 Word 存在文档里的 id 识别（跨编辑/重命名跟随），记住缩放与 Markup 设置。
- 归档守卫：50 MiB / 2000 条目 / 256 MiB 解压 / 单 XML part 32 MiB；**实际解压尺寸在解析前检查**（含伪装成媒体的 XML）。
- 样式隔离在 shadow root；只有解析出的 `@font-face` 被提升到外层样式表（Chromium 忽略 shadow root 内的 font-face）。

**pptx-viewer 有、我们没有的**：

- 幻灯片缩略图侧栏（隐藏页变暗并标记）、演讲者备注、页内查找（匹配所在 shape/table 整体描边）、页码跳转输入框。
- 缩放 / Fit 宽 / Page 全页自适应；`Ctrl+滚轮` 与触控板捏合。
- 外部改文件时**旧版留在屏上、新版可读后再同页换入**；读不出（正在写盘）时保留旧版并在页脚说明。
- `csp-shims.js`：把渲染器的 `blob:` URL 同步换成 `data:` URL（因为沙箱 CSP 只允许 `data:`）。

## 三、本仓现状核对

### 3.1 规格层：六格式硬锁只读

`openspec/specs/reading/spec.md` 共 **84 处「只读」**。逐格式 requirement 均为同一模板：

- `docx 只读查看`（L1019）：「用户诉求本体是『能看』，**SHALL NOT 编辑、SHALL NOT 存回** docx」
- `xlsx 只读查看`（L1121）、`pptx 只读查看`（L1218）、`xmind 只读查看`（L1310）、`drawio 只读查看`（L1487）同构
- 对应的 `xxx 只读 view 模式` requirement further 写死：「SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写」
- 场景级断言：「编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变」

**excalidraw 是唯一例外**（L1397 起），它的措辞就是我们要的模板：

> 「**默认**为只读预览……默认视图 SHALL NOT 编辑、SHALL NOT 存回。**只读视图 SHALL 提供显式『编辑』入口**，进入编辑态后 SHALL 支持编辑与保存」

配套 requirement `excalidraw 编辑会话与保存` 定义了完整契约：

- opt-in 编辑态：只读视图的「编辑」入口**动态加载**官方编辑器（独立 chunk，默认读路径不加载）
- **只手动保存**（⌘S / 按钮），**不自动保存**
- 保存**原子写回**（temp + rename），保存前校验 `base_sha256`：磁盘 hash ≠ base → **拒收不覆盖**，给可读冲突提示，编辑保持脏
- 保存时把编辑后场景字段 **merge 回原始顶层 JSON**，保留原 `source` 与未知顶层键
- 脏状态关闭/离开页签**拦截**
- 单源 32MB 上限，超限整体失败

### 3.2 实现层：excalidraw 的既有外壳（可直接复用）

| 文件 | 作用 | 可复用性 |
|---|---|---|
| `src/components/Content/ExcalidrawEditor.tsx`（446 行） | 动态 `import()` 官方引擎 + `createRoot` 挂载 + 主题跟随 + 导出 | 模式可复制 |
| `src/components/Content/excalidrawSaveBridge.ts` | **模块级 `Map<tabId, saveFn>`** 暴露命令式句柄给 App 的 `handleSaveFile`；含 Rust `AppError` 归一为中文文案 | **直接复用**（与 `editors/editorRef.ts` 同构） |
| `src/components/Content/excalidrawMerge.ts`（70 行） | 原始对象为底、序列化结果覆盖白名单键的保真 merge | **模式可复用** |
| `src/lib/excalidrawFileAccess.ts` | `browser-fs-access` 的 Tauri shim（1.1 全抛错，1.2 走 Tauri） | 说明坑位 |
| `src/components/Content/ExcalidrawUnsavedCloseDialog.tsx` | 脏状态关闭拦截 | **直接复用** |

### 3.3 实现层：drawio 当前是只读 viewer

`src/components/Content/DrawioViewer.tsx`（1241 行）+ `src-tauri/src/drawio_viewer.rs`（1118 行）：

- 官方 `viewer.min.js`（Apache-2.0，v32.8.8，本地打包 `public/viewers/drawio/viewer.min.js`）在 **sandbox iframe** 内离线渲染
- iframe `sandbox="allow-scripts"`（**不含 `allow-same-origin`**，opaque origin）
- per-response CSP：`default-src 'none'`、`connect-src 'none'`（零远程请求）、`img-src`/`font-src`/`style-src` 仅 `self`/`data:`/`blob:`
- 覆盖 `window.STYLE_PATH` / `RESOURCE_BASE` / `DRAWIO_BASE_URL` 为空、`mxLoadResources`/`mxLoadStylesheets` 关闭、关闭 stencil 动态加载 / eval
- 双重净化：宿主净化 + iframe 渲染前再净化（`mxGraphModel@style` 未知值、`extFonts`、远程图片 URL、标签内危险 HTML）
- Rust 侧：`read_drawio_pages`（多页 + 压缩页解码 + 告警）、`read_drawio_document`、`detect_drawio`、`parse_drawio_pages_xml`
- 能力：多页页签切换、适应画布 / 放大 / 缩小 / 重置、解析告警条、`decodeFailed` 页错误态
- **无 contenteditable / 无编辑入口 / 无 CM6 / 无保存路径；文件字节不变**

**关键判断**：从 `viewer.min.js` 到官方 editor 是**同一套 draw.io 资产**（官方 embed 模式就是同一个包，`editor.js` 里 `new EditorUi(new Editor())` 即可）。本仓已有的 iframe + postMessage + 净化 + CSP 链路**可以直接复用**，只需把 viewer 换成 editor 构建、加 `flush`/防抖回传、加保存路径。

### 3.4 进行中的相邻工作（冲突面）

- `viewer-stream-open`（活跃 change）：docx 流式切片秒开（Rust quick-xml 切顶层块 → 每片独立小 zip）、全格式秒开定标、A-21 口径改为「首帧全保真 ≤1.5s」。**改的是 docx / xlsx 查看链路**，与编辑方案共用解析层，需协调。
- `container-wysiwyg-editing`（活跃 change）：Markdown 容器内嵌 CM6 编辑，与 office 格式无关，不冲突。
- 已有导出能力：`src/lib/export/`（docx / pdf / html / png / zip / mdpkg）+ `src-tauri/src/commands/file.rs` 的 `save_file` / `save_as_file` / `save_binary_as_file` / `write_bytes_atomic`。**保存的原子写与 base64 通道已存在**。

### 3.5 仓库内已有的相关研究

- `docs/research/technical/genoffice-format-engine-reference-analysis.md`（177 行）：对照 `genspark-ai/genoffice`。结论：**XLSX ≥ PPTX > DOCX** 参考价值；核心原则「原始文件即真相源 + 窄补丁 + 未触碰内容字节级保留」；明确**不抄** Electron 外壳 / Tiptap / Univer Sheets / Konva Slides。
- `docs/design/explorations/format-viewers-and-document-agent-strategy.md`（505 行，最终定稿）：**明确写「不做 L5 编辑回写 Office」**、「Office/PDF/图表永不回写」。本文若要推进，等于**推翻这份定稿的一条边界**，需要用户明确裁决。

## 四、能力差距矩阵

| 格式 | orca 对标 | 对标有编辑? | 本仓现状 | 编辑能力差距 | 只读增强差距 |
|---|---|---|---|---|---|
| **XLSX** | orca spreadsheet 2.0.2 | ✅ | 只读虚拟网格（已保真、已虚拟化） | **大**：无单元格编辑、无公式、无行列增删、无撤销、无写回 | 小 |
| **DRAWIO** | lindoo drawio-plugin | ✅ | 官方 viewer 只读（sandbox iframe） | **大**：无形状/连线/文本编辑、无撤销、无写回 | 小（多页/缩放已有） |
| **DOCX** | orca docx 2.0.1 | ❌ | docx-preview 只读 + 流式切片进行中 | 对标**也无**；引入编辑 = 自研（Tiptap 级，成本极高） | **中**：无页内查找、无修订/批注展示、无 Markup 开关、无按文档记忆视图 |
| **PPTX** | orca pptx-viewer | ❌ | 只读（模型已瘦身） | 对标**也无** | **中**：无缩略图侧栏、无演讲者备注、无页内查找 |
| **XMIND** | 无对标 | — | 只读大纲 | 无对标，暂不动 | — |

## 五、方案

### 5.0 Phase 0 —— 解只读锁（前置，必做）

**为什么必做**：`reading` spec 的「SHALL NOT 编辑」是硬约束。任何编辑实现都违反现行规格，**不先改规格就是违规交付**。

**做什么**：

- 走 `/opsx-propose` 建 change（建议名 `format-optin-editing`），把 docx / xlsx / pptx / drawio 的 requirement 从「只读」改为「**默认只读 + 显式编辑入口**」，措辞与 excalidraw 对齐（保留「默认视图 SHALL NOT 编辑、SHALL NOT 存回」+ 新增「只读视图 SHALL 提供显式『编辑』入口」）。
- 新增通用 capability（建议 `format-edit-session`）：定义跨格式的编辑会话契约——opt-in、动态 chunk、手动保存、原子写、`base_sha256` 冲突拒收、保真 merge、脏守卫、大小上限。
- 逐格式补「编辑能力边界」条款（哪些能改、哪些明确保留不可改、哪些整体拒绝）。
- 同步 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` 里「不做 L5 编辑回写」这条边界（**需用户裁决**）。

**风险**：改规格会影响既有验收锚点与 `requirements-status.md`；`viewer-stream-open` 在改同一批 requirement 的邻域，需串行。

### 5.1 Phase 1 —— Draw.io 编辑（最高 ROI，建议先做）

**为什么先做**：

1. **路径最短**：官方 viewer 与 editor 同源、同 license（Apache-2.0）、同沙箱模型。本仓已有 iframe + postMessage + 双重净化 + CSP + Rust 多页解码，**几乎全部可复用**。
2. **对标已验证可行**：lindoo 插件证明了完整方案（16MB/8MB/100 页/10 万元素上限、200ms 防抖、`flush` 语义、无效文件不覆盖）。
3. **编辑会话外壳已有**：直接套 excalidraw 的 `saveBridge` + `base_sha256` + 原子写 + 脏守卫。
4. **用户明确说「draw.io 的编辑能力是需要的」**。

**做什么**：

| 步骤 | 内容 | 复用 |
|---|---|---|
| 1.1 | 打包官方 draw.io **editor** 构建（固定上游提交，与 viewer 同版本族），放 `public/viewers/drawio/` | 同 viewer 的打包与 license 审计流程 |
| 1.2 | `DrawioEditor.tsx`：动态 `import()` + 复用现有 sandbox iframe / CSP / 净化 / postMessage 链路；iframe 内 `new EditorUi(new Editor())` | `DrawioViewer.tsx` 的宿主侧代码 |
| 1.3 | 同步协议：`changed()` 200ms 防抖 → postMessage 回宿主 → 宿主更新 buffer + dirty；`flush` 语义；屏蔽上游 `save/saveAs/new/open/export/print` 菜单（改为 flush） | lindoo `editor.js` 的 `flush`/`changed` |
| 1.4 | 保存：接 excalidraw 那套 `saveBridge`（模块级 Map）+ `base_sha256` 冲突拒收 + `write_bytes_atomic` | `excalidrawSaveBridge.ts`、`file.rs::write_bytes_atomic` |
| 1.5 | 安全上限：16 MB 文件 / 8 MB 压缩 / 100 页 / 10 万元素；无效文件显示错误并保留源文，**不用空图覆盖** | lindoo 数值 |
| 1.6 | 只读文档拒写；主题跟随；多页保持 | 现有 `DrawioViewer` 能力 |
| 1.7 | 验收：形状编辑/连线/文本/撤销重做/多页/压缩页往返/冲突拒收/脏守卫/无效文件/零远程请求 | — |

**明确不做**（照 lindoo 的范围）：云存储、在线搜索、AI、远程图片/字体、第三方插件、MathJax、Mermaid/Visio 导入、依赖额外脚本的布局、PNG/SVG 内嵌图表注册为编辑器类型。

**风险**：

- **包体**：官方 editor 构建远大于 `viewer.min.js`（约 3.86 MB）。WKWebView 内存与首帧需真机实测——**这属于「平台差异以真机日志为准」的范畴，headless 不复现**。
- **动态 chunk**：必须按 excalidraw 的模式动态 `import()`，否则默认读路径白背体积。

### 5.2 Phase 2 —— XLSX 编辑（受限版）

**建议范围（砍到最小可用）**：

- ✅ 单元格值编辑（继承数字格式显示）、`=` 公式输入、`'` 强制文本
- ✅ 撤销 / 重做
- ✅ 复制粘贴（TSV）
- ✅ 保存：**Rust quick-xml 窄补丁**（只重写被编辑的 worksheet part，其他 part 保持原始字节）
- ❌ 行列增删（`xlsxShiftBlocker` 那套守卫太贵，且是长期负债）——**明确列为后续**
- ❌ 公式重算引擎（`formula-eval.js` 19KB + `formula-tokens.js` 9.7KB）——**首版保存时写 `fullCalcOnLoad` 让 Excel 自己算**，显示旧结果并标注
- ❌ 条件格式 / 数据校验 / 合并单元格的编辑

**为什么保存不走 SheetJS writer**：SheetJS CE 的 writer 保真度不足（样式/条件格式/合并/公式易丢），且体积大。走 Rust 窄补丁与仓库既有原则一致（`viewer-stream-open` 已在 Rust 侧用 quick-xml 切 `document.xml`；GenOffice 的 XLSX 也是 copy-on-write 网关 + Rust sidecar）。

**为什么不做行列增删**：orca 为它写了 `xlsxShiftBlocker` + `xlsxLockedRanges` + `formula-shift.js` + `edit-plan.js` + `merge-index.js`，且**仍然**在「有图表/透视/表格的 sheet」上拒绝。这是无底洞，首版不碰。

**风险**：窄补丁写入的保真度是长期负债；需要与 `viewer-stream-open` 的 xlsx 模型瘦身协调（模型 JSON 已 11.7MB→1.39MB）。

### 5.3 Phase 3 —— docx / pptx：不做编辑，改补只读增强

**建议**：**不引入 docx / pptx 编辑**。理由：

1. orca 自己的 docx / pptx 插件**就是纯只读**——它们投入了 find / 修订 / 批注 / 缩略图 / 备注，却没做编辑。这是同形态产品的直接信号。
2. docx 编辑需要 Tiptap 级排版引擎（分页 / 行度量 / 页眉页脚 / 修订），GenOffice 的 `apps/docs` 有 **333 个测试文件**、`docx-engine/src` 约 3.09 万行。这不是「补能力」，是「做一个 Word」。
3. 仓库既有研究（GenOffice 分析）已明确「不要为只读引入 Tiptap / 完整 Word 编辑器」。

**改为补只读增强**（orca 有、我们没有、ROI 高）：

| 格式 | 补什么 | 参考来源 |
|---|---|---|
| docx | 页内查找（⌘F，跨 formatting 分片 + 计数 + 步进）、修订与批注展示 + Markup 开关、按文档 id 记忆缩放 | orca docx 2.0.1 |
| pptx | 缩略图侧栏（隐藏页标记）、演讲者备注、页内查找（shape 描边）、页码跳转 | orca pptx-viewer |
| 两者 | 归档守卫强化：**实际解压尺寸在解析前检查**（含伪装成媒体的 XML）、单 XML part 上限 | orca docx `archive-budget.js` |

### 5.4 通用架构决策

| # | 决策 | 理由 |
|---|---|---|
| D1 | **统一「opt-in 编辑会话」原语**：把 excalidraw 的 `saveBridge`（模块级 `Map<tabId, saveFn>`）+ `base_sha256` 冲突模型 + 原子写 + 脏守卫抽成通用 `formatEditSession` | 仓库既有约定就是「store 只存纯状态、命令式句柄进模块级 Map」（`editors/editorRef.ts`、`excalidrawSaveBridge.ts` 同构）。抽一次，三个格式复用 |
| D2 | **编辑引擎一律动态 `import()`** | 默认读路径不能背编辑引擎体积（excalidraw 已验证的模式） |
| D3 | **保存一律手动**（⌘S / 按钮），**不自动保存** | excalidraw 契约；避免 office 大文件的写放大与冲突 |
| D4 | **安全边界不放宽**：iframe `allow-scripts` 无 `allow-same-origin`；编辑态仍 `connect-src 'none'` 零远程请求；宏永不执行 | 现有审计前提；lindoo 插件同样零远程 |
| D5 | **保存保真 merge**：以原始对象/原始字节为底，只覆盖编辑触及的字段/part | excalidraw `excalidrawMerge.ts` + orca「窄补丁」同一原则 |
| D6 | **保存前校验 `base_sha256`**，冲突拒收不覆盖 | excalidraw 契约；orca 用 `merge` 但我们是单用户本地文件，hash 拒收更简单 |
| D7 | **XLSX 保存走 Rust 窄补丁，不走 SheetJS writer** | 保真 + 体积 + 与仓库 Rust 解析层一致 |
| D8 | **格式编辑规格统一进新 capability `format-edit-session`** | 避免在 `reading` 里逐格式复制同一套契约 |

### 5.5 优先级与成本

| 阶段 | 内容 | 相对成本 | 用户价值 | 建议 |
|---|---|---|---|---|
| Phase 0 | 解只读锁 + 新 capability | 小（纯规格） | 前置 | **必做** |
| Phase 1 | Draw.io 编辑 | 中（宿主链路已有，主要是官方资产接入 + 保存） | **高**（用户明确要求） | **先做** |
| Phase 2 | XLSX 受限编辑 | 中高（窄补丁写入 + 撤销栈） | 中高 | 次做 |
| Phase 3 | docx/pptx 只读增强 | 中 | 中 | 可与 Phase 2 并行 |
| — | docx/pptx 编辑 | **极高** | 低（对标不做） | **不做** |

## 六、开放问题与风险

### 需要用户裁决

1. **是否推翻「不做 L5 编辑回写 Office」这条定稿边界**（`docs/design/explorations/format-viewers-and-document-agent-strategy.md` L17、L104）。本文方案等于部分推翻它。
2. **Phase 2 的范围**：接受「只改单元格值 + 保存、不做行列增删、不做公式重算」吗？还是必须一步到位对齐 orca spreadsheet？
3. **docx/pptx 是否确认不做编辑**（改为只读增强）？

### 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 规格冲突 | `reading` spec 84 处只读 + `viewer-stream-open` 在改同一批 requirement | Phase 0 串行于 `viewer-stream-open` 之后或先协调 |
| 包体 / 内存 | 官方 draw.io editor 远大于 viewer；xlsx 编辑引擎同理 | 动态 chunk；**WKWebView 真机实测**（headless 不复现，属仓库「平台差异以真机日志为准」范畴） |
| 保真负债 | xlsx 窄补丁写入、drawio XML 往返 | 每个格式建「往返无损」测试（对照未编辑 part 的字节） |
| 冲突合并 | 外部程序改动 vs 本地未保存编辑 | 首版只做 `base_sha256` 拒收（不做 orca 那套三方 merge） |
| 与 agent 只读边界 | `ai_agent` / `index` / `sources` 都假定 Office 只读 | 编辑只走用户显式动作，agent 链路保持只读 |

## 七、下一步

1. 用户裁决第六节三个问题。
2. 裁决后走 `/opsx-propose` 建 Phase 0 的 change（`format-optin-editing`），把规格边界先落地。
3. Phase 1 单独立 change（`drawio-editing`），带真机包体/内存实测票。