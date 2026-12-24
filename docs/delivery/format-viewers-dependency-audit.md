---
title: "格式查看器第三方渲染依赖审计（change: viewer-document-foundations / task 5.2）"
type: delivery
status: accepted
last_updated: 2026-12-17
source_of_truth: supporting
---

# 格式查看器第三方渲染依赖审计（change: viewer-document-foundations / task 5.2）

- 状态：完成（2026-12-17，worktree `feat/dep-audit`；2026-12-17 增补 §2.5：`docx-preview` 与 drawio `viewer.min.js` 审计，worktree `feat/fidelity-a-1-1-dep-audit`）
- 范围：当前六格式只读 view（docx / xlsx / pptx / xmind / excalidraw / drawio）实际使用的渲染与解析依赖，以及 Rust OOXML / zip 解析 crate；§2.5 增补 `format-fidelity-a` 拟引入的两个渲染库（`docx-preview`、drawio `viewer.min.js`）
- 方法：从 `package.json` + `package-lock.json`（lockfileVersion 3）与 `src-tauri/Cargo.toml` + `Cargo.lock` 读取**已解析**版本与完整性校验和；license 取各包自身声明（npm `license` 字段 / crate `Cargo.toml` `license`）；sha256 一律引用锁文件值，未自行重算。§2.5 的两个拟引入依赖尚未进 lockfile，故取 npm registry `dist.integrity`（docx-preview / jszip）与实际文件 sha256（drawio viewer.min.js），并下载 tarball 独立复算
- 审计对象版本基线：§2.1–2.4 基线为本 worktree `feat/dep-audit`（父提交 `9a07e7e1`）；§2.5 基线为 `feat/fidelity-a-1-1-dep-audit`（基于 `origin/main` `48988a18`）

## 一、结论摘要

六格式 view 的渲染层**没有引入任何第三方文档渲染库**：docx / xlsx / pptx / xmind 由 Rust 侧自写解析（`zip` + `quick-xml`）后把受控节点交给 React 直接渲染；excalidraw / drawio 由 React 内联 `<svg>` 渲染。因此本审计的「渲染依赖」实际上是**解析层**依赖，共 2 个 npm 直依赖（`react` / `react-dom`）+ 8 个 Rust crate（含 2 个传递依赖）。

关键判定：

- **离线渲染达标**：六 view 的渲染路径不发起任何网络请求，也不引用远程字体 / 图片 / 样式。字体走系统字体栈（`--type-font-sans` 定义于 `src/styles/editor.css`），excalidraw / drawio 输出为内联 SVG，无 `<img src="http…">`、无 `@font-face` 远程源。
- **零执行达标**：docx / xlsx / pptx / xmind 只从 zip 按名读取 OOXML 条目文本，不加载 `word/media/*`、`xl/media/*`、`ppt/media/*`，不执行宏 / 脚本（`word/vbaProject.bin`、`xl/vbaProject.bin`、`ppt/vbaProject.bin` 命中即拒绝；excalidraw / drawio 直接读文本（JSON / XML），无包内媒体条目。
- **无远程字体**：`katex` 的 CSS 与字体未进入六 view 的渲染路径（`katex` 仅由 Markdown 预览消费，见 §三 说明）。
- **新增渲染库已审计通过**：`format-fidelity-a` 拟引入的 `docx-preview` 0.4.1（Apache-2.0）与 drawio `viewer.min.js` v32.8.8（Apache-2.0）已按 §3.3 四道判定门审计**通过**，详见 §2.5；2.3 / 4.2 渲染票须在实装版本与审计行一致、且 4.2 落实 §2.5 前提 3（sandbox iframe CSP + 本地路径覆盖 + 内容净化）的前提下方可合并。

## 二、当前依赖清单

### 2.1 渲染 / 解析直接依赖（六 view 共用）

