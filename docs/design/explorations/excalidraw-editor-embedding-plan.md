---
title: "Excalidraw 编辑引擎嵌入规划方案（调研稿）"
type: design
status: draft
last_updated: 2026-12-22
source_of_truth: historical
---

# Excalidraw 编辑引擎嵌入规划方案（调研稿）

> 性质：**探索 / 规划稿**，不是已批准规格。默认不参与实现裁定（权威级别第 6 层）。
> 结论若定案，须经 OpenSpec change 闭环后才能进入实现。
> 前置：真机手测暴露的两个只读缺陷——#3036 占位卡遮挡 / #3038 手绘与默认箭头——已修复合并（PR #3047 / #3048）；本稿是「是否进入编辑引擎」的下一层决策。

## 结论摘要（先给结论）

**建议：有条件做。** 嵌入官方 `@excalidraw/excalidraw` 0.18.x（MIT、React 18 兼容）作为 **opt-in 编辑模式**，仅面向独立 `.excalidraw` 文件；保持当前轻量只读查看器为**默认快速预览**；先做 1–2 天 go/no-go spike，再决定是否进入 OpenSpec change。**不是**立刻全面替换只读渲染器。

三点必须说清：

1. **范围冲突需显式决策**：当前产品 / 策略 / 规格均声明「只读」——`openspec/specs/reading/spec.md` 的「excalidraw 只读查看」requirement 写明 `SHALL NOT 编辑、SHALL NOT 存回 excalidraw`（`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §3 亦写「不做交互式画布编辑」「不做 L5 编辑回写 Office」）。给 `.excalidraw` 开编辑模式，等于**修订该只读 requirement**，必须走 OpenSpec change，不能在探索稿层面直接放行。
2. **Office 永不回写不变**：本方案只动 `.excalidraw`。DOCX / XLSX / PPTX / PDF 的「永不回写」边界不受影响。
3. **修正一个前提**：用户提到的「Quiet 和 Orca 里嵌入了 Excalidraw 编辑引擎」并不都是「官方 JS 编辑器跑在 webview 里」。实测：
   - **Quiet** 是**原生 Rust 移植**（GPUI），不是嵌入官方 JS 包；
   - **Orca** 才是嵌入官方 JS 包（`@excalidraw/excalidraw@0.18.1`，隔离 sandboxed-ui 插件帧）；
   - **Obsidian 插件**是**重度定制 fork**，且为 **AGPL-3.0**。

   所以「Quiet 效果比 Orca 好」不是同一架构下的同口径对比——Quiet 的观感优势来自原生移植 + 自绘 UI，代价是自持一套大型原生代码。

---

## 一、三家实现的事实（含数据）

| 维度 | Orca（本机 1.4.316） | Quiet（quiet.md.app 0.2.1） | Obsidian Excalidraw 插件（本机 v2.26.3 / Obsidian 1.15.1） |
| --- | --- | --- | --- |
| 插件 / 组件 | `orca-excalidraw` v2.6.0 | 内置 board 功能 | `obsidian-excalidraw-plugin` |
| 许可证 | MIT | MIT | **AGPL-3.0**（GitHub API 核实；8002 stars，pushed 2026-12-19） |
| 技术路线 | 嵌入官方 `@excalidraw/excalidraw@0.18.1`，跑在隔离 sandboxed-ui 插件帧 | **原生 Rust 移植**（GPUI）；THIRD_PARTY 记 Excalidraw `3a317b5`（0.18.0）为「element model / geometry / editing algorithms / undo / clipboard / file formats / tools / UI logic」的 Rust 移植 | 重度定制 fork，与 Obsidian API 耦合 |
| 支持格式 | `.excalidraw` / `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png` | 作为文档块：内联静态缩略图 + 全屏编辑 | 丰富（含 markdown 嵌入 / 链接） |
| 体积 | editor 目录 **8.9 MB**，fonts **408 KB**（跳过 Xiaolai 12 MB 与 Liberation），build 896 KB | app bundle **48 MB**（quiet 11 MB + quiet_md 37 MB）；board ~26k 行 Rust | `main.js` **5,104,495 B** + `styles.css` **222,794 B** + lang |
| 字体 | 本地 `EXCALIDRAW_ASSET_PATH` | Xiaolai 不进 app，首次 CJK 使用时从 `download.quiet.md` 按需下载（14 MB zlib / 21 MB 解压） | CJK 字体按需下载 |
| 构建期改造 | 去 CDN 字体回退；eval-free 字体子集器重写（CSP）；pica `data:` worker → `blob:`；替换 `browser-fs-access` 为主机文件 API | 无需（原生） | 无（依赖 Obsidian 运行时） |
| 保存 / 主题 | 宿主驱动保存 / 同步；主题跟随宿主 | 宿主驱动 | 依赖 Obsidian |
| 动态代码执行 | 无（插件沙箱内） | 无 | **有**：Script Engine / ExcalidrawAutomate（可执行代码）；OCR / AI 为 opt-in 外部服务 |

补充事实（来自 `docs/delivery/format-viewers-dependency-audit.md` §2.6）：

- 官方包 `@excalidraw/excalidraw` 0.18.1：`dist.unpackedSize` **46.8 MB**（1029 文件）、`dist.size` 31.2 MB、**31 个直接依赖 + 302 个 lockfile 条目**（含 jotai / radix-ui / pica / perfect-freehand / mermaid-to-excalidraw / katex / cytoscape 等）。
- 234 个 woff2 字体共 **13.1 MB**（其中 Xiaolai **12 MB / 209 文件**）。
- 该审计 §2.6 的结论是**不采纳**，理由：渲染路径默认依赖远程字体 CDN（`ASSETS_FALLBACK_URL = https://esm.sh/...`；未设 `window.EXCALIDRAW_ASSET_PATH` 时 `fetchFont()` 走远程 `fetch`），且包体 / 传递依赖 / 本地字体负担超出 WKWebView 可接受范围。
- 此前 spike（仅 `import { exportToSvg }`）实测 Vite 产物 **7,761,290 B 原始 / 2,572,234 B gzip**（140 文件），已含 mermaid / katex / cytoscape 等无关重依赖。

