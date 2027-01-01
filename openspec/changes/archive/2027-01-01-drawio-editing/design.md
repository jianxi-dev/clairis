# 设计 — drawio-editing

spec issue: #3426（https://github.com/jianxi-dev/clairis/issues/3426）。输入对账（七列，6 行）固化在该 issue `## 输入对账` 段：#1/#2 按默认（规格落点 A = reading 内新增 drawio 专属 requirement，镜像 excalidraw 先例；同意推翻「图表永不回写」边界）、#3–#5 默认未异议、#6 Visio 按用户指示纳入且不限制。本 change 承载 drawio 编辑（默认只读 + 显式编辑入口）、Visio `.vsdx` 打开、新建 Excalidraw / Drawio 文件命令。

## Context（现状与已核验事实）

规格层：`openspec/specs/reading/spec.md` 六条 drawio requirement（「drawio 只读查看」「drawio 检测与读文本」「drawio 受控图节点」「drawio 只读 view 模式」「drawio 零执行」「drawio 官方渲染与多页」）全部硬锁只读；`file-management` C-4 新建文档硬绑定 `.md`。excalidraw 是唯一的「默认只读 + 显式编辑入口」例外（「excalidraw 只读查看」+「excalidraw 编辑会话与保存」），其措辞与契约即本 change 的模板。

实现层（全部一手核验）：

| 事实 | 位置 |
|---|---|
| drawio 只读 viewer：官方 `viewer.min.js`（Apache-2.0，v32.8.8，3.69MB）本地打包，sandbox iframe（`allow-scripts` 无 `allow-same-origin`）+ per-response CSP + 双重净化 + postMessage | `public/viewers/drawio/viewer.min.js`；`src/components/Content/DrawioViewer.tsx` |
| drawio Rust 侧只读：`detect_drawio` / `parse_drawio_xml` / `parse_drawio_pages_xml` / `read_drawio_document` / `read_drawio_pages`；上限 2MB；无保存命令 | `src-tauri/src/drawio_viewer.rs` |
| excalidraw 编辑外壳：动态 `import()` 官方引擎 + `createRoot` + 主题跟随 + 导出 | `src/components/Content/ExcalidrawEditor.tsx` |
| excalidraw 保存桥：模块级 `Map<tabId, saveFn>`，App `handleSaveFile` 转调 | `src/components/Content/excalidrawSaveBridge.ts` |
| excalidraw 保真 merge：原始对象为底、序列化结果覆盖白名单键 | `src/components/Content/excalidrawMerge.ts` |
| excalidraw Rust 保存：`save_excalidraw_document(path, content, base_sha256, format)` 原子写 + 冲突拒收；`read_excalidraw_source` 返回原始 JSON + `base_sha256` | `src-tauri/src/excalidraw_viewer.rs` |
| 脏状态关闭拦截 | `src/components/Content/ExcalidrawUnsavedCloseDialog.tsx` |
| 命令目录唯一源：`commands.default.json`（id/label/icon/scope/description/keywords/surfaces）；菜单 action 必须命中命令目录 id 才合法 | `src-tauri/src/resources/commands.default.json`；`src-tauri/src/surfaces.rs` `command_catalog_ids` / `menu_action_allowed` |
| 菜单面唯一源：`menus.default.json`（六组：pane-header / export-submenu / tab-context / tab-move-submenu / preview-context / ai-float-presets） | `src-tauri/src/resources/menus.default.json`；`src-tauri/src/surfaces.rs` `MENU_GROUPS` |
| 命令面板 ⌘P：目录条目经 `executeCommand(id)` 派发；新命令执行体须在 `src/lib/commands/builtins.ts` 注册 | `src/components/QuickOpen.tsx`；`src/lib/commands/registry.ts` |
| 键位派发：`App.tsx` 命令处理器表 `switch (command)`，`new-file` → `handleNewFile` | `src/App.tsx:1195` |
| 新建 store：`newTabWith(title, content)` 硬编码 `fileKind: "markdown"` | `src/stores/index.ts:1217` |
| 窗格菜单分派：`PaneTreeView.runMenu` `switch (action)`，`new-file` → `store.newTab()` | `src/components/Content/PaneTreeView.tsx:761` |
| 只读预览类判定：`isReadonlyPreviewKind` 含 drawio / excalidraw | `src/stores/index.ts:315` |
| 文件类型：`FileKind` 含 `drawio` / `excalidraw`，无 `vsdx`；`MEDIA_EXTENSIONS` 含 drawio / excalidraw，无 vsdx | `src/types/index.ts`；`src/stores/index.ts`；`src/lib/fileType.ts` |
| 打开/拖入登记：`DOC_EXTENSIONS` 含 drawio / excalidraw，无 vsdx；打开对话框「文档」filter 用 `DOC_EXTENSIONS`；`is_binary_extension` 走 `BINARY_EXTENSIONS` | `src-tauri/src/commands/file.rs` |
| 数据面回滚：`restore_surface_snapshot` / `save_surface_override`（写前快照） | `src-tauri/src/config.rs`；`src-tauri/src/surfaces.rs` |

