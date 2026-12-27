## Why

`.excalidraw` 在标月是**恒只读**：主规格 `openspec/specs/reading/spec.md` 的「excalidraw 只读查看 / 只读 view 模式」写明 `SHALL NOT 编辑、SHALL NOT 存回`，`isReadonlyPreviewKind("excalidraw")` 恒真、保存 / 自动保存跳过。但用户手上已有 Obsidian Excalidraw 生态的 `.excalidraw.md` 与官方导出的 `.excalidraw.svg` / `.excalidraw.png`（场景内嵌），当前要么当普通 Markdown、要么只当图片看，改不了；Markdown 文档里也配不了可交互白板。Phase 0 Go/No-Go spike（丢弃式 harness，未进仓库）已验证官方 `@excalidraw/excalidraw@0.18.1` 嵌入可行：点击「编辑」前不加载编辑 chunk（读路径不变）、点击 → API ready 149–160ms、CSP 违规 0、外部请求 0、序列化往返 11–13ms；同时暴露保真陷阱——官方 `serializeAsJSON(..., "local")` 会把 `source` 改写成 `window.location.origin` 并丢未知顶层键，保存必须 merge 原始 JSON。规格票 [#3161](https://github.com/jianxi-dev/clairis/issues/3161) 输入对账 10 条已确认（全按默认；四格式 / 内嵌白板 / 导出一次性纳入 v1）。

## What Changes

- **opt-in 编辑**：默认打开仍是现有只读预览（静态 SVG，读路径不变）；只读视图上新增「编辑」入口，点击后才动态 `import()` 官方 `@excalidraw/excalidraw@0.18.1`（独立 chunk）。保存 / 退出编辑回到只读预览；编辑态只手动保存（⌘S / 按钮），不自动保存；界面跟随应用亮 / 暗主题。
- **四格式容器**：`.excalidraw`（原生 JSON）、`.excalidraw.md`（Obsidian `## Drawing` 的 `json` / `compressed-json`）、`.excalidraw.svg` / `.excalidraw.png`（内嵌 scene）统一走「检测 → 读源 → 解码场景 → 渲染 / 编辑」；保存按各自容器编码回写，`.excalidraw.md` 保持原编码与其余字节不变。
- **编辑会话与保存**：新增读源命令（返回原始 JSON + `base_sha256` + 格式 / 可编辑态）与带冲突检测的保存命令（temp + rename 原子写；磁盘 hash ≠ base 则拒收不覆盖、编辑仍脏）；保存时把编辑后场景字段 merge 回原始顶层 JSON（保 `source` / 未知键 / `appState` / `files` / 元素 id）；单源上限 32MB；脏状态 + 关闭 / 离开守卫。
- **导出**：编辑态工具栏「导出 SVG」「导出 PNG」→ 主机另存对话框，导出带内嵌 scene 的副本（可再编辑），不改原文件。
- **Markdown 内嵌白板**：`![alt](x.excalidraw)` / `![alt](x.excalidraw.md)` 在正文内嵌静态只读白板（不加载编辑引擎 chunk），块上「编辑白板」入口进入编辑；`.excalidraw.svg` / `.excalidraw.png` 保持既有图片内嵌；缺失 / 损坏出可读回退，移除后无残留。
- **构建期补丁流水线**：pin `@excalidraw/excalidraw@0.18.1`；本地 7 个拉丁字族（约 368,908 B，跳过 Xiaolai 12.67MB / 209 片与 Liberation GPL）；去 CDN 字体回退；eval-free 字体子集器改写；pica / image-blob-reduce 的 `data:` → `blob:` worker 改写；替换 `browser-fs-access` 为主机适配；pattern 缺失即构建失败。
- **离线 / 安全**：CSP 不动（无 `unsafe-eval`）；打开与编辑全程远程请求 = 0、CSP 违规 = 0；拒绝 / 剥离场景内远程资源，不执行场景内脚本 / AI / OCR；外部导航需显式确认。
- **规格修订**：`reading` 的 excalidraw 只读 requirement 由「恒只读」改为「默认只读 + 可编辑例外」，并新增编辑会话 / 四格式 / 导出 / 内嵌白板 / 安全边界需求。

## Capabilities

### Modified Capabilities

- `reading`：excalidraw 只读查看 / 检测与读文本 / 只读 view 模式三条 requirement 由「恒只读」改为「默认只读 + opt-in 编辑例外」（默认行为不变，编辑为显式进入的例外）；新增 excalidraw 编辑会话与保存、多格式容器兼容、导出、Markdown 内嵌白板、编辑态安全与离线边界五条 requirement。

### New Capabilities

（无——全部能力归入既有 `reading` 域；编辑 / 导出 / 内嵌白板都是 excalidraw 查看能力的扩展，不新开域。）

## Impact

- **Rust**：`src-tauri/src/excalidraw_viewer.rs`（读原始 JSON / 四格式解码 / 32MB 上限 / 内嵌 scene 重嵌）、`src-tauri/src/commands/file.rs`（`save_file` 原子写复用；新增 `read_excalidraw_source` 与带 `base_sha256` 的保存命令；`save_binary_as_file` 扩展 svg）、新增 LZString 解码与 scene 载荷模块。
- **前端**：`src/components/Content/ExcalidrawViewer.tsx`（「编辑」入口 + 编辑态宿主）、新增编辑态组件（动态 import 官方引擎 / 主题 / 手动保存 / 脏状态 / 关闭守卫）、`src/components/Content/ContentArea.tsx`（excalidraw 分支编辑态切换）、`src/stores/index.ts`（`isReadonlyPreviewKind` 语义改为按页签编辑态放行）、`src/App.tsx`（保存 / 自动保存 / 关闭守卫感知编辑态）、`src/editors/decorations/fileEmbed.ts` + `src/renderers/markdown.ts`（`excalidraw` 内嵌 kind）、`src/lib/fileType.ts` + `src/stores/index.ts`（复合扩展名识别）。
- **构建**：`package.json` / `vite.config.ts`（pin 0.18.1、编辑 chunk 动态 import、补丁流水线、严格 pattern 检查）。
- **规格**：`openspec/specs/reading/spec.md` 单域 delta（归档时 sync）。
- **文档**：`docs/delivery/format-viewers-dependency-audit.md` §2.6 由「不采纳」更新为「采纳 + 补丁条件」（实现票 2.5）；`docs/design/system/decisions.md` 追加三行台账。
- **兼容性**：默认只读路径行为不变（读路径不加载编辑 chunk）；Office 永不回写边界不变；离线零远程硬约束不变；CSP 不变。
- **数据面**：不触及数据面路径清单内文件、不新增持久化字段（`./scripts/cw-data-surface.sh new` 期望 SKIP）。