| #   | 名称                | 版本   | license | sha256（锁文件完整性）                                                                            | 运行时资源                                                              |
| --- | ------------------- | ------ | ------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | `react`             | 18.3.1 | MIT     | `sha512-wS+hAgJShR0KhEvPJArfuPVN1+Hz1t0Y6n5jLrGQbkb4urgPE/0Rve+1kMB1v/oWgHgm4WIcV+i7F2pTVj+2iQ==` | 无（仅 DOM / 钩子；`DocxViewer` 等六组件共用 `useState` / `useEffect`） |
| 2   | `react-dom`         | 18.3.1 | MIT     | `sha512-5m4nQKp+rZRb09LNH59GM4BxTh9251/ylbKIbpe7TpGxfJ+9kv6BLkLBXIjjspbgbnIBNqlI23tRnTWT0snUIw==` | 无（客户端渲染目标；Tauri WebView 内执行）                              |
| 3   | `zip`（Rust）       | 2.6.1  | MIT     | `1dcb24d0152526ae49b9b96c1dcf71850ca1e0b882e4e28ed898a93c41334744`                                | 无（仅本地 zip 条目读取；不解压整包到磁盘）                             |
| 4   | `quick-xml`（Rust） | 0.39.4 | MIT     | `cdcc8dd4e2f670d309a5f0e83fe36dfdc05af317008fea29144da1a2ac858e5e`                                | 无（流式 events 解析 OOXML 文本，纯 CPU）                               |

### 2.2 平台 / 序列化支撑依赖（Rust，六 view 的宿主与数据形状）

| # | 名称 | 版本 | license | sha256（Cargo.lock checksum） | 运行时资源 |
|---|---|---|---|---|
| 5 | `serde` | 1.0.228 | MIT OR Apache-2.0 | `9a8e94ea7f378bd32cbbd37198a4a91436180c5bb472411e48b5ec2e2124ae9e` | 无（`camelCase` 序列化受控节点结构） |
| 6 | `serde_json` | 1.0.150 | MIT OR Apache-2.0 | `e8014e44b4736ed0538adeecded0fce2a272f22dc9578a7eb6b2d9993c74cfb9` | 无（IPC 载荷） |
| 7 | `tauri` | 2.11.3 | Apache-2.0 OR MIT | `c2616f96cb644bf2c5c456d9de4d5d5100e592d7424c74d8b55c5cb96e359e93` | 无（桌面宿主；`spawn_blocking` 在异步运行时线程内做阻塞 IO） |
| 8 | `tauri-plugin-dialog` | 2.7.1 | Apache-2.0 OR MIT | `65981abb771e74e571a38196c3baa11c459379164791eba0e67abc1a5fac9884` | 无（原生打开 / 保存对话框；六 view 只读，仅测试环境使用） |
| 9 | `tokio`（传递） | 1.52.3 | MIT | `8fc7f01b389ac15039e4dc9531aa973a135d7a4135281b12d7c1bc79fd57fffe` | 无（`spawn_blocking` 运行时；`full` feature） |
| 10 | `tempfile`（传递） | 3.27.0 | MIT OR Apache-2.0 | `32497e9a4c7b38532efcdebeef879707aa9f794296a4f0244f6f69e9bc8574bd` | 无（测试夹具写临时 zip） |
| 10b | `flate2`（传递→直接，format-fidelity-a 4.1） | 1.1.9 | MIT OR Apache-2.0 | `843fba2746e448b37e26a819579957415c8cef339bf08564fe8b7ddbd959573c` | 无（raw deflate 解码压缩 drawio diagram；版本/license/checksum 与 Cargo.lock 既有传递依赖条目完全一致，未引入新版本；仅离线解压内存数据，无网络/无进程执行） |
| 11 | `docx-preview` | 0.4.1 | Apache-2.0 | `sha512-Dv4g+LeE0swHpPvNC0lAT0YsR5Zq5pAxw7d3vHQ8EChBLgIrqqe9VPL5nVt2HBJap8bEZbXUI0TJob7kBeNU9w==` | 无远程资源（图片 / 字体 / 编号项目符号均经 `URL.createObjectURL` 转本地 blob URL；dist 内 `fetch(` / `XMLHttpRequest` / `new Image` / `createElement("link")` 0 命中）；运行期读取包内条目 `word/media/*`、`word/fonts/*`、`word/numbering.xml`（本地 zip，非网络） |
| 12 | `jszip`（`docx-preview` 传递依赖） | 3.10.2 | `(MIT OR GPL-3.0-or-later)` | `sha512-3l+rb15IOWtUhU0H5MFqES/T6Kh7abYwjosBey/vD6hDt8zoEffkSC5Ws5SGtgVw3gBx2NEbhTeSW1+kWkpyTQ==` | 无（纯本地 zip 解析；GPL 路径按 §16.3 不复制，仅取 MIT 分支） |
| 13 | drawio `viewer.min.js` | v32.8.8 | Apache-2.0 | `d3d91149a1da902846e294f1ef69fa3f488c39913c06a4858a3152d3c4046c05` | 单文件自包含（3,864,533 字节）；默认启动不自动请求（`window.mxLoadResources` / `window.mxLoadStylesheets` 默认 `!1`；`GraphViewer.initCss` 仅注入内联 CSS；`mxResources.get` 943 处经 wrapper 缺资源回落 key）；含内容 / 配置触发的条件型远程路径：未知 `style` 拉 `STYLE_PATH/<style>.xml`（默认基址 `https://viewer.diagrams.net`）、`extFonts` 可注入远程字体、图表内远程图片、`GraphViewer.getUrl` 仅在配置 `url` 时发 GET、`de`/`se` 语言拉 `RESOURCE_BASE/<lang>.txt`——4.2 须 sandbox iframe CSP 禁远程请求 + 本地路径覆盖 + 净化 `extFonts` / 远程图片（见 §2.5 前提 3） |