探索稿（`docs/design/explorations/office-and-drawio-editing-capability-plan.md` §5.1）给出可复用的数值与语义：16MB 文件 / 8MB 压缩 / 100 页 / 10 万元素上限、200ms 防抖、`flush` 语义、屏蔽上游 `save/saveAs/new/open/export/print` 菜单、无效文件不覆盖源文、只读拒写。

## Goals / Non-Goals

**Goals**

- `.drawio` 从硬锁只读改为「默认只读 + 显式编辑入口」：只读视图出现「编辑」入口，进入后官方 draw.io editor 构建在既有 sandbox iframe 内可编辑（形状 / 连线 / 文本 / 撤销重做 / 多页）。
- 编辑保存套 excalidraw 契约：只手动保存（⌘S / 按钮）、原子写、`base_sha256` 冲突拒收不覆盖、脏守卫、保真序列化、16MB/8MB/100 页/10 万元素上限、无效文件错误态保留源文、多页保持、零远程请求。
- `.vsdx` 登记为可打开类型，路由至 drawio 编辑器表面，官方导入模块客户端内存转换，原始 `.vsdx` 字节不回写，保存产出 `.drawio`；`.vsd` 给可读提示。
- 新建 Excalidraw 白板 / 新建 Drawio 图：无标题页签（对应 `fileKind` + 种子最小内容）直接进编辑态，首次 ⌘S 走另存为落盘对应扩展名；入口 = 命令面板 + 窗格菜单。
- 规格同步：reading 六条 drawio requirement 改为双段式 + 新增「drawio 编辑会话与保存」；file-management C-4 扩新建类型 + `.vsdx` 打开登记。

**Non-Goals**

- 不做 xlsx / docx / pptx 编辑与解锁（探索稿 Phase 2/3，后续 change）。
- 不抽通用 `format-edit-session` capability（当前仅 drawio 一个消费方，第二个编辑格式出现时再抽）。
- 不做 orca 式三方 merge：首版仅 `base_sha256` 拒收。
- 不做 `.vsd`（老式二进制 Visio）离线转换（官方需在线服务，与零远程约束冲突），只给可读提示。
- 不做 `.vsdx` 回写为 Visio 格式：保存 / 另存为产出 `.drawio`。
- 不做行列 / 公式 / 云服务 / Mermaid / MathJax / 在线搜索 / AI / 远程图片字体（lindoo 范围裁剪）。
- 不改 excalidraw 既有编辑契约与实现；不改 agent 只读边界（编辑只走用户显式动作）。

## Decisions

### D1 规格落点 A：reading 内 drawio 专属 requirement，镜像 excalidraw

六条 drawio 只读 requirement 的「SHALL NOT 编辑 / SHALL NOT 存回」改为「**默认**只读预览……默认视图 SHALL NOT 编辑、SHALL NOT 存回。只读视图 SHALL 提供显式『编辑』入口，进入编辑态后 SHALL 支持编辑与保存」双段式（与「excalidraw 只读查看」逐字同构）；新增「drawio 编辑会话与保存」requirement（与「excalidraw 编辑会话与保存」同构，把 32MB 上限换为 16MB/8MB/100 页/10 万元素，把场景 JSON merge 换为 mxfile XML 保真序列化）。不抽通用 capability（对账 #1 裁决 A）。

### D2 官方 editor 构建打包（固定上游提交，与 viewer 同版本族）

把官方 draw.io **editor** 构建（与现用 `viewer.min.js` 同版本族 v32.8.8、固定上游提交、Apache-2.0）打包到 `public/viewers/drawio/`，与 viewer 同目录。构建脚本核对上游固定提交，产物本地打包，安装后无需 npm 或联网。editor 构建远大于 viewer（约 3.86MB），**必须动态 `import()`**，默认读路径不加载（excalidraw 已验证模式）。

### D3 DrawioEditor 宿主链路复用 DrawioViewer

`DrawioEditor.tsx` 复用 `DrawioViewer.tsx` 的宿主侧代码：sandbox iframe（`allow-scripts` 无 `allow-same-origin`）、per-response CSP（`default-src 'none'`、`connect-src 'none'` 零远程）、双重净化、postMessage 链路；iframe 内 `new EditorUi(new Editor())`。只读视图的「编辑」入口动态 `import("./DrawioEditor")`，进入页签级编辑态。

### D4 同步协议：200ms 防抖 + flush + 屏蔽上游菜单

