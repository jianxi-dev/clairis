---
title: "格式查看器第三方渲染依赖审计（change: viewer-document-foundations / task 5.2）"
type: delivery
status: accepted
last_updated: 2026-12-17
source_of_truth: supporting
---

# 格式查看器第三方渲染依赖审计（change: viewer-document-foundations / task 5.2）

- 状态：完成（2026-12-17，worktree `feat/dep-audit`）
- 范围：当前六格式只读 view（docx / xlsx / pptx / xmind / excalidraw / drawio）实际使用的渲染与解析依赖，以及 Rust OOXML / zip 解析 crate
- 方法：从 `package.json` + `package-lock.json`（lockfileVersion 3）与 `src-tauri/Cargo.toml` + `Cargo.lock` 读取**已解析**版本与完整性校验和；license 取各包自身声明（npm `license` 字段 / crate `Cargo.toml` `license`）；sha256 一律引用锁文件值，未自行重算
- 审计对象版本基线：本 worktree `feat/dep-audit`（父提交 `9a07e7e1`）

## 一、结论摘要

六格式 view 的渲染层**没有引入任何第三方文档渲染库**：docx / xlsx / pptx / xmind 由 Rust 侧自写解析（`zip` + `quick-xml`）后把受控节点交给 React 直接渲染；excalidraw / drawio 由 React 内联 `<svg>` 渲染。因此本审计的「渲染依赖」实际上是**解析层**依赖，共 2 个 npm 直依赖（`react` / `react-dom`）+ 8 个 Rust crate（含 2 个传递依赖）。

关键判定：

- **离线渲染达标**：六 view 的渲染路径不发起任何网络请求，也不引用远程字体 / 图片 / 样式。字体走系统字体栈（`--type-font-sans` 定义于 `src/styles/editor.css`），excalidraw / drawio 输出为内联 SVG，无 `<img src="http…">`、无 `@font-face` 远程源。
- **零执行达标**：docx / xlsx / pptx / xmind 只从 zip 按名读取 OOXML 条目文本，不加载 `word/media/*`、`xl/media/*`、`ppt/media/*`，不执行宏 / 脚本（`word/vbaProject.bin`、`xl/vbaProject.bin`、`ppt/vbaProject.bin` 命中即拒绝；excalidraw / drawio 直接读文本（JSON / XML），无包内媒体条目。
- **无远程字体**：`katex` 的 CSS 与字体未进入六 view 的渲染路径（`katex` 仅由 Markdown 预览消费，见 §三 说明）。

## 二、当前依赖清单

### 2.1 渲染 / 解析直接依赖（六 view 共用）

| # | 名称 | 版本 | license | sha256（锁文件完整性） | 运行时资源 |
|---|---|---|---|---|---|
| 1 | `react` | 18.3.1 | MIT | `sha512-wS+hAgJShR0KhEvPJArfuPVN1+Hz1t0Y6n5jLrGQbkb4urgPE/0Rve+1kMB1v/oWgHgm4WIcV+i7F2pTVj+2iQ==` | 无（仅 DOM / 钩子；`DocxViewer` 等六组件共用 `useState` / `useEffect`） |
| 2 | `react-dom` | 18.3.1 | MIT | `sha512-5m4nQKp+rZRb09LNH59GM4BxTh9251/ylbKIbpe7TpGxfJ+9kv6BLkLBXIjjspbgbnIBNqlI23tRnTWT0snUIw==` | 无（客户端渲染目标；Tauri WebView 内执行） |
| 3 | `zip`（Rust） | 2.6.1 | MIT | `1dcb24d0152526ae49b9b96c1dcf71850ca1e0b882e4e28ed898a93c41334744` | 无（仅本地 zip 条目读取；不解压整包到磁盘） |
| 4 | `quick-xml`（Rust） | 0.39.4 | MIT | `cdcc8dd4e2f670d309a5f0e83fe36dfdc05af317008fea29144da1a2ac858e5e` | 无（流式 events 解析 OOXML 文本，纯 CPU） |

### 2.2 平台 / 序列化支撑依赖（Rust，六 view 的宿主与数据形状）