**标月现状（本 worktree 实测）**：

| 项 | 事实 |
| --- | --- |
| 技术栈 | Tauri 2 + React 18.3.1 + TS / Vite |
| 只读查看器 | `src-tauri/src/excalidraw_viewer.rs`（**1,170 行**，`MAX_DIAGRAM_TEXT_BYTES = 2 MB`）+ `src/components/Content/ExcalidrawViewer.tsx`（**898 行**，React 内联 SVG；已由 #3038 合入 roughjs 4.6.4 手绘渲染） |
| 只读门禁 | `src/stores/index.ts:305` `isReadonlyPreviewKind` 含 `excalidraw`（恒预览、禁止切编辑 / 源码、禁止保存 / 自动保存回写） |
| 路由 | `src/components/Content/ContentArea.tsx:1766` 分流到 `ExcalidrawViewer` |
| 自动保存 | `src/App.tsx:453` / `:642` 对 readonly kind 跳过 save / autosave |
| 落盘能力 | `src-tauri/src/commands/file.rs:444` `save_file`（临时文件 + rename 原子写）已存在 |
| CSP | `src-tauri/tauri.conf.json`：`script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'`（**无** `unsafe-eval`）、`worker-src 'self' blob:`、`font-src 'self' data:`、`connect-src 'self' ipc: http://ipc.localhost` |
| 当前 dist | ~**20 MB**（`pdfium.wasm` 4,633,788 B 等） |

> 注：只读查看器的手绘渲染/默认箭头已由 #3038（PR #3048）合入 `roughjs@^4.6.4` 对齐官方缺省；本规划评估的是编辑引擎，不受只读渲染层实现影响。

**真机观感**：用户反馈 Quiet 效果优于 Orca。结合上表，这**不是**同架构对比——Quiet 是原生移植 + 自绘 UI，Orca 是官方 JS 包嵌入。不能据此直接推出「嵌入官方包 = Quiet 观感」。

---

## 二、是否值得嵌入（价值判断与边界）

### 值得做的理由

