## Why

`.drawio` 在本仓是硬锁只读：reading 规格六条 drawio requirement 明确 SHALL NOT 编辑 / SHALL NOT 存回，用户画不了图、改不了节点。新建入口只有 Markdown：file-management C-4 硬绑定 `.md`，没有新建 Excalidraw / Drawio 文件的命令。Visio（.vsdx）作为图表界通用格式无任何入口。

excalidraw 已有完整的 opt-in 编辑契约（reading「excalidraw 编辑会话与保存」）与实现外壳（动态加载、saveBridge、原子写、冲突拒收、脏守卫），证明该模式在本仓可行；探索稿（`docs/design/explorations/office-and-drawio-editing-capability-plan.md` §5.1）判定 drawio 编辑为最高 ROI：官方 editor 与 viewer 同源同 license（Apache-2.0），本仓已有的 sandbox iframe + CSP + 净化 + postMessage 链路可直接复用。

规格 issue #3426（https://github.com/jianxi-dev/clairis/issues/3426）是需求定义真相源，其 `## 输入对账` 已裁决：规格落点 A（reading 内新增 drawio 专属 requirement，镜像 excalidraw 先例，不抽通用 capability）、推翻「图表永不回写」边界、新建图表文件按无标题页签 + 首次另存为、单一 change、Visio 纳入且不限制。

## What Changes

- **drawio 编辑（默认只读 + 显式编辑入口）**：把六条 drawio 只读 requirement 从「SHALL NOT 编辑 / SHALL NOT 存回」改为「默认只读 + 显式编辑入口」双段式（excalidraw 模板）。打包官方 draw.io editor 构建（与现用 viewer 同版本族 v32.8.8、固定上游提交、Apache-2.0），动态 import 不进默认读路径；复用现有 sandbox iframe（`allow-scripts` 无 `allow-same-origin`）+ CSP + 双重净化 + postMessage 链路；编辑变更 200ms 防抖回传宿主 buffer；屏蔽上游 `save/saveAs/new/open/export/print` 菜单（改为 flush）。
- **保存契约（复用 excalidraw 模板）**：只手动保存（⌘S / 按钮），不自动保存；原子写（temp + rename）；保存前校验 `base_sha256`，磁盘 hash ≠ base 时拒收不覆盖、编辑保持脏；脏状态关闭页签拦截；安全上限 16MB 文件 / 8MB 压缩 / 100 页 / 10 万元素；无效文件显示错误并保留源文不用空图覆盖；多页保持；全程零远程请求。
- **Visio 支持（用户明确要求，不限制）**：`.vsdx` 登记为可打开类型，路由至 drawio 编辑器表面，官方导入模块客户端内存转换、原始 `.vsdx` 字节不回写、保存产出 `.drawio`；老式 `.vsd` 二进制格式官方客户端不支持离线转换（需在线服务，与零远程约束冲突）→ 显示可读提示。离线可行性以 spike 先验，作为 editor 构建打包票的验收断言之一。
- **新建文件命令**：新建 Excalidraw 白板 / 新建 Drawio 图——无标题页签（对应 `fileKind` + 种子最小内容）直接进编辑态，首次 ⌘S 走另存为落盘对应扩展名；入口 = 命令面板 + 窗格菜单，不占快捷键。
- **规格落点**：reading 修订现有六条 drawio 只读 requirement 为「默认只读 + 显式编辑入口」措辞，新增「drawio 编辑会话与保存」与 Visio 场景；file-management 扩展新建文档类型与 `.vsdx` 打开登记。

## Capabilities

### New Capabilities

无。本 change 不引入新 capability：规格落点取对账 #1 的默认 A（reading 内新增 drawio 专属 requirement，镜像 excalidraw 先例），不抽通用 `format-edit-session`（当前仅 drawio 一个消费方，属提前抽象，留待第二个编辑格式出现时再抽）。

### Modified Capabilities

- `reading`：MODIFIED 六条 drawio 只读 requirement（「drawio 只读查看」「drawio 检测与读文本」「drawio 受控图节点」「drawio 只读 view 模式」「drawio 零执行」「drawio 官方渲染与多页」）为「默认只读 + 显式编辑入口」双段式；ADDED「drawio 编辑会话与保存」requirement（opt-in 编辑态、动态 chunk、200ms 防抖、手动保存、原子写、`base_sha256` 冲突拒收、保真序列化、脏守卫、16MB/8MB/100 页/10 万元素上限）与 Visio `.vsdx` 场景。
- `file-management`：MODIFIED「C-4 新建文档」——新建类型从硬绑定 `.md` 扩展为 Markdown / Excalidraw / Drawio 三类，新增图表文件命令走无标题页签 + 首次另存为；ADDED `.vsdx` 打开登记（打开对话框「文档」filter、拖入校验、最近扫描与检索）。

## Impact

- 后端：`src-tauri/src/drawio_viewer.rs`（新增 `read_drawio_source` 类命令返回原始 XML + `base_sha256`、新增 `save_drawio_document` 原子写 + 冲突拒收 + 16MB/8MB/100 页/10 万元素上限校验）；`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` 登记 `vsdx`、`.vsdx` 走二进制分支）；`src-tauri/src/lib.rs`（`invoke_handler` 注册新命令）。
- 前端：`src/components/Content/DrawioViewer.tsx`（加「编辑」入口，镜像 `ExcalidrawViewer`）、新增 `DrawioEditor.tsx` + `drawioSaveBridge.ts` + `drawioMerge.ts`（镜像 excalidraw 三件套）；`src/components/Content/ContentArea.tsx`（编辑态分支）；`src/stores/index.ts`（`newTabWith` 支持 `fileKind` 参数、`isReadonlyPreviewKind` 口径）；`src/types/index.ts`（`FileKind` 增 `vsdx`）。
- 数据面：`src-tauri/src/resources/commands.default.json`（新增 `new-excalidraw-file` / `new-drawio-file` 目录项）、`src-tauri/src/resources/menus.default.json`（`pane-header` 组新增两个菜单项）、`src/App.tsx`（命令 dispatch case + `handleNewFile` 按 fileKind 分流）、`src/components/Content/PaneTreeView.tsx`（窗格菜单 action 分派）、`src/lib/commands/builtins.ts`（新命令执行体）。
- 资产：`public/viewers/drawio/` 打包官方 editor 构建（固定上游提交），viewer 与 editor 同目录。
- 测试：`src/__tests__/**`（保存 merge、冲突拒收、脏守卫、新建种子内容）、`e2e/**`（编辑入口 → 形状编辑 → 保存往返；新建命令 → 另存为落盘；.vsdx 打开 → 导入渲染；无效文件错误态；离线探针零远程断言）。
- 不影响：Markdown 编辑器、docx / xlsx / pptx / xmind 的只读链路（本 change 只解锁 drawio；探索稿 Phase 2/3 的 xlsx / docx / pptx 编辑与只读增强不在范围内）；excalidraw 既有编辑契约与实现；agent 只读边界（编辑只走用户显式动作）。
