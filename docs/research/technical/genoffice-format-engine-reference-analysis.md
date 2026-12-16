---
title: "GenOffice 格式引擎参考价值分析（Word/Excel/PPT）"
type: research
source_of_truth: supporting
status: draft
last_updated: 2026-12-17
---

# GenOffice 格式引擎参考价值分析（Word/Excel/PPT）

> 对照对象：GenOffice（`genspark-ai/genoffice`），本地源码快照 `/Users/mason/Downloads/genoffice-main`。
> 参考策略：本仓 [格式查看器与文档 Agent 策略](../../design/explorations/format-viewers-and-document-agent-strategy.md)。
> 目的：评估 GenOffice 对 Biaoyue 的 Word/DOCX、Excel/XLSX、PowerPoint/PPTX 格式引擎，以及未来生成/转换能力的参考价值。
> 效力：第 6 层 research（supporting），**不参与实现裁定**；行为真相源在 `openspec/specs/` 与 change。本文只给证据与建议，不替代 ADR。

## 一、结论摘要

GenOffice 对 Biaoyue 有**很高的参考价值**，但**不应整栈照搬**。两者形态根本不同：

- **GenOffice**：Electron 7 个应用（Docs / Sheets / Slides / PDF / Markdown / HTML / Shell）+ React + TypeScript 引擎包 + 一个 Rust XLSX sidecar。定位是「可编辑的 AI Office 套件」，读写真实 `.docx/.xlsx/.pptx`。
- **Biaoyue**：Tauri 2 + WKWebView + Rust。Office 格式当前范围是**只读查看 + 结构化问答**，不做编辑、不做宏执行。

**对当前只读计划的参考价值排序：XLSX ≥ PPTX > DOCX。**

- **XLSX**：流式分块 + 有界稀疏视口的工程契约可直接映射到我们的 Rust XLSX 模型 + 虚拟网格，收益最大、迁移成本最低。
- **PPTX**：纯数据 RenderTree / 场景树分层、文本排版与字体度量、显式占位符契约值得借鉴；但渲染层强依赖 `pptx-engine` 类型与 Node 环境，需先做 spike。
- **DOCX**：块锚点 + 原始 XML 身份模型对权威引用结构有价值；Tiptap 编辑器与完整 Word 排版不应引入只读链路。

**若「构建」指生成/转换**：`html2docx`（HTML→DOCX）、`pptx-ops` + 空白/内置版式 + 几何/视觉 QC、`xlsx-gateway` 操作日志 + Rust 重算属于**未来研究**，不进入只读这一波。

**明确不抄**：Electron 外壳与 IPC、Tiptap Docs 编辑器、Univer Sheets、Konva Slides 编辑器。**保留 Biaoyue 既有边界**：零执行（zero-exec）、宏拒绝、沙箱、显式占位符、DocumentService。

**许可证注意**：核心 Apache-2.0，但 `ee/` 是独立企业许可，GenOffice / Genspark 商标不在授权范围内；复用代码/夹具/依赖前需做 vendor、字体、Unicode、NOTICE 审计。

## 二、仓库定位与整体架构事实

- **形态**：Electron 应用 + 引擎包。`CONTRIBUTING.md` 声称 `packages/*` 是「pure TypeScript engine and shared packages（no Electron dependency）」，但部分子路径含 Node API，且应用有明确的 main / renderer 边界。不能把「纯 TS」等同于「无 Node 依赖」。
- **Rust sidecar**：`apps/sheets/native/xlsx-engine`，Cargo 依赖 `calamine`、`ironcalc`、`quick-xml`、`roxmltree`、`zip`。
- **核心数据原则（贯穿三格式）**：
  - **原始文件即真相源**，只做窄补丁（narrow patches）；未触碰内容保持字节级保留。
  - **DOCX**：脏块（dirty blocks）+ 原始 XML 拼接（splice）+ 其他 ZIP 条目原样复制。
  - **PPTX**：元素级扫描 + 拼接未改动的原始子串。
  - **XLSX**：写时复制（copy-on-write）网关 + Rust sidecar。
