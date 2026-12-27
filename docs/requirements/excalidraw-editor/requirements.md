# requirements.md — excalidraw-editor

> 需求定义面见 spec issue [#3161](https://github.com/jianxi-dev/clairis/issues/3161)（`## 输入对账（10 条）` 已确认：全按默认；#1/#9 格式项一次性纳入 v1）。四要素映射，供 OpenSpec proposal 输入；对应规划稿 `docs/design/explorations/excalidraw-editor-embedding-plan.md`（探索稿，第 6 层，不作规格）。

## What（做什么）

把 `.excalidraw` 从「恒只读查看」改为「**默认只读 + opt-in 编辑**」，并在同一次交付里支持 Excalidraw 生态的四种容器格式与 Markdown 内嵌白板：

1. **opt-in 编辑引擎**：默认打开仍是现有轻量只读预览（静态 SVG，读路径不变）；只读视图上提供「编辑」入口，点击后才动态 `import()` 官方 `@excalidraw/excalidraw@0.18.1`（独立 chunk）。保存 / 退出编辑后回到只读预览；编辑态**只手动保存**（⌘S / 按钮），不自动保存；界面跟随应用亮 / 暗主题。
2. **四种容器格式**：`.excalidraw`（原生 JSON）、`.excalidraw.md`（Obsidian：`## Drawing` 块的 `json` / `compressed-json`）、`.excalidraw.svg` / `.excalidraw.png`（内嵌 scene）。四种格式都支持只读查看与编辑；保存按各自容器编码回写，`.excalidraw.md` 保持原编码（`json` 或 `compressed-json`）与其余字节不变。
3. **编辑会话与保存**：编辑态手动保存原子写回原文件（temp + rename）；保存前比对 `base_sha256`，磁盘已变则**拒收不覆盖**（可读冲突提示，编辑仍脏）；原始 JSON 读入（保留 `appState` / `files` / 元素 id / 未知顶层字段）；保存时把编辑后的场景字段 merge 回原始顶层 JSON，保留原 `source` 与未知键；脏状态 + 关闭 / 离开页签守卫；单源上限 **32MB**（四格式统一）。
4. **导出**：编辑态工具栏「导出 SVG」「导出 PNG」→ 主机另存对话框，导出**带内嵌 scene** 的副本（可再编辑），**不改原文件**。
5. **Markdown 内嵌白板**：`![alt](x.excalidraw)` 与 `![alt](x.excalidraw.md)` 在正文里内嵌**静态只读**白板预览（不加载编辑引擎 chunk），块上提供「编辑白板」入口进入编辑；`.excalidraw.svg` / `.excalidraw.png` 保持既有图片内嵌行为；目标缺失 / 损坏出可读回退，移除后无残留。
6. **构建期补丁流水线**：pin `@excalidraw/excalidraw@0.18.1`；本地 7 个拉丁字族（约 368,908 B，跳过 Xiaolai 12.67MB / 209 片与 Liberation GPL）；去掉 CDN 字体回退；eval-free 字体子集器改写；pica / image-blob-reduce 的 `data:` → `blob:` worker 改写；替换 `browser-fs-access` 为主机文件适配；pattern 缺失即构建失败。
7. **离线 / 安全边界**：CSP 不动（无 `unsafe-eval`）；打开与编辑全程远程请求 = 0、CSP 违规 = 0；拒绝 / 剥离场景内远程资源（远程图片 / embeddable / 外链），不执行场景内脚本 / AI / OCR；外部导航需显式确认。
8. **依赖与文档**：`docs/delivery/format-viewers-dependency-audit.md` §2.6 由「不采纳」更新为「采纳 0.18.1 + 补丁条件」；设计台账追加三行（编辑入口 / 编辑工具栏 / Markdown 内嵌白板）；真机 WKWebView 首开 / 首次编辑延迟、IME、剪贴板、内存列入验收（**需真机确认**，headless 绿灯不作验收）。

## Why（为什么）

现状 `.excalidraw` 在标月是**恒只读**：主规格 `openspec/specs/reading/spec.md` 的「excalidraw 只读查看 / 只读 view 模式」写明 `SHALL NOT 编辑、SHALL NOT 存回`，`isReadonlyPreviewKind("excalidraw")` 恒真，保存 / 自动保存跳过。但用户手上已有 Obsidian Excalidraw 生态的 `.excalidraw.md` 与官方导出的 `.excalidraw.svg` / `.excalidraw.png`（场景内嵌），当前要么当普通 Markdown、要么只当图片看，**改不了**；Markdown 文档里也配不了可交互白板。

Phase 0 Go/No-Go spike（丢弃式 harness，未进仓库）已验证官方包嵌入可行：dist 全量 8,279,375 B / 209 文件；点击「编辑」前不加载编辑 chunk（读路径不变）；点击 → API ready 149–160ms；首次编辑 262–415ms；CSP 违规 0；外部请求 0（18 个请求全部同源）；序列化往返 11–13ms。同时暴露一个必须处理的保真陷阱：官方 `serializeAsJSON(..., "local")` 会把 `source` 改写成 `window.location.origin` 并丢弃未知顶层键——保存必须 merge 原始 JSON。

Quiet 是 Rust 原生移植、Obsidian 插件是 AGPL-3.0 重型 fork，均不采纳；官方 MIT 包 + 只读双轨是已验证路径（Orca 同款）。

## Scope（范围）

- **Rust**：`src-tauri/src/excalidraw_viewer.rs`（读原始 JSON / 四格式解码 / 32MB 上限）、`src-tauri/src/commands/file.rs`（`save_file` 原子写复用；新增 `read_excalidraw_source` 与带 `base_sha256` 的保存命令；`save_binary_as_file` 支持 svg / png 另存）、新增 LZString 解码与 scene 内嵌 / 重嵌模块。
- **前端**：`src/components/Content/ExcalidrawViewer.tsx`（「编辑」入口 + 编辑态宿主）、新增编辑态组件（动态 import 官方引擎、主题跟随、手动保存 / 脏状态 / 关闭守卫）、`src/components/Content/ContentArea.tsx`（excalidraw 分支编辑态切换）、`src/stores/index.ts`（`isReadonlyPreviewKind` 语义改为按页签编辑态放行）、`src/App.tsx`（保存 / 自动保存 / 关闭守卫感知编辑态）、`src/editors/decorations/fileEmbed.ts` + `src/renderers/markdown.ts`（`excalidraw` 内嵌 kind）、`src/lib/fileType.ts` + `src/stores/index.ts`（`.excalidraw.md` 等扩展名识别）。
- **构建**：`package.json` / `vite.config.ts`（pin 0.18.1、编辑 chunk 动态 import、补丁流水线、严格 pattern 检查）。
- **规格 delta**：`openspec/specs/reading/spec.md` 单域（MODIFIED 3 条 + ADDED 5 条）。
- **设计系统**：`docs/design/system/decisions.md` 追加三行台账。
- **验证**：Rust 单测（四格式编解码 / 冲突拒绝 / 上限）+ vitest（fileType / fileEmbed / store 编辑态）+ Playwright e2e（四态）+ conformance 锚点 + 真机 WKWebView 清单。

## Non-goals（明确不做）

- **Office 永不回写不变**：只动 excalidraw 四格式；docx / xlsx / pptx / pdf 的只读边界不受影响。
- **不做自动保存**：编辑态只手动保存（⌘S / 按钮）；自动保存选项后置。
- **不打包 Xiaolai CJK 字体**：v1 系统字体回退（+0，Orca 同款）；打包决策后置。
- **不做 Obsidian 式能力**：Script Engine / ExcalidrawAutomate / AI / OCR / 远程图片抓取一律不做；官方引擎的库面板 / 远程协作不接入。
- **不做 Agent 编辑与 SourceRef 编辑动作**（原 Phase 3，后置）。
- **不做图片粘贴配额与冲突 UX 打磨**（后置）。
- **不做 Quiet 式 Rust 移植、不 fork Obsidian 插件、不自研完整编辑器**。
- **不改主规格**：只写本 change delta，归档时 sync；不修 `format-viewers-dependency-audit.md`（实现票 2.5 处理）。