### 2.3 明确**不**计入本审计的依赖（避免误判）

| 名称                    | 版本              | 用途判定                         | 依据                                                            |
| ----------------------- | ----------------- | -------------------------------- | --------------------------------------------------------------- |
| `zustand`               | 5.0.14            | 页签 / 编辑器状态，非渲染        | `stores/index.ts`；六 view 组件未 import                        |
| `marked`                | 12.0.2            | Markdown 预览，非六 view         | `src/renderers/markdown.ts` 链路                                |
| `dompurify`             | 3.4.11            | Markdown HTML 净化，非六 view    | 同上                                                            |
| `katex`                 | 0.18.4            | Markdown 公式，非六 view         | 同上                                                            |
| `lucide-react`          | 1.23.0            | 界面图标，非六 view 渲染         | 全局 chrome                                                     |
| `@codemirror/*`（7 包） | 见 `package.json` | 编辑器，非六 view                | `src/editors/*`                                                 |
| `@lezer/highlight`      | 1.2.3             | 编辑器语法高亮                   | 同上                                                            |
| `@embedpdf/*`           | 2.15.0            | PDF 预览，非六 view              | `PdfViewer.tsx`                                                 |
| `artplayer`             | 5.4.0             | 媒体播放，非六 view              | `FloatingMediaPlayer.tsx`                                       |
| `pele`                  | 1.13.0            | 编辑器主题度量，非六 view        | `src/editors/decorations/`                                      |
| `reqwest`               | 0.12.28           | 仅 `ai_agent.rs` 使用，非六 view | `grep -n reqwest src-tauri/src/*.rs` 命中 `ai_agent.rs:960,973` |

### 2.4 运行时资源核查（离线判定）

| 核查项                   | 结果                           | 证据                                                                                                                                                                                                                                                                                      |
| ------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 六 view 是否发起网络请求 | 否                             | 六组件仅 `invoke` Tauri 命令；excalidraw / drawio 输出内联 `<svg>`，无 `src` / `href` 远程引用（`grep -rn "https\?://" src/components/Content/*Viewer.tsx` 无命中）；Rust 侧六 `*_viewer.rs` 无 `reqwest` / `http` 调用                                                                   |
| 是否引用远程字体 / 图片  | 否                             | `--type-font-sans` 为系统字体栈（`src/styles/editor.css:137`），无 `@font-face` 远程源；仓库内无 `assets/` 字体目录（`src-tauri/` 下亦无）                                                                                                                                                |
| 是否加载包内媒体         | 否（设计如此，但属运行时读取） | `docx_viewer.rs` 只读 `word/document.xml`；`xlsx_viewer.rs` 只读 workbook / rels / sharedStrings / worksheets；`pptx_viewer.rs` 只读 presentation / rels / slides；`xmind_viewer.rs` 只读 `content.json` / `content.xml`；excalidraw / drawio 不读包内条目（JSON / XML 文本解析，非 zip） |
| 是否执行宏 / 脚本        | 否                             | 三个 OOXML 查看器均含 `VBA_PROJECT_ENTRY` 检测并拒绝（`docx_viewer.rs:21`、`xlsx_viewer.rs:31`、`pptx_viewer.rs:32`）                                                                                                                                                                     |
| 解压落地到磁盘           | 否                             | docx / xlsx / pptx / xmind 的 `extract_*` 按 zip 条目名读取到内存，不整包解压；excalidraw / drawio 直接读文本（JSON / XML），无解压步骤                                                                                                                                                   |

### 2.5 新增渲染依赖审计结论（format-fidelity-a / 1.1）

**结论：通过**（`docx-preview` 0.4.1 + drawio `viewer.min.js` v32.8.8 两项均满足 §3.3 四道判定门；drawio 的离线判定依赖 4.2 的 sandbox iframe CSP 与本地路径覆盖，见前提 3）。

