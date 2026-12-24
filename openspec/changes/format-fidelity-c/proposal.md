# Why

`pptx-element-coverage` 晨报把三项列为范围外，用户 2026-12-24 指令「P3 高保真包、zip>2000、#3012，立 change 开干」：

- **zip 条目 >2000 被拒**：真实业务演示 `致远 COP-A8 协同管理软件V10.0 SP1版 发布文档 应用篇.pptx`（2261 条目，其中 1208 个是 WPS 导出附带的 `ppt/tags` 工件）被共享 `MAX_ZIP_ENTRIES = 2000` 拒收。该样本核心 XML（slides + rels + layouts + masters + theme + charts + diagrams）解压后仅 9.5 MB，远低于不变的 64 MB `MAX_ZIP_TOTAL_BYTES`；媒体 108.5 MB 由不变的媒体上限（8MB/文件 + 32MB 总量）单独约束。条目数上限本是体积粗筛，2000 对含大量 WPS 工件 / 备注页的真实演示过于保守。
- **#3012（open，bug/needs-triage，P2）**：「[bug][change=format-fidelity-b] 结构化 pptx 页不渲染标题占位/正文块 DOM（汇验 #2991 发现）」。根因：前端 `PptxViewer.tsx` 把含形状的页路由到 `StructuredSlide`，该组件只渲染形状，`pptx-title` / `pptx-block` DOM 在结构化页上不存在，模型 `title` / `blocks` 中未被任何形状文本覆盖的内容被整段丢弃。issue 期望「结构化 pptx 页仍应渲染标题占位文本（页眉或画布内）」。
- **P3 高保真包**（策略 §8.4）：可选扩展包，用于复杂 PPTX / 图表或导出前校验，不作为默认查看路径。本 change 以「检测用户本机已安装 LibreOffice」的方式落地，不随基线分发。

# What Changes

- **zip 条目上限 2000 → 8000**：共享常量 `MAX_ZIP_ENTRIES`（`src-tauri/src/docx_viewer.rs`，`pub(crate)`，docx / xmind / pptx 共用）提到 8000。真正的 zip-bomb 防护是不变的 `MAX_ZIP_TOTAL_BYTES`（64MB）/ `MAX_ZIP_FILE_BYTES`（64MB）/ 媒体上限（pptx 8MB/文件 + 32MB 总量）。`extension_packages.rs` 有自己独立的 2000 常量（不同域），不动。
- **#3012 前端渲染修复**：`StructuredSlide` 在 `title` / `blocks` 未被形状文本覆盖时补渲染 `pptx-title`（画布上方）与 `pptx-block`（画布下方）DOM；覆盖判定 = 形状全文或任一段落折叠空白后与候选相等，已被覆盖的文本不重复显示。纯文本回退页与缩略图行为不变；演示覆盖层不改（范围决策，理由见 design D2）。
- **P3 高保真预览（可选 LibreOffice）**：检测式接入——只检测用户本机是否已安装 `soffice`，不下载、不打包。检测命中时 pptx 查看器工具条出现「高保真预览」按钮；点击经新命令 `convert_pptx_hifi` 以外部进程 `soffice --headless --convert-to pdf` 转换（MPL-2.0，无链接、不分发；先例 `open_file_external`），产物 PDF 经既有 `open-document-path` 事件交给既有 PDF 查看器打开。转换结果按「源路径 sha256 + 源 mtime」缓存于 `temp/biaoyue-pptx-hifi/`，120 秒超时后杀子进程。原生 L2 渲染仍是默认查看路径。
- **用系统默认应用打开入口（用户裁决 A+C 补充；复用既有 open_file_external，零后端改动）**：pptx 查看器工具条在存在可渲染页时常驻「用系统应用打开」入口，不依赖 LibreOffice 检测；点击经既有 `open_file_external` 命令以 `{ path: <源路径> }` 用系统默认应用打开当前 pptx 源文件；失败显示可读错误不白屏；不改原生渲染路径与文件字节。

# Capabilities

## Modified Capabilities

- `reading`：ADDED「pptx 大条目数演示可打开」「pptx 结构化页标题与正文块渲染」「pptx 高保真预览（可选 LibreOffice）」三条 requirement（见 `specs/reading/spec.md`）。

# Impact

- 后端：`src-tauri/src/docx_viewer.rs`（`MAX_ZIP_ENTRIES`）、`src-tauri/src/pptx_hifi.rs`（新增）、`src-tauri/src/lib.rs`（注册命令）、`src-tauri/permissions/app-commands.toml` 与 `src-tauri/gen/schemas/acl-manifests.json`（ACL）。
- 前端：`src/components/Content/PptxViewer.tsx`（`StructuredSlide` 补未覆盖 title / blocks；工具条按钮 + `openHifi`；`detect_libreoffice` 探测；新增「用系统应用打开」按钮 + `openExternal` 回调）、`src/styles/viewers.css`。
- 制品：`openspec/changes/format-fidelity-c/**`、`docs/requirements/format-fidelity-c/requirements.md`。
- 测试：`src/__tests__/**`（#3012 / 高保真）、`cargo test`（zip 上限 / hifi）、`e2e/tauri`（mock 两命令）。
- 不影响：pptx 之外的格式查看器；演示覆盖层；`extension_packages` 上限；`openspec/specs/` 主规格（只写 delta）。
- 数据面：无新增可配置面；检测自动、按钮为局部 UI（见 design `## 数据面`）。
- 依赖：本 change 叠加在未合并的 `pptx-element-coverage`（分支 `feat/pptx-element-coverage` @ 69f47153）之上，同一 worktree。