编辑变更经 `changed()` 200ms 防抖 → postMessage 回宿主 → 宿主更新 buffer + dirty；保存前等 `flush`（`editor.flush` 同步到宿主 buffer）。屏蔽上游 `save` / `saveAs` / `new` / `open` / `export` / `print` 菜单（改为 `flush`），只保留宿主支持的动作。语义与探索稿 §5.1 / lindoo `editor.js` 一致。

### D5 保存契约：saveBridge + base_sha256 + 原子写 + 保真序列化

新增 `drawioSaveBridge.ts`（模块级 `Map<tabId, saveFn>`，与 `excalidrawSaveBridge.ts` 同构）；App `handleSaveFile` 在 drawio 编辑态转调它（与 excalidraw 同分支）。新增 Rust `save_drawio_document(path, content, base_sha256)`：原子写（temp + rename，复用 `write_bytes_atomic` 同型），保存前校验 `base_sha256`，磁盘 hash ≠ base 时拒收不覆盖、返回可读冲突提示，编辑保持脏。新增 Rust `read_drawio_source(path)` 返回原始 mxfile XML + `base_sha256`（与 `read_excalidraw_source` 同构）。

保真序列化：保存产物为 editor `getFileData()` 序列化的 mxfile XML；多页保持（`<diagrams>` 列表不丢页）；无效文件（缺 `<mxGraphModel>` / `<mxfile>`、超上限、XML 畸形）显示错误并保留源文，不用空图覆盖。

### D6 安全上限：16MB / 8MB / 100 页 / 10 万元素

上限取探索稿 §5.1 数值：单文件 16MB、压缩数据 8MB、最多 100 页 / 100,000 个 XML 元素。Rust 侧在 `read_drawio_source` 与 `save_drawio_document` 校验；超限整体失败并聚合告警，不产生半开页签。现行 `MAX_DIAGRAM_TEXT_BYTES`（2MB）对 drawio 只读查看仍然生效；编辑态上限按本条收紧到 16MB（只读 2MB → 编辑 16MB 的口径差在 spec 显式写明）。

### D7 Visio：.vsdx 登记为可打开类型，路由至编辑器表面

`.vsdx` 加入 `FileKind`（新增 `"vsdx"`）、`MEDIA_EXTENSIONS`、`DOC_EXTENSIONS`（走二进制分支，`is_binary_extension` 加 `vsdx`）、`fileType.ts` 的 `EXT` / `TYPE_COLORS` / `iconOfType`、`railView.ts` 的 `RAIL_KIND_ORDER` / `RAIL_KIND_LABELS`。打开 `.vsdx` → 路由至 drawio 编辑器表面（官方 editor 客户端导入模块在内存中转换），原始 `.vsdx` 字节不回写，保存产出 `.drawio`。`.vsd` 不登记，打开时显示可读提示（离线不支持老式二进制 Visio 转换）。离线可行性以 spike 先验，作为 D2 打包票的验收断言之一。

### D8 新建图表文件命令：无标题页签 + 首次另存为

命令面板新增「新建 Excalidraw 白板」（`new-excalidraw-file`）与「新建 Drawio 图」（「new-drawio-file」）；窗格菜单 `pane-header` 组新增两项。形态：无标题页签（`fileKind` = excalidraw / drawio，种子最小内容——excalidraw 最小场景 JSON、drawio 最小 mxfile XML），直接进编辑态可画，首次 ⌘S 走另存为落盘 `.excalidraw` / `.drawio`。不占快捷键。

接线：`newTabWith` 增 `fileKind` 参数（缺省 `markdown`）；`App.tsx` 命令处理器表加两个 case（种子内容 + `newTabWith`）；`src/lib/commands/builtins.ts` 注册两个执行体；`commands.default.json` 加两条目录项；`menus.default.json` 的 `pane-header` 组加两项；`PaneTreeView.runMenu` 加两个 case。

### D9 数据面

本 change 命中数据面信号（新增命令面板命令 + 窗格菜单项，命中「菜单项」关键词与 `commands.default.json` / `menus.default.json` 路径）。六栏表见下节。

### D10 不做显式编辑入口以外的 UI 改造

只读视图的「编辑」入口视觉锚点取 `ledger:excalidraw 编辑入口`（既有 excalidraw 编辑入口台账行，`--sf-ctrl-height` / `--radius-8` / `--space-8` / `--fs-12` / `--app-surface` / `--app-border`），不新增像素档；drawio 编辑态宿主底 `--app-surface`、主题跟随沿用 excalidraw 编辑态口径。

## 数据面

<!-- 落点契约（docs/agents/data-surface.md §三）；本 change 命中信号：菜单项 / 图标 / 命令目录 -->

