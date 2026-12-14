## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §3「格式查看实现」（44 行）与 §4 优先级 6–8（59 行）裁定：格式只读按成本升序落地——**docx（优先级 6）、xlsx / pptx（优先级 7）已交付并归档**，本 change 交付**第三档 xmind / excalidraw / drawio（优先级 8）**。§3 同时明确实现路线与成本排序：**XMind 大纲 < Excalidraw 静态渲染 < Draw.io**，且「Rust 做扩展名 / magic 检测 + 受限解包 + 资源配额，专用 viewer 解成受控文档节点，不进 CM6；不拿 Markdown 当通用中间表示」。

现状标月能**导出** `.docx`（`export` 域 EX-5），也能只读打开 `.docx` / `.xlsx` / `.pptx`（优先级 6 / 7），但**不能打开**思维导图与画图文件：`.xmind` / `.excalidraw` / `.drawio` 不在 `DOC_EXTENSIONS` / `BINARY_EXTENSIONS`（`src-tauri/src/commands/file.rs`），打开对话框选不中、拖入被 C-2「全部校验通过才打开」整体拒绝；`FileKind`（`src/types/index.ts`）与 `detectFileKind`（`src/stores/index.ts`）也无对应分支。用户拿到一份 XMind 思维导图、一张 Excalidraw 白板或一张 Draw.io 流程图，标月给不了「能看」这个最基础的能力。

本 change 交付优先级 8：**只读打开 `.xmind` / `.excalidraw` / `.drawio`**——检测 → 受限解包（xmind）或直接读文本（excalidraw / drawio）→ 解析为受控节点（xmind 大纲 / excalidraw 静态场景 / drawio 图）→ 专用只读 viewer 静态渲染。**不编辑、不存回**；用户诉求本体是「能看」。

## What Changes

- **检测（Rust）**：按扩展名 + magic / 内容识别三格式。xmind 是 ZIP 容器（含 `content.json` 或 `content.xml`）；excalidraw / drawio 是纯文本（JSON / XML），按内容识别。扩展名命中但 magic / 结构不符 → 可读错误，不崩、不静默当文本读。
- **受限解包 + 资源配额**：xmind 复用 docx / xlsx / pptx 只读模式的 zip 纪律（`docx_viewer.rs` 的 `is_safe_entry_name` / `has_zip_magic` / 三条 `MAX_ZIP_*` 配额），只按名读取 `content.json` / `content.xml`；excalidraw / drawio 直接读文本，受单文件大小上限约束，零执行。
- **受控节点（不转 Markdown、不进 CM6）**：
  - xmind → 受控大纲节点（`sheet`（标题）→ `topic`（标题 + 子主题树），取自 `content.json` / `content.xml` 的 topic 树）。
  - excalidraw → 受控静态场景节点（`scene`（元素列表）→ `element`（rectangle / ellipse / text / arrow / line / freedraw 最小集 + 位置 / 尺寸 / 文本））。
  - drawio → 受控图节点（`diagram`（cell 列表）→ `cell`（基本形状 / 连线 / 文本 + 位置 / 尺寸））。
  - 前端新增只读 view 模式（`FileKind` 增加 `xmind` / `excalidraw` / `drawio`，`PreviewView` / `ContentArea` 增加对应只读分支）。
- **零执行**：不运行脚本 / 不渲染任意 HTML / 不加载外链资源；excalidraw / drawio 只解析文本，不执行其中任何指令。
- **打开入口 + 错误处理**：`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` / `detectFileKind` / 文件类型图标与类型色登记三格式；打开失败给可读错误态。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `reading`：新增「xmind 只读查看」「excalidraw 只读查看」「drawio 只读查看」requirement——检测（扩展名 + magic / 内容）、受限解包与资源配额、受控节点解析（大纲 / 静态场景 / 图）、只读 viewer 静态渲染、零执行、打开入口与错误处理；明确不做编辑 / 保存、交互式画布编辑、复杂自定义形状 / 字体精确还原。

## Impact

- 规格：`openspec/specs/reading/spec.md`（新增 xmind / excalidraw / drawio 只读查看 requirement：检测 / 受限解包配额 / 受控节点解析 / 只读静态渲染 / 零执行 / 错误处理）。
- 代码：`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` 登记三格式、打开走解析而非 `read_to_string`）、新增 `src-tauri/src/xmind_viewer.rs` / `excalidraw_viewer.rs` / `drawio_viewer.rs`（检测 + 受限解包 / 读文本 + 解析为受控节点，复用 `docx_viewer.rs` 模式）、`src-tauri/src/lib.rs`（命令注册）、`src/types/index.ts` 与 `src/stores/index.ts`（`FileKind` 增 `xmind` / `excalidraw` / `drawio`、`detectFileKind`、`isReadonlyPreviewKind` 口径）、`src/components/Content/ContentArea.tsx`（三格式只读分支）、新增 `src/components/Content/XmindViewer.tsx` / `ExcalidrawViewer.tsx` / `DrawioViewer.tsx`、`src/lib/fileType.ts`（类型色 / 图标）、`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json`（三格式图标概念）。
- 数据面：触及文件类型图标 / 类型色（`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 在 `DATA_SURFACE_PATHS` 内），按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（不改 manifest / 配置字段 / 既有包行为）；无数据库迁移。用户可见改动：打开对话框可选中三格式；拖入可打开为只读视图；打开失败出现可读错误态。
- 明确不做：编辑 / 保存三格式、交互式画布编辑、复杂自定义形状 / 字体精确还原、脚本与外链资源（零执行铁律）。