- **开放 JSON + 已是既有格式**：`.excalidraw` 是纯 JSON，检测 / 读取路径已存在，增量在「渲染后编辑」而非「新增格式」。
- **高价值本地工作台**：与「学习者 / 写作者 / 产品技术」用户群契合，与 Obsidian / 流程知识人群天然相邻。
- **官方 MIT + React 18 兼容**：peer 为 `^17.0.2 || ^18.2.0 || ^19.0.0`，与本仓 18.3.1 兼容，无 license 障碍。
- **Orca 已证明可行**：本地字体资源 + 隔离渲染帧 + 构建期补丁是已验证路径。
- **动态 import 保住读路径**：编辑引擎走独立 code-split chunk，默认只读预览不加载它。
- **避免自研编辑器**：自绘一套 Excalidraw 兼容编辑器（元素模型 / 几何 / 撤销 / 剪贴板 / 文件格式 / 工具 / UI）成本极高。

### 成本与风险

- **体积**：编辑 chunk 约 9–10 MB 未压缩（不含 Xiaolai）；若打包 Xiaolai CJK 字体再 **+~12 MB**。
- **构建期补丁与上游升级维护**：CDN 字体回退、eval-free 字体子集器、worker、`browser-fs-access` 替换都需跟随上游版本重做；每次升级要回归。
- **文件桥 / 脏状态 / 冲突 / 保存 UX**：只读 viewer 不需要的复杂度全部要补。
- **安全边界变化**：从「静态 SVG 只读」变为「加载交互式应用代码」，攻击面变大（尽管编辑器本身不执行文件内容）。
- **测试面扩大**：含 WKWebView 真机行为（输入 / 剪贴板 / IME / 字体 / CJK 性能）。
- **与只读范围冲突**：需修订 `reading/spec.md` 的只读 requirement。
- **Obsidian 级功能不可得**：嵌入官方引擎**不等于** Obsidian 插件的 markdown 嵌入 / Script Engine / OCR / AI；不要以「追平 Obsidian」为目标。

### 结论

推荐 **Option A（官方引擎 + 只读双轨）**，v1 严格限定范围；**不**采用 Quiet 的 Rust 移植、**不** fork Obsidian 插件、**不**自研完整编辑器。

---

## 三、推荐方案架构（Option A：官方引擎 + 只读双轨）

### 1. 交互与范围

- v1 **仅**独立 `.excalidraw` JSON 文件。
- 默认打开 = **当前只读 viewer**（快速预览，行为不变）。
- viewer 上提供显著「**编辑**」入口，点击后才动态加载编辑引擎。
- 保存 / 取消后切回只读 viewer。
- **不做** Office 回写；**不做** `.excalidraw.md` / 内嵌 board / scripts / AI / 远程图片（后置决策）。
- 保留现有「外部打开」回退入口。

### 2. 前端集成

- 用动态 `import("@excalidraw/excalidraw")` 做 code-split chunk，默认读路径不加载。
- 组件形态：`<Excalidraw initialData={...} theme={...} onChange={...} UIOptions={...} />`。
- **必须加载原始 JSON**（而非诊断后的静态 scene 节点），以保留 `appState` / `files` / `customData` / element `id` / `version`，否则编辑后保存会丢字段。
- 保存用官方 `serializeAsJSON`，不手写序列化。
- 脏状态跟踪接入现有 tab store。
- `isReadonlyPreviewKind("excalidraw")` 必须从「恒只读」改为**按 tab 条件可编辑**（默认仍只读，进入编辑模式后该 tab 可保存 / 自动保存）。
- `ContentArea.tsx`：在 excalidraw 分支增加编辑态切换；`App.tsx`：保存 / 自动保存 / 关闭页签守卫需感知「编辑态」而非仅 `isReadonlyPreviewKind`。
- 主题跟随应用；CSS 作用域隔离（避免污染全局）。
- 保存后更新只读 viewer 缓存（重新解析 / 重新渲染）。
- 默认模式与自动保存策略后置决策（见 §六）。

### 3. 构建与本地资源

- 版本 pin `0.18.x`。
- Vite 插件 / 补丁流水线（参照 Orca）：
  - 本地 `EXCALIDRAW_ASSET_PATH`；
  - 复制 7 个 latin 字体（~408 KB）并设置路径；
  - v1 跳过 Xiaolai / Liberation（系统 CJK 回退；Xiaolai 打包为可选后置）；
  - 去除 CDN 字体回退；
  - eval-free 字体子集器（满足 CSP，无 `unsafe-eval`）；
  - `blob:` worker；
  - 替换 / stub `browser-fs-access`。