| # | 名称 | 版本 | license | sha256（Cargo.lock checksum） | 运行时资源 |
|---|---|---|---|---|
| 5 | `serde` | 1.0.228 | MIT OR Apache-2.0 | `9a8e94ea7f378bd32cbbd37198a4a91436180c5bb472411e48b5ec2e2124ae9e` | 无（`camelCase` 序列化受控节点结构） |
| 6 | `serde_json` | 1.0.150 | MIT OR Apache-2.0 | `e8014e44b4736ed0538adeecded0fce2a272f22dc9578a7eb6b2d9993c74cfb9` | 无（IPC 载荷） |
| 7 | `tauri` | 2.11.3 | Apache-2.0 OR MIT | `c2616f96cb644bf2c5c456d9de4d5d5100e592d7424c74d8b55c5cb96e359e93` | 无（桌面宿主；`spawn_blocking` 在异步运行时线程内做阻塞 IO） |
| 8 | `tauri-plugin-dialog` | 2.7.1 | Apache-2.0 OR MIT | `65981abb771e74e571a38196c3baa11c459379164791eba0e67abc1a5fac9884` | 无（原生打开 / 保存对话框；六 view 只读，仅测试环境使用） |
| 9 | `tokio`（传递） | 1.52.3 | MIT | `8fc7f01b389ac15039e4dc9531aa973a135d7a4135281b12d7c1bc79fd57fffe` | 无（`spawn_blocking` 运行时；`full` feature） |
| 10 | `tempfile`（传递） | 3.27.0 | MIT OR Apache-2.0 | `32497e9a4c7b38532efcdebeef879707aa9f794296a4f0244f6f69e9bc8574bd` | 无（测试夹具写临时 zip） |

### 2.3 明确**不**计入本审计的依赖（避免误判）

| 名称 | 版本 | 用途判定 | 依据 |
|---|---|---|---|
| `zustand` | 5.0.14 | 页签 / 编辑器状态，非渲染 | `stores/index.ts`；六 view 组件未 import |
| `marked` | 12.0.2 | Markdown 预览，非六 view | `src/renderers/markdown.ts` 链路 |
| `dompurify` | 3.4.11 | Markdown HTML 净化，非六 view | 同上 |
| `katex` | 0.18.4 | Markdown 公式，非六 view | 同上 |
| `lucide-react` | 1.23.0 | 界面图标，非六 view 渲染 | 全局 chrome |
| `@codemirror/*`（7 包） | 见 `package.json` | 编辑器，非六 view | `src/editors/*` |
| `@lezer/highlight` | 1.2.3 | 编辑器语法高亮 | 同上 |
| `@embedpdf/*` | 2.15.0 | PDF 预览，非六 view | `PdfViewer.tsx` |
| `artplayer` | 5.4.0 | 媒体播放，非六 view | `FloatingMediaPlayer.tsx` |
| `pele` | 1.13.0 | 编辑器主题度量，非六 view | `src/editors/decorations/` |
| `reqwest` | 0.12.28 | 仅 `ai_agent.rs` 使用，非六 view | `grep -n reqwest src-tauri/src/*.rs` 命中 `ai_agent.rs:960,973` |

### 2.4 运行时资源核查（离线判定）

| 核查项 | 结果 | 证据 |
|---|---|---|
| 六 view 是否发起网络请求 | 否 | 六组件仅 `invoke` Tauri 命令；excalidraw / drawio 输出内联 `<svg>`，无 `src` / `href` 远程引用（`grep -rn "https\?://" src/components/Content/*Viewer.tsx` 无命中）；Rust 侧六 `*_viewer.rs` 无 `reqwest` / `http` 调用 |
| 是否引用远程字体 / 图片 | 否 | `--type-font-sans` 为系统字体栈（`src/styles/editor.css:137`），无 `@font-face` 远程源；仓库内无 `assets/` 字体目录（`src-tauri/` 下亦无） |
| 是否加载包内媒体 | 否（设计如此，但属运行时读取） | `docx_viewer.rs` 只读 `word/document.xml`；`xlsx_viewer.rs` 只读 workbook / rels / sharedStrings / worksheets；`pptx_viewer.rs` 只读 presentation / rels / slides；`xmind_viewer.rs` 只读 `content.json` / `content.xml`；excalidraw / drawio 不读包内条目（JSON / XML 文本解析，非 zip） |
| 是否执行宏 / 脚本 | 否 | 三个 OOXML 查看器均含 `VBA_PROJECT_ENTRY` 检测并拒绝（`docx_viewer.rs:21`、`xlsx_viewer.rs:31`、`pptx_viewer.rs:32`） |
| 解压落地到磁盘 | 否 | docx / xlsx / pptx / xmind 的 `extract_*` 按 zip 条目名读取到内存，不整包解压；excalidraw / drawio 直接读文本（JSON / XML），无解压步骤 |