| 依赖                           | license 门                                                                                    | version 门                                                                                                    | sha256 门                                                                                                      | runtime resources 门                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docx-preview` 0.4.1           | 通过：Apache-2.0（OSI 认可，与本项目兼容）                                                    | 通过：`0.4.1` 为当前 latest（`0.x` 属上游既定主版本线，非未定型预发；`dist-tags.latest=0.4.1`，无更高稳定版） | 通过：npm registry `dist.integrity` 存在（`sha512-Dv4g+…NU9w==`），已下载 tarball 独立复算 sha512 base64 一致  | 通过：全部 dist（js/mjs/min）内 `fetch(` / `XMLHttpRequest` / `new Image` / `createElement("link")` 0 命中；图片 / 字体 / 编号项目符号经 `URL.createObjectURL`（`blobToURL`）转本地 blob；仅读本地 zip 包内条目（`loadAltChunk` 也只取包内 part，不发外部请求）                                                                                                                                                                                                                                                           |
| `jszip` 3.10.2（传递）         | 通过（附条件）：`(MIT OR GPL-3.0-or-later)`，取 **MIT 分支**；GPL 路径按 §16.3 不复制、不链接 | 通过：`docx-preview` 声明 `jszip >=3.0.0`，解析为 `3.10.2`（latest）                                          | 通过：npm registry `dist.integrity` 存在（`sha512-3l+rb15…pyTQ==`），已下载 tarball 独立复算一致               | 通过：纯本地 zip 解析（`lib/` 内 `fetch(` / `XMLHttpRequest` 0 命中），无网络 / 无远程资源                                                                                                                                                                                                                                                                                                                                                                                                                                |
| drawio `viewer.min.js` v32.8.8 | 通过：Apache-2.0（`jgraph/drawio` 仓库 `LICENSE` 为 Apache-2.0 原文）                         | 通过：`v32.8.8` 为最新稳定 release（非 prerelease / draft，2026-12-14 发布）                                  | 通过：实际文件 sha256 已算（`d3d91149…46c05`，3,864,533 字节），文件内 `mxClient.VERSION:"32.8.8"` 与 tag 一致 | 通过（附强制约束）：单文件自包含、默认启动不自动请求（`mxLoadResources` / `mxLoadStylesheets` 默认 `!1`，`GraphViewer.initCss` 仅注入内联 CSS）；但文件内含条件型远程路径（未知 `style` → `STYLE_PATH/*.xml`、`extFonts` → 远程字体 `<link>`/`@font-face`、图表内远程图片、`url` 配置 → `GraphViewer.getUrl` GET、`de`/`se` 语言 → `RESOURCE_BASE/*.txt`），**须**由 4.2 的 sandbox iframe CSP（`connect-src 'none'`；`img-src`/`font-src`/`style-src` 仅 `self`/`data:`/`blob:`）+ 本地路径覆盖 + 内容净化阻断，见前提 3 |

**合规补充（§16.3 扩展范围：NOTICE / 字体 / Unicode / 商标）**：

- `docx-preview`：tarball 仅含 `LICENSE` + `dist/` + `README.md` + `package.json`，无 `NOTICE`、无内嵌字体 / Unicode 数据文件、无商标声明；字体来自文档内嵌字体（本地 blob）或系统字体栈。
- `jszip`：`LICENSE.markdown` 明文 dual license（MIT 或 GPLv3），无 `NOTICE`、无字体 / Unicode 数据；仅取 MIT 分支。
- drawio `viewer.min.js`：仓库根无 `NOTICE`（404）；bundle 无可执行固定远程字体 / 内嵌字体二进制度；含 drawio / diagrams.net 文档帮助链接字符串（静态文本，不自动加载）与品牌字样——4.2 容器仅以文件格式名展示，不将上游商标用作产品标识。

**前提说明（合并前置）**：

1. **版本一致**：2.3（DOCX 视觉层）实装 `docx-preview` 版本须为 `0.4.1`；4.2（DRAWIO viewer）实装 `viewer.min.js` 须为 `v32.8.8`（sha256 `d3d91149…46c05` / 3,864,533 字节）。任一版本漂移须**重审**。
2. **传递依赖锁定**：`docx-preview` 的 `jszip` 须在 lockfile 锁定为 `3.10.2`（或至少 `>=3.0.0` 的已解析版本），并保留 `(MIT OR GPL-3.0-or-later)` 的 MIT 分支声明。
3. **离线配置与沙箱（drawio）**：4.2 本地打包 `viewer.min.js` 时：(a) 不得开启 `mxLoadResources` / `mxLoadStylesheets`，不得配置 `url`（否则 `GraphViewer.getUrl` 发 GET）；(b) 脚本无 `#base` 时默认基址为 `https://viewer.diagrams.net`，须覆盖 `window.STYLE_PATH` / `window.RESOURCE_BASE` / `window.DRAWIO_BASE_URL` 等为本地路径，并设 `window.mxLanguage="en"`（`de`/`se` 才触发 `loadLanguageResources`）；(c) sandbox iframe 下发 per-response CSP：`connect-src 'none'`、`img-src`/`font-src`/`style-src` 仅 `self`/`data:`/`blob:`，阻断任何残余远程请求；(d) 净化 / 抑制图表 `mxGraphModel@style` 未知值、`extFonts` 与远程图片 URL。
4. **GPL 不复制**：`jszip` 的 GPL-3.0-or-later 路径不复制、不链接（§16.3）。

**来源（可追溯）**：

- `docx-preview`：npm registry `https://registry.npmjs.org/docx-preview`（`version` / `license` / `dist.integrity` / `dependencies`）；tarball `https://registry.npmjs.org/docx-preview/-/docx-preview-0.4.1.tgz`（sha512 复算一致）；仓库 `https://github.com/VolodymyrBaydalka/docxjs`（`LICENSE` 为 Apache-2.0 原文）。
- `jszip`：npm registry `https://registry.npmjs.org/jszip`（`3.10.2`，`(MIT OR GPL-3.0-or-later)`）；tarball `https://registry.npmjs.org/jszip/-/jszip-3.10.2.tgz`（sha512 复算一致）；仓库 `https://github.com/Stuk/jszip`（`LICENSE.markdown` 载明 dual license：MIT 或 GPLv3）。
- drawio `viewer.min.js`：GitHub release `https://github.com/jgraph/drawio/releases/tag/v32.8.8`（tag `v32.8.8`，annotated tag 指向 commit `2b09b3e228467cb4b74c2318ad364d5542ec76fb`）；文件路径 `src/main/webapp/js/viewer.min.js`（git blob `79b2cd9488e480a61069b8656b18a47518e9b930`，sha256 `d3d91149a1da902846e294f1ef69fa3f488c39913c06a4858a3152d3c4046c05`）；`LICENSE` 取 `https://github.com/jgraph/drawio/blob/v32.8.8/LICENSE`（Apache-2.0）；仓库根无 `NOTICE` 文件（`https://github.com/jgraph/drawio/blob/v32.8.8/NOTICE` 返回 404）。

### 2.6 新增渲染依赖审计结论（format-fidelity-b / 1.1；superseded by excalidraw-editor 2.5，见 §2.7）

> **状态：SUPERSEDED**。本节「不采纳」结论已被 excalidraw-editor change（spec #3161）推翻：
> 用户 2026-12-23 裁定 `.excalidraw` 从只读升级为可编辑（「1和9，那几个格式一次性完成，不用在后置了；其他默认」），
> 官方编辑器按**条件采纳**——构建期补丁 + 本地字体满足离线硬约束后，本节第 4 门命中项全部消除。
> 采纳结论与合规台账见 **§2.7**（excalidraw-editor / 2.5）。本节保留作为判定过程记录，不再作为实施依据；
> 其中「回退自研增强」支持矩阵条目（旋转 / 虚线 / 箭头 / 图片 files 等）已由官方引擎天然覆盖，#2989 自研增强路径终止。

**结论：不采纳**（`@excalidraw/excalidraw` 0.18.1 命中 §3.3 判定门第 4 条 runtime resources：渲染路径默认依赖远程字体 CDN；且包体 / 传递依赖 / 本地字体负担超出 WKWebView 可接受范围）。回退增强自研 SVG（3.1 / #2989 消费）。

| 依赖                            | license 门                                                                                  | version 门                                                                                                                                                                                                     | sha256 门                                                                                                                                                                                                                                                                              | runtime resources 门                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@excalidraw/excalidraw` 0.18.1 | 通过：MIT（OSI 认可，与本项目兼容；npm `license` 字段与 tarball `package.json` 均为 `MIT`） | 通过：`0.18.1` 为 `dist-tags.latest`（上游既定主版本线，非未定型预发；`time.0.18.1 = 2026-04-20`，`time.modified = 2026-12-17`；peer `react`/`react-dom` `^17.0.2 \|\| ^18.2.0 \|\| ^19.0.0` 兼容本仓 18.3.1） | 通过：npm `dist.integrity` `sha512-6i5Gt7IDTOH//qa0Z315Ly5iVRhjWpu2whrlQFqkuwrkKUWgRsMk0P5qdE7bpyDpai7jeLeWYkyj1eVAfni1lw==`；已 `npm pack` 下载 tarball 独立复算 sha512 base64 **一致**（`ea2e46b7…b597` hex / `b280d4b3…f534` sha256）；harness `package-lock.json` 锁定同 integrity | **不通过**：渲染路径默认依赖远程字体 CDN——`dist/prod/chunk-K2UTITRG.js` 定义 `ASSETS_FALLBACK_URL = https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/`，字体加载器 `createUrls()` 在未设 `window.EXCALIDRAW_ASSET_PATH` 时把字体 URL 指向该 CDN；`fetchFont()` 走 `fetch(t,{cache:"force-cache"})`。离线渲染 / 断网打开将触发远程请求或字体缺失。包体：`dist.unpackedSize 46,802,783` 字节（46.8 MB）/ `dist.size 31,234,066` 字节（31.2 MB）/ 1029 文件；31 个直接依赖 + 302 个 lockfile 条目（含 jotai / radix-ui / pica / perfect-freehand / mermaid-to-excalidraw / katex / cytoscape 等）；234 个 woff2 字体共 13,107,068 字节（13.1 MB，其中 Xiaolai 12,667,492 字节 / 209 文件）。实测 vite 构建（仅 `import { exportToSvg }`）产物 7,761,290 字节原始 / 2,572,234 字节 gzip（140 文件），已含 mermaid / katex / cytoscape 等无关重依赖 |

**合规补充（§16.3 扩展范围：NOTICE / 字体 / Unicode / 商标）**：

- `NOTICE`：tarball 顶层仅 `dist/` + `package.json` + `README.md`，**无 `NOTICE` 文件**（`npm pack` 文件清单核对）。
- 字体：`dist/prod/fonts/` 含 9 个字族目录 / 234 个 `.woff2`（无 `.woff`）：Assistant（4）/ Cascadia（1）/ ComicShanns（4）/ Excalifont（7）/ Liberation（1）/ Lilita（2）/ Nunito（5）/ Virgil（1）/ Xiaolai（209，12 MB）。README 明示「默认从 CDN `https://esm.run/@excalidraw/excalidraw/dist/prod` 下载字体」，自托管须复制 `dist/prod/fonts` 并设 `window.EXCALIDRAW_ASSET_PATH`。
- Unicode：字体子集按 `unicodeRange` 切片（`dist/prod/chunk-K2UTITRG.js` 内注册 `_w=[{uri:"./fonts/Cascadia/…",descriptors:{unicodeRange:…}}]`），无独立 Unicode 数据文件。
- 商标：包内含 Excalidraw 品牌字样与 `excalidraw.com` / `json.excalidraw.com` / `libraries.excalidraw.com` 等服务 URL（静态字符串，见 `chunk-ZUYEQ4TG.js` 的 `VITE_APP_*` 常量）；容器仅以文件格式名展示，不将上游商标用作产品标识。

**判定门命中项（§3.3）**：

1. **license**：通过（MIT）。
2. **version**：通过（0.18.1 为 latest 稳定版）。
3. **sha256**：通过（锁文件 integrity 存在且复算一致）。
4. **runtime resources**：**不通过**——渲染路径默认依赖远程字体 CDN（`ASSETS_FALLBACK_URL = https://esm.sh/…`），命中「离线渲染不得依赖远程资源」；且包体 46.8 MB unpacked + 31 传递依赖 + 13.1 MB 本地字体（Xiaolai 单字族 12 MB）在 WKWebView 动态加载场景不可接受（实测 vite 构建产物 7.76 MB 原始 / 2.57 MB gzip，且含 mermaid / katex / cytoscape 等与只读渲染无关的重依赖）。

**回退自研增强需补的支持矩阵项（供 3.1 / #2989 直接消费）**：旋转（angle transform）/ 透明度（已支持，保留）/ 线型虚线（dash / dotted）/ 箭头头尾（arrow / triangle / dot marker + 双向）/ 容器文本（已支持，保留）/ 图片 files（含裁剪）/ 填充纹理（hachure / cross-hatch）/ fontFamily（Virgil / Excalifont 等，或显式占位）/ 自由笔 pressures 变宽 / frame 容器 / isDeleted 过滤。详见 `.artifacts/format-fidelity-b/1.1-42-compare.md`（42 行逐项）。

**来源（可追溯）**：

- `@excalidraw/excalidraw`：npm registry `https://registry.npmjs.org/@excalidraw/excalidraw`（`version` / `license` / `dist.integrity` / `dist.unpackedSize` / `dependencies` / `peerDependencies`，见 `.artifacts/format-fidelity-b/1.1-raw/npm-view-excalidraw.json`）；tarball `https://registry.npmmirror.com/@excalidraw/excalidraw/-/excalidraw-0.18.1.tgz`（sha512 复算一致，见 `1.1-raw/tarball-sha512.txt` / `dist-integrity-computed.txt`）；解包后 `dist/prod/` 主要文件 sha256 见 `1.1-raw/dist-sha256.txt`；远程资源 grep 见 `1.1-raw/remote-resources-context.txt` / `font-cdn-fallback.txt`；字体清单见 `1.1-raw/fonts-list.txt` / `font-inventory.txt`；bundle 体积实测见 `1.1-raw/bundle-size.txt`。
- 本地 harness：`/private/tmp/opencode/excal-spike-harness`（仓库外临时目录，未污染本仓 `package.json` / `package-lock.json`）。

## 三、后续依赖审计规（本 change 立，长期有效）

### 3.1 审计触发条件

任何**新增或变更**以下依赖时，必须先过本审计，方可合并：

- 六格式只读 view 的渲染 / 解析依赖（当前：`react`、`react-dom`、`zip`、`quick-xml`，及 §2.2 的宿主 / 序列化 crate）；
- 拟新增的 viewer 渲染库：**docx-preview**（WOPD 预览）、**drawio 官方 viewer**、**Excalidraw 官方渲染 / 导出**；
- 拟替换现有解析路径的等价库（如以 `quick-xml` 换掉自写解析）。

### 3.2 审计四栏要求

对每个新增 / 变更依赖，交付物须给出：

| 栏                | 内容                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| license           | 上游 SPDX 原文（如 `Apache-2.0`、`MIT`、`MIT OR Apache-2.0` 按上游原文，不改写）                                            |
| version           | 已解析版本（以锁文件为准）                                                                                                  |
| sha256            | 锁文件完整性值（npm `packages["node_modules/<name>"].integrity` / Cargo.lock `checksum`）；若锁文件缺失该条目，须先补锁再审 |
| runtime resources | 该依赖在**六 view 渲染路径**实际读取或加载的资源：无 / 字体（本地或系统栈）/ 远程 URL / 包内条目；逐项写明，不得留空        |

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

### 2.7 `@excalidraw/excalidraw@0.18.1` 采纳审计（excalidraw-editor / 2.5）

**结论：采纳（带条件）**——supersedes §2.6 的「不采纳」。条件 = 构建期补丁流水线 + 本地字体子集（均已落地并有 e2e 证据），使 §2.6 命中的 runtime resources 门（远程字体 CDN）与 eval 门（CSP）全部消除。

| 项                | 值（实测）                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 包 / 版本         | `@excalidraw/excalidraw` `0.18.1`（`dist-tags.latest`；peer `react`/`react-dom` `^17 \|\| ^18 \|\| ^19` 兼容本仓 18.3.1）                                                                                                |
| license           | MIT（包 `package.json` `license` 字段；上游 LICENSE 同）                                                                                                                                                                 |
| 锁文件 integrity  | `sha512-6i5Gt7IDTOH//qa0Z315Ly5iVRhjWpu2whrlQFqkuwrkKUWgRsMk0P5qdE7bpyDpai7jeLeWYkyj1eVAfni1lw==`（`package-lock.json` 锁定；与 §2.6 复算的 `dist.integrity` 一致，回滚点 = 该 integrity 锁定的 tarball）                |
| 直接依赖          | 31 个（包 `package.json` `dependencies`）                                                                                                                                                                                |
| lockfile 条目     | 796 个 `node_modules/*` 条目（本仓现 lockfile；§2.6 的 302 为 harness 独立 lock，范围不同，此处以本仓真实值为准）                                                                                                        |
| 体积              | 安装后 `node_modules/@excalidraw/excalidraw` 约 49.9 MB（§2.6 `dist.unpackedSize 46.8 MB` 为 registry 口径）；vite 构建增量 +8.27 MB（dist，Phase 0 实测 `/private/tmp/opencode/excal-spike-harness/spike-report.json`） |
| CSP               | 未改（无 `unsafe-eval`；`worker-src 'self' blob:` 覆盖 worker 补丁）——补丁 3 消除 3 处 `new Function` 后 eval-free                                                                                                       |
| 远程请求          | 打开与编辑全程 0（Phase 0 e2e + 1.1 QG-5 断言；CSP 违规 0）                                                                                                                                                              |
| Rust 侧新增 crate | `lz-str 0.2.1`（纯 Rust、无网络、可离线 vendored；`.excalidraw.md` LZString 编解码，2.1）、`flate2`（已在依赖树；SVG/PNG payload deflate，2.2）                                                                          |

**字体**（补丁 1 + 本地子集）：

- 打包：`public/excalidraw-assets/fonts/` 共 24 个 `.woff2`、368,908 字节（7 个拉丁字族：Assistant / Cascadia / ComicShanns / Excalifont / Lilita / Nunito / Virgil），随包附 `NOTICE.txt`（OFL 1.1 许可文本与来源声明）。
- 不打包：Xiaolai（CJK，上游 209 文件 12,667,492 字节）与 Liberation——编辑引擎内对应 `fontFamily` 字面量改写为 `local:<family>` 走系统字体回退（Orca 同款决策）。
- 加载路径：`index.html` 设 `window.EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/"`；补丁 2 删除 `ASSETS_FALLBACK_URL`（esm.sh CDN）回退分支——§2.6 命中的远程字体 CDN 路径在构建产物中已不存在。

**5 类构建补丁**（`scripts/excalidraw-patches.mjs`，幂等，`--check` 供 CI 断言；pattern 缺失即构建失败）：

1. 字体本地化：`"./fonts/Xiaolai/…"` / `"./fonts/Liberation/…"` 字面量 → `local:<family>`（210 处 + `.d.mts`）。
2. 去 CDN 字体回退：删除 `ASSETS_FALLBACK_URL` 回退分支。
3. eval-free：改写 Emscripten 子集器 glue 的 3 处 `new Function` / `Function.apply`（CSP 无 `unsafe-eval`）。
4. worker：pica / image-blob-reduce 的 `data:` URL worker → `blob:` URL worker（CSP `worker-src 'self' blob:`）。
5. `browser-fs-access`：Vite alias 指向 `src/lib/excalidrawFileAccess.ts`（主机文件适配，不打上游实现进包）。

**判定门复核（§3.3，采纳口径）**：

1. license：通过（MIT）。
2. version：通过（0.18.1 latest 稳定版；pin 于 `package.json`）。
3. sha256 / integrity：通过（lockfile 锁定，见上表）。
4. runtime resources：**通过（条件满足）**——CDN 回退分支删除、字体本地 7 字族 + 系统回退、e2e 断言零远程请求；包体与传递依赖在 Tauri 桌面**静态打包**场景（非 WKWebView 动态加载）可接受：构建产物 +8.27 MB dist，编辑引擎 chunk 按需加载（内嵌只读不加载，2.4 e2e 断言 chunk 请求 0）。

**回滚点**：`package.json` 移除 `@excalidraw/excalidraw` 依赖 + `package-lock.json` 按 integrity 还原 tarball；补丁流水线随 `scripts/excalidraw-patches.mjs` 移除；`public/excalidraw-assets/` 删除；`ExcalidrawViewer` 保留（只读自研渲染不受影响）。回滚后 `.excalidraw` 回到只读预览，不影响其他格式。

**来源（可追溯）**：

- 本仓实测：`package-lock.json`（integrity / 796 条目）、`node_modules/@excalidraw/excalidraw/package.json`（版本 / license / 31 依赖）、`public/excalidraw-assets/fonts/`（24 woff2 / 368,908 B / NOTICE.txt）、`scripts/excalidraw-patches.mjs`（5 类补丁）、Phase 0 spike `/private/tmp/opencode/excal-spike-harness/spike-report.json`（dist 增量 / CSP / 远程请求 / 往返）。
- registry 口径（§2.6 已复算，仍有效）：`dist.integrity` / `dist.unpackedSize 46.8 MB` / tarball sha512（`.artifacts/format-fidelity-b/1.1-raw/`）。
- 交付证据：PR #3177（1.1 采纳与补丁）、#3182（2.1 lz-str）、#3187（2.2 flate2 deflate）、各票 QG-5 报告（spec #3161 评论）。