- 不发起任何远程请求。
- 实测 chunk 体积（raw / gzip）。
- 依赖审计更新：MIT、sha256、31 个直接依赖入账。

### 4. Tauri / Rust 桥接

拟新增命令（命名待定）：

- `read_excalidraw_editor_source`：读原始 UTF-8 + JSON 校验（`type:"excalidraw"` + `elements` 数组）+ 大小上限；保留原始字节与 `files`。**注意**：当前 viewer 的 2 MB 上限（`MAX_DIAGRAM_TEXT_BYTES`）对编辑可能过小，建议提为 **32 MB / 64 MB**（待决策）。
- `save_excalidraw_document(path, content, base_sha256)`：原子 temp + rename；符号链接 / realpath 与 `.excalidraw` 扩展名守卫；**冲突检测**——磁盘 hash ≠ base 时拒绝覆盖（不静默覆盖）。
- 复用 `save_binary_as_file` 支持可选 PNG / SVG 导出。
- 打开 / 保存对话框走 Tauri，不用 Web FS API。
- 图片文件 dataURL 配额限制。

### 5. 只读安全边界

- 编辑器是交互式应用代码，但**不执行文件内容**。
- 禁止 Obsidian 式 Script Engine / ExcalidrawAutomate / AI / OCR / 远程图片抓取。
- 除 OS 确认外禁止外部导航；不自动远程请求。
- 禁止从文件构造 `eval` / `new Function`。
- CSP 证明 + 路由拦截断言「外部请求 = 0」。
- 依赖审计入账。

### 6. 格式兼容与风险

- 官方 restore / serialize 往返测试用 fixture（`e2e/fixtures/viewers/sample.excalidraw`、真实文件、可能含旧版本）。
- `.excalidraw.md`（Obsidian 压缩 / frontmatter 格式）v1 **不支持**——独立解析器决策后置。
- 未知 / 自定义字段保留测试。
- 压缩 JSON、内嵌文件配额。
- 上游补丁漂移：构建期 pattern 校验，失败即构建失败。
- WKWebView 输入 / 剪贴板 / IME / 字体 / CJK 性能需真机验证。

---

## 四、分阶段计划（暂不实施，仅规划）

### Phase 0 — Go / No-Go spike（1–2 天，丢弃式分支，不进主线）

- 在 Vite / Tauri 安装官方 0.18.1。
- 打补丁：CDN / eval / worker / 本地字体。
- 用 fixture 挂载编辑器。
- 测量：chunk raw / gzip、dist 增量、真机 WKWebView 首次编辑延迟、内存、冷启动是否不变。
- 验证：CSP 违规 = 0、外部请求 = 0。
- 验证：编辑 + 保存 + 往返 + 在官方 Excalidraw 与本 viewer 中重新打开。

**显式通过阈值**：

- 远程请求 = 0；
- CSP 错误 = 0；
- 初始读路径不变；
- bundle 预算 ~**≤9–10 MB** 未压缩编辑 chunk（不含 Xiaolai）；
- 往返通过 fixture；
- 首次编辑延迟目标由实测确定（spike 产出基线后再定阈值）。

失败 → 回退 **Option D**（保持只读 + 外部打开）。

### Phase 1 — MVP OpenSpec change（建议名 `excalidraw-editor`）

- 原始读 / 存 + 冲突检测 + 脏 / 关闭守卫。
- 编辑入口。
- 本地字体 / 补丁。
- 主题。
- e2e（mock 桥）+ 真机 WKWebView 检查清单。
- 依赖审计与文档。
- **仅**独立 `.excalidraw`。
- **显式修订** reading spec 的只读 requirement（只读需改为 opt-in 编辑例外；现有「SHALL NOT 支持交互式编辑」必须经 OpenSpec 修订）。

### Phase 2

- SVG / PNG 导出。
- 图片粘贴 / 配额。
- 自动保存选项。
- 冲突 UX 打磨。
- `.excalidraw.md` / Obsidian 格式需求复核。
- Xiaolai CJK 字体打包决策。
- 升级维护 runbook。

### Phase 3（可选，后置）

