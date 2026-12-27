# 需求输入包 — excalidraw-editor

## 来源可追溯

- **规格票**：GitHub issue [#3161](https://github.com/jianxi-dev/clairis/issues/3161)（需求定义面与对账锚点）。`## 输入对账（10 条）` 评论已确认：**全按默认**；#1/#9 的格式项（`.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png` / Markdown 内嵌白板 / SVG/PNG 导出）一次性纳入 v1（2026-12-23 用户原话：「1和9，那几个格式一次性完成，不用在后置了；其他默认」）。
- **规划稿**：`docs/design/explorations/excalidraw-editor-embedding-plan.md`（调研稿，status: draft，权威级别第 6 层，**不作规格**）；本 change 把其推荐方案 A（官方引擎 + 只读双轨）与 Phase 1 范围正式化为规格。
- **前置事实**：`docs/delivery/format-viewers-dependency-audit.md` §2.6（`@excalidraw/excalidraw` 0.18.1 的 license / version / sha256 / 包体 / 字体 / CDN 回退实测；原结论「不采纳」，本 change 以补丁条件推翻，实现票 2.5 更新该节）。
- **Phase 0 spike**：`/private/tmp/opencode/excal-spike-harness/spike-report.json`（丢弃式 harness，未进仓库；Chromium headless + Tauri 生产 CSP；真机 WKWebView **未测**）。
- **基线**：`origin/main` `2b6e17f5`（`fix(index): 数据源状态面板… (#3159)`）。
- **格式样本**：Obsidian `.excalidraw.md` 真实文件 `/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/Drawing 2026-12-07 19.10.44.excalidraw.md`（`excalidraw-plugin: parsed` frontmatter + `## Drawing` 的 ```compressed-json 块，LZString `compressToBase64`，256 字符折行）。
- **Orca 参考实现**：`/Users/mason/Library/Application Support/orca/plugins/stablyai.orca-excalidraw/fdbe21b4…/build/src/excalidraw-image.js` 与 `excalidraw-scene.js`（SVG/PNG 内嵌 scene 的载荷格式参考）。

## 空白显式化

- **无阻断性 `open-question`**：10 条对账全部有默认处置并经用户确认（2026-12-23「确认：全按默认」）。设计分歧在 `design.md` D1–D9 给出裁决。
- **明确不做**（对账 #10「其他默认」）：图片粘贴配额、自动保存选项、冲突 UX 打磨、Xiaolai 打包、Agent 编辑、SourceRef 编辑动作。
- **不阻断的空白**：
  - **真机 WKWebView 未测**：spike 只在 Chromium headless 实测；首开 / 首次编辑延迟、IME、剪贴板、内存须 `npm run tauri dev` 真机确认（3.1 汇验票清单，标「需真机确认」）。headless 绿灯**不作**验收证据。
  - **编辑 chunk 体积预算**：spike 实测编辑入口 chunk 544,545 B raw / 160,758 B gzip（不含 Xiaolai）；正式实现若因补丁 / 字体路径变化漂移，以 ≤ ~9–10 MB 未编辑引擎预算为参考，超预算需在 design 台账记录。
  - **`.excalidraw.svg` / `.excalidraw.png` 内嵌 scene 的载荷细节**（version 1/2、`encoding:"bstring"`、PNG `tEXt` keyword）以 D4 决策 + Orca 参考实现为准；实现期若遇官方导出格式差异，回写 design D4 台账。
  - **Markdown 内嵌白板的编辑入口形态**（页签 vs 就地）以 D7 决策为准；真机 WKWebView 的内嵌块交互需真机确认。

## 一手证据（基线 `origin/main` `2b6e17f5` 实测）

- **只读查看器**：`src-tauri/src/excalidraw_viewer.rs:24` `MAX_DIAGRAM_TEXT_BYTES: u64 = 2 * 1024 * 1024`（2MB）；`:339` `detect_excalidraw`；`:378-385` 超限整体失败 + 告警；`:606` `parse_excalidraw_document`；`:617` `read_excalidraw_document`（只读命令，返回受控静态场景节点，非原始 JSON）。
- **原子写**：`src-tauri/src/commands/file.rs:444` `pub async fn save_file`（temp + rename 原子写，父目录自建）；`:566` `pub async fn save_binary_as_file`（base64 → 原子写，另存对话框；扩展名分支仅 docx/png/mdpkg/zip，需加 svg）。
- **只读门禁**：`src/stores/index.ts:305` `export function isReadonlyPreviewKind`；`:312` `kind === "excalidraw" ||`（恒只读）。`src/App.tsx:460`（保存跳过）与 `:649`（自动保存跳过）两处消费该函数。
- **路由**：`src/components/Content/ContentArea.tsx:1900` `keptTab.fileKind === "excalidraw" ?` 分流到 `ExcalidrawViewer`；`:668` `ALWAYS_VIEWER_KINDS` 含 `"excalidraw"`。
- **CSP**：`src-tauri/tauri.conf.json:35` `script-src: 'self' 'unsafe-inline' 'wasm-unsafe-eval'`（**无** `unsafe-eval`）；`:38` `font-src 'self' data:`；`:42` `worker-src 'self' blob:`；`:34` `connect-src 'self' ipc: …`。
- **内嵌分类**：`src/editors/decorations/fileEmbed.ts:54` `export type FileEmbedKind = "pdf" | "md" | "html" | "web"`；`:97` `export function classifyFileEmbed`（仅 pdf/md/html 内嵌）；`src/renderers/markdown.ts:206` `const embed = classifyFileEmbed(href)`（渲染分支）；`src/renderers/markdown.ts:247` `const type = fileTypeOf(href)`。
- **扩展名识别**：`src/lib/fileType.ts:84` `excalidraw: "excalidraw"`；`:94-96` `fileTypeOf` 取 `name.split(".").pop()`（**末段扩展名**——`.excalidraw.md` 会得 `md`，`.excalidraw.svg` 会得 `svg`）。`src/stores/index.ts:273` `excalidraw: "excalidraw"`；`:286-289` `detectFileKind` 同样取末段扩展名。
- **依赖审计**：`docs/delivery/format-viewers-dependency-audit.md:108` `### 2.6 新增渲染依赖审计结论（format-fidelity-b / 1.1）`；`:110` 结论「**不采纳**」；`:114` 0.18.1 实测（46.8MB unpacked / 1029 文件 / 31 直接依赖 + 302 lock 条目 / 234 woff2 13.1MB，Xiaolai 12,667,492 B / 209 文件 / `ASSETS_FALLBACK_URL = https://esm.sh/…` CDN 回退）。
- **Rust 可用依赖**：`src-tauri/Cargo.toml:32` `base64 = "0.22"`；`:47` `flate2 = "1"`；`:20` `serde_json = { version = "1", features = ["preserve_order"] }`（保序，利于 merge 保真）。
- **前端依赖**：`package.json:44` `roughjs: ^4.6.4`（既有只读手绘渲染）；**未**安装 `@excalidraw/excalidraw`（本 change 新增）。
- **spike 实测**：`spike-report.json` → `build.distTotalBytes=8279375` / `distFileCount=209`；`editorChunk=assets/editor-Dz3ZAlpV.js`（544,545 B raw / 160,758 B gzip）；`initialLoad.editorChunkLoadedBeforeClick=false`；`editorOpen.clickToApiReadyMs=160`；`firstEdit.elapsedMs=262`；`csp.count=0`；`externalRequests.count=0`（18 请求全部同源，3 本地字体）；`roundtrip.remountMs=11`；`serialize.source="http://127.0.0.1:4183"`（**source 被改写成 window.location.origin**）、`serialize.unknownTopLevelKeys=0`（未知键丢失）；`serialize.bytes=4036`。

## 冲突显式

- **规格冲突（核心）**：`openspec/specs/reading/spec.md:1397`「excalidraw 只读查看」与 `:1459`「excalidraw 只读 view 模式」写死 `SHALL NOT 编辑、SHALL NOT 存回`——与用户「改为可编辑」直接冲突。处置：走 **MODIFIED**（默认只读 + 可编辑例外），不绕过 change 改主规格。
- **代码门禁冲突**：`isReadonlyPreviewKind("excalidraw")` 恒真 → `App.tsx` 保存 / 自动保存跳过、编辑 / 源码切换不出现。处置：改为**按页签编辑态**放行（默认仍只读），而非把 excalidraw 从只读集合里删掉。
- **扩展名冲突**：`.excalidraw.md` / `.excalidraw.svg` 末段扩展名是 `md` / `svg`，会被当成 Markdown / 图片。处置：新增 excalidraw 容器识别（D4），并把 `fileTypeOf` / `detectFileKind` 的扩展名判定改为识别 excalidraw 复合扩展名。
- **依赖审计冲突**：§2.6 结论「不采纳」（CDN 字体 + 包体）vs 用户「接受官方库构建补丁维护」。处置：以**补丁条件**采纳（去 CDN / 本地字体 / eval-free / blob worker / fs-access 替换），实现票 2.5 更新该节；补丁 pattern 缺失即构建失败（D2）。
- **保真冲突**：官方 `serializeAsJSON(..., "local")` 覆盖 `source`、丢未知键（spike 实测）vs 用户「保留原 source / 未知字段」。处置：保存时把编辑后场景字段 merge 回原始顶层 JSON（D6）。
- **内嵌分类冲突**：`classifyFileEmbed` 只认 pdf/md/html，`.excalidraw` 引用会落到附件卡 / 图片分支。处置：新增 `excalidraw` embed kind（D7），`.excalidraw.svg` / `.excalidraw.png` 保持既有图片内嵌。

## 验收锚点

- 机读锚点落 `openspec/changes/excalidraw-editor/anchors.md`（R-1…R-6，约 18 条），`./scripts/cw-conformance.sh generate excalidraw-editor` 生成 `conformance.json` 后 `lock` 锁哈希，`verify` 全绿。
- 断言类型取 `exact` / `state-machine`（无 `perceptual`——本 change 无原型 baseline png）。
- 数据面：`./scripts/cw-data-surface.sh new excalidraw-editor` 期望 `SKIP 数据面（未命中信号）`（本 change 不触及可配置面；提案 / 设计 / 任务三文件避开信号词）。