本 change 有两个真实数据面：`commands`（命令目录，⌘P 命令面板数据源）与 `menus`（窗格菜单项集）。两者默认集合的唯一来源都是仓库内 `resources/<id>.default.json`；新增命令 / 菜单项须同步登记命令目录（菜单 action 必须命中命令目录 id 才合法，见 `menu_action_allowed`）。

> 机检口径（`scripts/cw-data-surface.sh diff`）：每格单值——位置一个路径、载体一个可 grep 字面符号；多落点拆多行，不串 `；`。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | `design-system:§6` | — | 新增 `vsdx` 文件类型色与图标语义先有条款；命令 / 菜单项文案不复制像素值 |
| 存储 | `src-tauri/src/resources/commands.default.json` | `new-excalidraw-file` | 命令目录含新命令（id/label/icon/scope） |
| 存储 | `src-tauri/src/resources/commands.default.json` | `new-drawio-file` | 命令目录含新命令（id/label/icon/scope） |
| 存储 | `src-tauri/src/resources/menus.default.json` | `pane-new-excalidraw` | 菜单 `pane-header` 组含该项，action 命中命令目录 id |
| 存储 | `src-tauri/src/resources/menus.default.json` | `pane-new-drawio` | 菜单 `pane-header` 组含该项，action 命中命令目录 id |
| 校验 | `src-tauri/src/surfaces.rs` | `validate_menu_item` | 缺字段 / 类型错 / 未知 group → None 并聚合告警 |
| 校验 | `src-tauri/src/surfaces.rs` | `menu_action_allowed` | action 命中 `command_catalog_ids`（`preset:` 前缀放行）；未知 action 过滤 |
| 桥接 | `src/lib/dataSurfaces/store.ts` | `getMenuItems` | 菜单按 group 取生效项、按 order 排序 |
| 桥接 | `src/lib/dataSurfaces/store.ts` | `useMenuItems` | 订阅面版本，热更新后重渲染 |
| 桥接 | `src/stores/commandCatalog.ts` | `useCommandCatalogStore` | 命令目录经 `list_extensions` 投影到 catalog store |
| 消费 | `src/components/Content/PaneTreeView.tsx` | `runMenu` | 菜单项从数据面渲染、代码只按 action 分派 |
| 消费 | `src/components/QuickOpen.tsx` | `executeCommand` | 命令面板条目经 `executeCommand(id)` 派发 |
| 消费 | `src/App.tsx` | `executeCommand` | 键位 / 原生菜单派发经命令处理器表转 `executeCommand` |
| 回滚 | `src-tauri/src/config.rs` | `restore_surface_snapshot` | 命令 / 菜单面写前快照（`save_surface_override`），可一步恢复 |

## Risks / Trade-offs

- **包体 / WKWebView 内存**：官方 editor 构建远大于 viewer（约 3.86MB）。动态 chunk 是硬要求；WKWebView 的包体 / 内存 / 首帧需 `npm run tauri dev` 真机实测，headless 不复现（属仓库「平台差异以真机日志为准」范畴），交付说明注明「需真机确认」。
- **vsdx 离线可行性未知**：官方 editor 客户端是否在本仓 sandbox iframe + 零远程约束下可用 `.vsdx` 导入，需 spike 先验；不可用则降级为「可读提示 + 引导另存为 .drawio」，不阻塞编辑主线。
- **保真序列化负债**：editor `getFileData()` 往返对自定义 `mxfile` 属性 / 压缩页的保真度需「往返无损」测试（对照未编辑部分字节）；多页与压缩页是重点。
- **冲突合并**：首版只做 `base_sha256` 拒收（不做 orca 三方 merge）；外部程序改动 vs 本地未保存编辑时保留磁盘版本 + 可读冲突提示。
- **与 agent 只读边界**：`ai_agent` / `index` / `sources` 假定 Office / 图表只读；编辑只走用户显式动作，agent 链路保持只读（不改）。
- **与 viewer-stream-open 的邻接**：该活跃 change 改 docx / xlsx 查看链路，与本 change 共用解析层但格式不重叠（drawio vs docx/xlsx），无文件冲突；reading spec 的 drawio 段与 docx 段不重叠。
- **上限口径差**：只读 2MB → 编辑 16MB 的口径差须在 spec 显式写明，避免实现与验收混淆。

## 验证策略

- 单测：drawio 保存 merge / 冲突拒收 / 脏守卫 / 新建种子内容（最小 mxfile XML / 最小场景 JSON）/ 上限校验（16MB / 8MB / 100 页 / 10 万元素）。
- e2e：编辑入口出现 → 形状编辑 → 保存往返；新建命令 → 另存为落盘；`.vsdx` 打开 → 导入渲染；无效文件错误态。
- 离线探针：编辑态零远程请求断言（`connect-src 'none'`，远程请求数 = 0）。
- 真机：`npm run tauri dev` 手点全路径 + WKWebView editor 包体 / 内存实测（标注「需真机确认」）。
