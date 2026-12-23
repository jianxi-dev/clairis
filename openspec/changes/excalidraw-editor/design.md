# design — excalidraw-editor

spec issue: [#3161](https://github.com/jianxi-dev/clairis/issues/3161)（输入对账 10 条已确认：全按默认；四格式 / 内嵌白板 / 导出一次性纳入 v1）。规划稿 `docs/design/explorations/excalidraw-editor-embedding-plan.md`（探索稿，不作规格）。基线 `origin/main` `2b6e17f5`。

## Context

现状 `.excalidraw` 恒只读：`src-tauri/src/excalidraw_viewer.rs:24` `MAX_DIAGRAM_TEXT_BYTES = 2MB`、`:617` `read_excalidraw_document` 返回受控静态场景节点（非原始 JSON）；`src/stores/index.ts:305` `isReadonlyPreviewKind` 含 `excalidraw`（:312），`src/App.tsx:460` / `:649` 据此跳过保存 / 自动保存；`src/components/Content/ContentArea.tsx:1900` 分流到 `ExcalidrawViewer`。落盘能力已有 `src-tauri/src/commands/file.rs:444` `save_file`（temp + rename 原子写）与 `:566` `save_binary_as_file`（base64 另存）。CSP（`src-tauri/tauri.conf.json:35/38/42`）无 `unsafe-eval`、`worker-src 'self' blob:`、`font-src 'self' data:`。`src/editors/decorations/fileEmbed.ts:97` `classifyFileEmbed` 只认 pdf/md/html；`src/lib/fileType.ts:94-96` 与 `src/stores/index.ts:286-289` 取末段扩展名（`.excalidraw.md` → `md`）。

Phase 0 spike（`/private/tmp/opencode/excal-spike-harness/spike-report.json`，Chromium headless，真机未测）：dist 8,279,375 B / 209 文件；编辑入口 chunk 544,545 B raw / 160,758 B gzip；点击前不加载编辑 chunk；点击 → API ready 160ms；首次编辑 262ms；CSP 违规 0；外部请求 0（18 请求全同源）；往返 11ms；`serialize.source` 被改写成 `window.location.origin`、未知顶层键丢失（保真陷阱）。

## Goals / Non-Goals

**Goals**

- 默认只读预览不变；「编辑」进入官方引擎编辑态，保存 / 退出回只读。
- 四格式（`.excalidraw` / `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png`）只读查看 + 编辑 + 按原编码回写。
- 手动保存原子写、`base_sha256` 冲突拒收、原始 JSON merge 保真、32MB 上限、脏状态守卫。
- SVG / PNG 导出（带内嵌 scene，不改原文件）；Markdown 内嵌只读白板 + 编辑入口。
- 离线零远程、CSP 零违规、场景内脚本 / 远程资源不执行。

**Non-Goals**

- 不做自动保存、图片粘贴配额、冲突 UX 打磨、Xiaolai 打包、Agent 编辑、SourceRef 编辑动作（后置）。
- 不做 Obsidian 式 Script Engine / AI / OCR / 远程图片；不接入官方库面板 / 远程协作。
- 不做 Quiet 式 Rust 移植、不 fork Obsidian 插件、不自研编辑器。
- 不改 Office 永不回写边界；不改 CSP。

## 决策

### D1 opt-in 编辑（默认只读 + 页签级编辑态）

默认打开仍走现有只读预览（静态 SVG，读路径不变）；只读视图提供「编辑」入口，点击后进入**页签级编辑态**：动态 `import("@excalidraw/excalidraw")` 加载独立 chunk，挂载官方编辑器。保存 / 退出编辑后回只读预览。编辑态**只手动保存**（⌘S / 按钮），不自动保存；界面跟随应用亮 / 暗主题，CSS 作用域隔离。`isReadonlyPreviewKind("excalidraw")` 不再恒真——改为按**页签编辑态**放行保存（默认仍只读）；`App.tsx` 的保存 / 自动保存 / 关闭守卫改为感知编辑态，而非只看 kind。

替代方案：打开直接编辑（否决——牺牲快速预览，读路径被迫加载编辑 chunk）；把 excalidraw 从只读集合删除（否决——丢失默认只读语义）。

### D2 构建期补丁流水线（pin 0.18.1）

pin `@excalidraw/excalidraw@0.18.1`（MIT）。Vite 插件 / 补丁流水线（参照 Orca）：

- 本地字体：复制 7 个拉丁字族（约 368,908 B），设 `window.EXCALIDRAW_ASSET_PATH`；Xiaolai（12.67MB / 209 片）与 Liberation（GPL）**跳过**，引用改写为 `local:<family>` 走系统字体回退。
- 去 CDN 字体回退：移除 `ASSETS_FALLBACK_URL = https://esm.sh/…` 分支。
- eval-free：字体子集器 glue 的 3 处 `new Function` / `eval` 改写为等价无 eval 实现（满足 CSP 无 `unsafe-eval`）。
- worker：pica 1 处 + image-blob-reduce 2 处的 `data:` URL worker 改写为 `blob:`。
- 替换 `browser-fs-access` 为主机文件适配（走 Tauri 对话框 / 命令）。
- **严格 pattern 检查**：上述任一 pattern 在产物中缺失即构建失败（防上游升级漂移）。

spike 已证 3 处 eval-free 改写、1 处 CDN 回退、210 处字体引用、pica 1 + image-blob-reduce 2 worker 可打，CSP 无 `unsafe-eval` 可过。

### D3 离线 / 安全边界

CSP 不动（无 `unsafe-eval`）。打开与编辑全程**远程请求 = 0**、CSP 违规 = 0。拒绝 / 剥离场景内远程资源：远程图片（`image` 元素指向 http(s)）、`embeddable` 远程库、外链元素；不执行场景内脚本 / AI / OCR（Obsidian 式能力一律不接入）；外部导航需显式确认。编辑器是交互式应用代码，但**不执行文件内容**；禁止从文件构造 `eval` / `new Function`。

### D4 格式编解码（Rust 侧）

- `.excalidraw`：原始 JSON（`type:"excalidraw"` + `elements` 数组）。
- `.excalidraw.md`：`## Drawing` 块内的 ```` ```json ```` 或 ```` ```compressed-json ````（LZString `decompressFromBase64`）；写回时保持**同一编码**，其余字节（frontmatter / 正文 / 折行）逐字节不变；`excalidraw-plugin: locked` 或缺失 `## Drawing` 块 → 可读错误态。
- `.excalidraw.svg`：metadata 载荷 `application/vnd.excalidraw+json`（version 1/2；base64 → JSON 载荷 `{version, encoding:"bstring", compressed, encoded}` → inflate）。
- `.excalidraw.png`：首个 `tEXt` chunk，keyword `application/vnd.excalidraw+json`。
- 写路径：`.excalidraw` / `.excalidraw.md` 在 Rust 侧重嵌场景；SVG / PNG 导出走官方 `exportToSvg` / `exportToBlob`（带内嵌 scene）后 Rust 原子写。
- 扩展名识别：`fileTypeOf` / `detectFileKind` 改为识别 excalidraw 复合扩展名（`.excalidraw` / `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png`），避免末段扩展名误判。

### D5 读 / 存命令

- 新增 `read_excalidraw_source(path)` → `{ format, sceneJson, baseSha256, editable, ... }`：读原始 UTF-8 + JSON 校验 + 32MB 上限；返回原始 JSON（非静态场景节点）与磁盘 `base_sha256`。
- 新增保存命令（`save_excalidraw_document(path, content, base_sha256)`）：校验 `base_sha256`（磁盘 hash ≠ base → 可读冲突拒收，磁盘不变，编辑仍脏）、路径 / 扩展名守卫、32MB 上限、temp + rename 原子写（复用 `save_file` 的原子写链路）。
- `MAX_DIAGRAM_TEXT_BYTES` 2MB → **32MB**（四格式统一源上限；超限整体失败 + 聚合告警）。
- `save_binary_as_file` 扩展支持 svg 扩展名分支。

### D6 数据保真（merge 原始 JSON）

读原始 JSON（保留 `appState` / `files` / `customData` / 元素 `id` / `version`）。保存用官方 `serializeAsJSON` 产出编辑后场景，但**merge 回原始顶层 JSON**：原 `source` 与未知顶层键保留，`appState` / `files` / 元素 id 以编辑产物为准。spike 发现 `serializeAsJSON(..., "local")` 会把 `source` 改写成 `window.location.origin` 并丢未知键——merge 是修复而非可选。

### D7 Markdown 内嵌白板

`classifyFileEmbed` / `fileEmbed` / Markdown 预览路径新增 `excalidraw` embed kind：`![alt](x.excalidraw)` 与 `![alt](x.excalidraw.md)` 渲染**内嵌静态只读**白板（复用只读渲染，不加载编辑 chunk），块上「编辑白板」入口进入编辑态（打开页签 / 就地，实现期定）；`.excalidraw.svg` / `.excalidraw.png` 保持既有图片内嵌。目标缺失 / 损坏出可读回退，移除后无残留。

### D8 导出

编辑态工具栏「导出 SVG」「导出 PNG」→ 主机另存对话框（`save_binary_as_file`），导出**带内嵌 scene** 的副本（可再编辑），**不改原文件**。

### D9 审计 / 文档 / 主题

更新 `docs/delivery/format-viewers-dependency-audit.md` §2.6（采纳 0.18.1 + 补丁条件；31 直接依赖 / 302 lock 条目 / 46.8MB unpacked / Xiaolai 12.67MB 排除 / 7 拉丁 368,908B / MIT）；`docs/design/system/decisions.md` 追加三行台账（`excalidraw 编辑入口（excalidraw-editor）` / `excalidraw 编辑工具栏（excalidraw-editor）` / `Markdown 内嵌白板（excalidraw-editor）`），用 design-system token（§3 `--space-8`、§4 `--fs-12`、§5 `--radius-8` / `--shadow-card`、§7.1 `--sf-ctrl-height`=27px、`--app-surface` / `--app-border` 等），不写自造像素值。

## 数据面

无。本 change 不触及数据面路径清单内文件、不新增持久化字段；编辑态为页签级内存态，保存走既有原子写。`./scripts/cw-data-surface.sh new excalidraw-editor` 已跑（G0）：SKIP（未命中信号）。

## Risks / Trade-offs

- **保真 merge 的正确性** → D6 明确 merge 口径 + Rust 单测锁「原 `source` / 未知顶层键保留、`appState` / `files` / 元素 id 更新」；spike 的 `serialize.source` 覆写实测作为回归夹具。
- **冲突拒收的语义** → 磁盘 hash ≠ base 时**不覆盖**、编辑仍脏、给可读提示；不静默合并（避免盲覆盖外部改动）。
- **构建补丁随上游漂移** → D2 严格 pattern 检查，pattern 缺失即构建失败；升级 0.18.x 时回归补丁。
- **32MB 上限与编辑器内存** → 超限整体失败 + 告警；真机 WKWebView 大文件内存需真机确认（3.1 清单）。
- **四格式编解码复杂度** → 每种格式独立单测（读 / 写 / 往返 / 损坏态）；`.excalidraw.md` 的 `locked` / 缺块显式错误。
- **内嵌白板的编辑入口形态未定** → D7 给方向（页签 / 就地二选一，实现期定），真机确认内嵌块交互。
- **真机 WKWebView 未测** → 首开 / 首次编辑延迟、IME、剪贴板、内存入 3.1 真机清单，标「需真机确认」；headless 绿灯不作验收。
- **编辑 chunk 体积** → spike 实测 544,545 B raw / 160,758 B gzip（不含 Xiaolai）；超预算需在 design 台账记录。

## 验证策略

- Rust 单测：四格式读 / 写 / 往返、`base_sha256` 冲突拒收（磁盘不变）、32MB 上限、merge 保真（`source` / 未知键保留）。
- vitest：`fileTypeOf` / `detectFileKind` 复合扩展名、`classifyFileEmbed` excalidraw kind、`isReadonlyPreviewKind` 按编辑态放行。
- Playwright e2e（mock 桥）：四态（默认只读 / 编辑态 / 保存回只读 / 冲突拒收）；四格式打开 + 编辑 + 保存；导出；Markdown 内嵌白板 + 编辑入口。
- 真机：`npm run tauri dev` 手点全路径 + WKWebView 首开 / 首次编辑 / IME / 剪贴板 / 内存记录（标「需真机确认」）。
- 机检：`./scripts/cw-data-surface.sh new excalidraw-editor`（已跑 SKIP）；锚点 `./scripts/cw-conformance.sh generate/lock/verify excalidraw-editor`；拆票 `./scripts/cw-tickets-check.sh --change excalidraw-editor`。