- **测试规模（文件数，非断言数）**：

  | 包 / 应用 | 测试文件数 |
  | --- | --- |
  | `packages/docx-engine` | 166 |
  | `packages/pptx-engine` | 114 |
  | `packages/pptx-render` | 24 |
  | `packages/xlsx-gateway` | 27 |
  | `apps/docs` | 333 |
  | `apps/slides` | 126 |

- **源码行数量级（TS/TSX，src 内近似）**：

  | 包 | 约行数 |
  | --- | --- |
  | `packages/docx-engine/src` | 3.09 万 |
  | `packages/xlsx-gateway/src` | 2.22 万 |
  | `packages/pptx-engine/src` | 2.5 万 |
  | `packages/pptx-render/src` | 1.09 万 |
  | `packages/pptx-ops/src` | 5.1 千 |

  > 上述行数为 `wc -l` 近似，用于判断工程体量，不代表精确规模。

## 三、DOCX（Word）

- **扫描层**：`packages/docx-engine/src/scan.ts` 的 `scanBody` 扫描 `word/document.xml` 的**顶层元素区间**，不重新序列化整段 XML；`parse.ts` 建立带 `docxIndex` + `originalXml` 的块树；`patch.ts` 的 `saveDocx` 拼接脏块、逐字节复制未改动块、原样复制其他 ZIP 条目，无改动时返回原始字节。
- **应用层**：`apps/docs` 用 Tiptap 编辑器 + 自定义分页 / 行度量 / 页眉页脚 / 批注 / 修订等；**引擎本身不是现成的视觉渲染器**；`apps/docs` 有 333 个测试文件。
- **对 Biaoyue 的参考**：
  - 用**块锚点 / 原始 XML 身份**作为权威引用结构（引用可定位、可回溯到原文件）。
  - 强化 docx-preview 的 DOM 对齐 spike；若对齐失败，可借鉴 `scanBody` / 块模型概念，或退化为结构化提取。
  - **不要**为只读引入 Tiptap / 完整 Word 编辑器。
  - `html2docx` 是未来 HTML→DOCX 的高价值参考：真实浏览器测量 + 意图 IR（标题/段落/列表/表格/卡片/KPI/表单字段/页面背景）→ 经 `docx` 库产出原生 OOXML；仅对无法映射的视觉做截图回退，**不走 PDF 中间层**；驱动为 `BrowserDriver`（Electron `webContents` / CLI 与测试用 Playwright）。
- **注意**：存在 Node-only 子路径（如 `zip-splice.ts`）；vendored `emf-converter` 有独立 LICENSE。复用须保持 Biaoyue 的安全只读边界。

## 四、XLSX（Excel）

- **网关**：`packages/xlsx-gateway` 约 2.22 万行、27 个测试，使用 Node `fs/crypto/path`；是工作簿快照 / 变更计划的编辑网关，覆盖单元格、样式、结构、条件格式、数据校验、表格、定义名称、批注、图表、图片、超链接、透视表、保护、页面设置；写时复制保存，**失败即关闭（fail-closed）**。**对浏览器 / WKWebView 不友好**。
- **Rust sidecar**：`apps/sheets/native/xlsx-engine` 负责 ZIP 安全、关系、主题 / 索引色、`styles.xml`、数字格式、共享字符串、流式工作表分块、视觉 / 图表元数据、公式重算。
  - 流式参数：约 **256 行分块**（`CHUNK_ROW_COUNT = 256`）；`MAX_RANGE_CELLS = 100_000`；`RANGE_WAIT = 750ms`。
  - sidecar 避免在 JS 侧构造整份工作簿快照；渲染器（Univer 0.25.1）只加载可见区间 + 缓冲，并释放旧区间。
  - 外部流式工作簿当前**只读**。