## 三、后续依赖审计规（本 change 立，长期有效）

### 3.1 审计触发条件

任何**新增或变更**以下依赖时，必须先过本审计，方可合并：

- 六格式只读 view 的渲染 / 解析依赖（当前：`react`、`react-dom`、`zip`、`quick-xml`，及 §2.2 的宿主 / 序列化 crate）；
- 拟新增的 viewer 渲染库：**docx-preview**（WOPD 预览）、**drawio 官方 viewer**、**Excalidraw 官方渲染 / 导出**；
- 拟替换现有解析路径的等价库（如以 `quick-xml` 换掉自写解析）。

### 3.2 审计四栏要求

对每个新增 / 变更依赖，交付物须给出：

| 栏 | 内容 |
|---|---|
| license | 上游 SPDX 原文（如 `Apache-2.0`、`MIT`、`MIT OR Apache-2.0` 按上游原文，不改写） |
| version | 已解析版本（以锁文件为准） |
| sha256 | 锁文件完整性值（npm `packages["node_modules/<name>"].integrity` / Cargo.lock `checksum`）；若锁文件缺失该条目，须先补锁再审 |
| runtime resources | 该依赖在**六 view 渲染路径**实际读取或加载的资源：无 / 字体（本地或系统栈）/ 远程 URL / 包内条目；逐项写明，不得留空 |

### 3.3 判定门（不满足即阻塞合并）

1. **license**：须为 OSI 认可许可，且与本项目 `Apache-2.0` 兼容（`MIT` / `Apache-2.0` / `BSD` 系 / `ISC` 可接受；`GPL` 系须单独评审）。**`ee/` 等单独授权子路径须在审计中单列**，不得用 `Apache-2.0` 一刀切。
2. **version**：不得引入 `0.x` 未定型版本或已知有破坏性变更的大版本跳跃；锁文件须能解析出该版本。
3. **sha256**：锁文件必须存在该条目；缺失即视为未锁定，退回补锁。
4. **runtime resources**：**离线渲染不得依赖远程资源**——新增依赖若会在六 view 渲染路径引入远程 URL / 远程字体 / CDN 脚本 / 需要联网的运行时，判为**不通过**；仅本地字体栈、内联 SVG、本地包内条目、系统 API 可接受。

### 3.4 已确认的基线（免重复审计）

`react` / `react-dom` / `zip` / `quick-xml` / `serde` / `serde_json` / `tauri` / `tauri-plugin-dialog` / `tokio` / `tempfile` 已按本规审计通过（§2），后续变更仅审**增量**。

## 四、复现与核验命令

```bash
# 版本与 sha256（npm 侧两个包）
node -e 'const l=require("./package-lock.json"); for (const n of ["react","react-dom"]) console.log(n, l.packages["node_modules/"+n].version, l.packages["node_modules/"+n].integrity)'

# 版本与 checksum（Rust 侧全部条目）
grep -A3 '^name = "\(zip\|quick-xml\|serde\|serde_json\|tauri\|tauri-plugin-dialog\|tokio\|tempfile\)"$' src-tauri/Cargo.lock

# license（npm）
node -e 'console.log(require("./node_modules/react/package.json").license)'

# license（crate，取本地已解压源码的 Cargo.toml）
grep -m1 '^license' ~/.cargo/registry/src/*/zip-2.6.1/Cargo.toml
```

## 五、范围与例外

- 本审计为**文档交付物**，不改动任何代码或依赖（`no-ui-impact`）。
- 本文件为审计账，不进入 `openspec/specs/` 主规格；spec 中「只读 view 内容安全边界」三条 Requirement 已覆盖宏检测 / 远程资源阻断 / 样式隔离，无需变更。
- 判定基线版本：`feat/dep-audit`（本 worktree）；合并入 main 后由后续 change 复核增量。