- Markdown 内嵌 board。
- Agent 编辑。
- SourceRef 编辑动作。

### 交付物提案

批准后新建 OpenSpec change（proposal / design / spec delta / tasks），用 `/opsx-propose`。**当前不执行任何任务。**

---

## 五、备选方案与否决理由

| 选项 | 描述 | 结论 |
| --- | --- | --- |
| **A** | 官方 `@excalidraw/excalidraw` 0.18.x + 只读双轨 | **推荐**，spike 门禁 |
| **B** | fork Obsidian 插件 | **否决**：AGPL-3.0 与当前项目许可不兼容；Obsidian API 耦合；Script Engine / eval 与零执行 / 离线冲突。仅作功能 / 格式参考 |
| **C** | Quiet 式 Rust 移植（~26k 行 GPUI 原生） | **否决**（现在）：长期维护成本高；不适配 Tauri / React webview。仅作 UX 参考 |
| **D** | 不嵌入，保持只读 viewer + 外部打开 | 成本最低；spike 失败或范围被拒时的**回退** |
| **E** | 基于 roughjs 自研最小编辑器 | **否决**：兼容性 / 功能差，维护量大 |

推荐 **A（spike 门禁）**，**D** 为回退。

---

## 六、待决策问题（给用户）

1. 是否批准把 `.excalidraw` 从「只读查看」改为「可编辑例外」，同时保留 Office 永不回写（需显式范围变更）？
2. v1 是否只做独立 `.excalidraw`；`.excalidraw.md` / SVG / PNG / 嵌入 Markdown / Agent 编辑是否后置？
3. CJK 手写字体：先系统字体回退（+0，Orca 同款）还是打包 Xiaolai（+~12 MB）？
4. 打开默认只读预览（推荐）还是直接编辑？保存策略：手动保存 / Cmd+S（推荐先）还是自动保存？
5. 是否接受为官方库维护构建补丁（CDN / eval / worker / fs-access）与后续升级回归成本？
6. 是否保持离线 / 零远程硬约束（推荐是：禁用远程图片 / OCR / AI / scripts）？

---

## 七、证据与参考（local / URLs）

**本地路径**

- `docs/delivery/format-viewers-dependency-audit.md` §2.6（官方包体积 / 依赖 / CDN 结论）
- `docs/design/explorations/format-viewers-and-document-agent-strategy.md`（五格式策略；「不做交互式画布编辑」「不做 L5 编辑回写 Office」）
- `openspec/specs/reading/spec.md`（「excalidraw 只读查看」requirement）
- `src-tauri/src/excalidraw_viewer.rs`（1,170 行；`MAX_DIAGRAM_TEXT_BYTES = 2 MB`）
- `src/components/Content/ExcalidrawViewer.tsx`（898 行；SVG）
- `src/components/Content/ContentArea.tsx`（excalidraw 路由 ~L1766）
- `src/stores/index.ts`（`isReadonlyPreviewKind` ~L305）
- `src/App.tsx`（autosave 跳过 ~L453 / L642）
- `src-tauri/src/commands/file.rs`（`save_file` 原子写 ~L444）
- `src-tauri/tauri.conf.json`（CSP）
- `docs/research/competitors/quiet-md/media-board.md`（Quiet board ~26k 行 Rust；块内静态缩略图 + 全屏编辑）
- `/Applications/quiet.md.app/Contents/Resources/THIRD_PARTY.md`（Excalidraw `3a317b5` / 0.18.0 Rust 移植；Xiaolai 14 MB zlib）
- Orca 插件：`/Users/mason/Library/Application Support/orca/plugins/stablyai.orca-excalidraw/<hash>/orca-plugin.json`（v2.6.0）、`build/package.json`（`@excalidraw/excalidraw` 0.18.1）、`README.md`、`editor/assets/fonts`（408 KB）
- Obsidian 插件：`/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/.obsidian/plugins/obsidian-excalidraw-plugin/{manifest.json,main.js,styles.css}`

**外部 URL**

- `https://github.com/excalidraw/excalidraw`（MIT）
- `https://github.com/zsviczian/obsidian-excalidraw-plugin`（AGPL-3.0）
- `https://registry.npmjs.org/@excalidraw/excalidraw`（version / license / dist.integrity）