- **兼容性契约**：`apps/sheets/docs/compatibility.md` 给出 V1 目标 / 保留但不执行 / 不支持 / 发布证据契约；细节含数字格式、字体、填充、边框、对齐、RGB / 索引 / 主题 + tint、富文本、合并、冻结、隐藏行列、自定义行高列宽、标签色、条件格式 / 数据条、图表缓存、内嵌图片等；不安全即 fail-closed。
- **对 Biaoyue 的参考**：
  - 采用**分块流式 + 有界稀疏视口契约**（行分块、区间单元格上限、区间超时、旧区间释放、后台可取消解析），落到我们的 Rust XLSX 模型 + 虚拟网格。
  - 用 GenOffice 兼容性矩阵补全我们的样式 / 主题 / 数字格式 / 边界清单。
  - 采用 fail-closed / 占位符与性能契约。
  - **不要**为只读引入 Univer + `xlsx-gateway`（重编辑器运行时 + 大量应用补丁；且网关 Node-only）。我们的自定义轻量虚拟网格更合适。
  - 未来编辑 / AI 公式 / 表格计算可研究其操作日志、引用位移、IronCalc 重算与往返测试。

## 五、PPTX（PowerPoint）

- **引擎**：`packages/pptx-engine` 约 2.5 万行、114 个测试；`scanSlide` 扫描 `<p:spTree>` 顶层形状区间并拼接未改动的原始子串；解析主题 / 母版 / 版式 / 占位符 / 形状 / 文本 / 表格 / 图表 / 组合 / SmartArt 回退 / 动画 / 字体。
- **渲染**：`packages/pptx-render` 约 1.09 万行、24 个测试；把 Slide 模型转为**纯数据 RenderTree**：EMU→px 坐标、填充 / 描边 / 阴影 / 发光 / 反射 / 渐变 / 图案、字体度量（opentype.js 精确 + 启发式回退）、文本排版（换行、CJK 逐字断行、段落间距、垂直对齐、二分法 autofit 收缩、Bidi、制表位）、预设几何、连接线、表格、图表数据、部分 3D / WordArt；不支持的元素变为**显式占位符 chip / 诊断**。
- **应用层**：Slides 有薄 Konva 适配（`apps/slides/src/renderer/konva-adapter.ts`）与 126 个测试；主进程解析引擎（含部分 Node 依赖），向渲染进程发送纯数据 `RenderSlide`（`apps/slides/src/shared/ipc.ts`）。`pptx-ops`（约 5.1 千行）有操作注册表 / 引导式报错 / AI 提示；Slides 有受控版式脚本解释器与几何 / 视觉 QC 提示。
- **对 Biaoyue 的参考**：
  - **强烈考虑**在 Rust 解析器与前端绝对定位渲染器之间加一层**纯数据 RenderTree / 场景树**。
  - 借鉴文本排版 / 字体度量 / 占位符继承 / autofit / 垂直对齐，以及显式占位符 + 支持矩阵。
  - 几何可脱离 canvas 做单元测试。
  - **直接复用 `pptx-render` 有风险**：依赖 `pptx-engine` 类型；引擎含 Node 依赖与 Electron main 边界；Tauri / WKWebView 无 Node。**优先移植类型设计与算法**，先做独立 spike 再决定。
  - 保持 L2 子集与「不承诺像素级一致」的诚实边界；WKWebView 字体度量需真机验证。
  - 未来 AI PPT 生成可研究空白 / 内置版式 + `pptx-ops` + 受控版式脚本 + QC，但**不执行任意 JS**，保持沙箱化 / 声明式操作。

## 六、未来生成 / 转换能力

| 能力 | GenOffice 参考 | 落地障碍 / 建议 |
| --- | --- | --- |
| HTML→DOCX | `html2docx` + `docx` 库 | 驱动需适配 Tauri / WKWebView 或无头浏览器；许可证审计；列为未来 change |
| PDF→Word/Excel/PPT | `pdf2docx`：PDFium 字符提取 + 几何版面分析 → docx-engine 重建 | 未来单独立项 |
| PPTX 生成 / AI 编辑 | `pptx-engine` 空白 / 版式 + `pptx-ops` + QC | 体量大；保持声明式操作 |
| XLSX 创建 / 公式 | `xlsx-gateway` 内存工作簿 / DSL + 操作日志 + IronCalc 重算 | 面向未来编辑器 |
| 原始文件保真架构 | 三格式共通的「原始即真相源 + 窄补丁 + 字节保留」 | **值得作为原则采纳** |

## 七、跨格式：值得采纳 / 不值得照搬

**值得采纳：**

- 解析 / 渲染 / 编辑器三层分离。
- 原始文件即真相源 + 窄补丁 + 字节保留。
- 流式 / 稀疏 / 有界数据。
- 兼容性矩阵 + 显式占位符 + fail-closed。
- ZIP / 路径 / 大小 / 媒体安全 + 原子写。
- 真实 OOXML 特性回归夹具。

**不值得照搬：**

- Electron 7 应用外壳与 IPC。
- Tiptap Docs 编辑器 / 分页。
- Univer Sheets 与应用补丁。
- Konva Slides 编辑器。
- Node-only `xlsx-gateway`，或未改造的 Node 依赖 `pptx-engine` 直接进入渲染进程。
- 更宽的编辑 / 宏范围。
- GenOffice / Genspark 品牌、logo、icons。
- `ee/` 企业代码。

## 八、对 Biaoyue 的落地建议（映射策略文档）

- **XLSX**（策略：`data-sources-local-index` / `format-fidelity-a`）：流式硬约束 + 样式矩阵补全 + 保持 Rust 只读 + 自定义虚拟网格。
- **PPTX**（策略：`format-fidelity-b`）：加 RenderTree 层 + 参考 `coords / fill / text-layout / metrics` API + 真机度量 + 保持子集 / 占位符。
- **DOCX**（策略：`format-fidelity-a`）：权威解析层块模型（`scanBody` / `docxIndex` 思路）+ DOM 对齐 spike + 可选解析器研究 + 不引入 Tiptap。
- **未来生成**：单独立项的设计 change。

## 九、许可证 / 合规

- 根许可：**Apache-2.0**（`LICENSE`）。
- `ee/`：**独立企业许可**（GenOffice Enterprise License，Mainfunc, Inc.），不适用于 Apache-2.0，仅限开发 / 测试用途，生产或分发需企业协议。
- README 商标声明：Mainfunc, Inc.；Apache §6 不授予品牌使用。
- vendored 组件：`packages/pptx-engine/src/vendor/mtx`、`packages/docx-engine/src/vendor/emf-converter` 各有许可；字体 / Unicode 与 npm 依赖各有许可。
- `jszip` 为双许可 `MIT OR GPL-3.0-or-later`。
- **复用任何代码 / 夹具 / 依赖前**：审计 NOTICE、版本、sha256。**本文不复制任何 GenOffice 源码。**

## 十、方法与局限

- **方法**：对本地快照做静态阅读；读 README / CLAUDE / CONTRIBUTING / package manifests、Sheets 架构与兼容性文档、`html2docx` 文档、关键 src 导出。
- **未做**：未运行测试 / 构建 / 基准；未验证 Tauri / WKWebView 复用可行性。
- **行数 / 测试数**为文件 / 行数估计，非精确统计。
- **上游可能变化**：采纳前固定 commit / tag。

## 十一、关键路径索引

**GenOffice 侧：**

- `packages/docx-engine/src/scan.ts`、`parse.ts`、`patch.ts`、`zip-splice.ts`
- `packages/xlsx-gateway/src/gateway/xlsx-gateway.ts`
- `apps/sheets/native/xlsx-engine/src/lib.rs`、`worksheet.rs`、`types.rs`
- `apps/sheets/docs/compatibility.md`、`architecture.md`
- `packages/pptx-engine/src/`（`scanSlide`）、`packages/pptx-render/src/`
- `apps/slides/src/renderer/konva-adapter.ts`、`apps/slides/src/shared/ipc.ts`
- `packages/pptx-ops/src/`、`packages/html2docx/src/driver.ts`、`convert.ts`
- `LICENSE`、`LICENSE-UNICODE.txt`、`NOTICE`、`ee/LICENSE`

**Biaoyue 侧：**

- 策略：`docs/design/explorations/format-viewers-and-document-agent-strategy.md`
- 规格真相源：`openspec/specs/`
